import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import express from 'express';
import { unzipSync, strFromU8 } from 'fflate';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { normalizeGeminiSegmentsToSrt } from './src/utils/geminiSrtHelpers.ts';

// Shared server-side Gemini client (never exposed to browser)
const geminiAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const PORT = 3000;
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB for local PC videos
const MAX_REMOTE_BYTES = 100 * 1024 * 1024; // 100 MB
const WORK_DIR = path.join(os.tmpdir(), 'ass-eq-studio');
const EXTRACTED_DIR = path.resolve(process.cwd(), 'temp_audio');
const FONTS_DIR = path.resolve(process.cwd(), 'fonts');
const STYLES_DIR = path.resolve(process.cwd(), 'styles');
const VIDEO_STYLES_DIR = path.resolve(process.cwd(), 'video_styles');
const PROJECTS_DIR = path.resolve(process.cwd(), 'temp_projects');
const OUTPUT_DIR = path.resolve(process.cwd(), 'output');
const ALLOWED_FONT_EXTS = new Set(['.ttf', '.otf', '.ttc', '.woff', '.woff2']);

fs.mkdirSync(WORK_DIR, { recursive: true });
fs.mkdirSync(EXTRACTED_DIR, { recursive: true });
fs.mkdirSync(FONTS_DIR, { recursive: true });
fs.mkdirSync(STYLES_DIR, { recursive: true });
fs.mkdirSync(VIDEO_STYLES_DIR, { recursive: true });
fs.mkdirSync(PROJECTS_DIR, { recursive: true });
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

/** Resolves a safe directory inside ./temp_projects/ for a given project id (supports folder names). */
function resolveProjectDir(rawId: unknown): string | null {
  const id = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 96);
  if (!id || id === '.' || id === '..') return null;
  const dir = path.resolve(PROJECTS_DIR, id);
  if (!dir.startsWith(PROJECTS_DIR + path.sep)) return null;
  return dir;
}

/** Resolves a target file inside the app root (temp_audio/ or temp_projects/<id>/). */
function resolveSaveTarget(rawProjectId: unknown, safeName: string): { dir: string; relBase: string } {
  const projectDir = resolveProjectDir(rawProjectId);
  if (projectDir) {
    fs.mkdirSync(projectDir, { recursive: true });
    const relBase = `temp_projects/${path.basename(projectDir)}/${safeName}`;
    return { dir: projectDir, relBase };
  }
  return { dir: EXTRACTED_DIR, relBase: `temp_audio/${safeName}` };
}

function safeFontFilename(originalName: string): string {
  const ext = path.extname(originalName || '').toLowerCase();
  const stem = path
    .basename(originalName || 'font', ext)
    .replace(/[^a-zA-Z0-9_.\- ]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'font';
  const safeExt = ALLOWED_FONT_EXTS.has(ext) ? ext : '.ttf';
  return `${stem}${safeExt}`;
}

/**
 * Reads the Font Family name (nameID=1 or typographic family nameID=16) from a TTF/OTF buffer.
 * Zero native dependencies; gracefully returns stem name for WOFF/WOFF2/unusual tables.
 */
function readFontFamilyFromBuffer(buf: Buffer, fallbackName: string): string {
  try {
    if (buf.length < 12) return fallbackName;
    const sig = buf.readUInt32BE(0);
    // 0x00010000 = TrueType, 0x4F54544F = 'OTTO' OpenType CFF
    if (sig !== 0x00010000 && sig !== 0x4f54544f) return fallbackName;
    const numTables = buf.readUInt16BE(4);
    let nameOffset = -1;
    let nameLength = 0;
    for (let i = 0; i < numTables; i++) {
      const entry = 12 + i * 16;
      if (entry + 16 > buf.length) break;
      const tag = buf.toString('ascii', entry, entry + 4);
      if (tag === 'name') {
        nameOffset = buf.readUInt32BE(entry + 8);
        nameLength = buf.readUInt32BE(entry + 12);
        break;
      }
    }
    if (nameOffset < 0 || nameOffset + 6 > buf.length) return fallbackName;
    const count = buf.readUInt16BE(nameOffset + 2);
    const stringOffset = nameOffset + buf.readUInt16BE(nameOffset + 4);
    let family1 = '';
    let family16 = '';
    for (let i = 0; i < count; i++) {
      const rec = nameOffset + 6 + i * 12;
      if (rec + 12 > buf.length || rec + 12 > nameOffset + nameLength) break;
      const platformID = buf.readUInt16BE(rec);
      const nameID = buf.readUInt16BE(rec + 6);
      const len = buf.readUInt16BE(rec + 8);
      const off = buf.readUInt16BE(rec + 10);
      if (nameID !== 1 && nameID !== 16) continue;
      const start = stringOffset + off;
      if (start + len > buf.length || len <= 0) continue;
      let text = '';
      if (platformID === 3 || platformID === 0) {
        // UTF-16BE
        const slice = buf.subarray(start, start + len);
        const chars: number[] = [];
        for (let b = 0; b + 1 < slice.length; b += 2) {
          chars.push(slice.readUInt16BE(b));
        }
        text = String.fromCharCode(...chars).replace(/\0/g, '').trim();
      } else {
        text = buf.toString('latin1', start, start + len).replace(/\0/g, '').trim();
      }
      if (!text) continue;
      if (nameID === 16 && !family16) family16 = text;
      if (nameID === 1 && !family1) family1 = text;
    }
    return family16 || family1 || fallbackName;
  } catch {
    return fallbackName;
  }
}

let cachedSystemFonts: { list: string[]; ts: number } | null = null;
async function listSystemFonts(): Promise<string[]> {
  if (cachedSystemFonts && Date.now() - cachedSystemFonts.ts < 60_000) {
    return cachedSystemFonts.list;
  }
  const found = new Set<string>();
  try {
    if (process.platform === 'win32') {
      const winFonts = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
      const entries = await fsp.readdir(winFonts).catch(() => []);
      for (const f of entries) {
        const ext = path.extname(f).toLowerCase();
        if (!ALLOWED_FONT_EXTS.has(ext)) continue;
        // Fast header read (first 128 KB covers name table for virtually all TTF/OTF fonts)
        try {
          const fh = await fsp.open(path.join(winFonts, f), 'r');
          try {
            const buf = Buffer.alloc(131072);
            const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
            const fam = readFontFamilyFromBuffer(buf.subarray(0, bytesRead), path.basename(f, ext));
            if (fam) found.add(fam);
          } finally {
            await fh.close();
          }
        } catch {
          found.add(path.basename(f, ext));
        }
      }
    } else {
      const res = await runCommand('fc-list', [':', 'family'], 6000);
      if (res.code === 0 && res.stdout) {
        for (const line of res.stdout.split(/\r?\n/)) {
          for (const fam of line.split(',')) {
            const clean = fam.trim();
            if (clean) found.add(clean);
          }
        }
      }
    }
  } catch {
    // Gracefully fall back to empty list if fc-list unavailable
  }
  const list = Array.from(found).sort((a, b) => a.localeCompare(b));
  cachedSystemFonts = { list, ts: Date.now() };
  return list;
}

function safeExtractedFilename(originalName: string, ext: string): string {
  const stem = path
    .basename(originalName || 'video', path.extname(originalName || ''))
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'media';
  const safeExt = ext.replace(/[^a-zA-Z0-9.]/g, '').slice(0, 8) || '.m4a';
  const normalizedExt = safeExt.startsWith('.') ? safeExt : `.${safeExt}`;
  return `${stem}_audio${normalizedExt}`;
}

function safeTempPath(ext: string): string {
  const safeExt = ext.replace(/[^a-zA-Z0-9.]/g, '').slice(0, 8) || '.bin';
  const target = path.resolve(WORK_DIR, `${crypto.randomUUID()}${safeExt.startsWith('.') ? safeExt : `.${safeExt}`}`);
  if (!target.startsWith(WORK_DIR + path.sep)) {
    throw new Error('Invalid temp path');
  }
  return target;
}

async function unlinkSafe(filePath: string | null | undefined): Promise<void> {
  if (!filePath) return;
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(WORK_DIR + path.sep)) return;
  await fsp.unlink(resolved).catch(() => undefined);
}

function runCommand(cmd: string, args: string[], timeoutMs = 60000): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${cmd} timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < 32768) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 32768) stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code: code ?? -1 });
    });
  });
}

function codecToContainer(codecName: string): { ext: string; mime: string } {
  const c = codecName.trim().toLowerCase();
  if (c === 'aac' || c === 'alac') return { ext: '.m4a', mime: 'audio/mp4' };
  if (c === 'mp3') return { ext: '.mp3', mime: 'audio/mpeg' };
  if (c === 'opus') return { ext: '.opus', mime: 'audio/ogg; codecs=opus' };
  if (c === 'vorbis') return { ext: '.ogg', mime: 'audio/ogg' };
  if (c === 'flac') return { ext: '.flac', mime: 'audio/flac' };
  if (c.startsWith('pcm_')) return { ext: '.wav', mime: 'audio/wav' };
  if (c === 'ac3' || c === 'eac3') return { ext: '.ac3', mime: 'audio/ac3' };
  return { ext: '.mka', mime: 'audio/x-matroska' };
}

let serverCaps = { ffmpegCopy: false, ffprobe: false, libass: false, ffmpegError: '' };

async function detectFfmpegCapabilities(): Promise<void> {
  try {
    const ff = await runCommand('ffmpeg', ['-hide_banner', '-version'], 8000);
    if (ff.code === 0) {
      serverCaps.ffmpegCopy = true;
      try {
        const filters = await runCommand('ffmpeg', ['-hide_banner', '-filters'], 8000);
        serverCaps.libass = /\bass\s+V->V/.test(filters.stdout);
      } catch {
        serverCaps.libass = false;
      }
    } else {
      serverCaps.ffmpegError = ff.stderr.trim().slice(0, 200) || 'ffmpeg exited non-zero';
    }
  } catch (err) {
    serverCaps.ffmpegCopy = false;
    serverCaps.ffmpegError =
      err instanceof Error && 'code' in err && (err as NodeJS.ErrnoException).code === 'ENOENT'
        ? 'FFmpeg is not installed or not in your system PATH.'
        : err instanceof Error
          ? err.message
          : 'FFmpeg check failed.';
  }

  try {
    const fp = await runCommand('ffprobe', ['-version'], 8000);
    serverCaps.ffprobe = fp.code === 0;
  } catch {
    serverCaps.ffprobe = false;
  }
}

interface DetectedAudioStream {
  streamSpec: string;
  codec: string;
}

async function detectFirstAudioStream(inputPath: string): Promise<DetectedAudioStream> {
  // 1. Primary probe via ffprobe JSON (handles late-starting audio, multiple streams, Windows CRLF)
  try {
    const probe = await runCommand(
      'ffprobe',
      [
        '-v', 'error',
        '-analyzeduration', '100M',
        '-probesize', '100M',
        '-show_entries', 'stream=index,codec_type,codec_name',
        '-of', 'json',
        inputPath,
      ],
      20000,
    );
    if (probe.stdout.trim()) {
      const parsed = JSON.parse(probe.stdout) as {
        streams?: Array<{ index?: number; codec_type?: string; codec_name?: string }>;
      };
      const audioStreams = (parsed.streams ?? []).filter(
        (s) => (s.codec_type || '').toLowerCase() === 'audio',
      );
      if (audioStreams.length > 0) {
        const first = audioStreams[0];
        return {
          streamSpec: typeof first.index === 'number' ? `0:${first.index}` : '0:a:0',
          codec: (first.codec_name || 'audio').trim().toLowerCase(),
        };
      }
    }
  } catch {
    // Fall through to ffmpeg -i inspection (covers missing ffprobe or odd headers)
  }

  // 2. Fallback: inspect ffmpeg -i stderr directly
  let info;
  try {
    info = await runCommand(
      'ffmpeg',
      ['-hide_banner', '-analyzeduration', '100M', '-probesize', '100M', '-i', inputPath],
      20000,
    );
  } catch (err) {
    if (err instanceof Error && 'code' in err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(
        'FFmpeg is not installed or not in your PATH. Install FFmpeg (Windows: "winget install Gyan.FFmpeg") and restart the app.',
      );
    }
    throw err;
  }

  const audioMatch = info.stderr.match(/Stream #(\d+:\d+)(?:\([^)]*\))?:\s*Audio:\s*([a-zA-Z0-9_]+)/i);
  if (audioMatch) {
    return {
      streamSpec: audioMatch[1],
      codec: audioMatch[2].trim().toLowerCase(),
    };
  }

  // Distinguish truly silent video from unreadable/corrupt file
  if (/Stream #\d+:\d+.*:\s*Video:/i.test(info.stderr)) {
    throw new Error(
      'This video has no audio track (FFmpeg scanned it and found only video streams).',
    );
  }
  const lastLine = info.stderr.trim().split(/\r?\n/).slice(-1)[0] || '';
  throw new Error(
    `No audio track found inside the selected file.${lastLine ? ` (FFmpeg: ${lastLine.slice(0, 140)})` : ''}`,
  );
}

/**
 * Extracts the primary audio track using FFmpeg stream copy (-c:a copy) with zero re-encoding.
 * When `decodePreviewWav` is true, also converts the stream-copied temp file to PCM WAV so
 * browsers can run Web Audio FFT even for codecs like AC3/EAC3/DTS/MKA.
 */
async function extractAudioStreamCopy(
  inputPath: string,
  decodePreviewWav = false,
): Promise<{
  outputPath: string;
  codec: string;
  mime: string;
  ext: string;
  method: string;
}> {
  const detected = await detectFirstAudioStream(inputPath);
  const { streamSpec, codec } = detected;

  const target = codecToContainer(codec);
  let copiedPath = safeTempPath(target.ext);
  let usedExt = target.ext;
  let usedMime = target.mime;

  const extraMuxFlags = target.ext === '.m4a' ? ['-movflags', '+faststart'] : [];
  let result = await runCommand(
    'ffmpeg',
    [
      '-y',
      '-analyzeduration', '100M',
      '-probesize', '100M',
      '-i', inputPath,
      '-vn',
      '-map', streamSpec,
      '-c:a', 'copy',
      ...extraMuxFlags,
      copiedPath,
    ],
    90000,
  );

  // If natural container rejects -c:a copy, retry Matroska audio (.mka) with -c:a copy
  if (result.code !== 0 && target.ext !== '.mka') {
    await unlinkSafe(copiedPath);
    copiedPath = safeTempPath('.mka');
    usedExt = '.mka';
    usedMime = 'audio/x-matroska';
    result = await runCommand(
      'ffmpeg',
      [
        '-y',
        '-analyzeduration', '100M',
        '-probesize', '100M',
        '-i', inputPath,
        '-vn',
        '-map', streamSpec,
        '-c:a', 'copy',
        copiedPath,
      ],
      90000,
    );
  }

  // Fallback for raw stream-copy incompatibility when user wants analysis
  if (result.code !== 0) {
    await unlinkSafe(copiedPath);
    if (!decodePreviewWav) {
      const wavPath = safeTempPath('.wav');
      const wavRes = await runCommand(
        'ffmpeg',
        ['-y', '-i', inputPath, '-vn', '-map', streamSpec, '-ac', '2', '-ar', '44100', '-f', 'wav', wavPath],
        90000,
      );
      if (wavRes.code !== 0) {
        await unlinkSafe(wavPath);
        const detail = result.stderr.trim().split(/\r?\n/).slice(-1)[0] || '';
        throw new Error(`FFmpeg failed to extract "${codec}" audio. ${detail.slice(0, 140)}`);
      }
      return {
        outputPath: wavPath,
        codec,
        mime: 'audio/wav',
        ext: '.wav',
        method: 'ffmpeg -vn -f wav (fallback after -c:a copy mismatch)',
      };
    }
    throw new Error(`FFmpeg stream copy failed for codec "${codec}".`);
  }

  if (decodePreviewWav) {
    const wavPath = safeTempPath('.wav');
    try {
      const wavRes = await runCommand(
        'ffmpeg',
        ['-y', '-i', copiedPath, '-ac', '2', '-ar', '44100', '-f', 'wav', wavPath],
        90000,
      );
      if (wavRes.code !== 0) {
        await unlinkSafe(wavPath);
        return {
          outputPath: copiedPath,
          codec,
          mime: usedMime,
          ext: usedExt,
          method: 'ffmpeg -vn -c:a copy',
        };
      }
      await unlinkSafe(copiedPath);
      return {
        outputPath: wavPath,
        codec,
        mime: 'audio/wav',
        ext: '.wav',
        method: 'ffmpeg -vn -c:a copy -> temp wav',
      };
    } catch (err) {
      await unlinkSafe(wavPath);
      await unlinkSafe(copiedPath);
      throw err;
    }
  }

  return {
    outputPath: copiedPath,
    codec,
    mime: usedMime,
    ext: usedExt,
    method: 'ffmpeg -vn -c:a copy',
  };
}

function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('fe80:')) return true;
    if (lower.startsWith('::ffff:')) {
      return isBlockedIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Please enter a valid http:// or https:// URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Private or local network URLs are not allowed.');
  }
  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new Error('Private or local network addresses are not allowed.');
    }
    return parsed;
  }
  const resolved = await dns.lookup(host, { all: true });
  if (resolved.length === 0) {
    throw new Error('Could not resolve host address.');
  }
  for (const entry of resolved) {
    if (isBlockedIp(entry.address)) {
      throw new Error('Private or local network addresses are not allowed.');
    }
  }
  return parsed;
}

function normalizeRemoteMediaUrl(rawUrl: string): { url: string; source: 'url' | 'gdrive' | 'youtube' } {
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'youtube.com' ||
    host === 'www.youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtu.be'
  ) {
    return { url: rawUrl, source: 'youtube' };
  }
  if (host === 'drive.google.com' || host === 'docs.google.com' || host === 'drive.usercontent.google.com') {
    const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    const idParam = parsed.searchParams.get('id');
    const fileId = fileMatch?.[1] || idParam;
    if (fileId) {
      return {
        url: `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`,
        source: 'gdrive',
      };
    }
  }
  return { url: rawUrl, source: 'url' };
}

function extractDriveConfirmUrlFromHtml(html: string, baseUrl: string): string | null {
  // Modern Drive large-file interstitial uses a GET form with hidden id/export/confirm/uuid inputs
  const formMatch = html.match(/<form[^>]*id=["']download-form["'][^>]*action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i);
  if (formMatch) {
    try {
      const target = new URL(formMatch[1].replace(/&amp;/g, '&'), baseUrl);
      const inputs = formMatch[2].matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["'][^>]*>/gi);
      for (const inp of inputs) {
        target.searchParams.set(inp[1], inp[2]);
      }
      return target.toString();
    } catch {
      return null;
    }
  }
  const hrefMatch = html.match(/href=["'](\/uc\?export=download[^"']*confirm=[^"']+)["']/i);
  if (hrefMatch) {
    try {
      return new URL(hrefMatch[1].replace(/&amp;/g, '&'), baseUrl).toString();
    } catch {
      return null;
    }
  }
  return null;
}

async function fetchExternalWithSafeRedirects(startUrl: string, maxRedirects = 6): Promise<Response> {
  let current = startUrl;
  let followedConfirm = false;
  for (let i = 0; i <= maxRedirects; i++) {
    await assertSafeExternalUrl(current);
    const res = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(45000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('Redirect response missing target URL.');
      current = new URL(location, current).toString();
      continue;
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!followedConfirm && ct.includes('text/html') && current.includes('google.com')) {
      const html = await res.text();
      const confirmUrl = extractDriveConfirmUrlFromHtml(html, current);
      if (confirmUrl) {
        followedConfirm = true;
        current = confirmUrl;
        continue;
      }
      return new Response(html, { status: res.status, statusText: res.statusText, headers: res.headers });
    }
    return res;
  }
  throw new Error('Too many redirects while fetching the media URL.');
}

async function startServer() {
  const app = express();
  const defaultJson = express.json({ limit: '1mb' });
  app.use((req, res, next) => {
    if (
      req.path === '/api/save-temp-file' ||
      req.path === '/api/subtitle-styles' ||
      req.path === '/api/video-styles' ||
      req.path === '/api/run-render-bat'
    ) {
      return next();
    }
    return defaultJson(req, res, next);
  });

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, WORK_DIR),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 8) || '.bin';
        cb(null, `${crypto.randomUUID()}${ext}`);
      },
    }),
    limits: { fileSize: MAX_UPLOAD_BYTES },
  });

  await detectFfmpegCapabilities();

  // Health/capability info for frontend
  app.get('/api/capabilities', (_req, res) => {
    res.json({
      ffmpegCopy: serverCaps.ffmpegCopy,
      ffprobe: serverCaps.ffprobe,
      libass: serverCaps.libass,
      ffmpegError: serverCaps.ffmpegError || undefined,
      youtubeCli: false,
      workDir: WORK_DIR,
      appRoot: process.cwd(),
      tempAudioDir: EXTRACTED_DIR,
      fontsDir: FONTS_DIR,
      stylesDir: STYLES_DIR,
      videoStylesDir: VIDEO_STYLES_DIR,
      styleCacheDir: path.resolve(process.cwd(), 'style_cache'),
      projectsRoot: PROJECTS_DIR,
      outputDir: OUTPUT_DIR,
    });
  });

  // ── Temp Project Folders (temp_projects/<random id>/) ──
  app.get('/api/projects', async (_req, res) => {
    try {
      const entries = await fsp.readdir(PROJECTS_DIR, { withFileTypes: true });
      const projects = [];
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        const dir = path.join(PROJECTS_DIR, ent.name);
        const files = (await fsp.readdir(dir).catch(() => [] as string[])).filter((n) => !n.startsWith('.'));
        const st = await fsp.stat(dir).catch(() => null);
        projects.push({
          id: ent.name,
          path: `temp_projects/${ent.name}`,
          createdAt: st ? st.birthtimeMs : 0,
          updatedAt: st ? st.mtimeMs : 0,
          fileCount: files.length,
        });
      }
      projects.sort((a, b) => b.createdAt - a.createdAt);
      res.json({ projects });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not list projects.' });
    }
  });

  app.post('/api/projects', async (req, res) => {
    try {
      const rawId = String(req.body?.id || '')
        .trim()
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .replace(/\.{2,}/g, '_')
        .replace(/^[._-]+|[._-]+$/g, '')
        .slice(0, 96);
      const id = rawId || `proj_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      const dir = resolveProjectDir(id);
      if (!dir) {
        res.status(400).json({ error: 'Invalid project id.' });
        return;
      }
      await fsp.mkdir(dir, { recursive: true });
      res.json({ ok: true, id: path.basename(dir), path: `temp_projects/${path.basename(dir)}`, absPath: dir });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not create project folder.' });
    }
  });

  // Auto-discover any .json file inside the active project temp folder (random choice if >1)
  app.get('/api/projects/:id/auto-json', async (req, res) => {
    try {
      const dir = resolveProjectDir(req.params.id);
      if (!dir || !fs.existsSync(dir)) {
        res.json({ found: false, count: 0 });
        return;
      }
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      const jsonNames = entries
        .filter((e) => e.isFile() && /\.json$/i.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b));
      if (jsonNames.length === 0) {
        res.json({ found: false, count: 0 });
        return;
      }
      const picked =
        jsonNames.length === 1
          ? jsonNames[0]
          : jsonNames[Math.floor(Math.random() * jsonNames.length)];
      const fullPath = path.join(dir, picked);
      const content = await fsp.readFile(fullPath, 'utf8');
      res.json({
        found: true,
        id: path.basename(dir),
        filename: picked,
        path: `temp_projects/${path.basename(dir)}/${picked}`,
        count: jsonNames.length,
        content,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not scan project folder for JSON.' });
    }
  });

  app.post('/api/projects/clear', async (_req, res) => {
    try {
      const entries = await fsp.readdir(PROJECTS_DIR, { withFileTypes: true });
      let cleared = 0;
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        await fsp.rm(path.join(PROJECTS_DIR, ent.name), { recursive: true, force: true });
        cleared++;
      }
      res.json({ ok: true, cleared });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not clear projects.' });
    }
  });

  // ── Fonts Manager (app-root ./fonts/ folder used by preview & FFmpeg fontsdir=) ──
  const buildFontsList = async () => {
    const names = await fsp.readdir(FONTS_DIR).catch(() => []);
    const customFonts: Array<{ filename: string; family: string; sizeBytes: number; url: string }> = [];
    for (const name of names) {
      const ext = path.extname(name).toLowerCase();
      if (!ALLOWED_FONT_EXTS.has(ext)) continue;
      const full = path.join(FONTS_DIR, name);
      const st = await fsp.stat(full).catch(() => null);
      if (!st || !st.isFile()) continue;
      const stem = path.basename(name, ext);
      let family = stem;
      try {
        const fh = await fsp.open(full, 'r');
        try {
          const buf = Buffer.alloc(Math.min(st.size, 262144));
          const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
          family = readFontFamilyFromBuffer(buf.subarray(0, bytesRead), stem);
        } finally {
          await fh.close();
        }
      } catch {
        // keep stem
      }
      customFonts.push({
        filename: name,
        family,
        sizeBytes: st.size,
        url: `/api/fonts/file/${encodeURIComponent(name)}`,
      });
    }
    const systemFonts = await listSystemFonts();
    return { fontsDir: FONTS_DIR, customFonts, systemFonts };
  };

  app.get('/api/fonts', async (_req, res) => {
    try {
      res.json(await buildFontsList());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list fonts.' });
    }
  });

  app.get('/api/fonts/file/:filename', (req, res) => {
    const requested = path.basename(req.params.filename || '').replace(/[^a-zA-Z0-9_.\- ]/g, '');
    if (!requested) {
      res.status(400).json({ error: 'Invalid font filename.' });
      return;
    }
    const target = path.resolve(FONTS_DIR, requested);
    if (!target.startsWith(FONTS_DIR + path.sep) || !fs.existsSync(target)) {
      res.status(404).json({ error: 'Font file not found.' });
      return;
    }
    res.sendFile(target);
  });

  app.post('/api/fonts/upload', upload.single('font'), async (req, res) => {
    const tempPath = req.file?.path;
    try {
      if (!req.file || !tempPath) {
        res.status(400).json({ error: 'No font file uploaded.' });
        return;
      }
      const ext = path.extname(req.file.originalname || '').toLowerCase();
      if (!ALLOWED_FONT_EXTS.has(ext)) {
        res.status(400).json({ error: 'Supported font formats: .ttf, .otf, .ttc, .woff, .woff2' });
        return;
      }
      const safeName = safeFontFilename(req.file.originalname);
      const target = path.resolve(FONTS_DIR, safeName);
      if (!target.startsWith(FONTS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid target font path.' });
        return;
      }
      await fsp.copyFile(tempPath, target);
      const buf = await fsp.readFile(target);
      const family = readFontFamilyFromBuffer(buf.subarray(0, 262144), path.basename(safeName, ext));
      res.json({
        ok: true,
        font: {
          filename: safeName,
          family,
          sizeBytes: buf.length,
          url: `/api/fonts/file/${encodeURIComponent(safeName)}`,
        },
        ...(await buildFontsList()),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save font.' });
    } finally {
      await unlinkSafe(tempPath);
    }
  });

  app.post('/api/fonts/from-url', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const requestedName = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Please paste a font URL or Google Drive link.' });
      return;
    }
    try {
      const parsed = await assertSafeExternalUrl(rawUrl);
      const normalized = normalizeRemoteMediaUrl(parsed.toString());
      const remoteRes = await fetchExternalWithSafeRedirects(normalized.url);
      if (!remoteRes.ok) {
        res.status(502).json({ error: `Remote server returned HTTP ${remoteRes.status}.` });
        return;
      }
      const ctype = (remoteRes.headers.get('content-type') || '').toLowerCase();
      if (ctype.includes('text/html')) {
        res.status(422).json({
          error:
            normalized.source === 'gdrive'
              ? 'This Google Drive font requires permission or returned a web page. Make it "Anyone with the link" or use Google Drive picker.'
              : 'That URL returned a web page instead of a font file (.ttf/.otf/.woff).',
        });
        return;
      }
      const arr = await remoteRes.arrayBuffer();
      const buf = Buffer.from(arr);
      if (buf.length === 0 || buf.length > 25 * 1024 * 1024) {
        res.status(400).json({ error: 'Font file is empty or exceeds 25 MB limit.' });
        return;
      }
      // Infer filename from Content-Disposition, request override, or URL path
      let fname = requestedName;
      if (!fname) {
        const cd = remoteRes.headers.get('content-disposition') || '';
        const cdMatch = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
        fname = cdMatch?.[1] ? decodeURIComponent(cdMatch[1]) : path.basename(new URL(normalized.url).pathname) || 'custom_font.ttf';
      }
      let ext = path.extname(fname).toLowerCase();
      if (!ALLOWED_FONT_EXTS.has(ext)) {
        // Sniff OTF/TTF magic header
        const sig = buf.length >= 4 ? buf.readUInt32BE(0) : 0;
        ext = sig === 0x4f54544f ? '.otf' : sig === 0x774f4646 ? '.woff' : sig === 0x774f4632 ? '.woff2' : '.ttf';
        fname = `${path.basename(fname, path.extname(fname)) || 'custom_font'}${ext}`;
      }
      const safeName = safeFontFilename(fname);
      const target = path.resolve(FONTS_DIR, safeName);
      if (!target.startsWith(FONTS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid font filename.' });
        return;
      }
      await fsp.writeFile(target, buf);
      const family = readFontFamilyFromBuffer(buf.subarray(0, 262144), path.basename(safeName, ext));
      res.json({
        ok: true,
        font: {
          filename: safeName,
          family,
          sizeBytes: buf.length,
          url: `/api/fonts/file/${encodeURIComponent(safeName)}`,
        },
        ...(await buildFontsList()),
      });
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : 'Failed to download font from URL.' });
    }
  });

  app.delete('/api/fonts/:filename', async (req, res) => {
    const requested = path.basename(req.params.filename || '').replace(/[^a-zA-Z0-9_.\- ]/g, '');
    if (!requested) {
      res.status(400).json({ error: 'Invalid font filename.' });
      return;
    }
    const target = path.resolve(FONTS_DIR, requested);
    if (!target.startsWith(FONTS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid font path.' });
      return;
    }
    await fsp.unlink(target).catch(() => undefined);
    res.json({ ok: true, ...(await buildFontsList()) });
  });

  // ── Persistent Saved Subtitle Style Templates (./styles/ folder) ──
  const STYLES_INDEX_PATH = path.join(STYLES_DIR, 'saved_styles.json');

  app.get('/api/subtitle-styles', async (_req, res) => {
    try {
      const raw = await fsp.readFile(STYLES_INDEX_PATH, 'utf8').catch(() => '[]');
      const parsed = JSON.parse(raw);
      res.json({ styles: Array.isArray(parsed) ? parsed : [] });
    } catch {
      res.json({ styles: [] });
    }
  });

  app.post('/api/subtitle-styles', express.json({ limit: '5mb' }), async (req, res) => {
    try {
      const style = req.body?.style;
      if (!style || typeof style !== 'object' || typeof style.id !== 'string' || typeof style.styleName !== 'string') {
        res.status(400).json({ error: 'Invalid subtitle style payload.' });
        return;
      }
      const raw = await fsp.readFile(STYLES_INDEX_PATH, 'utf8').catch(() => '[]');
      const list = Array.isArray(JSON.parse(raw)) ? (JSON.parse(raw) as Array<{ id: string }>) : [];
      const next = [...list.filter((s) => s.id !== style.id), style];
      await fsp.writeFile(STYLES_INDEX_PATH, JSON.stringify(next, null, 2), 'utf8');
      if (typeof style.rawAss === 'string' && style.rawAss.trim()) {
        const assFile = `${style.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.ass`;
        await fsp.writeFile(path.join(STYLES_DIR, assFile), style.rawAss, 'utf8');
      }
      res.json({ ok: true, styles: next });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not save subtitle style.' });
    }
  });

  app.delete('/api/subtitle-styles/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const raw = await fsp.readFile(STYLES_INDEX_PATH, 'utf8').catch(() => '[]');
      const list = Array.isArray(JSON.parse(raw)) ? (JSON.parse(raw) as Array<{ id: string }>) : [];
      const next = list.filter((s) => s.id !== id);
      await fsp.writeFile(STYLES_INDEX_PATH, JSON.stringify(next, null, 2), 'utf8');
      const assFile = path.join(STYLES_DIR, `${id.replace(/[^a-zA-Z0-9_-]/g, '_')}.ass`);
      if (assFile.startsWith(STYLES_DIR + path.sep)) {
        await fsp.unlink(assFile).catch(() => undefined);
      }
      res.json({ ok: true, styles: next });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not delete subtitle style.' });
    }
  });

  // ── Persistent Whole-Video Style Blueprint Library (./video_styles/) ──
  const VIDEO_STYLES_INDEX = path.join(VIDEO_STYLES_DIR, 'saved_video_styles.json');

  const readSavedVideoStyles = async (): Promise<Array<Record<string, unknown> & { id: string }>> => {
    try {
      const raw = await fsp.readFile(VIDEO_STYLES_INDEX, 'utf8').catch(() => '[]');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  app.get('/api/video-styles', async (_req, res) => {
    const styles = await readSavedVideoStyles();
    res.json({ styles, videoStylesDir: VIDEO_STYLES_DIR });
  });

  app.post('/api/video-styles', express.json({ limit: '5mb' }), async (req, res) => {
    try {
      const style = req.body?.style as (Record<string, unknown> & { id?: string }) | undefined;
      if (!style || typeof style !== 'object' || typeof style.id !== 'string' || !style.id.trim()) {
        res.status(400).json({ error: 'Invalid video style blueprint payload.' });
        return;
      }
      const safeId = style.id.replace(/[^a-zA-Z0-9_-]/g, '_');
      const entry = { ...style, id: safeId };
      const list = await readSavedVideoStyles();
      const next = [...list.filter((s) => s.id !== safeId), entry];
      await fsp.writeFile(VIDEO_STYLES_INDEX, JSON.stringify(next, null, 2), 'utf8');
      const bundleDir = path.join(VIDEO_STYLES_DIR, safeId);
      await fsp.mkdir(bundleDir, { recursive: true });
      await fsp.writeFile(path.join(bundleDir, 'style.json'), JSON.stringify(entry, null, 2), 'utf8');
      res.json({ ok: true, style: entry, styles: next });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not save video style.' });
    }
  });

  app.post('/api/video-styles/upload-zip', upload.single('bundle'), async (req, res) => {
    const zipPath = req.file?.path;
    try {
      if (!req.file || !zipPath) {
        res.status(400).json({ error: 'No .zip style bundle uploaded.' });
        return;
      }
      const zipBytes = new Uint8Array(await fsp.readFile(zipPath));
      const entries = unzipSync(zipBytes);
      const entryNames = Object.keys(entries).filter((n) => !n.endsWith('/') && !n.includes('__MACOSX/'));
      if (entryNames.length === 0) {
        res.status(400).json({ error: 'That .zip archive is empty.' });
        return;
      }

      // Find first JSON blueprint manifest (prefer style.json / blueprint.json)
      const jsonCandidates = entryNames.filter((n) => n.toLowerCase().endsWith('.json'));
      jsonCandidates.sort((a, b) => {
        const aPref = /(style|blueprint|manifest)\.json$/i.test(a) ? 0 : 1;
        const bPref = /(style|blueprint|manifest)\.json$/i.test(b) ? 0 : 1;
        return aPref - bPref;
      });
      if (jsonCandidates.length === 0) {
        res.status(400).json({ error: 'ZIP bundle must include a .json blueprint manifest (e.g. style.json).' });
        return;
      }

      const rawManifest = strFromU8(entries[jsonCandidates[0]]);
      const parsed = JSON.parse(rawManifest) as Record<string, unknown>;
      const rawName = String(parsed.blueprint_name || parsed.id || parsed.name || req.file.originalname.replace(/\.zip$/i, '')).trim();
      const safeId = `${rawName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36) || 'zip_style'}_${Date.now().toString(36).slice(-4)}`;
      const targetDir = path.resolve(VIDEO_STYLES_DIR, safeId);
      if (!targetDir.startsWith(VIDEO_STYLES_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid style archive name.' });
        return;
      }
      await fsp.mkdir(targetDir, { recursive: true });

      const extractedAssets: string[] = [];
      for (const name of entryNames) {
        const relClean = name.replace(/\\/g, '/').replace(/^\/+/, '');
        if (relClean.includes('..')) continue;
        const dest = path.resolve(targetDir, relClean);
        if (!dest.startsWith(targetDir + path.sep)) continue;
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, entries[name]);
        extractedAssets.push(relClean);
      }

      const palette = Array.isArray(parsed.motion_and_vfx_palette) ? parsed.motion_and_vfx_palette : [];
      const hasVhs = palette.some((p: unknown) => {
        const id = p && typeof p === 'object' ? String((p as Record<string, unknown>).id || '') : '';
        return id === 'film_strip_frame_mask' || id === 'red_sepia_crush_grade' || id === 'crt_scanline_overlay';
      });
      const styleObj = {
        ...parsed,
        id: safeId,
        name: String(parsed.name || rawName.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())),
        blueprint_name: String(parsed.blueprint_name || safeId),
        isBuiltIn: false,
        rendererKind: hasVhs ? 'vhs-grunge' : 'blueprint',
        sourceType: 'zip',
        zipAssets: extractedAssets,
        motion_and_vfx_palette: palette,
      };
      const list = await readSavedVideoStyles();
      const next = [...list.filter((s) => s.id !== safeId), styleObj];
      await fsp.writeFile(VIDEO_STYLES_INDEX, JSON.stringify(next, null, 2), 'utf8');
      res.json({ ok: true, style: styleObj, styles: next, extractedAssets });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not extract .zip style bundle.' });
    } finally {
      await unlinkSafe(zipPath);
    }
  });

  app.delete('/api/video-styles/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
      const list = await readSavedVideoStyles();
      const next = list.filter((s) => s.id !== id);
      await fsp.writeFile(VIDEO_STYLES_INDEX, JSON.stringify(next, null, 2), 'utf8');
      const targetDir = path.resolve(VIDEO_STYLES_DIR, id);
      if (targetDir.startsWith(VIDEO_STYLES_DIR + path.sep)) {
        await fsp.rm(targetDir, { recursive: true, force: true }).catch(() => undefined);
      }
      res.json({ ok: true, styles: next });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not delete video style.' });
    }
  });

  // ── Run Video Rendering: writes fresh render_shorts.py, creates .bat ONLY if missing, and launches it ──
  app.post('/api/run-render-bat', express.json({ limit: '5mb' }), async (req, res) => {
    try {
      const appRoot = process.cwd();
      const pyFilename = path.basename(String(req.body?.pyFilename || 'render_shorts.py')).replace(/[^a-zA-Z0-9_.-]/g, '_') || 'render_shorts.py';
      const batFilename = path.basename(String(req.body?.batFilename || 'run_shorts_render.bat')).replace(/[^a-zA-Z0-9_.-]/g, '_') || 'run_shorts_render.bat';
      const pyCode = String(req.body?.pyCode || '');
      const batCode = String(req.body?.batCode || '');

      const pyTarget = path.resolve(appRoot, pyFilename);
      const batTarget = path.resolve(appRoot, batFilename);
      if (!pyTarget.startsWith(appRoot + path.sep) || !batTarget.startsWith(appRoot + path.sep)) {
        res.status(400).json({ error: 'Invalid script target path.' });
        return;
      }

      if (pyCode.trim()) {
        await fsp.writeFile(pyTarget, pyCode, 'utf8');
      }

      let batCreated = false;
      if (!fs.existsSync(batTarget) && batCode.trim()) {
        await fsp.writeFile(batTarget, batCode, 'utf8');
        batCreated = true;
      }

      if (process.platform === 'win32') {
        const child = spawn('cmd.exe', ['/c', 'start', '""', batTarget], {
          cwd: appRoot,
          detached: true,
          stdio: 'ignore',
          shell: false,
        });
        child.unref();
        res.json({
          ok: true,
          launched: true,
          batCreated,
          batPath: batTarget,
          pyPath: pyTarget,
          message: batCreated
            ? `Created ${batFilename}, updated ${pyFilename}, and launched rendering window.`
            : `Updated ${pyFilename} and launched existing ${batFilename}.`,
        });
      } else {
        res.json({
          ok: true,
          launched: false,
          batCreated,
          batPath: batTarget,
          pyPath: pyTarget,
          message: batCreated
            ? `Saved ${batFilename} & ${pyFilename} in app root. (Auto-launch runs on Windows PC — download or run python3 ${pyFilename} locally.)`
            : `Updated ${pyFilename} (kept existing ${batFilename}). Run on Windows PC to launch automatically.`,
        });
      }
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to prepare/launch render script.' });
    }
  });

  // Save an uploaded input video or background media into ./temp_audio/ so the generated Python script finds it directly on PC
  app.post('/api/save-temp-media', upload.single('media'), async (req, res) => {
    const tempPath = req.file?.path;
    try {
      if (!req.file || !tempPath) {
        res.status(400).json({ error: 'No media file uploaded.' });
        return;
      }
      const origName = path.basename(req.file.originalname || 'media.mp4');
      const safeName = origName.replace(/[^a-zA-Z0-9_.\- ]+/g, '_').replace(/\s+/g, '_').slice(0, 96) || 'media.mp4';
      const { dir, relBase } = resolveSaveTarget(req.body?.projectId, safeName);
      const target = path.resolve(dir, safeName);
      if (!target.startsWith(dir + path.sep)) {
        res.status(400).json({ error: 'Invalid target filename.' });
        return;
      }
      await fsp.copyFile(tempPath, target);
      const stat = await fsp.stat(target);
      res.json({
        ok: true,
        filename: safeName,
        savedPath: relBase,
        absPath: target,
        sizeBytes: stat.size,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save media to temp folder.' });
    } finally {
      await unlinkSafe(tempPath);
    }
  });

  // Extract audio from uploaded video (or audio container) using FFmpeg -c:a copy
  app.post('/api/extract-audio', upload.single('media'), async (req, res) => {
    const inputPath = req.file?.path;
    let outputPath: string | null = null;
    try {
      if (!req.file || !inputPath) {
        res.status(400).json({ error: 'No media file uploaded.' });
        return;
      }

      const previewWav = req.query.previewWav === '1' || req.query.previewWav === 'true';
      const extracted = await extractAudioStreamCopy(inputPath, previewWav);
      outputPath = extracted.outputPath;
      const baseName = path.basename(req.file.originalname || 'media', path.extname(req.file.originalname || ''));

      res.setHeader('Content-Type', extracted.mime);
      res.setHeader('X-Extracted-Codec', extracted.codec);
      res.setHeader('X-Extracted-Ext', extracted.ext);
      res.setHeader('X-FFmpeg-Method', extracted.method);

      // Also save a persistent copy inside ./temp_audio/ so the user can see and reuse the extracted audio on PC
      const savedName = safeExtractedFilename(req.file.originalname || 'video', extracted.ext);
      const savedPath = path.join(EXTRACTED_DIR, savedName);
      if (savedPath.startsWith(EXTRACTED_DIR + path.sep)) {
        try {
          await fsp.copyFile(extracted.outputPath, savedPath);
          const cmdPreview = `ffmpeg -y -i "${req.file.originalname || 'input.mp4'}" -vn -map 0:a:0 -c:a copy "${path.join('temp_audio', savedName)}"`;
          console.log(`[ASS EQ Studio] ${cmdPreview}`);
          res.setHeader('X-Saved-Audio-Name', savedName);
          res.setHeader('X-Saved-Audio-Path', path.join('temp_audio', savedName));
          res.setHeader('X-FFmpeg-Command', cmdPreview);
        } catch (copyErr) {
          console.warn('[ASS EQ Studio] Could not persist copy in temp_audio:', copyErr);
        }
      }

      res.setHeader('Content-Disposition', `inline; filename="${baseName.replace(/[^a-zA-Z0-9_-]+/g, '_')}${extracted.ext}"`);

      await new Promise<void>((resolve, reject) => {
        const stream = fs.createReadStream(extracted.outputPath);
        stream.on('error', reject);
        res.on('finish', resolve);
        res.on('close', resolve);
        stream.pipe(res);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'FFmpeg audio extraction failed.';
      console.error('[ASS EQ Studio] Audio extraction error:', msg);
      if (!res.headersSent) {
        res.status(422).json({ error: msg });
      }
    } finally {
      await unlinkSafe(inputPath);
      await unlinkSafe(outputPath);
    }
  });

  // Download a previously extracted audio file saved inside ./temp_audio/
  app.get('/api/temp-audio/:filename', async (req, res) => {
    const requested = path.basename(req.params.filename || '').replace(/[^a-zA-Z0-9_.-]/g, '');
    if (!requested) {
      res.status(400).json({ error: 'Invalid filename.' });
      return;
    }
    const target = path.resolve(EXTRACTED_DIR, requested);
    if (!target.startsWith(EXTRACTED_DIR + path.sep) || !fs.existsSync(target)) {
      res.status(404).json({ error: 'Extracted audio file not found.' });
      return;
    }
    res.download(target, requested);
  });

  const STYLE_CACHE_DIR = path.resolve(process.cwd(), 'style_cache');
  fs.mkdirSync(STYLE_CACHE_DIR, { recursive: true });

  // Save generated .ass or overlay PNG files straight into ./temp_audio/ so Windows Python finds them immediately
  app.post('/api/save-temp-file', express.json({ limit: '30mb' }), async (req, res) => {
    try {
      const rawName = String(req.body?.filename || '').trim();
      const safeName = path.basename(rawName).replace(/[^a-zA-Z0-9_.-]/g, '_');
      if (!safeName || safeName === '.' || safeName === '..') {
        res.status(400).json({ error: 'Invalid filename.' });
        return;
      }
      const { dir, relBase } = resolveSaveTarget(req.body?.projectId, safeName);
      const target = path.resolve(dir, safeName);
      if (!target.startsWith(dir + path.sep)) {
        res.status(400).json({ error: 'Invalid target path.' });
        return;
      }

      const encoding = String(req.body?.encoding || 'utf8');
      if (encoding === 'base64') {
        const b64 = String(req.body?.content || '').replace(/^data:[^;]+;base64,/, '');
        const buf = Buffer.from(b64, 'base64');
        await fsp.writeFile(target, buf);
        res.json({ ok: true, filename: safeName, savedPath: relBase, sizeBytes: buf.length });
      } else {
        const text = String(req.body?.content ?? '');
        await fsp.writeFile(target, text, 'utf8');
        res.json({ ok: true, filename: safeName, savedPath: relBase, sizeBytes: Buffer.byteLength(text, 'utf8') });
      }
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not save temp file.' });
    }
  });

  // List files currently saved in ./temp_audio/ and cached style clips in ./style_cache/
  app.get('/api/temp-files', async (_req, res) => {
    const readDirSafe = async (dir: string) => {
      try {
        const names = await fsp.readdir(dir);
        const items = await Promise.all(
          names.map(async (name) => {
            const st = await fsp.stat(path.join(dir, name)).catch(() => null);
            return st && st.isFile() ? { name, sizeBytes: st.size, mtimeMs: st.mtimeMs } : null;
          }),
        );
        return items.filter(Boolean);
      } catch {
        return [];
      }
    };
    const [tempAudio, styleCache] = await Promise.all([readDirSafe(EXTRACTED_DIR), readDirSafe(STYLE_CACHE_DIR)]);
    res.json({ tempAudio, styleCache });
  });

  // Check GitHub repo (https://github.com/toegewijd0/ASS---Template) for latest release or commit
  app.get('/api/check-update', async (_req, res) => {
    const repo = 'toegewijd0/ASS---Template';
    const headers = { 'User-Agent': 'ASS-EQ-Studio-Updater', Accept: 'application/vnd.github+json' };
    try {
      const relResp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (relResp.ok) {
        const rel = (await relResp.json()) as {
          tag_name?: string;
          name?: string;
          html_url?: string;
          published_at?: string;
          body?: string;
        };
        res.json({
          ok: true,
          source: 'release',
          latestVersion: rel.tag_name || rel.name || 'latest',
          url: rel.html_url || `https://github.com/${repo}/releases`,
          publishedAt: rel.published_at || null,
          notes: (rel.body || '').slice(0, 600),
        });
        return;
      }

      const commitResp = await fetch(`https://api.github.com/repos/${repo}/commits?per_page=1`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (!commitResp.ok) {
        throw new Error(`GitHub returned HTTP ${commitResp.status}`);
      }
      const commits = (await commitResp.json()) as Array<{
        sha?: string;
        html_url?: string;
        commit?: { message?: string; committer?: { date?: string } };
      }>;
      const latest = commits[0];
      res.json({
        ok: true,
        source: 'commit',
        latestVersion: latest?.sha ? latest.sha.slice(0, 7) : 'main',
        url: latest?.html_url || `https://github.com/${repo}`,
        publishedAt: latest?.commit?.committer?.date || null,
        notes: (latest?.commit?.message || '').split(/\r?\n/)[0].slice(0, 240),
      });
    } catch (err) {
      res.json({
        ok: false,
        error: err instanceof Error ? err.message : 'Could not reach GitHub right now.',
        url: `https://github.com/${repo}`,
      });
    }
  });

  // Grab a single JPEG preview frame from any uploaded video (fallback when browser <video> can't decode MKV/HEVC/AVI)
  app.post('/api/preview-frame', upload.single('media'), async (req, res) => {
    const inputPath = req.file?.path;
    let outJpg: string | null = null;
    try {
      if (!req.file || !inputPath) {
        res.status(400).json({ error: 'No media file uploaded.' });
        return;
      }
      const rawTime = Number(req.body?.timeSec ?? req.query.time ?? 0);
      const timeSec = Number.isFinite(rawTime) && rawTime >= 0 ? Math.min(36000, rawTime) : 0;

      // Probe video width, height, duration
      let vidW = 0;
      let vidH = 0;
      let dur = 0;
      try {
        const probe = await runCommand(
          'ffprobe',
          [
            '-v', 'error',
            '-select_streams', 'v:0',
            '-show_entries', 'stream=width,height:format=duration',
            '-of', 'json',
            inputPath,
          ],
          15000,
        );
        if (probe.stdout.trim()) {
          const parsed = JSON.parse(probe.stdout) as {
            streams?: Array<{ width?: number; height?: number }>;
            format?: { duration?: string };
          };
          vidW = parsed.streams?.[0]?.width ?? 0;
          vidH = parsed.streams?.[0]?.height ?? 0;
          dur = Number(parsed.format?.duration ?? 0) || 0;
        }
      } catch {
        // Continue with frame extraction even if ffprobe fails
      }

      const seekAt = dur > 0 ? Math.min(Math.max(0, timeSec), Math.max(0, dur - 0.1)) : timeSec;
      outJpg = safeTempPath('.jpg');
      const result = await runCommand(
        'ffmpeg',
        [
          '-y',
          '-ss', seekAt.toFixed(2),
          '-i', inputPath,
          '-frames:v', '1',
          '-q:v', '3',
          outJpg,
        ],
        30000,
      );
      if (result.code !== 0) {
        const detail = result.stderr.trim().split(/\r?\n/).slice(-1)[0] || '';
        throw new Error(`FFmpeg could not extract a preview frame. ${detail.slice(0, 140)}`);
      }

      res.setHeader('Content-Type', 'image/jpeg');
      if (vidW > 0) res.setHeader('X-Video-Width', String(vidW));
      if (vidH > 0) res.setHeader('X-Video-Height', String(vidH));
      if (dur > 0) res.setHeader('X-Video-Duration', dur.toFixed(2));
      await new Promise<void>((resolve, reject) => {
        const stream = fs.createReadStream(outJpg!);
        stream.on('error', reject);
        res.on('finish', resolve);
        res.on('close', resolve);
        stream.pipe(res);
      });
    } catch (err) {
      if (!res.headersSent) {
        res.status(422).json({
          error: err instanceof Error ? err.message : 'Preview frame extraction failed.',
        });
      }
    } finally {
      await unlinkSafe(inputPath);
      await unlinkSafe(outJpg);
    }
  });

  // Real local FFmpeg MP4 compositor for the Phase 2 Shorts Glass Card Template
  const renderUpload = upload.fields([
    { name: 'overlay', maxCount: 1 },
    { name: 'bg', maxCount: 1 },
    { name: 'main', maxCount: 1 },
  ]);

  app.post('/api/render-shorts', renderUpload, async (req, res) => {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const overlayFile = files?.overlay?.[0];
    const bgFile = files?.bg?.[0];
    const mainFile = files?.main?.[0];
    let assPath: string | null = null;
    let outMp4: string | null = null;

    try {
      if (!serverCaps.ffmpegCopy) {
        res.status(503).json({
          error: serverCaps.ffmpegError || 'FFmpeg is not installed on this machine.',
        });
        return;
      }
      if (!overlayFile?.path) {
        res.status(400).json({ error: 'Missing transparent overlay PNG.' });
        return;
      }

      const rawMeta = typeof req.body?.meta === 'string' ? JSON.parse(req.body.meta) : {};
      const width = Math.max(360, Math.min(2160, Math.round(Number(rawMeta.width) || 1080)));
      const height = Math.max(640, Math.min(3840, Math.round(Number(rawMeta.height) || 1920)));
      const fps = Math.max(12, Math.min(60, Math.round(Number(rawMeta.fps) || 30)));
      const durationSec = Math.max(0.5, Math.min(90, Number(rawMeta.durationSec) || 8));

      const bgFit = rawMeta.bgFit === 'contain' ? 'contain' : 'cover';
      const bgBlur = Math.max(0, Math.min(40, Number(rawMeta.bgBlur) || 0));
      const bgDim = Math.max(0, Math.min(0.85, Number(rawMeta.bgDim) || 0));
      const bgIsVideo = Boolean(rawMeta.bgIsVideo);

      const cardX = Math.max(0, Math.round(Number(rawMeta.card?.x) || 58));
      const cardY = Math.max(0, Math.round(Number(rawMeta.card?.y) || 552));
      const cardW = Math.max(120, Math.round(Number(rawMeta.card?.w) || 964));
      const cardH = Math.max(120, Math.round(Number(rawMeta.card?.h) || 540));
      const cardBlur = Math.max(0, Math.min(45, Number(rawMeta.cardBlur) || 0));

      const vidX = Math.max(0, Math.round(Number(rawMeta.video?.x) || 102));
      const vidY = Math.max(0, Math.round(Number(rawMeta.video?.y) || 596));
      const vidW = Math.max(64, Math.round(Number(rawMeta.video?.w) || 420));
      const vidH = Math.max(64, Math.round(Number(rawMeta.video?.h) || 452));
      const videoFit = rawMeta.videoFit === 'contain' ? 'contain' : 'cover';
      const mainIsVideo = Boolean(rawMeta.mainIsVideo);
      const videoFrameMode = rawMeta.videoFrameMode === 'auto-face' ? 'auto-face' : 'manual';
      const zoom = Math.max(1, Math.min(5, Number(rawMeta.videoZoom) || 1));
      const oxNorm = (Math.max(-100, Math.min(100, Number(rawMeta.videoOffsetX) || 0)) + 100) / 200;
      const oyNorm = (Math.max(-100, Math.min(100, Number(rawMeta.videoOffsetY) || 0)) + 100) / 200;
      const headroom = Math.max(0.15, Math.min(0.6, Number(rawMeta.faceHeadroomBias) || 0.38));
      const faceTargets: Array<{ startTime: number; endTime: number; cx: number; cy: number }> =
        Array.isArray(rawMeta.faceTargets) ? rawMeta.faceTargets : [];

      const assText = typeof req.body?.assText === 'string' ? req.body.assText : '';
      const useAss = Boolean(assText.trim() && rawMeta.includeAss !== false && serverCaps.libass);
      if (useAss) {
        assPath = safeTempPath('.ass');
        await fsp.writeFile(assPath, assText, 'utf8');
      }

      const ffArgs: string[] = ['-y'];
      let nextInput = 0;

      // Input 0: background (uploaded or generated moody gradient matching studio)
      const bgIdx = nextInput++;
      if (bgFile?.path) {
        if (bgIsVideo) {
          ffArgs.push('-stream_loop', '-1', '-i', bgFile.path);
        } else {
          ffArgs.push('-loop', '1', '-t', durationSec.toFixed(2), '-i', bgFile.path);
        }
      } else {
        ffArgs.push(
          '-f', 'lavfi',
          '-t', durationSec.toFixed(2),
          '-i', `color=c=#16191D:s=${width}x${height}:r=${fps}`,
        );
      }

      // Input 1: overlay transparent PNG
      const ovIdx = nextInput++;
      ffArgs.push('-loop', '1', '-t', durationSec.toFixed(2), '-i', overlayFile.path);

      // Optional Input 2: main foreground video/image
      let mainIdx: number | null = null;
      if (mainFile?.path) {
        mainIdx = nextInput++;
        if (mainIsVideo) {
          ffArgs.push('-i', mainFile.path);
        } else {
          ffArgs.push('-loop', '1', '-t', durationSec.toFixed(2), '-i', mainFile.path);
        }
      }

      const filters: string[] = [];

      // Background chain
      const bgScale =
        bgFile?.path && bgFit === 'contain'
          ? `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`
          : `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`;
      const bgExtras: string[] = [];
      if (bgFile?.path && bgBlur > 0) {
        bgExtras.push(`gblur=sigma=${Math.max(1, Math.round(bgBlur * 0.7))}`);
      }
      if (bgDim > 0) {
        bgExtras.push(`drawbox=x=0:y=0:w=iw:h=ih:color=black@${bgDim.toFixed(2)}:t=fill`);
      }
      filters.push(
        `[${bgIdx}:v]${bgScale},fps=${fps},setsar=1${bgExtras.length ? ',' + bgExtras.join(',') : ''},format=rgba[bgraw]`,
      );

      // Frosted blur behind card box
      if (cardBlur > 0 && bgFile?.path) {
        const cw = Math.min(cardW, width - cardX);
        const ch = Math.min(cardH, height - cardY);
        const sigma = Math.max(1, Math.round(cardBlur * 0.65));
        filters.push(
          `[bgraw]split=2[bgbase][bgforblur]`,
          `[bgforblur]crop=${cw}:${ch}:${cardX}:${cardY},gblur=sigma=${sigma}[bgblur]`,
          `[bgbase][bgblur]overlay=${cardX}:${cardY}:shortest=1[stage0]`,
        );
      } else {
        filters.push(`[bgraw]copy[stage0]`);
      }

      // Main video chain (if uploaded)
      if (mainIdx !== null) {
        const ratio = vidW / Math.max(1, vidH);
        const activeTargets = faceTargets
          .filter((t) => Number.isFinite(t.startTime) && Number.isFinite(t.endTime) && t.startTime < durationSec && t.endTime > t.startTime + 0.02)
          .slice(0, 20);

        if (videoFit === 'contain') {
          filters.push(
            `[${mainIdx}:v]scale=${vidW}:${vidH}:force_original_aspect_ratio=decrease,pad=${vidW}:${vidH}:(ow-iw)/2:(oh-ih)/2:black,fps=${fps},setsar=1[mainclip]`,
          );
        } else if (videoFrameMode === 'auto-face' && activeTargets.length > 0 && mainIsVideo) {
          const labels: string[] = [];
          activeTargets.forEach((t, i) => {
            const st = Math.max(0, t.startTime).toFixed(2);
            const en = Math.min(durationSec, t.endTime).toFixed(2);
            const cx = Math.max(0, Math.min(1, Number(t.cx) || 0.5));
            const cy = Math.max(0, Math.min(1, Number(t.cy) || 0.4));
            const lbl = `fseg${i}`;
            labels.push(`[${lbl}]`);
            const cwExpr = `min(iw\\,ih*${ratio.toFixed(4)}/${zoom.toFixed(2)})`;
            const chExpr = `min(ih\\,iw/${ratio.toFixed(4)}/${zoom.toFixed(2)})`;
            const xExpr = `max(0\\,min(iw-ow\\,iw*${cx.toFixed(4)}-ow/2))`;
            const yExpr = `max(0\\,min(ih-oh\\,ih*${cy.toFixed(4)}-oh*${headroom.toFixed(2)}))`;
            filters.push(
              `[${mainIdx}:v]trim=start=${st}:end=${en},setpts=PTS-STARTPTS,crop=w='${cwExpr}':h='${chExpr}':x='${xExpr}':y='${yExpr}',scale=${vidW}:${vidH},fps=${fps},setsar=1[${lbl}]`,
            );
          });
          filters.push(`${labels.join('')}concat=n=${labels.length}:v=1:a=0[mainclip]`);
        } else {
          const cwExpr = `if(gt(iw/ih\\,${ratio.toFixed(4)})\\,ih*${ratio.toFixed(4)}/${zoom.toFixed(2)}\\,iw/${zoom.toFixed(2)})`;
          const chExpr = `if(gt(iw/ih\\,${ratio.toFixed(4)})\\,ih/${zoom.toFixed(2)}\\,iw/${ratio.toFixed(4)}/${zoom.toFixed(2)})`;
          filters.push(
            `[${mainIdx}:v]crop=w='${cwExpr}':h='${chExpr}':x='(iw-ow)*${oxNorm.toFixed(3)}':y='(ih-oh)*${oyNorm.toFixed(3)}',scale=${vidW}:${vidH},fps=${fps},setsar=1[mainclip]`,
          );
        }
        filters.push(`[stage0][mainclip]overlay=${vidX}:${vidY}:shortest=1[stage1]`);
      } else {
        filters.push(`[stage0]copy[stage1]`);
      }

      const assEscaped = assPath ? assPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'") : '';
      const fontsEscaped = FONTS_DIR.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
      filters.push(
        `[stage1][${ovIdx}:v]overlay=0:0:shortest=1${useAss ? `,ass='${assEscaped}':fontsdir='${fontsEscaped}'` : ''},format=yuv420p[vout]`,
      );

      outMp4 = safeTempPath('.mp4');
      ffArgs.push(
        '-filter_complex', filters.join(';'),
        '-map', '[vout]',
      );
      if (mainIdx !== null && mainIsVideo) {
        ffArgs.push('-map', `${mainIdx}:a?`);
      } else if (bgFile?.path && bgIsVideo) {
        ffArgs.push('-map', `${bgIdx}:a?`);
      }
      ffArgs.push(
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '20',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-t', durationSec.toFixed(2),
        '-movflags', '+faststart',
        outMp4,
      );

      const renderRes = await runCommand('ffmpeg', ffArgs, 180000);
      if (renderRes.code !== 0) {
        const tail = renderRes.stderr.trim().split(/\r?\n/).slice(-3).join(' | ');
        throw new Error(`FFmpeg render failed: ${tail.slice(0, 260)}`);
      }

      const stat = await fsp.stat(outMp4);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('X-Ass-Applied', useAss ? '1' : '0');
      res.setHeader('Content-Disposition', 'attachment; filename="shorts_rendered.mp4"');

      await new Promise<void>((resolve, reject) => {
        const stream = fs.createReadStream(outMp4!);
        stream.on('error', reject);
        res.on('finish', resolve);
        res.on('close', resolve);
        stream.pipe(res);
      });
    } catch (err) {
      if (!res.headersSent) {
        res.status(422).json({
          error: err instanceof Error ? err.message : 'MP4 rendering failed.',
        });
      }
    } finally {
      await unlinkSafe(overlayFile?.path);
      await unlinkSafe(bgFile?.path);
      await unlinkSafe(mainFile?.path);
      await unlinkSafe(assPath);
      await unlinkSafe(outMp4);
    }
  });

  // Fetch audio/video from a direct URL or public Google Drive link, extracting audio with -c:a copy when video
  app.post('/api/fetch-url', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Please paste a media URL.' });
      return;
    }

    let parsedInput: URL;
    try {
      parsedInput = await assertSafeExternalUrl(rawUrl);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid URL.' });
      return;
    }

    const normalized = normalizeRemoteMediaUrl(parsedInput.toString());
    if (normalized.source === 'youtube') {
      res.status(422).json({
        error:
          'YouTube links cannot be downloaded in this hosted workspace because yt-dlp is not installed here. Download this app locally to use yt-dlp -x --audio-format mp3, or upload the video file directly so FFmpeg extracts the audio with -c:a copy.',
        isYouTube: true,
      });
      return;
    }

    let tempDownloadPath: string | null = null;
    let extractedPath: string | null = null;

    try {
      const remoteRes = await fetchExternalWithSafeRedirects(normalized.url);
      if (!remoteRes.ok) {
        res.status(502).json({ error: `Remote server returned HTTP ${remoteRes.status}.` });
        return;
      }

      const contentType = (remoteRes.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        res.status(422).json({
          error:
            normalized.source === 'gdrive'
              ? 'Google Drive returned a web page instead of the video. Make sure sharing is set to "Anyone with the link" (Viewer). For files over 100 MB, download and upload directly.'
              : 'That URL returned a web page instead of a direct audio/video file.',
        });
        return;
      }

      const contentLength = Number(remoteRes.headers.get('content-length') || '0');
      if (contentLength > MAX_REMOTE_BYTES) {
        res.status(413).json({ error: 'Remote file exceeds the 100 MB limit.' });
        return;
      }

      if (!remoteRes.body) {
        res.status(502).json({ error: 'Empty response from remote URL.' });
        return;
      }

      const inferredExt = path.extname(new URL(normalized.url).pathname) || '.media';
      tempDownloadPath = safeTempPath(inferredExt);
      const writeStream = fs.createWriteStream(tempDownloadPath);
      let bytesRead = 0;

      const reader = remoteRes.body.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          bytesRead += value.byteLength;
          if (bytesRead > MAX_REMOTE_BYTES) {
            reader.cancel().catch(() => undefined);
            writeStream.destroy();
            res.status(413).json({ error: 'Remote file exceeds the 100 MB limit.' });
            return;
          }
          writeStream.write(value);
        }
      }
      await new Promise<void>((resolve, reject) => {
        writeStream.end(() => resolve());
        writeStream.on('error', reject);
      });

      // Run FFmpeg -vn -c:a copy so both videos and audio files return clean audio streams
      const extracted = await extractAudioStreamCopy(tempDownloadPath);
      extractedPath = extracted.outputPath;

      res.setHeader('Content-Type', extracted.mime);
      res.setHeader('X-Extracted-Codec', extracted.codec);
      res.setHeader('X-Extracted-Ext', extracted.ext);
      res.setHeader('X-FFmpeg-Method', 'ffmpeg -vn -c:a copy');

      await new Promise<void>((resolve, reject) => {
        const stream = fs.createReadStream(extracted.outputPath);
        stream.on('error', reject);
        res.on('finish', resolve);
        res.on('close', resolve);
        stream.pipe(res);
      });
    } catch (err) {
      if (!res.headersSent) {
        res.status(422).json({
          error: err instanceof Error ? err.message : 'Failed to fetch or extract audio from URL.',
        });
      }
    } finally {
      await unlinkSafe(tempDownloadPath);
      await unlinkSafe(extractedPath);
    }
  });

  // Fetch full video or image file from a direct URL or public Google Drive link into temp_audio/
  app.post('/api/fetch-media-url', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const slot = req.body?.slot === 'bg' ? 'bg' : 'main';
    if (!rawUrl) {
      res.status(400).json({ error: 'Please paste a video or image URL (or Google Drive share link).' });
      return;
    }

    let parsedInput: URL;
    try {
      parsedInput = await assertSafeExternalUrl(rawUrl);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid URL.' });
      return;
    }

    const normalized = normalizeRemoteMediaUrl(parsedInput.toString());
    if (normalized.source === 'youtube') {
      res.status(422).json({
        error:
          'YouTube links cannot be downloaded in this hosted workspace because yt-dlp is not installed here. Use a direct video/image URL, a public Google Drive link, or upload the file directly.',
        isYouTube: true,
      });
      return;
    }

    const detectMediaTypeFromHeaderBytes = (buf: Buffer): { ext: string; mime: string } | null => {
      if (buf.length < 12) return null;
      // PNG
      if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        return { ext: '.png', mime: 'image/png' };
      }
      // JPEG
      if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        return { ext: '.jpg', mime: 'image/jpeg' };
      }
      // GIF
      if (buf.subarray(0, 3).toString('ascii') === 'GIF') {
        return { ext: '.gif', mime: 'image/gif' };
      }
      // WebP
      if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
        return { ext: '.webp', mime: 'image/webp' };
      }
      // MP4 / MOV / M4V (ftyp box)
      if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
        const brand = buf.subarray(8, 12).toString('ascii');
        if (brand.startsWith('qt')) return { ext: '.mov', mime: 'video/quicktime' };
        return { ext: '.mp4', mime: 'video/mp4' };
      }
      // Matroska / WebM
      if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
        const ascii = buf.toString('ascii');
        if (ascii.includes('webm')) return { ext: '.webm', mime: 'video/webm' };
        return { ext: '.mkv', mime: 'video/x-matroska' };
      }
      // AVI
      if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'AVI ') {
        return { ext: '.avi', mime: 'video/x-msvideo' };
      }
      return null;
    };

    const mimeByExt: Record<string, string> = {
      '.mp4': 'video/mp4',
      '.m4v': 'video/mp4',
      '.mov': 'video/quicktime',
      '.webm': 'video/webm',
      '.mkv': 'video/x-matroska',
      '.avi': 'video/x-msvideo',
      '.flv': 'video/x-flv',
      '.wmv': 'video/x-ms-wmv',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.bmp': 'image/bmp',
    };

    const extractFilenameFromDisposition = (disp: string): string | null => {
      if (!disp) return null;
      const utf8Match = disp.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
      if (utf8Match?.[1]) {
        try {
          return decodeURIComponent(utf8Match[1].trim());
        } catch {
          return utf8Match[1].trim();
        }
      }
      const basicMatch = disp.match(/filename\s*=\s*"?([^";\r\n]+)"?/i);
      return basicMatch?.[1]?.trim() || null;
    };

    let tempDownloadPath: string | null = null;
    try {
      const remoteRes = await fetchExternalWithSafeRedirects(normalized.url);
      if (!remoteRes.ok) {
        res.status(502).json({ error: `Remote server returned HTTP ${remoteRes.status}.` });
        return;
      }

      const rawCt = (remoteRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (rawCt.includes('text/html')) {
        res.status(422).json({
          error:
            normalized.source === 'gdrive'
              ? 'Google Drive returned a web page instead of the file. Make sure sharing is set to "Anyone with the link" (Viewer).'
              : 'That URL returned a web page instead of a direct video or image file.',
        });
        return;
      }

      const contentLength = Number(remoteRes.headers.get('content-length') || '0');
      if (contentLength > MAX_REMOTE_BYTES) {
        res.status(413).json({ error: 'Remote file exceeds the 100 MB limit.' });
        return;
      }
      if (!remoteRes.body) {
        res.status(502).json({ error: 'Empty response from remote URL.' });
        return;
      }

      tempDownloadPath = safeTempPath('.download');
      const writeStream = fs.createWriteStream(tempDownloadPath);
      let bytesRead = 0;
      let headerProbe = Buffer.alloc(0);

      const reader = remoteRes.body.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          bytesRead += value.byteLength;
          if (bytesRead > MAX_REMOTE_BYTES) {
            reader.cancel().catch(() => undefined);
            writeStream.destroy();
            res.status(413).json({ error: 'Remote file exceeds the 100 MB limit.' });
            return;
          }
          if (headerProbe.length < 64) {
            headerProbe = Buffer.concat([headerProbe, Buffer.from(value.subarray(0, 64 - headerProbe.length))]);
          }
          writeStream.write(value);
        }
      }
      await new Promise<void>((resolve, reject) => {
        writeStream.end(() => resolve());
        writeStream.on('error', reject);
      });

      if (bytesRead === 0) {
        res.status(422).json({ error: 'Downloaded file was empty.' });
        return;
      }

      // Guard against HTML error pages served with wrong content-type
      const probeText = headerProbe.toString('utf8').trimStart().toLowerCase();
      if (probeText.startsWith('<!doctype html') || probeText.startsWith('<html')) {
        res.status(422).json({
          error:
            normalized.source === 'gdrive'
              ? 'Google Drive returned a sign-in or warning page. Confirm the file is shared as "Anyone with the link" (Viewer).'
              : 'That URL returned an HTML page instead of a video or image.',
        });
        return;
      }

      const dispName = extractFilenameFromDisposition(remoteRes.headers.get('content-disposition') || '');
      const urlBaseName = (() => {
        try {
          const p = new URL(parsedInput.toString()).pathname;
          const b = path.basename(p);
          return b && b !== '/' && b !== 'download' && b !== 'uc' ? decodeURIComponent(b) : '';
        } catch {
          return '';
        }
      })();
      const magic = detectMediaTypeFromHeaderBytes(headerProbe);

      const candidateName = dispName || urlBaseName || `${slot}_remote_media${magic?.ext || '.mp4'}`;
      let safeName = path
        .basename(candidateName)
        .replace(/[^a-zA-Z0-9_.\- ]+/g, '_')
        .replace(/\s+/g, '_')
        .slice(0, 96);
      if (!safeName || safeName === '.' || safeName === '..') {
        safeName = `${slot}_remote_media${magic?.ext || '.mp4'}`;
      }

      let ext = path.extname(safeName).toLowerCase();
      if (!mimeByExt[ext] && magic?.ext) {
        safeName = `${safeName.replace(/\.+$/, '')}${magic.ext}`.slice(0, 96);
        ext = magic.ext;
      }

      let resolvedMime = rawCt && (rawCt.startsWith('video/') || rawCt.startsWith('image/')) ? rawCt : '';
      if (!resolvedMime) resolvedMime = magic?.mime || mimeByExt[ext] || '';
      if (!resolvedMime || (!resolvedMime.startsWith('video/') && !resolvedMime.startsWith('image/'))) {
        res.status(422).json({
          error: `Unsupported remote file type (${rawCt || 'unknown'}). Provide a direct video (MP4/MOV/WebM/MKV) or image (PNG/JPG/WebP/GIF) URL.`,
        });
        return;
      }

      const targetPath = path.resolve(EXTRACTED_DIR, safeName);
      if (!targetPath.startsWith(EXTRACTED_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid target filename.' });
        return;
      }
      await fsp.copyFile(tempDownloadPath, targetPath);

      res.setHeader('Content-Type', resolvedMime);
      res.setHeader('X-Saved-Media-Path', `temp_audio/${safeName}`);
      res.setHeader('X-Media-Filename', safeName);
      res.setHeader('X-Media-Mime', resolvedMime);
      res.setHeader('Content-Length', String(bytesRead));
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-Saved-Media-Path, X-Media-Filename, X-Media-Mime',
      );

      await new Promise<void>((resolve, reject) => {
        const stream = fs.createReadStream(targetPath);
        stream.on('error', reject);
        res.on('finish', resolve);
        res.on('close', resolve);
        stream.pipe(res);
      });
    } catch (err) {
      if (!res.headersSent) {
        res.status(422).json({
          error: err instanceof Error ? err.message : 'Failed to fetch media from URL.',
        });
      }
    } finally {
      await unlinkSafe(tempDownloadPath);
    }
  });

  // Generate timestamped SRT subtitles from audio or video using server-side Gemini Interactions API
  app.post('/api/generate-srt-gemini', upload.single('media'), async (req, res) => {
    const uploadedPath = req.file?.path;
    let compressedMp3Path: string | null = null;
    try {
      if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server. Set it in Settings > Secrets and retry.',
        });
        return;
      }

      let sourcePath: string | null = uploadedPath || null;
      let sourceLabel = req.file?.originalname || '';
      const rawSavedPath = typeof req.body?.savedPath === 'string' ? req.body.savedPath.trim() : '';

      if (!sourcePath && rawSavedPath) {
        const cleanName = path.basename(rawSavedPath);
        const resolved = path.resolve(EXTRACTED_DIR, cleanName);
        if (!resolved.startsWith(EXTRACTED_DIR + path.sep) || !fs.existsSync(resolved)) {
          res.status(404).json({ error: 'Selected media file was not found in temp_audio/.' });
          return;
        }
        sourcePath = resolved;
        sourceLabel = cleanName;
      }

      if (!sourcePath) {
        res.status(400).json({ error: 'No audio or video file provided. Load a main video or choose a media file first.' });
        return;
      }

      const rawLang = typeof req.body?.language === 'string' ? req.body.language.trim() : '';
      const safeLang = rawLang.replace(/[^a-zA-Z0-9\s\-()]/g, '').slice(0, 40);

      // Probe source duration for timestamp clamping
      let durationSec: number | undefined;
      try {
        const probe = await runCommand(
          'ffprobe',
          ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', sourcePath],
          15000,
        );
        const parsedDur = Number.parseFloat(probe.stdout.trim());
        if (probe.code === 0 && Number.isFinite(parsedDur) && parsedDur > 0) {
          durationSec = parsedDur;
        }
      } catch {
        // Duration clamping is optional
      }

      // Extract & compress audio track into compact 16 kHz mono 48 kbps MP3
      compressedMp3Path = safeTempPath('.mp3');
      const conv = await runCommand(
        'ffmpeg',
        ['-y', '-i', sourcePath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', '-f', 'mp3', compressedMp3Path],
        90000,
      );
      if (conv.code !== 0 || !fs.existsSync(compressedMp3Path)) {
        res.status(422).json({
          error: 'Could not extract an audio track from the selected media. Make sure the file contains audio.',
        });
        return;
      }

      const mp3Stat = await fsp.stat(compressedMp3Path);
      if (mp3Stat.size === 0) {
        res.status(422).json({ error: 'Extracted audio stream is empty.' });
        return;
      }
      const MAX_GEMINI_MP3_BYTES = 18 * 1024 * 1024; // ~50 minutes of 48 kbps mono speech
      if (mp3Stat.size > MAX_GEMINI_MP3_BYTES) {
        res.status(413).json({
          error: 'Audio exceeds the 18 MB limit for single-shot Gemini transcription. Trim the clip shorter and try again.',
        });
        return;
      }

      const audioBase64 = (await fsp.readFile(compressedMp3Path)).toString('base64');
      const durationNote = durationSec ? ` Total audio duration is ${durationSec.toFixed(2)} seconds.` : '';
      const langNote =
        safeLang && safeLang.toLowerCase() !== 'auto'
          ? ` Expected primary spoken language: ${safeLang}. Keep transcript in that language.`
          : ' Transcribe verbatim in the original spoken language(s).';

      const promptText =
        `Transcribe all spoken dialogue in this audio into subtitle segments with accurate start_sec and end_sec timestamps in seconds.` +
        `${durationNote}${langNote} ` +
        `Break lines into short readable subtitle cues (roughly 2 to 6 seconds each, natural phrase breaks). ` +
        `Skip pure silence or instrumental music with no speech. If there is no speech at all, return [].`;

      const interaction = await geminiAi.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are a precise audio subtitle transcriber. Return ONLY a JSON array of subtitle segments with accurate monotonic numeric timestamps start_sec and end_sec (in seconds) and verbatim text. Never hallucinate words during silence.',
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: 'audio/mp3',
          },
          {
            type: 'text',
            text: promptText,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                start_sec: { type: 'number', description: 'Cue start time in seconds from beginning of audio.' },
                end_sec: { type: 'number', description: 'Cue end time in seconds from beginning of audio.' },
                text: { type: 'string', description: 'Short verbatim spoken subtitle text.' },
              },
              required: ['start_sec', 'end_sec', 'text'],
            },
          },
        },
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      const rawOutput = interaction.output_text ?? '[]';
      const normalized = normalizeGeminiSegmentsToSrt(rawOutput, durationSec);

      // Save both SRT and JSON outputs into temp_audio/ for reuse / inspection
      const srtTarget = path.resolve(EXTRACTED_DIR, 'gemini_transcript.srt');
      const jsonTarget = path.resolve(EXTRACTED_DIR, 'gemini_transcript.json');
      if (srtTarget.startsWith(EXTRACTED_DIR + path.sep) && normalized.srtText) {
        await fsp.writeFile(srtTarget, normalized.srtText, 'utf8');
      }
      if (jsonTarget.startsWith(EXTRACTED_DIR + path.sep)) {
        await fsp.writeFile(
          jsonTarget,
          JSON.stringify(
            {
              source: sourceLabel || 'media',
              model: 'gemini-helium',
              durationSec: durationSec ?? null,
              language: safeLang || 'auto',
              srt: normalized.srtText,
              segments: normalized.cues.map((c, idx) => ({
                id: idx,
                start: c.startSec,
                end: c.endSec,
                text: c.text,
              })),
            },
            null,
            2,
          ),
          'utf8',
        );
      }

      res.json({
        ok: true,
        model: 'gemini-helium',
        sourceName: sourceLabel || 'media',
        durationSec: durationSec ?? null,
        cueCount: normalized.cueCount,
        srtText: normalized.srtText,
        savedSrtPath: normalized.srtText ? 'temp_audio/gemini_transcript.srt' : null,
        savedJsonPath: 'temp_audio/gemini_transcript.json',
      });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const msg = err instanceof Error ? err.message : String(err);
      if (status === 403 || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
        res.status(403).json({
          error: 'Gemini API key error. Please check your GEMINI_API_KEY in Settings > Secrets.',
        });
        return;
      }
      if (status === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error: 'Gemini quota limit reached. Please wait a moment and try again, or select a higher-tier key in Settings > Secrets.',
        });
        return;
      }
      res.status(502).json({
        error: msg || 'Gemini transcription failed.',
      });
    } finally {
      await unlinkSafe(uploadedPath);
      await unlinkSafe(compressedMp3Path);
    }
  });

  // Return clean JSON errors for Multer size limits or unexpected API errors (never HTML error pages)
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api/')) {
      const msg = err instanceof Error ? err.message : 'Server request failed.';
      console.error(`[ASS EQ Studio API Error] ${req.path}:`, msg);
      res.status(400).json({ error: msg });
      return;
    }
    next(err);
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ASS EQ Studio server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
