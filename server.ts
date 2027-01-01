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
import { clampMaxWordsPerLine, normalizeGeminiSegmentsToSrt } from './src/utils/geminiSrtHelpers.ts';
import { normalizeAiEditorSuggestions } from './src/utils/aiEditorMemory.ts';
import { normalizeMusicDynamicsPlan } from './src/utils/musicDynamics.ts';
import { mergeTransitionsBanks } from './src/utils/transitionsBank.ts';
import {
  compileCompactCatalogPrompt,
  estimateTokens,
  validateAiCardsBatch,
  validateAndNormalizeEdl,
} from './src/utils/aiCatalog.ts';
import {
  applyGenreFeedbackPatch,
  compileCompactGenreRulesPrompt,
  sanitizeGenreRulesFile,
  validateGenreProfile,
} from './src/utils/genreRules.ts';
import type { GenreFeedbackPatch, GenreRulesFile } from './src/types/genreRules.ts';
import {
  AI_CARD_KINDS,
  AI_CARD_LAYERS,
  AI_CARD_MOODS,
  AI_CARD_ROLES,
  type AiCatalogCard,
  type AiCatalogFile,
  type DirectorStep1Selection,
} from './src/types/aiCatalog.ts';
import {
  DEFAULT_RAW_DRIVE_PATH,
  streamRemoteUrlToDrive,
} from './src/server/driveStreamTransfer.ts';
import {
  buildTranscriptionJson,
  compactTranscriptionJsonForComprehension,
  DEFAULT_DEEP_LEARNING_STORE,
  parseFfmpegSilenceDetect,
  parseOneGoSnippetSummary,
  type DeepLearningStore,
  type SurgeryRecordEntry,
} from './src/utils/surgeryTranscribe.ts';
import {
  parseAssStyleTemplate,
  slugifyStyleId,
  type SubtitleStyleTemplate,
} from './src/utils/subtitles.ts';
import {
  annotateEnginePyCues,
  buildEnginePyDirectorPrompt,
  buildSpeakerTimelineFromFaceTrack,
  extractEnginePyJsonBlock,
  formatEnginePySummary,
  parseSrtForEnginePy,
  parseWordTimestampsJson,
  solveAndSnapEnginePyPlan,
  type EnginePyMediaMeta,
  type EnginePySilenceInterval,
} from './src/utils/enginePyRunner.ts';

// Shared server-side Gemini client (never exposed to browser)
const geminiAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client for audio transcription (gemini-3.5-transcribe)
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const PORT = 3000;
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB for local PC videos
const MAX_REMOTE_BYTES = 350 * 1024 * 1024; // 350 MB (stored on server disk only, never dumped to browser)
const WORK_DIR = path.join(os.tmpdir(), 'ass-eq-studio');
const EXTRACTED_DIR = path.resolve(process.cwd(), 'temp_audio');
const FONTS_DIR = path.resolve(process.cwd(), 'fonts');
const STYLES_DIR = path.resolve(process.cwd(), 'styles');
const VIDEO_STYLES_DIR = path.resolve(process.cwd(), 'video_styles');
const PROJECTS_DIR = path.resolve(process.cwd(), 'temp_projects');
const STYLE_CACHE_DIR = path.resolve(process.cwd(), 'style_cache');
const BG_CACHE_DIR = path.resolve(process.cwd(), 'bg_cache');
const OUTPUT_DIR = path.resolve(process.cwd(), 'output');
const ENGINEPY_PLANS_DIR = path.resolve(OUTPUT_DIR, 'enginepy_plans');
const ALLOWED_FONT_EXTS = new Set(['.ttf', '.otf', '.ttc', '.woff', '.woff2']);

fs.mkdirSync(WORK_DIR, { recursive: true });
fs.mkdirSync(EXTRACTED_DIR, { recursive: true });
fs.mkdirSync(FONTS_DIR, { recursive: true });
fs.mkdirSync(STYLES_DIR, { recursive: true });
fs.mkdirSync(VIDEO_STYLES_DIR, { recursive: true });
fs.mkdirSync(PROJECTS_DIR, { recursive: true });
fs.mkdirSync(STYLE_CACHE_DIR, { recursive: true });
fs.mkdirSync(BG_CACHE_DIR, { recursive: true });
fs.mkdirSync(OUTPUT_DIR, { recursive: true });
fs.mkdirSync(ENGINEPY_PLANS_DIR, { recursive: true });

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
 * Extracts the primary audio track using strictly FFmpeg stream copy (-c:a copy) with zero re-encoding.
 * If the codec cannot be muxed into its default container, retries pure -c:a copy into .mka (Matroska audio),
 * which accepts virtually every audio codec without encoding.
 */
async function extractAudioStreamCopy(
  inputPath: string,
): Promise<{
  outputPath: string;
  codec: string;
  mime: string;
  ext: string;
  method: string;
  streamSpec: string;
}> {
  const detected = await detectFirstAudioStream(inputPath);
  const { streamSpec, codec } = detected;

  const target = codecToContainer(codec);
  const primaryPath = safeTempPath(target.ext);

  const primaryRes = await runCommand(
    'ffmpeg',
    [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      '-i', inputPath,
      '-vn',
      '-map', streamSpec,
      '-c:a', 'copy',
      primaryPath,
    ],
    90000,
  );

  if (primaryRes.code === 0 && fs.existsSync(primaryPath) && fs.statSync(primaryPath).size > 0) {
    return {
      outputPath: primaryPath,
      codec,
      mime: target.mime,
      ext: target.ext,
      method: 'ffmpeg -vn -c:a copy',
      streamSpec,
    };
  }
  await unlinkSafe(primaryPath);

  // If the native extension rejected pure stream copy, retry pure -c:a copy inside Matroska audio (.mka) — still zero encoding.
  if (target.ext !== '.mka') {
    const mkaPath = safeTempPath('.mka');
    const mkaRes = await runCommand(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel', 'error',
        '-i', inputPath,
        '-vn',
        '-map', streamSpec,
        '-c:a', 'copy',
        mkaPath,
      ],
      90000,
    );
    if (mkaRes.code === 0 && fs.existsSync(mkaPath) && fs.statSync(mkaPath).size > 0) {
      return {
        outputPath: mkaPath,
        codec,
        mime: 'audio/x-matroska',
        ext: '.mka',
        method: 'ffmpeg -vn -c:a copy (mka)',
        streamSpec,
      };
    }
    await unlinkSafe(mkaPath);
    const detail = (primaryRes.stderr || mkaRes.stderr).trim().split(/\r?\n/).slice(-1)[0] || '';
    throw new Error(`FFmpeg -c:a copy failed for "${codec}" audio. ${detail.slice(0, 160)}`);
  }

  const detail = primaryRes.stderr.trim().split(/\r?\n/).slice(-1)[0] || '';
  throw new Error(`FFmpeg -c:a copy failed for "${codec}" audio. ${detail.slice(0, 160)}`);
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
  const altForm = html.match(/<form[^>]*action=["'](https:\/\/drive\.usercontent\.google\.com\/download[^"']*)["'][^>]*>([\s\S]*?)<\/form>/i);
  if (altForm) {
    try {
      const target = new URL(altForm[1].replace(/&amp;/g, '&'), baseUrl);
      const inputs = altForm[2].matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["'][^>]*>/gi);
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
  const uuidMatch = html.match(/name=["']uuid["'][^>]*value=["']([^"']+)["']/i);
  const idMatch = baseUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (uuidMatch?.[1] && idMatch?.[1]) {
    return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(idMatch[1])}&export=download&confirm=t&uuid=${encodeURIComponent(uuidMatch[1])}`;
  }
  return null;
}

function mergeResponseCookies(jar: Map<string, string>, headers: Headers): void {
  const anyHeaders = headers as Headers & { getSetCookie?: () => string[] };
  const rawList: string[] =
    typeof anyHeaders.getSetCookie === 'function'
      ? anyHeaders.getSetCookie()
      : (() => {
          const single = headers.get('set-cookie');
          return single ? [single] : [];
        })();
  for (const raw of rawList) {
    const pair = String(raw || '').split(';')[0]?.trim();
    if (!pair) continue;
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = pair.slice(0, eqIdx).trim();
    const val = pair.slice(eqIdx + 1).trim();
    if (name) jar.set(name, val);
  }
}

function formatCookieHeader(jar: Map<string, string>): string | undefined {
  if (jar.size === 0) return undefined;
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function fetchExternalWithSafeRedirects(startUrl: string, maxRedirects = 8): Promise<Response> {
  let current = startUrl;
  let followedConfirm = false;
  let triedLegacyUc = false;
  const cookieJar = new Map<string, string>();
  for (let i = 0; i <= maxRedirects; i++) {
    await assertSafeExternalUrl(current);
    const cookieHeader = formatCookieHeader(cookieJar);
    const reqHeaders: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: '*/*',
    };
    if (cookieHeader) reqHeaders.Cookie = cookieHeader;
    const res = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(120000),
      headers: reqHeaders,
    });
    mergeResponseCookies(cookieJar, res.headers);
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('Redirect response missing target URL.');
      current = new URL(location, current).toString();
      continue;
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html') && current.includes('google.com')) {
      const html = await res.text();
      if (!followedConfirm) {
        const confirmUrl = extractDriveConfirmUrlFromHtml(html, current);
        if (confirmUrl) {
          followedConfirm = true;
          current = confirmUrl;
          continue;
        }
      }
      if (!triedLegacyUc) {
        const idMatch = current.match(/[?&]id=([a-zA-Z0-9_-]+)/);
        if (idMatch?.[1]) {
          triedLegacyUc = true;
          current = `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(idMatch[1])}`;
          continue;
        }
      }
      return new Response(html, { status: res.status, statusText: res.statusText, headers: res.headers });
    }
    return res;
  }
  throw new Error('Too many redirects while fetching the media URL.');
}

const REMOTE_MIME_BY_EXT: Record<string, string> = {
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
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

function detectMediaTypeFromHeaderBytes(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { ext: '.png', mime: 'image/png' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: '.jpg', mime: 'image/jpeg' };
  if (buf.subarray(0, 3).toString('ascii') === 'GIF') return { ext: '.gif', mime: 'image/gif' };
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: '.webp', mime: 'image/webp' };
  }
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (brand.startsWith('qt')) return { ext: '.mov', mime: 'video/quicktime' };
    return { ext: '.mp4', mime: 'video/mp4' };
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    const ascii = buf.toString('ascii');
    if (ascii.includes('webm')) return { ext: '.webm', mime: 'video/webm' };
    return { ext: '.mkv', mime: 'video/x-matroska' };
  }
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'AVI ') {
    return { ext: '.avi', mime: 'video/x-msvideo' };
  }
  return null;
}

function resolveSafeMediaFilePath(rawPath: string): string | null {
  const cleaned = String(rawPath || '').trim().replace(/\\/g, '/');
  if (!cleaned || cleaned.includes('\0') || cleaned.includes('..')) return null;
  const abs = path.isAbsolute(cleaned) ? path.resolve(cleaned) : path.resolve(process.cwd(), cleaned);
  if (
    abs.startsWith(EXTRACTED_DIR + path.sep) ||
    abs.startsWith(PROJECTS_DIR + path.sep) ||
    abs.startsWith(STYLE_CACHE_DIR + path.sep) ||
    abs.startsWith(BG_CACHE_DIR + path.sep)
  ) {
    return abs;
  }
  return null;
}

async function probeMediaMetaWithFfprobe(
  filePath: string,
): Promise<{ width: number; height: number; duration: number }> {
  if (!serverCaps.ffprobe) return { width: 0, height: 0, duration: 0 };
  try {
    const res = await runCommand(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height:format=duration',
        '-of',
        'json',
        filePath,
      ],
      15000,
    );
    if (res.code !== 0) return { width: 0, height: 0, duration: 0 };
    const parsed = JSON.parse(res.stdout || '{}') as {
      streams?: Array<{ width?: number; height?: number }>;
      format?: { duration?: string | number };
    };
    const s0 = Array.isArray(parsed.streams) ? parsed.streams[0] : undefined;
    const width = Number(s0?.width || 0) || 0;
    const height = Number(s0?.height || 0) || 0;
    const duration = Number(parsed.format?.duration || 0) || 0;
    return { width, height, duration };
  } catch {
    return { width: 0, height: 0, duration: 0 };
  }
}

async function startServer() {
  const app = express();
  const defaultJson = express.json({ limit: '1mb' });
  app.use((req, res, next) => {
    if (
      req.path === '/api/save-temp-file' ||
      req.path === '/api/subtitle-styles' ||
      req.path === '/api/theme-presets' ||
      req.path === '/api/video-styles' ||
      req.path === '/api/transitions' ||
      req.path === '/api/effects/describe' ||
      req.path === '/api/ai-editor-memory' ||
      req.path === '/api/ai/editor-suggest' ||
      req.path === '/api/ai/director-plan' ||
      req.path === '/api/ai/director-prompt' ||
      req.path === '/api/ai/director-import-edl' ||
      req.path === '/api/surgery/stream-to-drive' ||
      req.path === '/api/surgery/extract-audio-copy' ||
      req.path === '/api/surgery/transcribe' ||
      req.path === '/api/surgery/transcribe-local' ||
      req.path === '/api/surgery/ingest-json' ||
      req.path === '/api/surgery/run-trim-merge' ||
      req.path === '/api/surgery/comprehend' ||
      req.path === '/api/surgery/feedback' ||
      req.path === '/api/surgery/resynthesize' ||
      req.path === '/api/enginepy/run' ||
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

  // Universal standalone channel.ass presets bank (persisted forever inside ./styles/channel_presets.json)
  const CHANNEL_PRESETS_PATH = path.resolve(STYLES_DIR, 'channel_presets.json');
  const readChannelPresetsFile = async (): Promise<unknown[]> => {
    try {
      const raw = await fsp.readFile(CHANNEL_PRESETS_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  app.get('/api/channel-presets', async (_req, res) => {
    const presets = await readChannelPresetsFile();
    res.json({ presets });
  });
  app.post('/api/channel-presets', async (req, res) => {
    try {
      const preset = req.body?.preset ?? req.body;
      if (
        !preset ||
        typeof preset !== 'object' ||
        typeof preset.id !== 'string' ||
        !Array.isArray(preset.lines) ||
        !Array.isArray(preset.styleLines)
      ) {
        res.status(400).json({ error: 'Invalid channel preset payload.' });
        return;
      }
      const existing = (await readChannelPresetsFile()) as Array<{ id?: string }>;
      const filtered = existing.filter((p) => p && p.id !== preset.id);
      const next = [{ ...preset, isBuiltIn: false }, ...filtered];
      await fsp.mkdir(STYLES_DIR, { recursive: true });
      await fsp.writeFile(CHANNEL_PRESETS_PATH, JSON.stringify(next, null, 2), 'utf8');
      res.json({ ok: true, presets: next });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not save channel preset.' });
    }
  });
  app.delete('/api/channel-presets/:id', async (req, res) => {
    try {
      const targetId = String(req.params.id || '').trim();
      const existing = (await readChannelPresetsFile()) as Array<{ id?: string }>;
      const next = existing.filter((p) => p && p.id !== targetId);
      await fsp.mkdir(STYLES_DIR, { recursive: true });
      await fsp.writeFile(CHANNEL_PRESETS_PATH, JSON.stringify(next, null, 2), 'utf8');
      res.json({ ok: true, presets: next });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not delete channel preset.' });
    }
  });

  // Core app theme & sub-style presets persisted on disk inside ./styles/theme_presets.json
  // so presets travel with the downloaded/cloned repository across browsers & machines.
  const THEME_PRESETS_PATH = path.resolve(STYLES_DIR, 'theme_presets.json');
  const readThemePresetsFile = async (): Promise<Record<string, unknown>> => {
    try {
      const raw = await fsp.readFile(THEME_PRESETS_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  };
  app.get('/api/theme-presets', async (_req, res) => {
    const store = await readThemePresetsFile();
    res.json({ ok: true, styles: store });
  });
  app.post('/api/theme-presets', express.json({ limit: '5mb' }), async (req, res) => {
    try {
      const raw = req.body?.styles ?? req.body;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        res.status(400).json({ error: 'Invalid theme presets payload.' });
        return;
      }
      await fsp.mkdir(STYLES_DIR, { recursive: true });
      await fsp.writeFile(THEME_PRESETS_PATH, JSON.stringify(raw, null, 2), 'utf8');
      res.json({ ok: true, styles: raw });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not save theme presets.' });
    }
  });

  // Universal-root Transitions Bank (styles/transitions.json)
  const TRANSITIONS_BANK_PATH = path.resolve(STYLES_DIR, 'transitions.json');
  const readTransitionsFile = async () => {
    try {
      const raw = await fsp.readFile(TRANSITIONS_BANK_PATH, 'utf8');
      return mergeTransitionsBanks(JSON.parse(raw));
    } catch {
      return mergeTransitionsBanks([]);
    }
  };
  app.get('/api/transitions', async (_req, res) => {
    const transitions = await readTransitionsFile();
    res.json({ ok: true, transitions });
  });
  app.post('/api/transitions', express.json({ limit: '5mb' }), async (req, res) => {
    try {
      const list = mergeTransitionsBanks(req.body?.transitions ?? req.body);
      await fsp.mkdir(STYLES_DIR, { recursive: true });
      await fsp.writeFile(TRANSITIONS_BANK_PATH, JSON.stringify(list, null, 2), 'utf8');
      res.json({ ok: true, transitions: list });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not save transitions bank.' });
    }
  });

  // Universal-root Ai-Editor Feedback & Learning Memory Bank (styles/ai_editor_memory.json)
  const AI_EDITOR_MEMORY_PATH = path.resolve(STYLES_DIR, 'ai_editor_memory.json');
  const readAiEditorMemoryFile = async () => {
    try {
      const raw = await fsp.readFile(AI_EDITOR_MEMORY_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && Array.isArray(parsed.entries)
        ? parsed
        : { entries: [], updatedAt: new Date().toISOString() };
    } catch {
      return { entries: [], updatedAt: new Date().toISOString() };
    }
  };
  app.get('/api/ai-editor-memory', async (_req, res) => {
    const memory = await readAiEditorMemoryFile();
    res.json({ ok: true, memory });
  });
  app.post('/api/ai-editor-memory', express.json({ limit: '5mb' }), async (req, res) => {
    try {
      const raw = req.body?.memory ?? req.body;
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.entries)) {
        res.status(400).json({ error: 'Invalid Ai-Editor memory payload.' });
        return;
      }
      await fsp.mkdir(STYLES_DIR, { recursive: true });
      await fsp.writeFile(AI_EDITOR_MEMORY_PATH, JSON.stringify(raw, null, 2), 'utf8');
      res.json({ ok: true, memory: raw });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not save Ai-Editor memory.' });
    }
  });

  // ── Universal Surgery Learning Stores (styles/Records.json & styles/DeepLearning.json) ──
  const SURGERY_RECORDS_PATH = path.resolve(STYLES_DIR, 'Records.json');
  const DEEP_LEARNING_PATH = path.resolve(STYLES_DIR, 'DeepLearning.json');
  const SURGERY_WORK_DIR = path.resolve(process.cwd(), 'surgery_work');

  const readRecordsFile = async (): Promise<SurgeryRecordEntry[]> => {
    try {
      const raw = await fsp.readFile(SURGERY_RECORDS_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const readDeepLearningFile = async (): Promise<DeepLearningStore> => {
    try {
      const raw = await fsp.readFile(DEEP_LEARNING_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object'
        ? { ...DEFAULT_DEEP_LEARNING_STORE, ...parsed }
        : DEFAULT_DEEP_LEARNING_STORE;
    } catch {
      return DEFAULT_DEEP_LEARNING_STORE;
    }
  };

  const extractInteractionJsonText = (interaction: unknown): string => {
    const it = interaction as {
      output_text?: string;
      outputs?: Array<{ type?: string; text?: string }>;
    };
    const raw =
      (Array.isArray(it.outputs)
        ? it.outputs
            .filter((o) => o && (o.type === 'text' || typeof o.text === 'string'))
            .map((o) => o.text || '')
            .join('\n')
        : '') || it.output_text || '';
    return raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  };

  const synthesizeDeepLearningWithGemini = async (
    records: SurgeryRecordEntry[],
    prev: DeepLearningStore,
  ): Promise<DeepLearningStore> => {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error('GEMINI_API_KEY is not configured on the server.');
    }
    const recent = records.slice(0, 40).map((r) => ({
      category: r.category,
      rating: r.rating,
      feedback: r.feedback,
      params: r.extractedParams,
      date: r.createdAt.slice(0, 10),
    }));

    const interaction = await geminiAi.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'You maintain an AI-native deep learning memory database (`DeepLearning.json`) for a video editing & clipping studio. Write terse, high-signal, machine-actionable rules optimized for LLM reasoning (NOT fluffy human prose). Preserve valid prior learnings and integrate new evidence. Return ONLY valid JSON matching the schema.',
      input: JSON.stringify({
        previous_version: prev.version,
        previous_rules: prev.aiNativeRules,
        previous_heuristics: prev.parameterHeuristics,
        previous_avoid: prev.failurePatternsToAvoid,
        previous_winning: prev.provenWinningPatterns,
        previous_comprehension: prev.comprehensionGuidelines,
        previous_editing: prev.editingGuidelines,
        records_recent: recent,
      }),
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            ai_native_rules: { type: 'array', items: { type: 'string' } },
            parameter_heuristics: { type: 'array', items: { type: 'string' } },
            failure_patterns_to_avoid: { type: 'array', items: { type: 'string' } },
            proven_winning_patterns: { type: 'array', items: { type: 'string' } },
            comprehension_guidelines: { type: 'array', items: { type: 'string' } },
            editing_guidelines: { type: 'array', items: { type: 'string' } },
            summary_prompt_block: { type: 'string' },
          },
          required: ['ai_native_rules', 'summary_prompt_block'],
        },
      },
      store: false,
    });

    const parsed = JSON.parse(extractInteractionJsonText(interaction)) as Record<string, unknown>;
    const heuristics: Record<string, string> = {};
    if (Array.isArray(parsed.parameter_heuristics)) {
      parsed.parameter_heuristics.forEach((h, i) => {
        const txt = String(h || '').trim();
        const sep = txt.indexOf(':');
        if (sep > 0) heuristics[txt.slice(0, sep).trim()] = txt.slice(sep + 1).trim();
        else if (txt) heuristics[`rule_${i + 1}`] = txt;
      });
    }

    const next: DeepLearningStore = {
      version: (prev.version || 0) + 1,
      updatedAt: new Date().toISOString(),
      recordCountAnalyzed: records.length,
      aiNativeRules: Array.isArray(parsed.ai_native_rules) ? parsed.ai_native_rules.map(String) : prev.aiNativeRules,
      parameterHeuristics: Object.keys(heuristics).length > 0 ? heuristics : prev.parameterHeuristics,
      failurePatternsToAvoid: Array.isArray(parsed.failure_patterns_to_avoid)
        ? parsed.failure_patterns_to_avoid.map(String)
        : prev.failurePatternsToAvoid,
      provenWinningPatterns: Array.isArray(parsed.proven_winning_patterns)
        ? parsed.proven_winning_patterns.map(String)
        : prev.provenWinningPatterns,
      comprehensionGuidelines: Array.isArray(parsed.comprehension_guidelines)
        ? parsed.comprehension_guidelines.map(String)
        : prev.comprehensionGuidelines,
      editingGuidelines: Array.isArray(parsed.editing_guidelines)
        ? parsed.editing_guidelines.map(String)
        : prev.editingGuidelines,
      summaryPromptBlock: String(parsed.summary_prompt_block || prev.summaryPromptBlock),
    };
    await fsp.mkdir(STYLES_DIR, { recursive: true });
    await fsp.writeFile(DEEP_LEARNING_PATH, JSON.stringify(next, null, 2), 'utf8');
    return next;
  };

  // Generate hidden AI-native description for any Effect (Transition or Overlay)
  app.post('/api/effects/describe', express.json({ limit: '1mb' }), async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
        return;
      }
      const effect = req.body?.effect;
      if (!effect || typeof effect !== 'object') {
        res.status(400).json({ error: 'Missing effect payload.' });
        return;
      }
      const interaction = await geminiAi.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You write ultra-dense, AI-native technical descriptors for video transitions and overlays so ANOTHER Gemini model can decide precisely when and where to apply them. Do NOT write fluffy marketing copy for humans. Emit structured compact lines: [TYPE] [TAG] [ENERGY] [MOTION] [COLOR_LUMA] [EFFECT_STACK] [IDEAL_BEAT] [AVOID_WHEN] [DURATION_PROFILE].',
        input: JSON.stringify(effect),
        store: false,
      });
      const aiDescription = extractInteractionJsonText(interaction);
      const updatedAt = new Date().toISOString();
      // Persist directly into styles/transitions.json if matching id exists
      const bank = await readTransitionsFile();
      const idx = bank.findIndex((t) => t.id === effect.id);
      if (idx >= 0) {
        bank[idx] = { ...bank[idx], aiDescription, aiDescriptionUpdatedAt: updatedAt };
        await fsp.mkdir(STYLES_DIR, { recursive: true });
        await fsp.writeFile(TRANSITIONS_BANK_PATH, JSON.stringify(bank, null, 2), 'utf8');
      }
      res.json({ ok: true, aiDescription, updatedAt });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate AI description.' });
    }
  });

  // 1) Surgery: Stream remote URL directly to Google Drive (URL-to-Drive engine)
  app.post('/api/surgery/stream-to-drive', express.json({ limit: '256kb' }), async (req, res) => {
    const authHeader = String(req.headers.authorization || '');
    const accessToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice('bearer '.length).trim()
      : '';
    if (!accessToken) {
      res.status(401).json({ error: 'Google Drive authorization token is missing. Please connect Google Drive.' });
      return;
    }
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!url) {
      res.status(400).json({ error: 'A valid remote file URL is required.' });
      return;
    }
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : undefined;
    const folderPath =
      typeof req.body?.folderPath === 'string' && req.body.folderPath.trim()
        ? req.body.folderPath.trim()
        : DEFAULT_RAW_DRIVE_PATH;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEv = (event: string, data: unknown) => {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const abortCtrl = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abortCtrl.abort();
    };
    res.on('close', onClose);

    try {
      const result = await streamRemoteUrlToDrive({
        url,
        fileName,
        folderPath,
        accessToken,
        signal: abortCtrl.signal,
        onProgress: (p) => sendEv('progress', p),
      });
      sendEv('complete', result);
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        sendEv('error', {
          message: err instanceof Error ? err.message : 'Stream transfer failed.',
        });
      }
    } finally {
      res.off('close', onClose);
      if (!res.writableEnded) res.end();
    }
  });

  // Helper: map ffprobe codec_name to lossless container extension
  const codecToAudioExt = (codec: string): string => {
    const c = (codec || '').toLowerCase();
    if (c.includes('aac')) return '.m4a';
    if (c.includes('mp3')) return '.mp3';
    if (c.includes('opus')) return '.opus';
    if (c.includes('vorbis')) return '.ogg';
    if (c.includes('flac')) return '.flac';
    if (c.includes('pcm')) return '.wav';
    if (c.includes('ac3')) return '.ac3';
    if (c.includes('eac3')) return '.eac3';
    return '.mka';
  };

  // 2a) Surgery: Create video folder + extract audio via ffmpeg -c:a copy (zero re-encode)
  app.post('/api/surgery/extract-audio-copy', upload.single('media'), async (req, res) => {
    let downloadedVideoPath: string | null = null;
    try {
      await fsp.mkdir(SURGERY_WORK_DIR, { recursive: true });
      let inputVideoPath = '';
      let originalName = '';

      if (req.file) {
        inputVideoPath = req.file.path;
        originalName = req.file.originalname || path.basename(req.file.path);
      } else {
        // Parse JSON manually since global 1mb json parser is bypassed for this route
        const rawBody = await new Promise<string>((resolve) => {
          let buf = '';
          req.on('data', (chunk) => { buf += chunk; });
          req.on('end', () => resolve(buf));
        });
        const body = rawBody ? (JSON.parse(rawBody) as { driveFileId?: string; driveFileName?: string }) : {};
        const driveFileId = String(body.driveFileId || '').trim();
        originalName = String(body.driveFileName || 'drive_video.mp4').trim();
        const authHeader = String(req.headers.authorization || '');
        const token = authHeader.toLowerCase().startsWith('bearer ')
          ? authHeader.slice('bearer '.length).trim()
          : '';
        if (!driveFileId || !token) {
          res.status(400).json({ error: 'Provide a local video file or Google Drive file ID + Bearer token.' });
          return;
        }
        const safeStemTmp = path.basename(originalName, path.extname(originalName)).replace(/[^a-zA-Z0-9_-]+/g, '_') || 'video';
        const folderPath = path.join(SURGERY_WORK_DIR, safeStemTmp);
        await fsp.mkdir(folderPath, { recursive: true });
        downloadedVideoPath = path.join(folderPath, path.basename(originalName).replace(/[^a-zA-Z0-9._-]+/g, '_'));
        const driveRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media&supportsAllDrives=true`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!driveRes.ok || !driveRes.body) {
          throw new Error(`Could not download video from Drive (HTTP ${driveRes.status}).`);
        }
        const arrBuf = await driveRes.arrayBuffer();
        await fsp.writeFile(downloadedVideoPath, Buffer.from(arrBuf));
        inputVideoPath = downloadedVideoPath;
      }

      const stem = path.basename(originalName, path.extname(originalName)).replace(/[^a-zA-Z0-9_-]+/g, '_') || 'source';
      const folderPath = path.join(SURGERY_WORK_DIR, stem);
      await fsp.mkdir(folderPath, { recursive: true });

      const codec = await new Promise<string>((resolve) => {
        const p = spawn('ffprobe', [
          '-v', 'error', '-select_streams', 'a:0',
          '-show_entries', 'stream=codec_name',
          '-of', 'default=noprint_wrappers=1:nokey=1',
          inputVideoPath,
        ]);
        let out = '';
        p.stdout.on('data', (d) => { out += d; });
        p.on('close', () => resolve(out.trim() || 'aac'));
        p.on('error', () => resolve('aac'));
      });

      const ext = codecToAudioExt(codec);
      const audioName = `${stem}${ext}`;
      const audioPath = path.join(folderPath, audioName);

      await new Promise<void>((resolve, reject) => {
        const p = spawn('ffmpeg', [
          '-y', '-hide_banner', '-loglevel', 'error',
          '-i', inputVideoPath,
          '-vn', '-map', '0:a:0', '-c:a', 'copy',
          audioPath,
        ]);
        let stderr = '';
        p.stderr.on('data', (d) => { stderr += d; });
        p.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`ffmpeg -c:a copy failed (code ${code}): ${stderr.slice(0, 200)}`));
        });
        p.on('error', (err) => reject(err));
      });

      if (req.file) {
        await fsp.unlink(req.file.path).catch(() => {});
      }

      res.json({ ok: true, audioPath, audioName, codec, folderPath });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lossless audio extraction failed.' });
    }
  });

  // 2a-list) Surgery: list already-extracted audio files in surgery_work/ so users can transcribe without re-downloading
  app.get('/api/surgery/extracted', async (_req, res) => {
    try {
      await fsp.mkdir(SURGERY_WORK_DIR, { recursive: true });
      const dirs = await fsp.readdir(SURGERY_WORK_DIR, { withFileTypes: true });
      const items: Array<{
        folderPath: string;
        folderName: string;
        audioPath: string;
        audioName: string;
        sizeBytes: number;
        codec: string;
        durationSec: number;
        hasCheckpoint: boolean;
        checkpointChunksDone: number;
      }> = [];
      const audioExts = new Set(['.m4a', '.mp3', '.aac', '.wav', '.ogg', '.opus', '.flac']);
      const probeDurQuick = (fp: string): Promise<number> =>
        new Promise((resolve) => {
          const p = spawn('ffprobe', [
            '-v', 'error', '-show_entries', 'format=duration',
            '-of', 'default=noprint_wrappers=1:nokey=1', fp,
          ]);
          let out = '';
          p.stdout.on('data', (d) => { out += d; });
          p.on('close', () => resolve(Number.parseFloat(out.trim()) || 0));
          p.on('error', () => resolve(0));
        });
      for (const d of dirs) {
        if (!d.isDirectory()) continue;
        const folderPath = path.join(SURGERY_WORK_DIR, d.name);
        const entries = await fsp.readdir(folderPath, { withFileTypes: true });
        for (const f of entries) {
          if (!f.isFile()) continue;
          const ext = path.extname(f.name).toLowerCase();
          if (!audioExts.has(ext)) continue;
          const audioPath = path.join(folderPath, f.name);
          const stat = await fsp.stat(audioPath);
          const durationSec = await probeDurQuick(audioPath);
          const cpPath = audioPath.replace(/\.[^.]+$/, '') + '_tx_checkpoint.json';
          let hasCheckpoint = false;
          let checkpointChunksDone = 0;
          if (fs.existsSync(cpPath)) {
            try {
              const cp = JSON.parse(await fsp.readFile(cpPath, 'utf8')) as { nextChunkIndex?: number };
              hasCheckpoint = true;
              checkpointChunksDone = Number(cp.nextChunkIndex) || 0;
            } catch {
              // ignore corrupt checkpoint
            }
          }
          items.push({
            folderPath,
            folderName: d.name,
            audioPath,
            audioName: f.name,
            sizeBytes: stat.size,
            codec: ext.replace(/^\./, ''),
            durationSec,
            hasCheckpoint,
            checkpointChunksDone,
          });
        }
      }
      res.json({ ok: true, items });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list extracted audio.' });
    }
  });

  // 2b) Surgery: Chunked SSE Gemini word-level transcription + FFmpeg silence detection -> Whisper-schema JSON
  app.post('/api/surgery/transcribe', express.json({ limit: '2mb' }), async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }
    const audioPath = String(req.body?.audioPath || '').trim();
    const language = String(req.body?.language || 'fa').trim() || 'fa';
    const silenceThreshold = Number.isFinite(Number(req.body?.silenceThreshold))
      ? Number(req.body.silenceThreshold)
      : -40;
    const minSilenceLen = Math.max(10, Number(req.body?.minSilenceLen) || 30);
    const requestedChunkSec = Number(req.body?.chunkSec);
    // Default 600s (10 min) keeps API request count low (e.g. 27 min = 3 requests instead of 19)
    const chunkSec = Number.isFinite(requestedChunkSec)
      ? Math.max(60, Math.min(900, Math.round(requestedChunkSec)))
      : 600;
    const rawModel = String(req.body?.model || 'gemini-3.5-flash-lite').trim();
    const allowedModels = new Set(['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-3.5-transcribe']);
    const selectedModel = allowedModels.has(rawModel) ? rawModel : 'gemini-3.5-flash-lite';
    const shouldResume = req.body?.resume !== false;

    if (!audioPath || !fs.existsSync(audioPath)) {
      res.status(400).json({ error: 'Extracted audio file not found on server.' });
      return;
    }
    // Restrict access strictly to our surgery work dir
    const resolvedAudio = path.resolve(audioPath);
    if (!resolvedAudio.startsWith(SURGERY_WORK_DIR)) {
      res.status(403).json({ error: 'Invalid audio file path.' });
      return;
    }

    // Stream SSE events so long recordings (20-90+ min) never hit HTTP proxy timeouts
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) clientClosed = true;
    });

    const sendEvent = (event: string, data: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const heartbeat = setInterval(() => {
      if (!clientClosed && !res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 10_000);

    const probeDuration = (filePath: string): Promise<number> =>
      new Promise<number>((resolve) => {
        const p = spawn('ffprobe', [
          '-v', 'error', '-show_entries', 'format=duration',
          '-of', 'default=noprint_wrappers=1:nokey=1', filePath,
        ]);
        let out = '';
        p.stdout.on('data', (d) => { out += d; });
        p.on('close', () => resolve(Number.parseFloat(out.trim()) || 0));
        p.on('error', () => resolve(0));
      });

    const fmtClock = (sec: number): string => {
      const s = Math.max(0, Math.floor(sec));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `${m}:${String(r).padStart(2, '0')}`;
    };

    const tempChunkDir = path.join(path.dirname(resolvedAudio), `_tx_chunks_${Date.now().toString(36)}`);
    try {
      sendEvent('progress', { message: 'Probing audio duration & detecting silences…', percent: 3, wordsSoFar: 0 });
      const totalDur = await probeDuration(resolvedAudio);

      // Detect silence intervals via FFmpeg silencedetect (matching pydub detect_silence params)
      const silenceStderr = await new Promise<string>((resolve) => {
        const minSec = (minSilenceLen / 1000).toFixed(3);
        const p = spawn('ffmpeg', [
          '-hide_banner', '-i', resolvedAudio,
          '-af', `silencedetect=noise=${silenceThreshold}dB:d=${minSec}`,
          '-f', 'null', '-',
        ]);
        let errOut = '';
        p.stderr.on('data', (d) => { errOut += d; });
        p.on('close', () => resolve(errOut));
        p.on('error', () => resolve(''));
      });
      const silenceIntervals = parseFfmpegSilenceDetect(silenceStderr, totalDur);

      const ext = path.extname(resolvedAudio).toLowerCase() || '.m4a';
      const mimeMap: Record<string, string> = {
        '.m4a': 'audio/mp4',
        '.mp3': 'audio/mpeg',
        '.wav': 'audio/wav',
        '.ogg': 'audio/ogg',
        '.opus': 'audio/ogg',
        '.flac': 'audio/flac',
        '.aac': 'audio/mp4',
      };

      type ChunkSpec = { filePath: string; offsetSec: number; durationSec: number; mimeType: string };
      const chunks: ChunkSpec[] = [];

      if (totalDur <= chunkSec + 5) {
        const stat = await fsp.stat(resolvedAudio);
        if (stat.size <= 20 * 1024 * 1024) {
          chunks.push({
            filePath: resolvedAudio,
            offsetSec: 0,
            durationSec: totalDur,
            mimeType: mimeMap[ext] || 'audio/mp4',
          });
        }
      }

      if (chunks.length === 0) {
        await fsp.mkdir(tempChunkDir, { recursive: true });
        sendEvent('progress', {
          message: `Splitting ${fmtClock(totalDur)} audio into ${chunkSec}s lossless chunks…`,
          percent: 6,
          wordsSoFar: 0,
        });

        let chunkExt = ext === '.aac' ? '.m4a' : ext;
        let splitPattern = path.join(tempChunkDir, `chunk_%03d${chunkExt}`);
        let splitCode = await new Promise<number>((resolve) => {
          const p = spawn('ffmpeg', [
            '-hide_banner', '-loglevel', 'error', '-y',
            '-i', resolvedAudio,
            '-f', 'segment', '-segment_time', String(chunkSec),
            '-reset_timestamps', '1',
            '-c:a', 'copy',
            splitPattern,
          ]);
          p.on('close', (c) => resolve(c ?? 1));
          p.on('error', () => resolve(1));
        });

        let chunkFiles = (await fsp.readdir(tempChunkDir)).filter((f) => f.startsWith('chunk_')).sort();
        if (splitCode !== 0 || chunkFiles.length === 0) {
          // Fallback lightweight mono AAC chunks if container refuses -c:a copy segmenting
          for (const oldFile of chunkFiles) {
            await fsp.rm(path.join(tempChunkDir, oldFile), { force: true });
          }
          chunkExt = '.m4a';
          splitPattern = path.join(tempChunkDir, `chunk_%03d${chunkExt}`);
          splitCode = await new Promise<number>((resolve) => {
            const p = spawn('ffmpeg', [
              '-hide_banner', '-loglevel', 'error', '-y',
              '-i', resolvedAudio,
              '-f', 'segment', '-segment_time', String(chunkSec),
              '-reset_timestamps', '1',
              '-ac', '1', '-c:a', 'aac', '-b:a', '64k',
              splitPattern,
            ]);
            p.on('close', (c) => resolve(c ?? 1));
            p.on('error', () => resolve(1));
          });
          chunkFiles = (await fsp.readdir(tempChunkDir)).filter((f) => f.startsWith('chunk_')).sort();
          if (splitCode !== 0 || chunkFiles.length === 0) {
            throw new Error('Could not split long audio into chunks for Gemini transcription.');
          }
        }

        let offset = 0;
        for (const f of chunkFiles) {
          const fp = path.join(tempChunkDir, f);
          const d = await probeDuration(fp);
          chunks.push({
            filePath: fp,
            offsetSec: offset,
            durationSec: d > 0 ? d : chunkSec,
            mimeType: mimeMap[chunkExt] || 'audio/mp4',
          });
          offset += d > 0 ? d : chunkSec;
        }
      }

      const checkpointPath = resolvedAudio.replace(/\.[^.]+$/, '') + '_tx_checkpoint.json';
      let allRawWords: Array<{ word: string; start: number; end: number }> = [];
      let startChunkIndex = 0;

      if (shouldResume && fs.existsSync(checkpointPath)) {
        try {
          const cp = JSON.parse(await fsp.readFile(checkpointPath, 'utf8')) as {
            model?: string;
            chunkSec?: number;
            nextChunkIndex?: number;
            rawWords?: Array<{ word: string; start: number; end: number }>;
          };
          if (
            cp.model === selectedModel &&
            cp.chunkSec === chunkSec &&
            Number.isInteger(cp.nextChunkIndex) &&
            (cp.nextChunkIndex as number) > 0 &&
            (cp.nextChunkIndex as number) < chunks.length &&
            Array.isArray(cp.rawWords)
          ) {
            allRawWords = cp.rawWords;
            startChunkIndex = cp.nextChunkIndex as number;
            sendEvent('progress', {
              message: `Resuming from saved checkpoint at chunk ${startChunkIndex + 1}/${chunks.length} (${allRawWords.length} words saved)…`,
              percent: 8 + Math.round((startChunkIndex / chunks.length) * 88),
              chunkIndex: startChunkIndex + 1,
              chunkCount: chunks.length,
              wordsSoFar: allRawWords.length,
            });
          }
        } catch {
          // ignore unreadable checkpoint
        }
      }

      const alignPlainTextToChunk = (
        text: string,
        offsetSec: number,
        durationSec: number,
      ): Array<{ word: string; start: number; end: number }> => {
        const tokens = text
          .replace(/\s+/g, ' ')
          .trim()
          .split(' ')
          .filter(Boolean);
        if (tokens.length === 0) return [];
        const chunkEnd = offsetSec + durationSec;
        const localSilences = silenceIntervals
          .filter(([s, e]) => e > offsetSec && s < chunkEnd)
          .map(([s, e]) => [Math.max(offsetSec, s), Math.min(chunkEnd, e)] as [number, number])
          .sort((a, b) => a[0] - b[0]);
        const speechWindows: Array<[number, number]> = [];
        let cursor = offsetSec;
        for (const [s, e] of localSilences) {
          if (s - cursor > 0.08) speechWindows.push([cursor, s]);
          cursor = Math.max(cursor, e);
        }
        if (chunkEnd - cursor > 0.08) speechWindows.push([cursor, chunkEnd]);
        if (speechWindows.length === 0) speechWindows.push([offsetSec, chunkEnd]);
        const totalSpeech = speechWindows.reduce((acc, [s, e]) => acc + (e - s), 0) || durationSec;
        const mapSpeechPos = (pos: number): number => {
          let rem = Math.max(0, Math.min(totalSpeech, pos));
          for (const [s, e] of speechWindows) {
            const len = e - s;
            if (rem <= len) return s + rem;
            rem -= len;
          }
          return chunkEnd;
        };
        const weights = tokens.map((w) => Math.max(1, w.length));
        const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
        let accWeight = 0;
        return tokens.map((word, idx) => {
          const st = mapSpeechPos((accWeight / totalWeight) * totalSpeech);
          accWeight += weights[idx];
          const en = Math.max(st + 0.04, mapSpeechPos((accWeight / totalWeight) * totalSpeech));
          return {
            word,
            start: Number((st - offsetSec).toFixed(3)),
            end: Number((en - offsetSec).toFixed(3)),
          };
        });
      };

      const isRateLimitError = (err: unknown): boolean => {
        const msg = err instanceof Error ? err.message : String(err);
        return /\b429\b|rate limit|resource_exhausted|quota/i.test(msg);
      };

      for (let i = startChunkIndex; i < chunks.length; i += 1) {
        if (clientClosed) {
          throw new Error('Transcription cancelled by client.');
        }
        const chunk = chunks[i];
        const rangeLabel = `${fmtClock(chunk.offsetSec)}–${fmtClock(chunk.offsetSec + chunk.durationSec)}`;
        const basePct = 8 + Math.round((i / chunks.length) * 88);
        sendEvent('progress', {
          message: `[${selectedModel}] Transcribing chunk ${i + 1}/${chunks.length} (${rangeLabel})…`,
          percent: basePct,
          chunkIndex: i + 1,
          chunkCount: chunks.length,
          wordsSoFar: allRawWords.length,
        });

        const chunkBuf = await fsp.readFile(chunk.filePath);
        const transcribeChunkOnce = async (): Promise<Array<{ word: string; start: number; end: number }>> => {
          if (selectedModel === 'gemini-3.5-transcribe') {
            const interaction = await audioAi.interactions.create({
              model: 'gemini-3.5-transcribe',
              input: [
                {
                  type: 'audio',
                  data: chunkBuf.toString('base64'),
                  mime_type: chunk.mimeType as 'audio/mp4' | 'audio/mpeg' | 'audio/wav' | 'audio/ogg' | 'audio/flac',
                },
                {
                  type: 'text',
                  text: `Transcribe this audio verbatim in language="${language}". Preserve punctuation.`,
                },
              ],
              store: false,
            });
            const plain = interaction.output_text?.trim() || '';
            return alignPlainTextToChunk(plain, chunk.offsetSec, chunk.durationSec);
          }

          const interaction = await geminiAi.interactions.create({
            model: selectedModel,
            system_instruction:
              'You are a precision word-level ASR engine replacing Whisper large-v3. Transcribe the speech accurately in the requested language and return exact word-level start/end timestamps in seconds RELATIVE TO THIS CLIP (starting at 0.0). Preserve punctuation marks on words. Return ONLY valid JSON matching the schema.',
            generation_config: {
              thinking_level: 'minimal',
            },
            input: [
              {
                type: 'audio',
                data: chunkBuf.toString('base64'),
                mime_type: chunk.mimeType as 'audio/mp4' | 'audio/mpeg' | 'audio/wav' | 'audio/ogg' | 'audio/flac',
              },
              {
                type: 'text',
                text: `Transcribe this audio clip in language="${language}" (clip length ~${chunk.durationSec.toFixed(2)}s). Output every spoken word in order with start and end seconds relative to 0.0.`,
              },
            ],
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  words: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        word: { type: 'string' },
                        start: { type: 'number' },
                        end: { type: 'number' },
                      },
                      required: ['word', 'start', 'end'],
                    },
                  },
                },
                required: ['words'],
              },
            },
            store: false,
          });
          const parsed = JSON.parse(extractInteractionJsonText(interaction)) as {
            words?: Array<{ word: string; start: number; end: number }>;
          };
          return Array.isArray(parsed.words) ? parsed.words : [];
        };

        let chunkWords: Array<{ word: string; start: number; end: number }> = [];
        try {
          chunkWords = await transcribeChunkOnce();
        } catch (firstErr) {
          // Never retry 429 rate-limit errors — save progress and fail fast immediately
          if (clientClosed || isRateLimitError(firstErr)) {
            throw firstErr;
          }
          sendEvent('progress', {
            message: `Retrying chunk ${i + 1}/${chunks.length} (${rangeLabel})…`,
            percent: basePct,
            chunkIndex: i + 1,
            chunkCount: chunks.length,
            wordsSoFar: allRawWords.length,
          });
          await new Promise((r) => setTimeout(r, 1500));
          chunkWords = await transcribeChunkOnce();
        }

        for (const w of chunkWords) {
          const text = String(w.word || '').trim();
          if (!text) continue;
          const relStart = Math.max(0, Math.min(chunk.durationSec, Number(w.start) || 0));
          const relEnd = Math.max(relStart + 0.02, Math.min(chunk.durationSec + 0.1, Number(w.end) || relStart + 0.15));
          allRawWords.push({
            word: text,
            start: Number((chunk.offsetSec + relStart).toFixed(3)),
            end: Number((chunk.offsetSec + relEnd).toFixed(3)),
          });
        }

        // Persist checkpoint after each completed chunk so a later 429 never loses work
        if (chunks.length > 1 && i + 1 < chunks.length) {
          await fsp.writeFile(
            checkpointPath,
            JSON.stringify({
              model: selectedModel,
              chunkSec,
              nextChunkIndex: i + 1,
              chunkCount: chunks.length,
              rawWords: allRawWords,
            }),
            'utf8',
          );
        }
      }

      const transcription = buildTranscriptionJson({
        audioPath: resolvedAudio,
        rawWords: allRawWords,
        silenceIntervals,
      });

      const jsonPath = resolvedAudio.replace(/\.[^.]+$/, '') + '_transcription.json';
      await fsp.writeFile(jsonPath, JSON.stringify(transcription, null, 4), 'utf8');
      await fsp.rm(checkpointPath, { force: true }).catch(() => undefined);
      sendEvent('complete', {
        ok: true,
        transcription,
        jsonPath,
        chunkCount: chunks.length,
        durationSec: totalDur,
        model: selectedModel,
      });
    } catch (err) {
      sendEvent('error', {
        message: err instanceof Error ? err.message : 'Gemini transcription failed.',
      });
    } finally {
      clearInterval(heartbeat);
      await fsp.rm(tempChunkDir, { recursive: true, force: true }).catch(() => undefined);
      if (!res.writableEnded) res.end();
    }
  });

  // 2c) Surgery: Local CPU Whisper transcription (quantized ONNX via @huggingface/transformers — zero pip, zero GPU, zero API quota)
  app.post('/api/surgery/transcribe-local', express.json({ limit: '2mb' }), async (req, res) => {
    const audioPath = String(req.body?.audioPath || '').trim();
    const language = String(req.body?.language || 'fa').trim().toLowerCase() || 'fa';
    const silenceThreshold = Number.isFinite(Number(req.body?.silenceThreshold))
      ? Number(req.body.silenceThreshold)
      : -40;
    const minSilenceLen = Math.max(10, Number(req.body?.minSilenceLen) || 30);
    const requestedSize = String(req.body?.modelSize || 'small').trim().toLowerCase();

    const MODEL_MAP: Record<string, { repo: string; label: string }> = {
      tiny: { repo: 'onnx-community/whisper-tiny', label: 'Whisper tiny (~40 MB)' },
      base: { repo: 'onnx-community/whisper-base', label: 'Whisper base (~75 MB)' },
      small: { repo: 'onnx-community/whisper-small', label: 'Whisper small (~240 MB)' },
      medium: { repo: 'onnx-community/whisper-medium', label: 'Whisper medium (~770 MB)' },
      'large-v2': { repo: 'Xenova/whisper-large-v2', label: 'Whisper large-v2 (~1.5 GB)' },
      'large-v3-turbo': { repo: 'onnx-community/whisper-large-v3-turbo', label: 'Whisper large-v3-turbo (~800 MB)' },
    };
    const chosen = MODEL_MAP[requestedSize] || MODEL_MAP.small;

    // Map ISO 639-1 code to Whisper full language name when common
    const LANG_MAP: Record<string, string> = {
      fa: 'persian',
      en: 'english',
      ar: 'arabic',
      tr: 'turkish',
      de: 'german',
      fr: 'french',
      es: 'spanish',
      ru: 'russian',
      ur: 'urdu',
      hi: 'hindi',
    };
    const whisperLang = LANG_MAP[language] || language;

    if (!audioPath || !fs.existsSync(audioPath)) {
      res.status(400).json({ error: 'Extracted audio file not found on server.' });
      return;
    }
    const resolvedAudio = path.resolve(audioPath);
    if (!resolvedAudio.startsWith(SURGERY_WORK_DIR)) {
      res.status(403).json({ error: 'Invalid audio file path.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) clientClosed = true;
    });

    const sendEvent = (event: string, data: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const heartbeat = setInterval(() => {
      if (!clientClosed && !res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 10_000);

    const fmtClock = (sec: number): string => {
      const s = Math.max(0, Math.floor(sec));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };

    try {
      sendEvent('progress', {
        message: `Loading ${chosen.label} locally on CPU (first run downloads model)…`,
        percent: 4,
      });

      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = path.join(process.cwd(), '.cache', 'whisper');
      env.allowLocalModels = true;

      let lastPctReport = 0;
      const onProgress = (info: { status?: string; file?: string; progress?: number }) => {
        if (info?.status === 'progress' && typeof info.progress === 'number') {
          const pct = Math.round(info.progress);
          if (pct - lastPctReport >= 10 || pct === 100) {
            lastPctReport = pct;
            sendEvent('progress', {
              message: `Downloading ${info.file || chosen.label} (${pct}%)…`,
              percent: Math.min(25, 4 + Math.round(pct * 0.2)),
            });
          }
        }
      };

      const transcriber = await pipeline('automatic-speech-recognition', chosen.repo, {
        dtype: 'q8',
        progress_callback: onProgress,
      });

      sendEvent('progress', {
        message: 'Detecting silences & decoding 16 kHz mono PCM on server…',
        percent: 26,
      });

      const totalDur = await new Promise<number>((resolve) => {
        const p = spawn('ffprobe', [
          '-v', 'error', '-show_entries', 'format=duration',
          '-of', 'default=noprint_wrappers=1:nokey=1', resolvedAudio,
        ]);
        let out = '';
        p.stdout.on('data', (d) => { out += d; });
        p.on('close', () => resolve(Number.parseFloat(out.trim()) || 0));
        p.on('error', () => resolve(0));
      });

      const silenceStderr = await new Promise<string>((resolve) => {
        const minSec = (minSilenceLen / 1000).toFixed(3);
        const p = spawn('ffmpeg', [
          '-hide_banner', '-i', resolvedAudio,
          '-af', `silencedetect=noise=${silenceThreshold}dB:d=${minSec}`,
          '-f', 'null', '-',
        ]);
        let errOut = '';
        p.stderr.on('data', (d) => { errOut += d; });
        p.on('close', () => resolve(errOut));
        p.on('error', () => resolve(''));
      });
      const silenceIntervals = parseFfmpegSilenceDetect(silenceStderr, totalDur);

      const pcmBuf = await new Promise<Buffer>((resolve, reject) => {
        const p = spawn('ffmpeg', [
          '-hide_banner', '-loglevel', 'error',
          '-i', resolvedAudio,
          '-f', 'f32le', '-acodec', 'pcm_f32le',
          '-ac', '1', '-ar', '16000',
          'pipe:1',
        ]);
        const parts: Buffer[] = [];
        let errOut = '';
        p.stdout.on('data', (d: Buffer) => parts.push(d));
        p.stderr.on('data', (d) => { errOut += d; });
        p.on('close', (code) => {
          if (code === 0) resolve(Buffer.concat(parts));
          else reject(new Error(errOut.trim() || `FFmpeg PCM decode failed (exit ${code})`));
        });
        p.on('error', reject);
      });

      const sampleRate = 16000;
      const sampleCount = Math.floor(pcmBuf.byteLength / 4);
      const pcm = new Float32Array(
        pcmBuf.buffer.slice(pcmBuf.byteOffset, pcmBuf.byteOffset + sampleCount * 4),
      );

      const windowSec = 30;
      const windowSamples = windowSec * sampleRate;
      const totalWindows = Math.max(1, Math.ceil(pcm.length / windowSamples));
      const allRawWords: Array<{ word: string; start: number; end: number }> = [];

      for (let i = 0; i < totalWindows; i += 1) {
        if (clientClosed) {
          throw new Error('Local Whisper transcription cancelled.');
        }
        const sIdx = i * windowSamples;
        const eIdx = Math.min(pcm.length, sIdx + windowSamples);
        const slice = pcm.subarray(sIdx, eIdx);
        if (slice.length < 1600) continue;
        const offsetSec = sIdx / sampleRate;
        const winDur = slice.length / sampleRate;
        const pct = 28 + Math.round((i / totalWindows) * 68);
        sendEvent('progress', {
          message: `[Local Whisper ${requestedSize}] ${i + 1}/${totalWindows} (${fmtClock(offsetSec)}–${fmtClock(offsetSec + winDur)}) · ${allRawWords.length} words`,
          percent: pct,
        });

        const output = (await transcriber(slice, {
          language: whisperLang,
          task: 'transcribe',
          return_timestamps: 'word',
        })) as {
          text?: string;
          chunks?: Array<{ text?: string; timestamp?: [number | null, number | null] }>;
        };

        if (Array.isArray(output?.chunks) && output.chunks.length > 0) {
          for (const ch of output.chunks) {
            const word = String(ch.text || '').trim();
            if (!word) continue;
            const rs = Math.max(0, Number(ch.timestamp?.[0] ?? 0) || 0);
            const re = Math.max(rs + 0.04, Number(ch.timestamp?.[1] ?? rs + 0.18) || rs + 0.18);
            allRawWords.push({
              word,
              start: Number((offsetSec + Math.min(winDur, rs)).toFixed(3)),
              end: Number((offsetSec + Math.min(winDur + 0.05, re)).toFixed(3)),
            });
          }
        } else if (typeof output?.text === 'string' && output.text.trim()) {
          const toks = output.text.trim().split(/\s+/).filter(Boolean);
          const step = winDur / Math.max(1, toks.length);
          toks.forEach((word, ti) => {
            allRawWords.push({
              word,
              start: Number((offsetSec + ti * step).toFixed(3)),
              end: Number((offsetSec + (ti + 1) * step).toFixed(3)),
            });
          });
        }
      }

      const transcription = buildTranscriptionJson({
        audioPath: resolvedAudio,
        rawWords: allRawWords,
        silenceIntervals,
      });
      const jsonPath = resolvedAudio.replace(/\.[^.]+$/, '') + '_transcription.json';
      await fsp.writeFile(jsonPath, JSON.stringify(transcription, null, 4), 'utf8');

      sendEvent('complete', {
        ok: true,
        transcription,
        jsonPath,
        chunkCount: totalWindows,
        durationSec: totalDur,
        model: `local-whisper-${requestedSize}`,
      });
    } catch (err) {
      sendEvent('error', {
        message: err instanceof Error ? err.message : 'Local Whisper transcription failed.',
      });
    } finally {
      clearInterval(heartbeat);
      if (!res.writableEnded) res.end();
    }
  });

  const COMPREHENSION_STAGING_DIR = path.join(SURGERY_WORK_DIR, 'comprehension_staging');
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const DRIVE_FILE_ID_PATTERN = /^[a-zA-Z0-9_-]{6,128}$/;

  const extractTranscriptSummary = (rawText: string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error('Selected file is not valid JSON.');
    }
    let durationSec: number | null = null;
    let wordCount = 0;
    let phraseCount = 0;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      if (typeof rec.total_duration === 'number' && Number.isFinite(rec.total_duration)) {
        durationSec = Math.round(rec.total_duration * 100) / 100;
      }
      if (Array.isArray(rec.words)) wordCount = rec.words.length;
      if (Array.isArray(rec.phrases)) phraseCount = rec.phrases.length;
      if (Array.isArray(rec.segments)) phraseCount = Math.max(phraseCount, rec.segments.length);
      if (Array.isArray(rec.chunks)) phraseCount = Math.max(phraseCount, rec.chunks.length);
    }
    return { durationSec, wordCount, phraseCount };
  };

  const stageComprehensionJsonOnServer = async (rawText: string, fileName: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) throw new Error('Transcription JSON is empty.');
    const summary = extractTranscriptSummary(trimmed);
    const compacted = compactTranscriptionJsonForComprehension(trimmed);
    if (summary.phraseCount === 0) {
      try {
        const compParsed = JSON.parse(compacted.text) as Record<string, unknown>;
        if (Array.isArray(compParsed.phrases)) summary.phraseCount = compParsed.phrases.length;
      } catch {
        // leave count as-is
      }
    }
    await fsp.mkdir(COMPREHENSION_STAGING_DIR, { recursive: true });
    const jsonRefId = crypto.randomUUID();
    const stagedPath = path.resolve(COMPREHENSION_STAGING_DIR, `${jsonRefId}.json`);
    if (!stagedPath.startsWith(COMPREHENSION_STAGING_DIR + path.sep)) {
      throw new Error('Invalid staging path.');
    }
    const safeFileName = path.basename(fileName || 'transcription.json').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120) || 'transcription.json';
    const meta = {
      jsonRefId,
      fileName: safeFileName,
      originalBytes: Buffer.byteLength(trimmed, 'utf8'),
      compactedBytes: Buffer.byteLength(compacted.text, 'utf8'),
      wasCompacted: compacted.wasCompacted,
      stillExceedsLimit: compacted.stillExceedsLimit,
      durationSec: summary.durationSec,
      wordCount: summary.wordCount,
      phraseCount: summary.phraseCount,
      createdAt: new Date().toISOString(),
    };
    await fsp.writeFile(stagedPath, compacted.text, 'utf8');
    await fsp.writeFile(
      path.resolve(COMPREHENSION_STAGING_DIR, `${jsonRefId}.meta.json`),
      JSON.stringify(meta, null, 2),
      'utf8',
    );
    return meta;
  };

  const fetchDriveJsonTextServerSide = async (driveFileId: string, token: string): Promise<string> => {
    if (!DRIVE_FILE_ID_PATTERN.test(driveFileId)) {
      throw new Error('Invalid Google Drive file ID.');
    }
    if (!token) {
      throw new Error('Google Drive authorization token is required.');
    }
    const driveRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (driveRes.status === 401) {
      throw new Error('Google Drive session expired. Please reconnect Drive.');
    }
    if (!driveRes.ok) {
      throw new Error(`Could not download JSON from Google Drive (HTTP ${driveRes.status}).`);
    }
    return await driveRes.text();
  };

  // 3a) Surgery: Server-side JSON ingest & compaction (keeps multi-MB JSON out of browser state)
  app.post('/api/surgery/ingest-json', upload.single('file'), async (req, res) => {
    let tempUploadedPath: string | null = null;
    try {
      if (req.file) {
        tempUploadedPath = req.file.path;
        const rawText = await fsp.readFile(tempUploadedPath, 'utf8');
        const meta = await stageComprehensionJsonOnServer(
          rawText,
          req.file.originalname || path.basename(req.file.path),
        );
        res.json({ ok: true, ...meta });
        return;
      }

      const rawBody = await new Promise<string>((resolve, reject) => {
        let buf = '';
        let total = 0;
        const maxBodyBytes = 32 * 1024 * 1024;
        req.on('data', (chunk) => {
          total += chunk.length;
          if (total > maxBodyBytes) {
            reject(new Error('JSON payload exceeds 32 MB server limit.'));
            req.destroy();
            return;
          }
          buf += chunk;
        });
        req.on('end', () => resolve(buf));
        req.on('error', reject);
      });
      const body = rawBody
        ? (JSON.parse(rawBody) as {
            driveFileId?: string;
            fileName?: string;
            existingJsonPath?: string;
            rawJsonText?: string;
          })
        : {};

      const driveFileId = String(body.driveFileId || '').trim();
      const existingJsonPath = String(body.existingJsonPath || '').trim();
      const rawJsonText = typeof body.rawJsonText === 'string' ? body.rawJsonText : '';
      const fileName = String(body.fileName || 'transcription.json').trim();

      if (driveFileId) {
        const authHeader = String(req.headers.authorization || '');
        const token = authHeader.toLowerCase().startsWith('bearer ')
          ? authHeader.slice('bearer '.length).trim()
          : '';
        const text = await fetchDriveJsonTextServerSide(driveFileId, token);
        const meta = await stageComprehensionJsonOnServer(text, fileName);
        res.json({ ok: true, ...meta });
        return;
      }

      if (existingJsonPath) {
        const resolved = path.resolve(existingJsonPath);
        const baseResolved = path.resolve(SURGERY_WORK_DIR);
        if (!resolved.startsWith(baseResolved + path.sep)) {
          res.status(400).json({ error: 'Invalid server transcription JSON path.' });
          return;
        }
        const text = await fsp.readFile(resolved, 'utf8');
        const meta = await stageComprehensionJsonOnServer(text, path.basename(resolved));
        res.json({ ok: true, ...meta });
        return;
      }

      if (rawJsonText.trim()) {
        const meta = await stageComprehensionJsonOnServer(rawJsonText, fileName);
        res.json({ ok: true, ...meta });
        return;
      }

      res.status(400).json({
        error: 'Provide a local JSON file, Google Drive file ID, server jsonPath, or pasted JSON.',
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not ingest transcription JSON on server.',
      });
    } finally {
      if (tempUploadedPath) {
        await fsp.rm(tempUploadedPath, { force: true }).catch(() => {});
      }
    }
  });

  // 3b) Surgery: Phase 1 — Deep topic comprehension -> scattered non-linear clips JSON
  app.post('/api/surgery/comprehend', express.json({ limit: '8mb' }), async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }

    const jsonRefId = String(req.body?.jsonRefId || '').trim();
    const driveFileId = String(req.body?.driveFileId || '').trim();
    const inlineRawJson = String(req.body?.transcriptionJsonText || '').trim();
    const sourceVideo = String(req.body?.sourceVideo || 'source.mp4').trim();
    const fps = Number(req.body?.fps) || 30;

    let compactedText = '';
    let originalBytes = 0;
    let compactedBytes = 0;

    try {
      if (jsonRefId) {
        if (!UUID_PATTERN.test(jsonRefId)) {
          res.status(400).json({ error: 'Invalid transcription reference ID.' });
          return;
        }
        const stagedPath = path.resolve(COMPREHENSION_STAGING_DIR, `${jsonRefId}.json`);
        const metaPath = path.resolve(COMPREHENSION_STAGING_DIR, `${jsonRefId}.meta.json`);
        if (!stagedPath.startsWith(COMPREHENSION_STAGING_DIR + path.sep)) {
          res.status(400).json({ error: 'Invalid transcription reference path.' });
          return;
        }
        compactedText = await fsp.readFile(stagedPath, 'utf8');
        compactedBytes = Buffer.byteLength(compactedText, 'utf8');
        originalBytes = compactedBytes;
        try {
          const metaRaw = await fsp.readFile(metaPath, 'utf8');
          const metaObj = JSON.parse(metaRaw) as { originalBytes?: number };
          if (typeof metaObj.originalBytes === 'number') originalBytes = metaObj.originalBytes;
        } catch {
          // optional meta file
        }
      } else if (driveFileId) {
        const authHeader = String(req.headers.authorization || '');
        const token = authHeader.toLowerCase().startsWith('bearer ')
          ? authHeader.slice('bearer '.length).trim()
          : '';
        const fetched = await fetchDriveJsonTextServerSide(driveFileId, token);
        const compacted = compactTranscriptionJsonForComprehension(fetched);
        compactedText = compacted.text;
        originalBytes = Buffer.byteLength(fetched, 'utf8');
        compactedBytes = Buffer.byteLength(compacted.text, 'utf8');
      } else if (inlineRawJson) {
        const compacted = compactTranscriptionJsonForComprehension(inlineRawJson);
        compactedText = compacted.text;
        originalBytes = Buffer.byteLength(inlineRawJson, 'utf8');
        compactedBytes = Buffer.byteLength(compacted.text, 'utf8');
      } else {
        res.status(400).json({ error: 'Stage a transcription JSON file first (Drive, local upload, or Step 2).' });
        return;
      }
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not load staged transcription JSON.',
      });
      return;
    }

    const wantsStream =
      Boolean(req.body?.stream) ||
      String(req.headers.accept || '').toLowerCase().includes('text/event-stream');

    const runComprehension = async () => {
      const dl = await readDeepLearningFile();
      const interaction = await geminiAi.interactions.create({
        model: 'gemini-helium',
        system_instruction: [
          'You are a senior documentary & long-form video editor auditing a speech transcription JSON.',
          'Discover TRUE, rich, self-contained topics — NOT shallow hype clips.',
          'CRITICAL: Related statements on the same topic may be SCATTERED across different timestamps (if the speaker went off-topic and returned later). Group scattered segments together in logical order under one topic.',
          'Snap every segment start/end to clean pause/silence boundaries so there are zero mid-sentence cuts.',
          'Perform entry_check (first line works cold) and exit_check (last line lands on a takeaway/resolution).',
          'Keep text_preview concise (max 15 words) and notes concise so the full JSON finishes cleanly.',
          dl.comprehensionGuidelines.length > 0
            ? `LEARNED COMPREHENSION RULES (DeepLearning.json):\n- ${dl.comprehensionGuidelines.join('\n- ')}`
            : '',
          'Return ONLY valid JSON matching the schema.',
        ].filter(Boolean).join('\n'),
        input: `SOURCE_VIDEO: ${sourceVideo}\nFPS: ${fps}\nTRANSCRIPTION_JSON:\n${compactedText.slice(0, 120000)}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              source_video: { type: 'string' },
              fps: { type: 'number' },
              recommended_order: { type: 'array', items: { type: 'string' } },
              notes: { type: 'string' },
              topics: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    folder_name: { type: 'string' },
                    title_en: { type: 'string' },
                    title_fa: { type: 'string' },
                    thesis_one_line: { type: 'string' },
                    entry_check: { type: 'string' },
                    exit_check: { type: 'string' },
                    segments: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          seg_id: { type: 'string' },
                          start: { type: 'number' },
                          end: { type: 'number' },
                          role: { type: 'string', enum: ['setup', 'core', 'payoff', 'callback'] },
                          include_in_merge: { type: 'boolean' },
                          text_preview: { type: 'string' },
                        },
                        required: ['seg_id', 'start', 'end', 'role', 'include_in_merge'],
                      },
                    },
                  },
                  required: ['folder_name', 'title_en', 'thesis_one_line', 'segments'],
                },
              },
            },
            required: ['source_video', 'topics'],
          },
        },
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });
      const jsonText = extractInteractionJsonText(interaction);
      if (!jsonText) {
        throw new Error('Gemini returned an empty comprehension response. Please retry.');
      }
      let plan: unknown;
      try {
        plan = JSON.parse(jsonText);
      } catch {
        throw new Error('Gemini returned malformed topic JSON. Please try again.');
      }
      await fsp.mkdir(COMPREHENSION_STAGING_DIR, { recursive: true });
      const planId = crypto.randomUUID();
      const planPath = path.resolve(COMPREHENSION_STAGING_DIR, `plan_${planId}.json`);
      if (planPath.startsWith(COMPREHENSION_STAGING_DIR + path.sep)) {
        await fsp.writeFile(planPath, JSON.stringify(plan, null, 2), 'utf8').catch(() => {});
      }
      return { plan, planId };
    };

    if (!wantsStream) {
      try {
        const { plan, planId } = await runComprehension();
        res.json({ ok: true, plan, planId, originalBytes, compactedBytes });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Comprehension failed.' });
      }
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) clientClosed = true;
    });

    const sendEvent = (event: string, data: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const kb = Math.max(1, Math.round(compactedBytes / 1000));
    const startedAt = Date.now();
    sendEvent('progress', {
      message: `Analyzing ${kb} KB transcript on server with Gemini Helium…`,
      elapsedSec: 0,
    });

    const heartbeat = setInterval(() => {
      if (clientClosed || res.writableEnded) return;
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      res.write(': keepalive\n\n');
      sendEvent('progress', {
        message: `Analyzing ${kb} KB transcript on server with Gemini Helium… (${elapsedSec}s)`,
        elapsedSec,
      });
    }, 8_000);

    try {
      const { plan, planId } = await runComprehension();
      sendEvent('complete', { ok: true, plan, planId, originalBytes, compactedBytes });
    } catch (err) {
      sendEvent('error', {
        message: err instanceof Error ? err.message : 'Comprehension failed.',
      });
    } finally {
      clearInterval(heartbeat);
      if (!res.writableEnded) res.end();
    }
  });

  // 3c) Surgery: Phase 2 — Run lossless FFmpeg trim & merge directly inside the app server
  const TRIM_RUNS_DIR = path.join(SURGERY_WORK_DIR, 'trim_runs');

  const runFfmpegArgv = (args: string[]): Promise<void> =>
    new Promise((resolve, reject) => {
      const p = spawn('ffmpeg', args);
      let stderr = '';
      p.stderr.on('data', (d) => {
        stderr += String(d);
        if (stderr.length > 8000) stderr = stderr.slice(-8000);
      });
      p.on('error', reject);
      p.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(stderr.trim() || `FFmpeg exited with code ${code}`));
      });
    });

  app.post('/api/surgery/run-trim-merge', upload.single('media'), async (req, res) => {
    let tempUploadedVideo: string | null = null;
    let downloadedDriveVideo: string | null = null;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) clientClosed = true;
    });
    const sendEvent = (event: string, data: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const heartbeat = setInterval(() => {
      if (!clientClosed && !res.writableEnded) res.write(': keepalive\n\n');
    }, 8_000);

    try {
      await fsp.mkdir(TRIM_RUNS_DIR, { recursive: true });
      let sourceVideoPath = '';
      let sourceName = 'source.mp4';
      let plan: {
        source_video?: string;
        topics?: Array<{
          folder_name?: string;
          title_en?: string;
          segments?: Array<{
            seg_id?: string;
            start?: number;
            end?: number;
            role?: string;
            include_in_merge?: boolean;
          }>;
        }>;
      } = {};
      let tryCopyMergeFirst = true;
      let preset = 'veryslow';
      let crf = 20;

      if (req.file) {
        tempUploadedVideo = req.file.path;
        sourceVideoPath = req.file.path;
        sourceName = req.file.originalname || path.basename(req.file.path);
        const rawPlan = String(req.body?.planJson || '{}');
        plan = JSON.parse(rawPlan);
        tryCopyMergeFirst = String(req.body?.tryStreamCopyMergeFirst ?? 'true') !== 'false';
        preset = String(req.body?.preset || 'veryslow').trim() || 'veryslow';
        crf = Math.max(14, Math.min(35, Number(req.body?.crf) || 20));
      } else {
        const rawBody = await new Promise<string>((resolve, reject) => {
          let buf = '';
          let total = 0;
          req.on('data', (chunk) => {
            total += chunk.length;
            if (total > 8 * 1024 * 1024) {
              reject(new Error('Request body too large.'));
              req.destroy();
              return;
            }
            buf += chunk;
          });
          req.on('end', () => resolve(buf));
          req.on('error', reject);
        });
        const body = rawBody
          ? (JSON.parse(rawBody) as {
              driveFileId?: string;
              driveFileName?: string;
              plan?: typeof plan;
              tryStreamCopyMergeFirst?: boolean;
              preset?: string;
              crf?: number;
            })
          : {};
        plan = body.plan || {};
        tryCopyMergeFirst = body.tryStreamCopyMergeFirst !== false;
        preset = String(body.preset || 'veryslow').trim() || 'veryslow';
        crf = Math.max(14, Math.min(35, Number(body.crf) || 20));

        const driveFileId = String(body.driveFileId || '').trim();
        sourceName = String(body.driveFileName || plan.source_video || 'source.mp4').trim();
        if (!driveFileId || !DRIVE_FILE_ID_PATTERN.test(driveFileId)) {
          throw new Error('Choose a local video file or a valid Google Drive video first.');
        }
        const authHeader = String(req.headers.authorization || '');
        const token = authHeader.toLowerCase().startsWith('bearer ')
          ? authHeader.slice('bearer '.length).trim()
          : '';
        if (!token) {
          throw new Error('Google Drive authorization token is required to download the source video.');
        }
        sendEvent('progress', { message: `Downloading "${sourceName}" from Google Drive to server…`, percent: 5 });
        const driveRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media&supportsAllDrives=true`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (driveRes.status === 401) throw new Error('Google Drive session expired. Please reconnect Drive.');
        if (!driveRes.ok || !driveRes.body) {
          throw new Error(`Could not download source video from Drive (HTTP ${driveRes.status}).`);
        }
        const ext = path.extname(sourceName).replace(/[^a-zA-Z0-9.]/g, '') || '.mp4';
        downloadedDriveVideo = path.join(TRIM_RUNS_DIR, `_src_${crypto.randomUUID()}${ext}`);
        const outStream = fs.createWriteStream(downloadedDriveVideo);
        const reader = driveRes.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!outStream.write(value)) {
            await new Promise<void>((r) => outStream.once('drain', r));
          }
        }
        await new Promise<void>((r, rej) => {
          outStream.end(() => r());
          outStream.on('error', rej);
        });
        sourceVideoPath = downloadedDriveVideo;
      }

      const topics = Array.isArray(plan.topics) ? plan.topics : [];
      if (topics.length === 0) {
        throw new Error('No topics found in plan.');
      }

      const safeStem = path.basename(sourceName, path.extname(sourceName)).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 80) || 'source';
      const runId = `${safeStem}_${Date.now()}`;
      const baseDir = path.resolve(TRIM_RUNS_DIR, runId);
      if (!baseDir.startsWith(path.resolve(TRIM_RUNS_DIR) + path.sep)) {
        throw new Error('Invalid output folder.');
      }
      await fsp.mkdir(baseDir, { recursive: true });
      await fsp.writeFile(path.join(baseDir, 'comprehension_plan.json'), JSON.stringify(plan, null, 2), 'utf8');

      const ALLOWED_PRESETS = new Set(['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow']);
      const safePreset = ALLOWED_PRESETS.has(preset) ? preset : 'veryslow';

      const totalOps = Math.max(
        1,
        topics.reduce((acc, tp) => {
          const segs = (tp.segments || []).filter((s) => s.include_in_merge !== false);
          return acc + segs.length + (segs.length > 1 ? 1 : 0);
        }, 0),
      );
      let doneOps = 0;

      const outputs: Array<{
        folderName: string;
        titleEn: string;
        finalFileName: string;
        finalRelPath: string;
        finalSizeBytes: number;
        mergeMode: 'single-copy' | 'copy-merge' | 'encode-video-audio-copy';
        parts: Array<{ fileName: string; relPath: string; sizeBytes: number }>;
      }> = [];

      for (let idx = 0; idx < topics.length; idx++) {
        const topic = topics[idx];
        const prefix = String(idx + 1).padStart(2, '0');
        let folderName = String(topic.folder_name || `${prefix}_topic`)
          .trim()
          .replace(/[\\/:*?"<>|]+/g, '_')
          .replace(/^[ .]+|[ .]+$/g, '') || `${prefix}_topic`;
        if (!/^\d{2}_/.test(folderName)) {
          folderName = `${prefix}_${folderName}`;
        }
        const topicDir = path.join(baseDir, folderName);
        await fsp.mkdir(topicDir, { recursive: true });

        const segs = (topic.segments || []).filter((s) => s.include_in_merge !== false);
        if (segs.length === 0) continue;

        const finalFileName = `${folderName}.mp4`;
        const finalPath = path.join(topicDir, finalFileName);
        const partsMeta: Array<{ fileName: string; relPath: string; sizeBytes: number }> = [];
        let mergeMode: 'single-copy' | 'copy-merge' | 'encode-video-audio-copy' = 'single-copy';

        if (segs.length === 1) {
          const s = segs[0];
          const start = Math.max(0, Number(s.start) || 0);
          const dur = Math.max(0.2, (Number(s.end) || start + 0.2) - start);
          sendEvent('progress', {
            message: `[TRIM -c copy] ${finalFileName} (${start.toFixed(1)}s, ${dur.toFixed(1)}s)`,
            percent: Math.round((doneOps / totalOps) * 100),
          });
          await runFfmpegArgv([
            '-y', '-hide_banner', '-loglevel', 'error',
            '-ss', start.toFixed(3), '-i', sourceVideoPath, '-t', dur.toFixed(3),
            '-c', 'copy', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', finalPath,
          ]);
          doneOps += 1;
        } else {
          const partsDir = path.join(topicDir, 'Parts');
          await fsp.mkdir(partsDir, { recursive: true });
          const partPaths: string[] = [];

          for (let pIdx = 0; pIdx < segs.length; pIdx++) {
            const s = segs[pIdx];
            const start = Math.max(0, Number(s.start) || 0);
            const dur = Math.max(0.2, (Number(s.end) || start + 0.2) - start);
            const segId = String(s.seg_id || `SEG_${String(pIdx + 1).padStart(3, '0')}`)
              .replace(/[^a-zA-Z0-9_-]+/g, '_')
              .replace(/^_+|_+$/g, '') || `SEG_${String(pIdx + 1).padStart(3, '0')}`;
            const partName = `${folderName}_${String(pIdx + 1).padStart(2, '0')}_${segId}_${start.toFixed(2)}-${(start + dur).toFixed(2)}.mp4`;
            const partPath = path.join(partsDir, partName);
            sendEvent('progress', {
              message: `[TRIM -c copy] ${partName}`,
              percent: Math.round((doneOps / totalOps) * 100),
            });
            await runFfmpegArgv([
              '-y', '-hide_banner', '-loglevel', 'error',
              '-ss', start.toFixed(3), '-i', sourceVideoPath, '-t', dur.toFixed(3),
              '-c', 'copy', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', partPath,
            ]);
            const st = await fsp.stat(partPath);
            partPaths.push(partPath);
            partsMeta.push({
              fileName: partName,
              relPath: path.posix.join(runId, folderName, 'Parts', partName),
              sizeBytes: st.size,
            });
            doneOps += 1;
          }

          const concatListPath = path.join(partsDir, 'concat_parts.txt');
          const concatBody = partPaths
            .map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
            .join('\n') + '\n';
          await fsp.writeFile(concatListPath, concatBody, 'utf8');

          let copiedMerge = false;
          if (tryCopyMergeFirst) {
            sendEvent('progress', {
              message: `[COPY-MERGE] ${finalFileName}`,
              percent: Math.round((doneOps / totalOps) * 100),
            });
            try {
              await runFfmpegArgv([
                '-y', '-hide_banner', '-loglevel', 'error',
                '-f', 'concat', '-safe', '0', '-i', concatListPath,
                '-c', 'copy', '-movflags', '+faststart', finalPath,
              ]);
              copiedMerge = true;
              mergeMode = 'copy-merge';
            } catch {
              copiedMerge = false;
            }
          }
          if (!copiedMerge) {
            sendEvent('progress', {
              message: `[ENCODE MERGE, audio=copy] ${finalFileName}`,
              percent: Math.round((doneOps / totalOps) * 100),
            });
            await runFfmpegArgv([
              '-y', '-hide_banner', '-loglevel', 'error',
              '-f', 'concat', '-safe', '0', '-i', concatListPath,
              '-c:v', 'libx264', '-crf', String(crf), '-preset', safePreset,
              '-c:a', 'copy', '-movflags', '+faststart', finalPath,
            ]);
            mergeMode = 'encode-video-audio-copy';
          }
          doneOps += 1;
        }

        const fStat = await fsp.stat(finalPath);
        outputs.push({
          folderName,
          titleEn: String(topic.title_en || folderName),
          finalFileName,
          finalRelPath: path.posix.join(runId, folderName, finalFileName),
          finalSizeBytes: fStat.size,
          mergeMode,
          parts: partsMeta,
        });
      }

      sendEvent('complete', {
        ok: true,
        runId,
        outputDir: baseDir,
        outputs,
        planRelPath: path.posix.join(runId, 'comprehension_plan.json'),
      });
    } catch (err) {
      sendEvent('error', {
        message: err instanceof Error ? err.message : 'Server trim/merge failed.',
      });
    } finally {
      clearInterval(heartbeat);
      if (tempUploadedVideo) await fsp.rm(tempUploadedVideo, { force: true }).catch(() => {});
      if (downloadedDriveVideo) await fsp.rm(downloadedDriveVideo, { force: true }).catch(() => {});
      if (!res.writableEnded) res.end();
    }
  });

  app.get('/api/surgery/download-trim-output', (req, res) => {
    const rel = String(req.query?.path || '').trim();
    if (!rel) {
      res.status(400).json({ error: 'Missing file path.' });
      return;
    }
    const baseResolved = path.resolve(TRIM_RUNS_DIR);
    const resolved = path.resolve(baseResolved, rel);
    if (!resolved.startsWith(baseResolved + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    res.download(resolved, path.basename(resolved));
  });

  // 4) Surgery: Records.json & DeepLearning.json
  app.get('/api/surgery/learning', async (_req, res) => {
    const [records, deepLearning] = await Promise.all([
      readRecordsFile(),
      readDeepLearningFile(),
    ]);
    res.json({ ok: true, records, deepLearning });
  });

  app.post('/api/surgery/feedback', express.json({ limit: '4mb' }), async (req, res) => {
    try {
      const category = String(req.body?.category || 'general') as SurgeryRecordEntry['category'];
      const rating = (req.body?.rating === 'bad' || req.body?.rating === 'mixed'
        ? req.body.rating
        : 'good') as SurgeryRecordEntry['rating'];
      const feedback = String(req.body?.feedback || '').trim();
      const oneGoSnippet = typeof req.body?.oneGoSnippet === 'string' ? req.body.oneGoSnippet : '';
      if (!feedback) {
        res.status(400).json({ error: 'Feedback text is required.' });
        return;
      }
      const extractedParams = oneGoSnippet ? parseOneGoSnippetSummary(oneGoSnippet) : {};
      const entry: SurgeryRecordEntry = {
        id: `rec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
        category,
        rating,
        feedback,
        extractedParams,
        snippetPreview: oneGoSnippet ? oneGoSnippet.slice(0, 240) : undefined,
      };
      const records = [entry, ...(await readRecordsFile())].slice(0, 500);
      await fsp.mkdir(STYLES_DIR, { recursive: true });
      await fsp.writeFile(SURGERY_RECORDS_PATH, JSON.stringify(records, null, 2), 'utf8');

      const prevDl = await readDeepLearningFile();
      const deepLearning = await synthesizeDeepLearningWithGemini(records, prevDl);
      res.json({ ok: true, record: entry, records, deepLearning });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save feedback and evolve DeepLearning.json.' });
    }
  });

  app.post('/api/surgery/resynthesize', express.json({ limit: '1mb' }), async (_req, res) => {
    try {
      const records = await readRecordsFile();
      const prevDl = await readDeepLearningFile();
      const deepLearning = await synthesizeDeepLearningWithGemini(records, prevDl);
      res.json({ ok: true, deepLearning });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to re-synthesize DeepLearning.json.' });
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
        .filter((e) => e.isFile() && /\.json$/i.test(e.name) && !/^enginepy/i.test(e.name))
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

  // ── Persistent Saved Subtitle Style Templates (./styles/ root style bank) ──
  const STYLES_INDEX_PATH = path.join(STYLES_DIR, 'saved_styles.json');

  const safeStyleId = (raw: string): string => {
    const cleaned = String(raw || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/_{2,}/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64);
    return cleaned || 'style_custom';
  };

  const resolveStyleAssPath = (id: string): string | null => {
    const filename = `${safeStyleId(id)}.ass`;
    const target = path.resolve(STYLES_DIR, filename);
    if (!target.startsWith(STYLES_DIR + path.sep)) return null;
    return target;
  };

  const readRootSubtitleStyles = async (): Promise<SubtitleStyleTemplate[]> => {
    let list: SubtitleStyleTemplate[] = [];
    try {
      const raw = await fsp.readFile(STYLES_INDEX_PATH, 'utf8').catch(() => '[]');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        list = parsed.filter(
          (s): s is SubtitleStyleTemplate =>
            Boolean(s && typeof s === 'object' && typeof s.id === 'string' && typeof s.styleName === 'string'),
        );
      }
    } catch {
      list = [];
    }

    // Deduplicate existing entries by id while preserving order
    const byId = new Map<string, SubtitleStyleTemplate>();
    const knownAssBodies = new Set<string>();
    let dirty = false;
    for (const s of list) {
      const norm: SubtitleStyleTemplate = { ...s, isBuiltIn: false };
      if (!byId.has(norm.id)) {
        byId.set(norm.id, norm);
        if (typeof norm.rawAss === 'string' && norm.rawAss.trim()) {
          knownAssBodies.add(norm.rawAss.replace(/\r\n/g, '\n').trim());
        }
      } else {
        dirty = true;
      }
    }

    // Discover any *.ass files placed directly in ./styles/ (e.g. from GitHub pull or Colab upload)
    try {
      const entries = await fsp.readdir(STYLES_DIR, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.ass')) continue;
        const fullPath = path.resolve(STYLES_DIR, entry.name);
        if (!fullPath.startsWith(STYLES_DIR + path.sep)) continue;
        const rawAss = await fsp.readFile(fullPath, 'utf8').catch(() => '');
        const normBody = rawAss.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
        if (!normBody || knownAssBodies.has(normBody)) continue;
        const stem = path.basename(entry.name, path.extname(entry.name));
        const candidateId = safeStyleId(stem.startsWith('style_') ? stem : slugifyStyleId(stem));
        if (byId.has(candidateId)) continue;
        try {
          const parsedTpl = parseAssStyleTemplate(rawAss, entry.name);
          const finalTpl: SubtitleStyleTemplate = {
            ...parsedTpl,
            id: candidateId,
            isBuiltIn: false,
          };
          byId.set(finalTpl.id, finalTpl);
          knownAssBodies.add(normBody);
          dirty = true;
        } catch {
          // Skip invalid or non-style .ass files safely
        }
      }
    } catch {
      // ignore readdir failure
    }

    const result = Array.from(byId.values());
    if (dirty) {
      await fsp.mkdir(STYLES_DIR, { recursive: true });
      await fsp.writeFile(STYLES_INDEX_PATH, JSON.stringify(result, null, 2), 'utf8').catch(() => undefined);
    }
    return result;
  };

  app.get('/api/subtitle-styles', async (_req, res) => {
    try {
      const styles = await readRootSubtitleStyles();
      res.json({ styles, stylesDir: STYLES_DIR });
    } catch {
      res.json({ styles: [], stylesDir: STYLES_DIR });
    }
  });

  app.post('/api/subtitle-styles', express.json({ limit: '5mb' }), async (req, res) => {
    try {
      const rawStyle = req.body?.style as Partial<SubtitleStyleTemplate> | undefined;
      if (!rawStyle || typeof rawStyle !== 'object') {
        res.status(400).json({ error: 'Invalid subtitle style payload.' });
        return;
      }
      // If rawAss is provided, re-validate/normalize metadata with the canonical parser
      let style: SubtitleStyleTemplate;
      if (typeof rawStyle.rawAss === 'string' && rawStyle.rawAss.trim()) {
        const parsed = parseAssStyleTemplate(rawStyle.rawAss, String(rawStyle.name || rawStyle.styleName || 'custom_style.ass'));
        const canonicalId = safeStyleId(
          typeof rawStyle.id === 'string' && rawStyle.id.startsWith('style_')
            ? rawStyle.id
            : parsed.id,
        );
        style = {
          ...parsed,
          ...rawStyle,
          id: canonicalId,
          name: String(rawStyle.name || parsed.name).trim() || parsed.name,
          styleName: parsed.styleName,
          styleLines: parsed.styleLines,
          rawAss: parsed.rawAss,
          isBuiltIn: false,
        };
      } else if (typeof rawStyle.id === 'string' && typeof rawStyle.styleName === 'string' && Array.isArray(rawStyle.styleLines)) {
        style = {
          ...(rawStyle as SubtitleStyleTemplate),
          id: safeStyleId(rawStyle.id.startsWith('style_') ? rawStyle.id : slugifyStyleId(rawStyle.name || rawStyle.styleName)),
          isBuiltIn: false,
        };
      } else {
        res.status(400).json({ error: 'Invalid subtitle style payload.' });
        return;
      }

      const list = await readRootSubtitleStyles();
      const lowerName = style.name.trim().toLowerCase();
      const lowerStyleName = style.styleName.trim().toLowerCase();
      const next = [
        ...list.filter(
          (s) =>
            s.id !== style.id &&
            !(s.name.trim().toLowerCase() === lowerName && s.styleName.trim().toLowerCase() === lowerStyleName),
        ),
        style,
      ];
      await fsp.mkdir(STYLES_DIR, { recursive: true });
      await fsp.writeFile(STYLES_INDEX_PATH, JSON.stringify(next, null, 2), 'utf8');
      let savedAssPath: string | null = null;
      if (typeof style.rawAss === 'string' && style.rawAss.trim()) {
        const target = resolveStyleAssPath(style.id);
        if (!target) {
          res.status(400).json({ error: 'Invalid style filename.' });
          return;
        }
        await fsp.writeFile(target, style.rawAss, 'utf8');
        savedAssPath = `styles/${path.basename(target)}`;
      }
      res.json({ ok: true, style, styles: next, savedAssPath });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not save subtitle style.' });
    }
  });

  app.delete('/api/subtitle-styles/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const list = await readRootSubtitleStyles();
      const next = list.filter((s) => s.id !== id && safeStyleId(s.id) !== safeStyleId(id));
      await fsp.mkdir(STYLES_DIR, { recursive: true });
      await fsp.writeFile(STYLES_INDEX_PATH, JSON.stringify(next, null, 2), 'utf8');
      const assFile = resolveStyleAssPath(id);
      if (assFile) {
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

  // Extract audio from uploaded video (or saved temp_audio/ or temp_projects/ file) using strictly FFmpeg -vn -c:a copy (zero re-encoding).
  app.post('/api/extract-audio', upload.single('media'), async (req, res) => {
    const uploadedPath = req.file?.path;
    let outputPath: string | null = null;
    try {
      let inputPath: string | undefined = uploadedPath;
      let originalName = req.file?.originalname || '';
      const rawSavedPath = typeof req.body?.savedPath === 'string' ? req.body.savedPath.trim() : '';
      const rawFilename = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
      const rawProjectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
      const reqStartMs = Date.now();

      if (!inputPath && rawSavedPath) {
        const cleanRel = rawSavedPath.replace(/\\/g, '/').replace(/^\/+/, '');
        if (cleanRel.startsWith('temp_projects/')) {
          const parts = cleanRel.split('/');
          if (parts.length >= 3) {
            const pDir = path.resolve(PROJECTS_DIR, path.basename(parts[1]));
            const resolved = path.resolve(pDir, path.basename(parts.slice(2).join('/')));
            if (resolved.startsWith(PROJECTS_DIR + path.sep) && fs.existsSync(resolved)) {
              inputPath = resolved;
              originalName = path.basename(resolved);
            }
          }
        } else {
          const cleanName = path.basename(cleanRel);
          const resolved = path.resolve(EXTRACTED_DIR, cleanName);
          if (resolved.startsWith(EXTRACTED_DIR + path.sep) && fs.existsSync(resolved)) {
            inputPath = resolved;
            originalName = cleanName;
          }
        }
      }

      if (!inputPath && rawFilename) {
        const safeBase = path.basename(rawFilename).replace(/[^a-zA-Z0-9_.\- ]+/g, '_').replace(/\s+/g, '_');
        if (rawProjectId) {
          const pDir = path.resolve(PROJECTS_DIR, path.basename(rawProjectId));
          const pCand = path.resolve(pDir, safeBase);
          if (pCand.startsWith(PROJECTS_DIR + path.sep) && fs.existsSync(pCand)) {
            inputPath = pCand;
            originalName = safeBase;
          }
        }
        if (!inputPath) {
          const eCand = path.resolve(EXTRACTED_DIR, safeBase);
          if (eCand.startsWith(EXTRACTED_DIR + path.sep) && fs.existsSync(eCand)) {
            inputPath = eCand;
            originalName = safeBase;
          }
        }
      }

      if (!inputPath) {
        res.status(400).json({ error: 'No media file found on server. Upload the video first.' });
        return;
      }

      const extracted = await extractAudioStreamCopy(inputPath);
      const elapsedMs = Date.now() - reqStartMs;
      console.log(`[ASS EQ Studio] Audio extracted in ${elapsedMs}ms (${extracted.codec} -> ${extracted.ext}, ${extracted.method})`);
      outputPath = extracted.outputPath;
      const baseName = path.basename(originalName || 'media', path.extname(originalName || ''));

      res.setHeader('Content-Type', extracted.mime);
      res.setHeader('X-Extracted-Codec', extracted.codec);
      res.setHeader('X-Extracted-Ext', extracted.ext);
      res.setHeader('X-FFmpeg-Method', extracted.method);
      res.setHeader('X-Extract-Elapsed-Ms', String(elapsedMs));

      // Save a persistent stream-copied file inside ./temp_audio/ for reuse on PC & AI transcription
      const savedName = safeExtractedFilename(originalName || 'video', extracted.ext);
      const savedPath = path.join(EXTRACTED_DIR, savedName);
      if (savedPath.startsWith(EXTRACTED_DIR + path.sep)) {
        try {
          await fsp.copyFile(extracted.outputPath, savedPath);
          const cmdPreview = `ffmpeg -y -i "${originalName || 'input.mp4'}" -vn -map ${extracted.streamSpec} -c:a copy "${path.join('temp_audio', savedName)}"`;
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
      await unlinkSafe(uploadedPath);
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

  // STYLE_CACHE_DIR is initialized at module top-level.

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

  // Fetch full video or image file from a direct URL or public Google Drive link into server disk only.
  // When metaOnly=1 (default for preview), returns tiny JSON metadata so the browser never downloads the full video.
  app.post('/api/fetch-media-url', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const slot = req.body?.slot === 'bg' ? 'bg' : 'main';
    const metaOnly = req.query.metaOnly === '1' || req.body?.metaOnly === true;
    const rawProjectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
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

    const maxMbLabel = Math.round(MAX_REMOTE_BYTES / (1024 * 1024));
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
              ? 'Google Drive returned a web page instead of the file. Make sure sharing is set to "Anyone with the link" (Viewer), or use the Google Drive picker button while signed in.'
              : 'That URL returned a web page instead of a direct video or image file.',
        });
        return;
      }

      const contentLength = Number(remoteRes.headers.get('content-length') || '0');
      if (contentLength > MAX_REMOTE_BYTES) {
        res.status(413).json({ error: `Remote file exceeds the ${maxMbLabel} MB server limit.` });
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
            res.status(413).json({ error: `Remote file exceeds the ${maxMbLabel} MB server limit.` });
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

      const probeText = headerProbe.toString('utf8').trimStart().toLowerCase();
      if (probeText.startsWith('<!doctype html') || probeText.startsWith('<html')) {
        res.status(422).json({
          error:
            normalized.source === 'gdrive'
              ? 'Google Drive returned a sign-in or quota page instead of the video. Confirm "Anyone with the link" (Viewer) is enabled or use the Google Drive picker button.'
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
      if (!REMOTE_MIME_BY_EXT[ext] && magic?.ext) {
        safeName = `${safeName.replace(/\.+$/, '')}${magic.ext}`.slice(0, 96);
        ext = magic.ext;
      }

      let resolvedMime = rawCt && (rawCt.startsWith('video/') || rawCt.startsWith('image/')) ? rawCt : '';
      if (!resolvedMime) resolvedMime = magic?.mime || REMOTE_MIME_BY_EXT[ext] || '';
      if (!resolvedMime || (!resolvedMime.startsWith('video/') && !resolvedMime.startsWith('image/'))) {
        res.status(422).json({
          error: `Unsupported remote file type (${rawCt || 'unknown'}). Provide a direct video (MP4/MOV/WebM/MKV) or image (PNG/JPG/WebP/GIF) URL.`,
        });
        return;
      }

      const projDir = rawProjectId ? resolveProjectDir(rawProjectId) : null;
      const destDir = projDir || EXTRACTED_DIR;
      await fsp.mkdir(destDir, { recursive: true });
      const targetPath = path.resolve(destDir, safeName);
      if (!targetPath.startsWith(destDir + path.sep)) {
        res.status(400).json({ error: 'Invalid target filename.' });
        return;
      }
      await fsp.copyFile(tempDownloadPath, targetPath);
      const savedRelPath = path.relative(process.cwd(), targetPath).replace(/\\/g, '/');

      if (metaOnly) {
        const meta = await probeMediaMetaWithFfprobe(targetPath);
        res.json({
          ok: true,
          savedPath: savedRelPath,
          filename: safeName,
          mime: resolvedMime,
          width: meta.width,
          height: meta.height,
          duration: meta.duration,
          sizeBytes: bytesRead,
        });
        return;
      }

      res.setHeader('Content-Type', resolvedMime);
      res.setHeader('X-Saved-Media-Path', savedRelPath);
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

  // Server-only Google Drive media import using client-supplied OAuth Bearer token (never stored on server).
  // Downloads straight from Google Drive v3 API to server disk so the browser never downloads the full video.
  app.post('/api/import-drive-media', async (req, res) => {
    const authHeader = String(req.headers.authorization || '').trim();
    if (!/^Bearer\s+.+/i.test(authHeader)) {
      res.status(401).json({ error: 'Missing Google Drive authorization token. Please sign in to Google Drive again.' });
      return;
    }
    const fileId = typeof req.body?.fileId === 'string' ? req.body.fileId.trim() : '';
    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : '';
    const slot = req.body?.slot === 'bg' ? 'bg' : 'main';
    const rawProjectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    if (!fileId || !/^[a-zA-Z0-9_-]{8,128}$/.test(fileId)) {
      res.status(400).json({ error: 'Invalid Google Drive file ID.' });
      return;
    }

    const maxMbLabel = Math.round(MAX_REMOTE_BYTES / (1024 * 1024));
    let tempDownloadPath: string | null = null;
    try {
      const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
      const driveRes = await fetch(driveUrl, {
        method: 'GET',
        headers: { Authorization: authHeader },
        signal: AbortSignal.timeout(180000),
      });
      if (driveRes.status === 401) {
        res.status(401).json({ error: 'Google Drive session expired. Please reconnect Google Drive.' });
        return;
      }
      if (driveRes.status === 403) {
        res.status(403).json({ error: 'Google Drive denied access to this file. Check permissions or download quota.' });
        return;
      }
      if (driveRes.status === 404) {
        res.status(404).json({ error: 'Google Drive file was not found.' });
        return;
      }
      if (!driveRes.ok) {
        res.status(502).json({ error: `Google Drive returned HTTP ${driveRes.status}.` });
        return;
      }

      const contentLength = Number(driveRes.headers.get('content-length') || '0');
      if (contentLength > MAX_REMOTE_BYTES) {
        res.status(413).json({ error: `Drive file exceeds the ${maxMbLabel} MB server limit.` });
        return;
      }
      if (!driveRes.body) {
        res.status(502).json({ error: 'Empty response from Google Drive.' });
        return;
      }

      tempDownloadPath = safeTempPath('.drive_dl');
      const writeStream = fs.createWriteStream(tempDownloadPath);
      let bytesRead = 0;
      let headerProbe = Buffer.alloc(0);

      const reader = driveRes.body.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          bytesRead += value.byteLength;
          if (bytesRead > MAX_REMOTE_BYTES) {
            reader.cancel().catch(() => undefined);
            writeStream.destroy();
            res.status(413).json({ error: `Drive file exceeds the ${maxMbLabel} MB server limit.` });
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
        res.status(422).json({ error: 'Downloaded Drive file was empty.' });
        return;
      }

      const probeText = headerProbe.toString('utf8').trimStart().toLowerCase();
      if (probeText.startsWith('<!doctype html') || probeText.startsWith('<html')) {
        res.status(422).json({ error: 'Google Drive returned an HTML page instead of media bytes.' });
        return;
      }

      const magic = detectMediaTypeFromHeaderBytes(headerProbe);
      let safeName = path
        .basename(rawName || `${slot}_drive_media${magic?.ext || '.mp4'}`)
        .replace(/[^a-zA-Z0-9_.\- ]+/g, '_')
        .replace(/\s+/g, '_')
        .slice(0, 96);
      if (!safeName || safeName === '.' || safeName === '..') {
        safeName = `${slot}_drive_media${magic?.ext || '.mp4'}`;
      }
      let ext = path.extname(safeName).toLowerCase();
      if (!REMOTE_MIME_BY_EXT[ext] && magic?.ext) {
        safeName = `${safeName.replace(/\.+$/, '')}${magic.ext}`.slice(0, 96);
        ext = magic.ext;
      }

      const headerCt = (driveRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const resolvedMime =
        (rawMime && (rawMime.startsWith('video/') || rawMime.startsWith('image/')) ? rawMime : '') ||
        (headerCt && (headerCt.startsWith('video/') || headerCt.startsWith('image/')) ? headerCt : '') ||
        magic?.mime ||
        REMOTE_MIME_BY_EXT[ext] ||
        'video/mp4';

      const projDir = rawProjectId ? resolveProjectDir(rawProjectId) : null;
      const destDir = projDir || EXTRACTED_DIR;
      await fsp.mkdir(destDir, { recursive: true });
      const targetPath = path.resolve(destDir, safeName);
      if (!targetPath.startsWith(destDir + path.sep)) {
        res.status(400).json({ error: 'Invalid target filename.' });
        return;
      }
      await fsp.copyFile(tempDownloadPath, targetPath);
      const savedRelPath = path.relative(process.cwd(), targetPath).replace(/\\/g, '/');
      const meta = await probeMediaMetaWithFfprobe(targetPath);

      res.json({
        ok: true,
        savedPath: savedRelPath,
        filename: safeName,
        mime: resolvedMime,
        width: meta.width,
        height: meta.height,
        duration: meta.duration,
        sizeBytes: bytesRead,
      });
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to import media from Google Drive.',
        });
      }
    } finally {
      await unlinkSafe(tempDownloadPath);
    }
  });

  // Chunked HTTP 206 Range streaming for server-saved media so the browser never downloads the full video upfront.
  // Caps open-ended single-range reads (e.g. `bytes=0-`) to 2 MB chunks for lightweight preview buffering.
  const MAX_OPEN_RANGE_CHUNK = 2 * 1024 * 1024;
  app.get('/api/media-stream', async (req, res) => {
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
    const resolved = resolveSafeMediaFilePath(rawPath);
    if (!resolved) {
      res.status(400).json({ error: 'Invalid media path.' });
      return;
    }
    let stat: fs.Stats;
    try {
      stat = await fsp.stat(resolved);
      if (!stat.isFile()) {
        res.status(404).json({ error: 'Media file not found.' });
        return;
      }
    } catch {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }

    const total = stat.size;
    const ext = path.extname(resolved).toLowerCase();
    const contentType = REMOTE_MIME_BY_EXT[ext] || 'application/octet-stream';
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');

    const rangeHeader = String(req.headers.range || '').trim();
    if (!rangeHeader) {
      // Even without a Range header, serve images normally; for video return first chunk or full file if small.
      if (contentType.startsWith('image/') || total <= MAX_OPEN_RANGE_CHUNK) {
        res.setHeader('Content-Length', String(total));
        fs.createReadStream(resolved).pipe(res);
        return;
      }
      const end = Math.min(total - 1, MAX_OPEN_RANGE_CHUNK - 1);
      res.status(206);
      res.setHeader('Content-Range', `bytes 0-${end}/${total}`);
      res.setHeader('Content-Length', String(end + 1));
      fs.createReadStream(resolved, { start: 0, end }).pipe(res);
      return;
    }

    const m = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
    if (!m) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    let start = m[1] ? Number(m[1]) : 0;
    let end = m[2] ? Number(m[2]) : total - 1;
    if (!m[1] && m[2]) {
      // suffix range bytes=-N
      const suffix = Math.min(total, Number(m[2]) || 0);
      start = Math.max(0, total - suffix);
      end = total - 1;
    } else if (!m[2] && contentType.startsWith('video/')) {
      // Cap open-ended video ranges to 2 MB so preview buffers strictly in small chunks
      end = Math.min(total - 1, start + MAX_OPEN_RANGE_CHUNK - 1);
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    end = Math.min(total - 1, end);

    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(end - start + 1));
    const stream = fs.createReadStream(resolved, { start, end });
    req.on('close', () => stream.destroy());
    stream.pipe(res);
  });

  // Lightweight VK.com-style timeline thumbnail strip (cached 160x90 JPEGs generated on server)
  const THUMBS_CACHE_ROOT = path.resolve(EXTRACTED_DIR, '_thumbs');
  app.get('/api/video-thumbnails', async (req, res) => {
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
    const countReq = Number(req.query.count || 12);
    const count = Math.max(4, Math.min(20, Number.isFinite(countReq) ? Math.round(countReq) : 12));
    const resolved = resolveSafeMediaFilePath(rawPath);
    if (!resolved) {
      res.status(400).json({ error: 'Invalid video path.' });
      return;
    }
    if (!serverCaps.ffmpegCopy) {
      res.status(503).json({ error: 'FFmpeg is unavailable on server for thumbnail generation.' });
      return;
    }
    let stat: fs.Stats;
    try {
      stat = await fsp.stat(resolved);
      if (!stat.isFile()) {
        res.status(404).json({ error: 'Video file not found.' });
        return;
      }
    } catch {
      res.status(404).json({ error: 'Video file not found.' });
      return;
    }

    const meta = await probeMediaMetaWithFfprobe(resolved);
    const duration = meta.duration > 0.2 ? meta.duration : 0;
    if (duration <= 0) {
      res.json({ duration: 0, width: meta.width, height: meta.height, thumbs: [] });
      return;
    }

    const cacheHash = crypto
      .createHash('sha1')
      .update(`${resolved}|${stat.size}|${Math.round(stat.mtimeMs)}|${count}`)
      .digest('hex')
      .slice(0, 20);
    const cacheDir = path.resolve(THUMBS_CACHE_ROOT, cacheHash);
    await fsp.mkdir(cacheDir, { recursive: true });

    const thumbs: Array<{ timeSec: number; url: string }> = [];
    for (let i = 0; i < count; i++) {
      const timeSec = Number(((duration * (i + 0.5)) / count).toFixed(2));
      const fileName = `t_${String(i).padStart(2, '0')}.jpg`;
      const outFile = path.resolve(cacheDir, fileName);
      if (!fs.existsSync(outFile)) {
        const args = [
          '-y',
          '-loglevel',
          'error',
          '-ss',
          String(timeSec),
          '-i',
          resolved,
          '-frames:v',
          '1',
          '-an',
          '-vf',
          'scale=160:-2',
          '-q:v',
          '8',
          outFile,
        ];
        const r = await runCommand('ffmpeg', args, 10000);
        if (r.code !== 0 || !fs.existsSync(outFile)) continue;
      }
      thumbs.push({
        timeSec,
        url: `/api/video-thumb-file/${cacheHash}/${fileName}`,
      });
    }

    res.json({
      duration,
      width: meta.width,
      height: meta.height,
      thumbs,
    });
  });

  app.get('/api/video-thumb-file/:hash/:file', (req, res) => {
    const hash = String(req.params.hash || '');
    const file = String(req.params.file || '');
    if (!/^[a-f0-9]{16,40}$/.test(hash) || !/^t_\d{2}\.jpg$/.test(file)) {
      res.status(400).end();
      return;
    }
    const target = path.resolve(THUMBS_CACHE_ROOT, hash, file);
    if (!target.startsWith(THUMBS_CACHE_ROOT + path.sep) || !fs.existsSync(target)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    fs.createReadStream(target).pipe(res);
  });

  // Extract a single lightweight scrubbed preview JPEG frame from a server-saved video
  app.get('/api/video-frame', async (req, res) => {
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
    const timeReq = Number(req.query.timeSec || 0);
    const timeSec = Math.max(0, Number.isFinite(timeReq) ? timeReq : 0);
    const resolved = resolveSafeMediaFilePath(rawPath);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Video file not found.' });
      return;
    }
    if (!serverCaps.ffmpegCopy) {
      res.status(503).json({ error: 'FFmpeg is unavailable on server.' });
      return;
    }
    const tmpFrame = safeTempPath('.jpg');
    try {
      const r = await runCommand(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-ss',
          timeSec.toFixed(2),
          '-i',
          resolved,
          '-frames:v',
          '1',
          '-an',
          '-vf',
          "scale='min(640,iw)':-2",
          '-q:v',
          '6',
          tmpFrame,
        ],
        15000,
      );
      if (r.code !== 0 || !fs.existsSync(tmpFrame)) {
        res.status(422).json({ error: 'Could not extract frame.' });
        return;
      }
      const data = await fsp.readFile(tmpFrame);
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=60');
      res.setHeader('Content-Length', String(data.byteLength));
      res.send(data);
    } finally {
      await unlinkSafe(tmpFrame);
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
      const rawProjectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
      const rawFilename = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';

      if (!sourcePath && (rawSavedPath || rawFilename)) {
        const candidates: string[] = [];
        if (rawSavedPath) {
          const safeFromRel = resolveSafeMediaFilePath(rawSavedPath);
          if (safeFromRel) candidates.push(safeFromRel);
          const cleanRel = rawSavedPath.replace(/\\/g, '/').replace(/^\/+/, '');
          const cleanName = path.basename(cleanRel);
          if (rawProjectId) {
            const pDir = resolveProjectDir(rawProjectId);
            if (pDir) candidates.push(path.resolve(pDir, cleanName));
          }
          candidates.push(path.resolve(EXTRACTED_DIR, cleanName));
        }
        if (rawFilename) {
          const cleanFile = path.basename(rawFilename);
          if (rawProjectId) {
            const pDir = resolveProjectDir(rawProjectId);
            if (pDir) candidates.push(path.resolve(pDir, cleanFile));
          }
          candidates.push(path.resolve(EXTRACTED_DIR, cleanFile));
        }
        for (const cand of candidates) {
          const safe = resolveSafeMediaFilePath(cand);
          if (safe && fs.existsSync(safe) && fs.statSync(safe).isFile()) {
            sourcePath = safe;
            sourceLabel = path.basename(safe);
            break;
          }
        }
        // Fallback: check inside any existing temp_projects/<id>/<basename> folder
        if (!sourcePath) {
          const lookupName = path.basename(rawSavedPath || rawFilename);
          if (lookupName && lookupName !== '.' && lookupName !== '..') {
            try {
              const projEntries = await fsp.readdir(PROJECTS_DIR, { withFileTypes: true });
              for (const ent of projEntries) {
                if (!ent.isDirectory()) continue;
                const cand = path.resolve(PROJECTS_DIR, ent.name, lookupName);
                if (cand.startsWith(PROJECTS_DIR + path.sep) && fs.existsSync(cand) && fs.statSync(cand).isFile()) {
                  sourcePath = cand;
                  sourceLabel = lookupName;
                  break;
                }
              }
            } catch {
              // ignore directory scan errors
            }
          }
        }
        if (!sourcePath) {
          res.status(404).json({
            error: `Selected media file ("${path.basename(rawSavedPath || rawFilename)}") was not found in temp_audio/ or temp_projects/.`,
          });
          return;
        }
      }

      if (!sourcePath) {
        res.status(400).json({ error: 'No audio or video file provided. Load a main video or choose a media file first.' });
        return;
      }

      const rawLang = typeof req.body?.language === 'string' ? req.body.language.trim() : '';
      const safeLang = rawLang.replace(/[^a-zA-Z0-9\s\-()]/g, '').slice(0, 40);
      const maxWordsPerLine = clampMaxWordsPerLine(req.body?.maxWordsPerLine, 4);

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
        `STRICT RULE: Keep AT MOST ${maxWordsPerLine} word${maxWordsPerLine === 1 ? '' : 's'} per subtitle segment/line (1 to ${maxWordsPerLine} words max). ` +
        `TIMING RULE: Preserve exact audio-matched timestamps for every short cue — fewer words in a line means a SOONER end_sec that ends right when those exact words finish being spoken (never stretch a short cue across extra words or silence). ` +
        `Prefer natural phrase pauses where possible without ever exceeding ${maxWordsPerLine} words. ` +
        `Skip pure silence or instrumental music with no speech. If there is no speech at all, return [].`;

      const interaction = await geminiAi.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          `You are a precise audio subtitle transcriber. Return ONLY a JSON array of subtitle segments with accurate monotonic numeric timestamps start_sec and end_sec (in seconds) and verbatim text. Strictly limit EVERY segment text to at most ${maxWordsPerLine} words and end each segment at the exact moment those words finish being spoken. Never hallucinate words during silence.`,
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
      const normalized = normalizeGeminiSegmentsToSrt(rawOutput, durationSec, maxWordsPerLine);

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
              maxWordsPerLine,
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
        maxWordsPerLine,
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

  // ── Update #5: AI Background Provider Status, Concept Planner & Stock Search ──
  // NOTE: POST /api/generate-srt-gemini above (model: 'gemini-helium') is intentionally UNTOUCHED.

  app.get('/api/ai/providers', (_req, res) => {
    const hasKey = (name: string) => Boolean(process.env[name] && process.env[name]!.trim().length > 0);
    res.json({
      ok: true,
      transcriptionModel: 'gemini-helium',
      geminiConfigured: hasKey('GEMINI_API_KEY'),
      providers: [
        {
          id: 'coverr',
          label: 'Coverr',
          supportsVideo: true,
          supportsImage: true,
          requiresKey: true,
          envVar: 'COVERR_API_KEY',
          configured: hasKey('COVERR_API_KEY'),
          note: 'HD stock video & poster backgrounds (recommended Pexels replacement).',
        },
        {
          id: 'pixabay',
          label: 'Pixabay',
          supportsVideo: true,
          supportsImage: true,
          requiresKey: true,
          envVar: 'PIXABAY_API_KEY',
          configured: hasKey('PIXABAY_API_KEY'),
          note: 'Free stock video loops and vertical photos.',
        },
        {
          id: 'unsplash',
          label: 'Unsplash',
          supportsVideo: false,
          supportsImage: true,
          requiresKey: true,
          envVar: 'UNSPLASH_ACCESS_KEY',
          configured: hasKey('UNSPLASH_ACCESS_KEY'),
          note: 'High-resolution vertical photography.',
        },
        {
          id: 'vecteezy',
          label: 'Vecteezy',
          supportsVideo: true,
          supportsImage: true,
          requiresKey: true,
          envVar: 'VECTEEZY_API_KEY',
          configured: hasKey('VECTEEZY_ACCOUNT_ID') && hasKey('VECTEEZY_API_KEY'),
          note: 'Stock videos & photos via Vecteezy API v2 (set VECTEEZY_ACCOUNT_ID + VECTEEZY_API_KEY).',
        },
        {
          id: 'wikimedia',
          label: 'Wikimedia Commons',
          supportsVideo: false,
          supportsImage: true,
          requiresKey: false,
          envVar: null,
          configured: true,
          note: 'No API key required (images only).',
        },
      ],
    });
  });

  // ── Playable Free/Instrumental Background Music Search & Proxy ──
  const MUSIC_AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac', '.opus']);
  const AUDIO_MIME_BY_EXT: Record<string, string> = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
    '.aac': 'audio/aac',
    '.opus': 'audio/ogg',
  };

  app.get('/api/audio-proxy', async (req, res) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
      if (!rawUrl) {
        res.status(400).json({ error: 'Missing url parameter.' });
        return;
      }
      await assertSafeExternalUrl(rawUrl);
      const upstream = await fetchExternalWithSafeRedirects(rawUrl);
      if (!upstream.ok) {
        res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).json({
          error: `Upstream audio returned HTTP ${upstream.status}.`,
        });
        return;
      }
      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      const urlPath = (() => {
        try {
          return new URL(rawUrl).pathname.toLowerCase();
        } catch {
          return '';
        }
      })();
      const ext = path.extname(urlPath);
      const looksAudio =
        ct.startsWith('audio/') ||
        ct === 'application/ogg' ||
        ct === 'application/octet-stream' ||
        MUSIC_AUDIO_EXTS.has(ext);
      if (!looksAudio) {
        res.status(415).json({ error: 'Remote URL does not appear to be an audio stream.' });
        return;
      }
      const maxProxyBytes = 60 * 1024 * 1024;
      const cl = Number(upstream.headers.get('content-length') || 0);
      if (cl > maxProxyBytes) {
        res.status(413).json({ error: 'Audio file exceeds 60 MB proxy limit.' });
        return;
      }
      const outMime = ct.startsWith('audio/') ? ct : AUDIO_MIME_BY_EXT[ext] || 'audio/mpeg';
      res.setHeader('Content-Type', outMime);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=1800');
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.byteLength > maxProxyBytes) {
        res.status(413).json({ error: 'Audio file exceeds 60 MB proxy limit.' });
        return;
      }
      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';
      if (rangeHeader.startsWith('bytes=')) {
        const parts = rangeHeader.replace('bytes=', '').split('-');
        const start = Math.max(0, parseInt(parts[0] || '0', 10) || 0);
        const end = parts[1] ? Math.min(buf.byteLength - 1, parseInt(parts[1], 10) || buf.byteLength - 1) : buf.byteLength - 1;
        if (start <= end && start < buf.byteLength) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${buf.byteLength}`);
          res.setHeader('Content-Length', String(end - start + 1));
          res.send(buf.subarray(start, end + 1));
          return;
        }
      }
      res.setHeader('Content-Length', String(buf.byteLength));
      res.send(buf);
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : 'Failed to proxy audio.' });
    }
  });

  app.post('/api/ai/search-music', async (req, res) => {
    try {
      const rawQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
      const provider = typeof req.body?.provider === 'string' ? req.body.provider.trim().toLowerCase() : 'auto';
      const instrumentalOnly = req.body?.instrumentalOnly !== false;
      if (!rawQuery) {
        res.status(400).json({ error: 'Enter a music search keyword first.' });
        return;
      }
      const query = rawQuery.slice(0, 120);
      const effectiveQuery =
        instrumentalOnly && !/\b(instrumental|ambient|drone|piano|strings|oud|lo-fi|lofi|underscore|no vocals)\b/i.test(query)
          ? `${query} instrumental`
          : query;

      interface MusicCandidate {
        id: string;
        provider: string;
        title: string;
        artist?: string;
        durationSec?: number;
        license?: string;
        ext: string;
        downloadUrl: string;
        streamUrl: string;
        requiresKeyEnv?: string;
      }

      const candidates: MusicCandidate[] = [];
      const warnings: string[] = [];
      const freesoundKey = (process.env.FREESOUND_API_KEY || '').trim();
      const jamendoId = (process.env.JAMENDO_CLIENT_ID || '').trim();

      const wantProvider = (id: string) => provider === 'auto' || provider === id;

      // 1) Wikimedia Commons audio search (no API key required)
      if (wantProvider('wikimedia')) {
        try {
          const wmUrl = new URL('https://commons.wikimedia.org/w/api.php');
          wmUrl.searchParams.set('action', 'query');
          wmUrl.searchParams.set('format', 'json');
          wmUrl.searchParams.set('generator', 'search');
          wmUrl.searchParams.set('gsrnamespace', '6');
          wmUrl.searchParams.set('gsrlimit', '12');
          wmUrl.searchParams.set('gsrsearch', `filetype:audio ${effectiveQuery}`);
          wmUrl.searchParams.set('prop', 'imageinfo');
          wmUrl.searchParams.set('iiprop', 'url|mime|size|extmetadata');
          const r = await fetch(wmUrl.toString(), {
            headers: { 'User-Agent': 'ASS-EQ-Studio/1.0 (https://github.com/toegewijd0/ASS---Template)' },
          });
          if (r.ok) {
            const d = (await r.json()) as {
              query?: {
                pages?: Record<
                  string,
                  {
                    pageid?: number;
                    title?: string;
                    imageinfo?: Array<{
                      url?: string;
                      mime?: string;
                      duration?: number;
                      extmetadata?: {
                        LicenseShortName?: { value?: string };
                        Artist?: { value?: string };
                      };
                    }>;
                  }
                >;
              };
            };
            for (const page of Object.values(d.query?.pages || {})) {
              const info = page.imageinfo?.[0];
              const fileUrl = String(info?.url || '').trim();
              if (!fileUrl) continue;
              const ext = (path.extname(new URL(fileUrl).pathname).toLowerCase() || '.ogg');
              if (!MUSIC_AUDIO_EXTS.has(ext)) continue;
              const cleanTitle = String(page.title || 'Wikimedia Track')
                .replace(/^File:/i, '')
                .replace(/\.[a-z0-9]+$/i, '')
                .replace(/_/g, ' ')
                .trim();
              if (instrumentalOnly && /\b(speech|interview|lecture|podcast|pronunciation|spoken|reading|sermon)\b/i.test(cleanTitle)) {
                continue;
              }
              const artistRaw = String(info?.extmetadata?.Artist?.value || '').replace(/<[^>]+>/g, '').trim().slice(0, 60);
              const license = String(info?.extmetadata?.LicenseShortName?.value || 'CC / Public Domain').replace(/<[^>]+>/g, '').trim().slice(0, 40);
              candidates.push({
                id: `wm_${page.pageid || Math.random().toString(36).slice(2, 8)}`,
                provider: 'wikimedia',
                title: cleanTitle || 'Wikimedia Audio',
                artist: artistRaw || undefined,
                durationSec: typeof info?.duration === 'number' ? info.duration : undefined,
                license,
                ext,
                downloadUrl: fileUrl,
                streamUrl: `/api/audio-proxy?url=${encodeURIComponent(fileUrl)}`,
              });
            }
          } else {
            warnings.push(`Wikimedia Commons returned HTTP ${r.status}`);
          }
        } catch (err) {
          warnings.push(`Wikimedia audio search error: ${err instanceof Error ? err.message : 'failed'}`);
        }
      }

      // 2) Internet Archive audio search (no API key required)
      if (wantProvider('archive')) {
        try {
          const iaUrl = new URL('https://archive.org/advancedsearch.php');
          const safeQ = effectiveQuery.replace(/["'()]/g, ' ').trim();
          iaUrl.searchParams.set('q', `mediatype:(audio) AND (${safeQ}) AND -subject:(podcast OR audiobook OR speech OR lecture)`);
          iaUrl.searchParams.append('fl[]', 'identifier');
          iaUrl.searchParams.append('fl[]', 'title');
          iaUrl.searchParams.append('fl[]', 'creator');
          iaUrl.searchParams.append('fl[]', 'licenseurl');
          iaUrl.searchParams.set('rows', '8');
          iaUrl.searchParams.set('output', 'json');
          const r = await fetch(iaUrl.toString(), {
            headers: { 'User-Agent': 'ASS-EQ-Studio/1.0' },
          });
          if (r.ok) {
            const d = (await r.json()) as {
              response?: {
                docs?: Array<{ identifier?: string; title?: string; creator?: string | string[]; licenseurl?: string }>;
              };
            };
            const docs = Array.isArray(d.response?.docs) ? d.response!.docs!.slice(0, 6) : [];
            const metaResults = await Promise.allSettled(
              docs.map(async (doc) => {
                const id = String(doc.identifier || '').trim();
                if (!id) return null;
                const mr = await fetch(`https://archive.org/metadata/${encodeURIComponent(id)}/files`, {
                  headers: { 'User-Agent': 'ASS-EQ-Studio/1.0' },
                });
                if (!mr.ok) return null;
                const md = (await mr.json()) as {
                  result?: Array<{ name?: string; format?: string; length?: string; size?: string }>;
                };
                const mp3 = (md.result || []).find((f) => {
                  const nm = String(f.name || '').toLowerCase();
                  const sz = Number(f.size || 0);
                  return (nm.endsWith('.mp3') || nm.endsWith('.ogg')) && sz > 20_000 && sz < 45_000_000;
                });
                if (!mp3 || !mp3.name) return null;
                const ext = path.extname(mp3.name).toLowerCase() || '.mp3';
                const dlUrl = `https://archive.org/download/${encodeURIComponent(id)}/${mp3.name.split('/').map(encodeURIComponent).join('/')}`;
                const durRaw = Number(mp3.length);
                const creator = Array.isArray(doc.creator) ? doc.creator.join(', ') : String(doc.creator || '');
                return {
                  id: `ia_${id}`,
                  provider: 'archive',
                  title: String(doc.title || mp3.name).trim().slice(0, 100),
                  artist: creator.trim().slice(0, 60) || undefined,
                  durationSec: Number.isFinite(durRaw) && durRaw > 0 ? durRaw : undefined,
                  license: doc.licenseurl ? 'CC / Archive.org' : 'Archive.org Audio',
                  ext,
                  downloadUrl: dlUrl,
                  streamUrl: `/api/audio-proxy?url=${encodeURIComponent(dlUrl)}`,
                } satisfies MusicCandidate;
              }),
            );
            for (const mr of metaResults) {
              if (mr.status === 'fulfilled' && mr.value) candidates.push(mr.value);
            }
          } else {
            warnings.push(`Internet Archive returned HTTP ${r.status}`);
          }
        } catch (err) {
          warnings.push(`Internet Archive search error: ${err instanceof Error ? err.message : 'failed'}`);
        }
      }

      // 3) Optional Freesound API (when FREESOUND_API_KEY is configured in server env)
      if (wantProvider('freesound')) {
        if (freesoundKey) {
          try {
            const fsUrl = new URL('https://freesound.org/apiv2/search/text/');
            fsUrl.searchParams.set('query', effectiveQuery);
            fsUrl.searchParams.set('filter', 'duration:[15 TO 600]');
            fsUrl.searchParams.set('fields', 'id,name,duration,username,license,previews');
            fsUrl.searchParams.set('page_size', '8');
            fsUrl.searchParams.set('token', freesoundKey);
            const r = await fetch(fsUrl.toString());
            if (r.ok) {
              const d = (await r.json()) as {
                results?: Array<{
                  id?: number;
                  name?: string;
                  duration?: number;
                  username?: string;
                  license?: string;
                  previews?: Record<string, string>;
                }>;
              };
              for (const item of d.results || []) {
                const mp3 = item.previews?.['preview-hq-mp3'] || item.previews?.['preview-lq-mp3'] || '';
                if (!mp3) continue;
                candidates.push({
                  id: `fs_${item.id}`,
                  provider: 'freesound',
                  title: String(item.name || 'Freesound Track').trim(),
                  artist: item.username || undefined,
                  durationSec: typeof item.duration === 'number' ? item.duration : undefined,
                  license: item.license ? 'Creative Commons' : 'Freesound',
                  ext: '.mp3',
                  downloadUrl: mp3,
                  streamUrl: `/api/audio-proxy?url=${encodeURIComponent(mp3)}`,
                });
              }
            } else {
              warnings.push(`Freesound returned HTTP ${r.status}`);
            }
          } catch (err) {
            warnings.push(`Freesound search error: ${err instanceof Error ? err.message : 'failed'}`);
          }
        } else if (provider === 'freesound') {
          warnings.push('FREESOUND_API_KEY is not set on the server. Add it in Settings > Secrets or use All Ready.');
        }
      }

      // 4) Optional Jamendo API (when JAMENDO_CLIENT_ID is configured in server env)
      if (wantProvider('jamendo')) {
        if (jamendoId) {
          try {
            const jmUrl = new URL('https://api.jamendo.com/v3.0/tracks/');
            jmUrl.searchParams.set('client_id', jamendoId);
            jmUrl.searchParams.set('format', 'json');
            jmUrl.searchParams.set('limit', '10');
            jmUrl.searchParams.set('search', query);
            if (instrumentalOnly) jmUrl.searchParams.set('vocalinstrumental', 'instrumental');
            const r = await fetch(jmUrl.toString());
            if (r.ok) {
              const d = (await r.json()) as {
                results?: Array<{
                  id?: string;
                  name?: string;
                  artist_name?: string;
                  duration?: number;
                  audio?: string;
                  audiodownload?: string;
                  license_ccurl?: string;
                }>;
              };
              for (const item of d.results || []) {
                const audioUrl = String(item.audiodownload || item.audio || '').trim();
                if (!audioUrl) continue;
                candidates.push({
                  id: `jm_${item.id}`,
                  provider: 'jamendo',
                  title: String(item.name || 'Jamendo Track').trim(),
                  artist: item.artist_name || undefined,
                  durationSec: typeof item.duration === 'number' ? item.duration : undefined,
                  license: item.license_ccurl ? 'CC (Jamendo)' : 'Jamendo',
                  ext: '.mp3',
                  downloadUrl: audioUrl,
                  streamUrl: `/api/audio-proxy?url=${encodeURIComponent(audioUrl)}`,
                });
              }
            } else {
              warnings.push(`Jamendo returned HTTP ${r.status}`);
            }
          } catch (err) {
            warnings.push(`Jamendo search error: ${err instanceof Error ? err.message : 'failed'}`);
          }
        } else if (provider === 'jamendo') {
          warnings.push('JAMENDO_CLIENT_ID is not set on the server. Add it in Settings > Secrets or use All Ready.');
        }
      }

      res.json({
        ok: true,
        query: effectiveQuery,
        providers: [
          { id: 'wikimedia', label: 'Wikimedia Commons', configured: true, requiresKey: false },
          { id: 'archive', label: 'Internet Archive', configured: true, requiresKey: false },
          { id: 'freesound', label: 'Freesound', configured: Boolean(freesoundKey), requiresKey: true, envVar: 'FREESOUND_API_KEY' },
          { id: 'jamendo', label: 'Jamendo', configured: Boolean(jamendoId), requiresKey: true, envVar: 'JAMENDO_CLIENT_ID' },
        ],
        candidates: candidates.slice(0, 20),
        warnings,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Music search failed.' });
    }
  });

  app.post('/api/ai/download-music', async (req, res) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : 'bg_music';
      const rawExt = typeof req.body?.ext === 'string' ? req.body.ext.trim().toLowerCase() : '';
      if (!rawUrl) {
        res.status(400).json({ error: 'Missing audio download url.' });
        return;
      }
      await assertSafeExternalUrl(rawUrl);
      const upstream = await fetchExternalWithSafeRedirects(rawUrl);
      if (!upstream.ok) {
        res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).json({
          error: `Audio download failed (HTTP ${upstream.status}).`,
        });
        return;
      }
      const arrBuf = await upstream.arrayBuffer();
      const maxBytes = 60 * 1024 * 1024;
      if (arrBuf.byteLength > maxBytes) {
        res.status(413).json({ error: 'Audio file exceeds 60 MB limit.' });
        return;
      }
      let ext = rawExt && rawExt.startsWith('.') ? rawExt : path.extname(new URL(rawUrl).pathname).toLowerCase();
      if (!MUSIC_AUDIO_EXTS.has(ext)) {
        const ct = (upstream.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('ogg')) ext = '.ogg';
        else if (ct.includes('wav')) ext = '.wav';
        else if (ct.includes('flac')) ext = '.flac';
        else if (ct.includes('mp4') || ct.includes('m4a')) ext = '.m4a';
        else ext = '.mp3';
      }
      const safeBase =
        rawTitle
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 56) || 'bg_music';
      const safeName = `${safeBase}_${Date.now().toString(36)}${ext}`;
      const dest = path.resolve(BG_CACHE_DIR, safeName);
      if (!dest.startsWith(BG_CACHE_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid destination path.' });
        return;
      }
      await fsp.writeFile(dest, Buffer.from(arrBuf));
      const relPath = `bg_cache/${safeName}`;
      res.json({
        ok: true,
        filename: safeName,
        savedPath: relPath,
        kind: 'audio',
        ext,
        sizeBytes: arrBuf.byteLength,
        mime: AUDIO_MIME_BY_EXT[ext] || 'audio/mpeg',
        streamUrl: `/api/media-stream?path=${encodeURIComponent(relPath)}`,
      });
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : 'Failed to download audio track.' });
    }
  });

  app.get('/api/bg-music-plan', async (req, res) => {
    try {
      const rawProjectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
      const projDir = rawProjectId ? resolveProjectDir(rawProjectId) : null;
      const candidates = [
        ...(projDir ? [path.join(projDir, 'bg_music_plan.json')] : []),
        path.join(EXTRACTED_DIR, 'bg_music_plan.json'),
      ];
      for (const p of candidates) {
        try {
          const raw = await fsp.readFile(p, 'utf8');
          const parsed = JSON.parse(raw);
          const rel = path.relative(process.cwd(), p).replace(/\\/g, '/');
          res.json({ ok: true, plan: parsed, savedPath: rel });
          return;
        } catch {
          // try next candidate
        }
      }
      res.json({ ok: true, plan: null, savedPath: null });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load saved music plan.' });
    }
  });

  app.post('/api/ai/music-plan', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server. Set it in Settings > Secrets.',
        });
        return;
      }
      const rawSrt = typeof req.body?.srtText === 'string' ? req.body.srtText.trim() : '';
      const videoTitle = typeof req.body?.videoTitle === 'string' ? req.body.videoTitle.trim() : '';
      const styleName = typeof req.body?.styleName === 'string' ? req.body.styleName.trim() : '';
      const rawProjectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
      const source = req.body?.source === 'gemini-srt' ? 'gemini-srt' : 'manual';

      // Strip SRT indices and timestamps so Gemini focuses on spoken concepts and tone.
      const dialogueOnly = rawSrt
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((line: string) => line.trim())
        .filter((line: string) => line && !/^\d+$/.test(line) && !/^\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}/.test(line))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 7000);

      if (!dialogueOnly) {
        res.status(400).json({
          error: 'Add or generate subtitle SRT text in the Subs tab first.',
        });
        return;
      }

      const contextLines = [
        videoTitle ? `Video title/filename: ${videoTitle}` : '',
        styleName ? `Visual theme/style: ${styleName}` : '',
        `Transcript:\n${dialogueOnly}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const interaction = await geminiAi.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are a film score supervisor selecting strictly INSTRUMENTAL, VOCALLESS background music beds for spoken-word talkhead videos (lectures, commentary, shorts). Never suggest songs with lyrics, humming, chanting, or lead vocals. Return ONLY valid JSON matching the requested schema.',
        input: [
          {
            type: 'text',
            text:
              'Read the transcript below, understand its core concept, emotional arc, and pacing, then design a strictly vocalless/instrumental background music bed that supports the speaker without masking speech.\n' +
              'Return:\n' +
              '- concept_summary: concise 1-2 sentence English summary of the spoken message & emotional tone\n' +
              '- mood: 2-4 words (e.g. "solemn reflective dramatic")\n' +
              '- genre: instrumental style (e.g. "cinematic ambient underscore")\n' +
              '- bpm_range: e.g. "62-76 BPM"\n' +
              '- instruments: 3-5 clean, speech-friendly instruments (NO vocals, NO choir, NO chanting)\n' +
              '- mozart_prompt: a rich English prompt ready for an AI music generator, explicitly ending with "instrumental only, no vocals, no lyrics, no drums drowning speech"\n' +
              '- search_queries: 4 concise English royalty-free instrumental search queries (3-5 words each, always specifying instrumental/ambient/no vocals)\n\n' +
              contextLines,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              concept_summary: { type: 'string' },
              mood: { type: 'string' },
              genre: { type: 'string' },
              bpm_range: { type: 'string' },
              instruments: { type: 'array', items: { type: 'string' } },
              mozart_prompt: { type: 'string' },
              search_queries: { type: 'array', items: { type: 'string' } },
            },
            required: ['concept_summary', 'mood', 'genre', 'bpm_range', 'instruments', 'mozart_prompt', 'search_queries'],
          },
        },
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      const rawOut = (interaction.output_text ?? '{}').trim();
      const cleaned = rawOut.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
      const parsed = JSON.parse(cleaned) as {
        concept_summary?: string;
        mood?: string;
        genre?: string;
        bpm_range?: string;
        instruments?: string[];
        mozart_prompt?: string;
        search_queries?: string[];
      };

      let mozartPrompt = String(parsed.mozart_prompt || '').trim();
      if (mozartPrompt && !/\bno vocals?\b/i.test(mozartPrompt)) {
        mozartPrompt = `${mozartPrompt}, strictly instrumental only, no vocals, no lyrics`;
      }

      const plan = {
        conceptSummary: String(parsed.concept_summary || '').trim(),
        mood: String(parsed.mood || 'reflective ambient').trim(),
        genre: String(parsed.genre || 'cinematic underscore').trim(),
        bpmRange: String(parsed.bpm_range || '60-78 BPM').trim(),
        instruments: Array.isArray(parsed.instruments)
          ? parsed.instruments.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 6)
          : [],
        mozartPrompt,
        searchQueries: Array.isArray(parsed.search_queries)
          ? parsed.search_queries.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 5)
          : [],
        source,
        updatedAt: new Date().toISOString(),
        videoTitle: videoTitle || undefined,
      };

      const projDir = rawProjectId ? resolveProjectDir(rawProjectId) : null;
      const targetDir = projDir || EXTRACTED_DIR;
      await fsp.mkdir(targetDir, { recursive: true });
      const targetFile = path.join(targetDir, 'bg_music_plan.json');
      await fsp.writeFile(targetFile, JSON.stringify(plan, null, 2), 'utf8');
      const savedPath = path.relative(process.cwd(), targetFile).replace(/\\/g, '/');

      res.json({ ok: true, plan, savedPath });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to analyze SRT for background music.' });
    }
  });

  app.get('/api/bg-music-dynamics', async (req, res) => {
    try {
      const rawProjectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
      const projDir = rawProjectId ? resolveProjectDir(rawProjectId) : null;
      const candidates = [
        projDir ? path.join(projDir, 'bg_music_dynamics.json') : null,
        path.join(EXTRACTED_DIR, 'bg_music_dynamics.json'),
      ].filter((x): x is string => Boolean(x));
      for (const file of candidates) {
        if (fs.existsSync(file)) {
          const parsed = JSON.parse(await fsp.readFile(file, 'utf8'));
          res.json({ ok: true, plan: parsed, savedPath: path.relative(process.cwd(), file).replace(/\\/g, '/') });
          return;
        }
      }
      res.json({ ok: true, plan: null, savedPath: null });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load saved music dynamics plan.' });
    }
  });

  app.post('/api/ai/music-dynamics', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server. Set it in Settings > Secrets.',
        });
        return;
      }
      const rawSrt = typeof req.body?.srtText === 'string' ? req.body.srtText.trim() : '';
      const durationSecRaw = Number(req.body?.durationSec);
      const durationSec = Number.isFinite(durationSecRaw) && durationSecRaw > 0 ? durationSecRaw : undefined;
      const styleName = typeof req.body?.styleName === 'string' ? req.body.styleName.trim() : '';
      const rawProjectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';

      if (!rawSrt) {
        res.status(400).json({ error: 'Add or generate subtitle SRT text in the Subs tab first so Gemini can time the music curve.' });
        return;
      }

      const srtSample = rawSrt.slice(0, 12000);
      const durNote = durationSec ? `Total video duration: ${durationSec.toFixed(2)} seconds.` : '';
      const interaction = await geminiAi.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are a re-recording mixer creating dynamic background music volume automation for a spoken-word short/lecture video. Return ONLY valid JSON matching the requested schema.',
        input: [
          {
            type: 'text',
            text:
              `Analyze this timestamped SRT transcript and design a dynamic, non-static background music volume automation curve.\n` +
              `${durNote}${styleName ? ` Visual theme: ${styleName}.` : ''}\n` +
              `Each segment uses a gain multiplier on top of the user's base music volume (0.12 = very quiet under intense/intimate words or pauses, 0.35-0.65 = supportive speech underscore, 0.85-1.35 = emotional swell / intro / outro / rising tension).\n` +
              `Produce 5 to 16 contiguous monotonic non-overlapping segments covering the whole clip so the music breathes naturally instead of staying flat.\n\n` +
              `SRT:\n${srtSample}`,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              strategy_summary: { type: 'string' },
              segments: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    start_sec: { type: 'number' },
                    end_sec: { type: 'number' },
                    gain: { type: 'number' },
                    mood_cue: { type: 'string' },
                    reason: { type: 'string' },
                  },
                  required: ['start_sec', 'end_sec', 'gain', 'mood_cue', 'reason'],
                },
              },
            },
            required: ['strategy_summary', 'segments'],
          },
        },
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      const plan = normalizeMusicDynamicsPlan(interaction.output_text ?? '{}', durationSec);
      const projDir = rawProjectId ? resolveProjectDir(rawProjectId) : null;
      const targetDir = projDir || EXTRACTED_DIR;
      await fsp.mkdir(targetDir, { recursive: true });
      const targetFile = path.join(targetDir, 'bg_music_dynamics.json');
      await fsp.writeFile(targetFile, JSON.stringify(plan, null, 2), 'utf8');
      const savedPath = path.relative(process.cwd(), targetFile).replace(/\\/g, '/');

      res.json({ ok: true, plan, savedPath });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const msg = err instanceof Error ? err.message : 'Failed to generate AI music dynamics curve.';
      if (status === 403 || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
        res.status(403).json({ error: 'Gemini API key error. Check GEMINI_API_KEY in Settings > Secrets.' });
        return;
      }
      if (status === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({ error: 'Gemini quota limit reached. Wait a moment and retry.' });
        return;
      }
      res.status(502).json({ error: msg });
    }
  });

  function srtTimeToShortSec(ts: string): string {
    const m = ts.trim().match(/^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})$/);
    if (!m) return ts.trim();
    const total = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;
    return total.toFixed(1);
  }

  function compactSrtForAi(rawSrt: string, charBudget: number): { text: string; cueCount: number; sampledCount: number } {
    const trimmed = rawSrt.trim();
    if (!trimmed) return { text: '(empty)', cueCount: 0, sampledCount: 0 };
    const blocks = trimmed.split(/\r?\n\r?\n/).map((b) => b.trim()).filter(Boolean);
    const compactLines: string[] = [];
    for (const block of blocks) {
      const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (!lines.length) continue;
      const timeIdx = lines.findIndex((l) => l.includes('-->'));
      if (timeIdx === -1) {
        compactLines.push(lines.join(' '));
        continue;
      }
      const [startRaw, endRaw] = lines[timeIdx].split('-->');
      const start = srtTimeToShortSec(startRaw || '');
      const end = srtTimeToShortSec((endRaw || '').trim().split(/\s+/)[0] || '');
      const body = lines.slice(timeIdx + 1).join(' ').replace(/\s+/g, ' ').trim();
      if (body) compactLines.push(`${start}-${end}|${body}`);
    }
    const sourceLines = compactLines.length ? compactLines : blocks;
    const joined = sourceLines.join('\n');
    if (joined.length <= charBudget) {
      return { text: joined, cueCount: sourceLines.length, sampledCount: sourceLines.length };
    }
    // Evenly sample cues across 0% -> 100% so Gemini covers the full video within a tight token budget
    const avgLen = Math.max(12, Math.ceil(joined.length / sourceLines.length));
    const maxCues = Math.max(12, Math.min(sourceLines.length, Math.floor(charBudget / (avgLen + 1))));
    const picked: string[] = [];
    for (let i = 0; i < maxCues; i++) {
      const bi = Math.round((i * (sourceLines.length - 1)) / Math.max(1, maxCues - 1));
      if (bi >= 0 && bi < sourceLines.length) picked.push(sourceLines[bi]);
    }
    const text = `[SAMPLED ${picked.length}/${sourceLines.length} cues across full video]\n${picked.join('\n').slice(0, charBudget)}`;
    return { text, cueCount: sourceLines.length, sampledCount: picked.length };
  }

  const ALLOWED_EDITOR_MODELS = new Set([
    'gemini-helium',
    'gemini-3.5-flash-lite',
    'gemini-4-hydrogen',
  ]);
  const resolveEditorModel = (raw: unknown): string => {
    const m = typeof raw === 'string' ? raw.trim() : '';
    return ALLOWED_EDITOR_MODELS.has(m) ? m : 'gemini-helium';
  };
  const buildThinkingConfig = (model: string, level: 'minimal' | 'low'): { thinking_level: 'minimal' | 'low' } | undefined => {
    if (model === 'gemini-3.5-flash-lite') return undefined;
    if (model === 'gemini-4-hydrogen') return { thinking_level: 'low' };
    return { thinking_level: level };
  };
  const withCallTimeout = async <T>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => {
            const err = new Error(`${label} timed out after ${Math.round(ms / 1000)}s (possible API rate-limit backoff). Try Flash Lite or External AI Mode.`);
            (err as { status?: number }).status = 504;
            reject(err);
          }, ms);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  app.post('/api/ai/editor-suggest', express.json({ limit: '10mb' }), async (req, res) => {
    const analysisMode: 'text' | 'vision' = req.body?.analysisMode === 'vision' ? 'vision' : 'text';
    const targetModel = resolveEditorModel(req.body?.model);
    try {
      if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server. Set it in Settings > Secrets.',
        });
        return;
      }

      const goalPrompt = typeof req.body?.goalPrompt === 'string' ? req.body.goalPrompt.trim() : '';
      const memoryPrompt = typeof req.body?.memoryPrompt === 'string' ? req.body.memoryPrompt.trim() : '';
      const ctx = (req.body?.context && typeof req.body.context === 'object')
        ? (req.body.context as {
            durationSec?: number;
            currentTime?: number;
            styleName?: string;
            videoZoom?: number;
            bgMusicName?: string;
            srtText?: string;
            faceCutTimes?: number[];
            existingMarkers?: Array<{ timeSec: number; tag: string }>;
            themeProfile?: {
              name?: string;
              rendererKind?: string;
              subtitle?: string;
              pacingRules?: Record<string, unknown>;
              vfxPalette?: Array<{ id: string; layer?: string; timing?: string; description?: string }>;
              transitions?: Array<string>;
              notes?: string;
            };
            availableTransitions?: Array<{
              name: string;
              tag: string;
              effectKind?: string;
              durationSec: number;
              description: string;
              aiDescription?: string;
            }>;
          })
        : {};

      const durationSec = Math.max(1, Number(ctx.durationSec) || 10);
      const transitionsList = Array.isArray(ctx.availableTransitions) ? ctx.availableTransitions : [];
      const availableTags = transitionsList.map((t) => String(t.tag || '')).filter(Boolean);
      const deepLearning = await readDeepLearningFile();
      const genreRules = await readGenreRulesFile();
      const compactGenrePrompt = compileCompactGenreRulesPrompt(genreRules, { maxMustsPerSecondary: 4 });

      const inputParts: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; data: string; mime_type: 'image/jpeg' | 'image/png' }
      > = [];

      let imageAttached = false;
      if (analysisMode === 'vision') {
        const rawImg = typeof req.body?.previewImageDataUrl === 'string' ? req.body.previewImageDataUrl.trim() : '';
        const imgMatch = rawImg.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
        if (imgMatch && imgMatch[2].length <= 6 * 1024 * 1024) {
          inputParts.push({
            type: 'image',
            data: imgMatch[2],
            mime_type: imgMatch[1] as 'image/png' | 'image/jpeg',
          });
          imageAttached = true;
        }
      }

      const rawSrtFull = typeof ctx.srtText === 'string' ? ctx.srtText.trim() : '';
      const srtBudget = analysisMode === 'text' ? 9500 : 12000;
      const compactedSrt = compactSrtForAi(rawSrtFull, srtBudget);
      const maxSuggestions = durationSec >= 180 ? '8 to 14' : durationSec >= 60 ? '6 to 10' : '4 to 8';

      const tp = ctx.themeProfile;
      const themeLines: string[] = [];
      if (tp) {
        if (tp.name || tp.rendererKind) {
          themeLines.push(`Theme: ${tp.name || ctx.styleName || 'Default'} (renderer: ${tp.rendererKind || 'standard'})`);
        }
        if (tp.subtitle) themeLines.push(`Look: ${tp.subtitle.slice(0, 220)}`);
        if (tp.pacingRules && typeof tp.pacingRules === 'object') {
          const prEntries = Object.entries(tp.pacingRules)
            .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
            .map(([k, v]) => `${k}=${String(v)}`);
          if (prEntries.length) themeLines.push(`Pacing rules: ${prEntries.join(', ')}`);
        }
        if (Array.isArray(tp.vfxPalette) && tp.vfxPalette.length) {
          themeLines.push(
            `Built-in theme VFX: ${tp.vfxPalette
              .slice(0, 12)
              .map((v) => `${v.id}${v.layer ? `(${v.layer})` : ''}${v.timing ? `[${v.timing}]` : ''}${v.description ? `: ${String(v.description).slice(0, 90)}` : ''}`)
              .join(' | ')}`,
          );
        }
        if (Array.isArray(tp.transitions) && tp.transitions.length) {
          themeLines.push(`Theme transitions: ${tp.transitions.slice(0, 8).join(', ')}`);
        }
        if (tp.notes) themeLines.push(`Theme notes: ${String(tp.notes).slice(0, 200)}`);
      }

      const textPrompt = [
        imageAttached
          ? 'You are a senior video editor reviewing the attached live preview frame and FULL project timeline data.'
          : 'You are a senior video editor reviewing structured project data (TEXT-ONLY: compact SRT timeline, active theme VFX blueprint, face cuts, markers, and effects library — no video image attached).',
        `User focus: ${goalPrompt || 'Suggest high-retention transitions, overlays, speaker face zooms with exact speeds, pacing cuts, and framing/audio improvements.'}`,
        '',
        'PROJECT DATA:',
        `- Duration: ${durationSec.toFixed(2)}s (playhead: ${(Number(ctx.currentTime) || 0).toFixed(2)}s)`,
        `- Active style: ${ctx.styleName || 'Default'}`,
        `- Speaker zoom: ${Number(ctx.videoZoom || 1).toFixed(2)}x`,
        `- Background music: ${ctx.bgMusicName || 'None'}`,
        `- Face-track scene cuts (s): ${Array.isArray(ctx.faceCutTimes) && ctx.faceCutTimes.length ? ctx.faceCutTimes.map((t) => Number(t).toFixed(2)).join(', ') : 'None'}`,
        `- Existing markers: ${Array.isArray(ctx.existingMarkers) && ctx.existingMarkers.length ? ctx.existingMarkers.map((m) => `${m.tag}@${Number(m.timeSec).toFixed(1)}s`).join(', ') : 'None'}`,
        ...(themeLines.length ? ['- Active Theme Visual Effects:', ...themeLines.map((l) => `  * ${l}`)] : []),
        `- Effects Library (tag | kind | dur | note): ${
          transitionsList.length
            ? transitionsList
                .slice(0, 30)
                .map((t) => `${t.tag}|${t.effectKind || 'transition'}|${t.durationSec}s|${(t.aiDescription || t.description || '').slice(0, 110)}`)
                .join(' ; ')
            : '#Bokeh'
        }`,
        '',
        `COMPACT SRT (start-end|text):`,
        compactedSrt.text,
        '',
        memoryPrompt ? memoryPrompt.slice(0, 1200) : 'No prior user feedback.',
        deepLearning.version > 0
          ? `GLOBAL LEARNING (v${deepLearning.version}): ${deepLearning.summaryPromptBlock.slice(0, 800)}`
          : '',
        compactGenrePrompt ? `\n${compactGenrePrompt}` : '',
        '',
        `COVERAGE RULE: Spread suggestions across 0s to ${durationSec.toFixed(1)}s (intro, middle, ending). Do NOT cluster only in the opening.`,
        `Return ${maxSuggestions} timestamped edits using exact Effects Library tags and zoom speeds (slow/medium/snappy/instant). Avoid duplicating existing markers. Return ONLY valid JSON matching the schema.`,
      ]
        .filter((line) => line !== undefined)
        .join('\n');

      inputParts.push({ type: 'text', text: textPrompt });

      const estInputTokens = Math.ceil(textPrompt.length / 4) + (imageAttached ? 1100 : 0);

      const interaction = await geminiAi.interactions.create({
        model: targetModel,
        system_instruction:
          'You are a master video editor. Use exact timestamps within the video duration and exact Effects Library tags (e.g. #Bokeh). Return ONLY valid JSON.',
        input: inputParts,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              editor_summary: { type: 'string' },
              suggestions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    time_sec: { type: 'number' },
                    end_sec: { type: 'number' },
                    category: {
                      type: 'string',
                      enum: ['transition', 'zoom', 'pacing', 'audio', 'framing', 'subtitle'],
                    },
                    title: { type: 'string' },
                    action: { type: 'string' },
                    reason: { type: 'string' },
                    priority: {
                      type: 'string',
                      enum: ['high', 'medium', 'low'],
                    },
                    transition_tag: { type: 'string' },
                    zoom_target: { type: 'number' },
                    zoom_speed: {
                      type: 'string',
                      enum: ['slow', 'medium', 'snappy', 'instant'],
                    },
                  },
                  required: ['time_sec', 'category', 'title', 'action', 'reason', 'priority'],
                },
              },
            },
            required: ['editor_summary', 'suggestions'],
          },
        },
        ...(buildThinkingConfig(targetModel, analysisMode === 'text' ? 'minimal' : 'low')
          ? { generation_config: buildThinkingConfig(targetModel, analysisMode === 'text' ? 'minimal' : 'low') }
          : {}),
        store: false,
      });

      const normalized = normalizeAiEditorSuggestions(
        interaction.output_text ?? '{}',
        availableTags.length ? availableTags : ['#Bokeh'],
        durationSec,
      );
      res.json({
        ok: true,
        ...normalized,
        usage: {
          mode: analysisMode,
          model: targetModel,
          imageAttached,
          promptChars: textPrompt.length,
          estInputTokens,
          srtCuesTotal: compactedSrt.cueCount,
          srtCuesSent: compactedSrt.sampledCount,
        },
      });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const msg = err instanceof Error ? err.message : 'Ai-Editor request failed.';
      if (status === 403 || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
        res.status(403).json({ error: 'Gemini API key error. Check GEMINI_API_KEY in Settings > Secrets.' });
        return;
      }
      if (status === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error:
            analysisMode === 'vision'
              ? 'Gemini quota limit reached for Vision mode (gemini-helium + image). Switch to Text-only (Low Quota) mode, or wait a moment / upgrade your key in Settings > Secrets.'
              : 'Gemini quota limit reached for Text-only mode. Wait a minute for the per-minute limit to reset, use Copy Text Data Pack, or select a billing-enabled key in Settings > Secrets.',
        });
        return;
      }
      res.status(502).json({ error: msg });
    }
  });

  const AI_LIBRARY_DIR = path.resolve(process.cwd(), 'ai_library');
  const AI_INDEX_PATH = path.join(AI_LIBRARY_DIR, 'ai_index.json');
  const AI_GENRE_RULES_PATH = path.join(AI_LIBRARY_DIR, 'genre_rules.json');
  const AI_TEMPLATES_DIR = path.join(AI_LIBRARY_DIR, 'templates');

  async function readGenreRulesFile(): Promise<GenreRulesFile> {
    try {
      const raw = await fsp.readFile(AI_GENRE_RULES_PATH, 'utf8');
      return sanitizeGenreRulesFile(JSON.parse(raw));
    } catch {
      return sanitizeGenreRulesFile(null);
    }
  }

  async function writeGenreRulesFile(file: GenreRulesFile): Promise<void> {
    await fsp.mkdir(AI_LIBRARY_DIR, { recursive: true });
    const next: GenreRulesFile = {
      ...file,
      schema_version: '1.0',
      updated_at: new Date().toISOString(),
    };
    await fsp.writeFile(AI_GENRE_RULES_PATH, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  }

  async function readAiCatalogFile(): Promise<AiCatalogFile> {
    try {
      const raw = await fsp.readFile(AI_INDEX_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<AiCatalogFile>;
      const cards = Array.isArray(parsed.cards) ? parsed.cards : [];
      return {
        schema_version: '1.0',
        updated_at: typeof parsed.updated_at === 'string' ? parsed.updated_at : new Date().toISOString(),
        note:
          typeof parsed.note === 'string'
            ? parsed.note
            : 'Compact GitHub-synced AI Asset Catalog.',
        cards,
      };
    } catch {
      return {
        schema_version: '1.0',
        updated_at: new Date().toISOString(),
        note: 'Compact GitHub-synced AI Asset Catalog.',
        cards: [],
      };
    }
  }

  async function writeAiCatalogFile(catalog: AiCatalogFile): Promise<void> {
    await fsp.mkdir(AI_LIBRARY_DIR, { recursive: true });
    const next: AiCatalogFile = {
      ...catalog,
      schema_version: '1.0',
      updated_at: new Date().toISOString(),
    };
    await fsp.writeFile(AI_INDEX_PATH, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  }

  app.get('/api/ai-library/genre-rules', async (_req, res) => {
    try {
      const genreRules = await readGenreRulesFile();
      const compactPrompt = compileCompactGenreRulesPrompt(genreRules);
      res.json({
        ok: true,
        genreRules,
        compactEstTokens: estimateTokens(compactPrompt),
        rootPath: 'ai_library/genre_rules.json',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load genre rules.' });
    }
  });

  app.post('/api/ai-library/genre-rules', express.json({ limit: '2mb' }), async (req, res) => {
    try {
      const store = await readGenreRulesFile();
      if (req.body?.patch && typeof req.body.patch === 'object') {
        const patchRes = applyGenreFeedbackPatch(store, req.body.patch as GenreFeedbackPatch);
        if (!patchRes.ok) {
          res.status(400).json({ ok: false, error: patchRes.error });
          return;
        }
        await writeGenreRulesFile(patchRes.file);
        res.json({ ok: true, genre: patchRes.updated, genreRules: patchRes.file });
        return;
      }
      const validated = validateGenreProfile(req.body?.profile ?? req.body);
      if (!validated.ok) {
        res.status(400).json({ ok: false, error: validated.errors.join(' | '), errors: validated.errors });
        return;
      }
      const idx = store.genres.findIndex((g) => g.id === validated.profile.id);
      const nextGenres =
        idx >= 0
          ? store.genres.map((g, i) => (i === idx ? validated.profile : g))
          : [...store.genres, validated.profile];
      const nextStore: GenreRulesFile = {
        ...store,
        switching_policy:
          typeof req.body?.switching_policy === 'string' && req.body.switching_policy.trim()
            ? req.body.switching_policy.trim().slice(0, 600)
            : store.switching_policy,
        genres: nextGenres,
      };
      await writeGenreRulesFile(nextStore);
      res.json({ ok: true, genre: validated.profile, genreRules: nextStore });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save genre rules.' });
    }
  });

  app.post('/api/ai-library/genre-rules/learn', express.json({ limit: '2mb' }), async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
        res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
        return;
      }
      const feedback = typeof req.body?.feedback === 'string' ? req.body.feedback.trim() : '';
      const targetGenreId = typeof req.body?.genreId === 'string' ? req.body.genreId.trim() : '';
      if (!feedback) {
        res.status(400).json({ error: 'Feedback text is required.' });
        return;
      }
      const store = await readGenreRulesFile();
      const interaction = await geminiAi.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'Convert editing feedback into terse, actionable MUST / MUST_NOT rules and switch_signals for the single best-matching genre ID from the provided list. Do NOT invent new genre IDs. Avoid duplicating existing rules. Return ONLY valid JSON.',
        input: JSON.stringify({
          feedback,
          target_genre_hint: targetGenreId || null,
          genres: store.genres.map((g) => ({
            id: g.id,
            name: g.name,
            default_for: g.default_for,
            existing_musts: g.musts,
            existing_must_nots: g.must_nots,
          })),
        }),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              patches: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    genre_id: { type: 'string' },
                    add_musts: { type: 'array', items: { type: 'string' } },
                    add_must_nots: { type: 'array', items: { type: 'string' } },
                    add_switch_signals: { type: 'array', items: { type: 'string' } },
                  },
                  required: ['genre_id'],
                },
              },
              rationale: { type: 'string' },
            },
            required: ['patches', 'rationale'],
          },
        },
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const parsed = JSON.parse(extractInteractionJsonText(interaction)) as {
        patches?: GenreFeedbackPatch[];
        rationale?: string;
      };
      let nextStore = store;
      const updatedIds: string[] = [];
      for (const p of Array.isArray(parsed.patches) ? parsed.patches.slice(0, 4) : []) {
        const applied = applyGenreFeedbackPatch(nextStore, p);
        if (applied.ok) {
          nextStore = applied.file;
          updatedIds.push(applied.updated.id);
        }
      }
      if (updatedIds.length > 0) {
        await writeGenreRulesFile(nextStore);
      }
      res.json({
        ok: true,
        updatedGenres: updatedIds,
        rationale: parsed.rationale || '',
        genreRules: nextStore,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to learn genre rules.' });
    }
  });

  app.get('/api/ai-library', async (_req, res) => {
    try {
      const catalog = await readAiCatalogFile();
      const compactPrompt = compileCompactCatalogPrompt(catalog.cards);
      res.json({
        ok: true,
        catalog,
        compactEstTokens: estimateTokens(compactPrompt),
        rootPath: 'ai_library/ai_index.json',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load AI library.' });
    }
  });

  app.get('/api/ai-library/template', async (_req, res) => {
    try {
      const [cardSkeleton, edlSkeleton, instructions] = await Promise.all([
        fsp.readFile(path.join(AI_TEMPLATES_DIR, 'ai_card_skeleton.json'), 'utf8').catch(() => '{}'),
        fsp.readFile(path.join(AI_TEMPLATES_DIR, 'edl_skeleton.json'), 'utf8').catch(() => '{}'),
        fsp.readFile(path.join(AI_TEMPLATES_DIR, 'EXTERNAL_AI_INSTRUCTIONS.md'), 'utf8').catch(() => ''),
      ]);
      res.json({
        ok: true,
        cardSkeleton,
        edlSkeleton,
        instructions,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read AI templates.' });
    }
  });

  app.post('/api/ai-library/cards', async (req, res) => {
    try {
      const rawInput = req.body?.rawJson ?? req.body?.cards ?? req.body?.card ?? req.body;
      const validation = validateAiCardsBatch(rawInput);
      if (!validation.ok) {
        res.status(400).json({ ok: false, error: validation.errors.join(' | '), errors: validation.errors });
        return;
      }
      const catalog = await readAiCatalogFile();
      const byId = new Map<string, AiCatalogCard>();
      for (const c of catalog.cards) byId.set(c.id, c);
      for (const c of validation.cards) byId.set(c.id, c);
      const nextCards = Array.from(byId.values());
      const nextCatalog: AiCatalogFile = { ...catalog, cards: nextCards };
      await writeAiCatalogFile(nextCatalog);
      res.json({
        ok: true,
        addedCount: validation.cards.length,
        cards: validation.cards,
        totalCards: nextCards.length,
        compactEstTokens: estimateTokens(compileCompactCatalogPrompt(nextCards)),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save AI card(s).' });
    }
  });

  app.delete('/api/ai-library/cards/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!/^[a-zA-Z0-9._-]+$/.test(id)) {
        res.status(400).json({ error: 'Invalid card id.' });
        return;
      }
      const catalog = await readAiCatalogFile();
      const filtered = catalog.cards.filter((c) => c.id !== id);
      if (filtered.length === catalog.cards.length) {
        res.status(404).json({ error: `Card "${id}" not found.` });
        return;
      }
      await writeAiCatalogFile({ ...catalog, cards: filtered });
      res.json({
        ok: true,
        deletedId: id,
        totalCards: filtered.length,
        compactEstTokens: estimateTokens(compileCompactCatalogPrompt(filtered)),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete AI card.' });
    }
  });

  app.post('/api/ai-library/generate-card', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server. Set it in Settings > Secrets.',
        });
        return;
      }
      const rawName = String(req.body?.name || '').trim().slice(0, 80);
      const rawKind = String(req.body?.kind || 'transition').trim();
      const rawNotes = String(req.body?.notes || '').trim().slice(0, 1200);
      const rawId = String(req.body?.id || '').trim().slice(0, 64);
      const rawTag = String(req.body?.tag || '').trim().slice(0, 40);
      const rawLocalMedia = String(req.body?.localMedia || '').trim().slice(0, 200);
      const rawDuration = req.body?.durationSec !== undefined && req.body?.durationSec !== '' ? Number(req.body.durationSec) : undefined;
      if (!rawName && !rawNotes) {
        res.status(400).json({ error: 'Provide a name or short description of the theme/asset.' });
        return;
      }

      const prompt = [
        'Generate ONE compact AI Asset Card JSON object for ASS EQ Studio.',
        `Allowed kind: ${AI_CARD_KINDS.join(', ')}`,
        `Allowed mood (1-3): ${AI_CARD_MOODS.join(', ')}`,
        `Allowed role (1-3): ${AI_CARD_ROLES.join(', ')}`,
        `Allowed layer: ${AI_CARD_LAYERS.join(', ')}`,
        'energy: integer 1-5.',
        'when: terse concrete rule (max 18 words). No fluff.',
        `Input name: ${rawName || '(derive from notes)'}`,
        `Suggested kind: ${rawKind}`,
        rawId ? `Preferred id: ${rawId}` : '',
        rawTag ? `Tag: ${rawTag}` : '',
        rawDuration !== undefined && Number.isFinite(rawDuration) ? `Duration sec: ${rawDuration}` : '',
        rawLocalMedia ? `Local media path: ${rawLocalMedia}` : '',
        rawNotes ? `Details: ${rawNotes}` : '',
        'Return ONLY valid JSON matching the schema.',
      ]
        .filter(Boolean)
        .join('\n');

      const interaction = await geminiAi.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: 'Return ONLY a compact valid JSON AI Asset Card using strictly the allowed enums.',
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              kind: { type: 'string', enum: [...AI_CARD_KINDS] },
              tag: { type: 'string' },
              mood: { type: 'array', items: { type: 'string', enum: [...AI_CARD_MOODS] } },
              energy: { type: 'integer' },
              role: { type: 'array', items: { type: 'string', enum: [...AI_CARD_ROLES] } },
              layer: { type: 'string', enum: [...AI_CARD_LAYERS] },
              dur_sec: { type: 'number' },
              when: { type: 'string' },
              avoid: { type: 'string' },
              pairs_with: { type: 'array', items: { type: 'string' } },
              conflicts_with: { type: 'array', items: { type: 'string' } },
              local_media: { type: 'array', items: { type: 'string' } },
            },
            required: ['id', 'name', 'kind', 'mood', 'energy', 'role', 'layer', 'when'],
          },
        },
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });

      const validation = validateAiCardsBatch(interaction.output_text ?? '{}');
      if (!validation.ok) {
        res.status(422).json({ error: `Generated card failed validation: ${validation.errors.join(' | ')}` });
        return;
      }
      const generatedCard = validation.cards[0];
      if (rawLocalMedia && (!generatedCard.local_media || generatedCard.local_media.length === 0)) {
        generatedCard.local_media = [rawLocalMedia];
      }

      if (req.body?.autoSave !== false) {
        const catalog = await readAiCatalogFile();
        const byId = new Map(catalog.cards.map((c) => [c.id, c]));
        byId.set(generatedCard.id, generatedCard);
        await writeAiCatalogFile({ ...catalog, cards: Array.from(byId.values()) });
      }

      res.json({
        ok: true,
        card: generatedCard,
        saved: req.body?.autoSave !== false,
        estInputTokens: estimateTokens(prompt),
      });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const msg = err instanceof Error ? err.message : 'Failed to generate AI card.';
      if (status === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error: 'Gemini quota limit reached while generating AI card. Wait a moment or use Copy Skeleton + Prompt with another AI.',
        });
        return;
      }
      res.status(502).json({ error: msg });
    }
  });

  const buildDirectorMusicContext = (allCards: AiCatalogCard[], bgMusicName: string): string => {
    const normBg = bgMusicName.toLowerCase().replace(/\.[a-z0-9]+$/i, '').replace(/[^a-z0-9]+/g, ' ').trim();
    const matchedMusicCard =
      allCards.find((c) => {
        if (c.kind !== 'music') return false;
        const cTitle = (c.music_meta?.title || c.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const cMedia = (c.local_media || []).join(' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
        return Boolean(normBg && (cTitle === normBg || (normBg.length >= 4 && (cTitle.includes(normBg) || cMedia.includes(normBg)))));
      }) || allCards.find((c) => c.kind === 'music' && c.music_meta?.sections);
    return matchedMusicCard?.music_meta
      ? `Active BG music card: ${matchedMusicCard.name} (${matchedMusicCard.id}) | dur=${matchedMusicCard.dur_sec || '?'}s | bpm=${matchedMusicCard.music_meta.bpm || '?'} | voice_clear=${matchedMusicCard.music_meta.voice_clearance_hz || '?'}Hz | sections=${matchedMusicCard.music_meta.sections || 'none'}`
      : `Active BG music: ${bgMusicName || 'none'} (no section metadata registered yet)`;
  };

  // Zero-quota External AI Prompt Builder: outputs the exact data packet + skeleton JSON the Director uses
  app.post('/api/ai/director-prompt', express.json({ limit: '10mb' }), async (req, res) => {
    try {
      const goalPrompt = typeof req.body?.goalPrompt === 'string' ? req.body.goalPrompt.trim() : '';
      const ctx = (req.body?.context && typeof req.body.context === 'object') ? req.body.context : {};
      const durationSec = Math.max(1, Number(ctx.durationSec) || 10);
      const rawSrt = typeof ctx.srtText === 'string' ? ctx.srtText.trim() : '';
      const faceCutTimes = Array.isArray(ctx.faceCutTimes) ? ctx.faceCutTimes.slice(0, 200) : [];
      const currentThemeId = typeof ctx.currentThemeId === 'string' ? ctx.currentThemeId.trim() : '';
      const bgMusicName = typeof ctx.bgMusicName === 'string' ? ctx.bgMusicName.trim() : '';
      const existingMarkers = Array.isArray(ctx.existingMarkers) ? ctx.existingMarkers.slice(0, 100) : [];

      const [catalog, genreRules, deepLearning, edlSkeletonRaw] = await Promise.all([
        readAiCatalogFile(),
        readGenreRulesFile(),
        readDeepLearningFile(),
        fsp.readFile(path.join(AI_TEMPLATES_DIR, 'edl_skeleton.json'), 'utf8').catch(() => '{}'),
      ]);

      const allCards = catalog.cards;
      const compactAll = compileCompactCatalogPrompt(allCards);
      const compactGenres = compileCompactGenreRulesPrompt(genreRules, { maxMustsPerSecondary: 6 });
      const musicContextLine = buildDirectorMusicContext(allCards, bgMusicName);
      const compactedSrt = compactSrtForAi(rawSrt, 12000);
      const maxTr = durationSec >= 180 ? '6-10' : durationSec >= 60 ? '4-7' : '2-5';
      const maxZm = durationSec >= 180 ? '6-10' : durationSec >= 60 ? '4-7' : '2-5';
      const skeleton = edlSkeletonRaw.trim() || '{}';

      const fullPrompt = [
        'YOU ARE A SENIOR VIDEO EDITOR (ASS EQ STUDIO — ONE-GO EXTERNAL AI DIRECTOR).',
        'Analyze the full project data below and return ONLY valid JSON matching the EDL skeleton at the bottom (no prose outside JSON).',
        '',
        'PROJECT DATA:',
        `- Duration: ${durationSec.toFixed(2)}s | Current theme: ${currentThemeId || 'auto'}`,
        `- ${musicContextLine}`,
        `- Face-track scene cuts (s): ${faceCutTimes.length ? faceCutTimes.map((t: number) => Number(t).toFixed(1)).join(', ') : 'none'}`,
        `- Existing markers: ${existingMarkers.length ? existingMarkers.map((m: { tag?: string; timeSec?: number }) => `${m.tag || '#Cut'}@${Number(m.timeSec || 0).toFixed(1)}s`).join(', ') : 'none'}`,
        `- User goal: ${goalPrompt || 'Direct like a senior human editor: strongest theme (or justified scene switches), speaker-only head-anchored zooms, restrained transitions, and tight dead-pause trims.'}`,
        '',
        compactGenres,
        deepLearning.version > 0
          ? `\nGLOBAL FEEDBACK MEMORY (v${deepLearning.version}):\n${deepLearning.summaryPromptBlock}`
          : '',
        '',
        'EDITING RULES:',
        '- Choose ONE dominant_genre matching the overall video, AND freely borrow rules from secondary genres for tone-shift moments (e.g., comedy_standup for a joke inside serious_documentary, religious_lecture for a quote, storytelling_narrative for an anecdote). Tag each range in theme_scenes[].genre and note [GENRE:id] in reason.',
        '- Spread edits across 0s to ' + durationSec.toFixed(1) + 's (hook < 2s, middle build/peak, clean outro).',
        '- Prioritize placing major transitions on face-track scene cuts and loop-adjusted BG music section shifts (build, percussive_mid, peak, strip_back, outro). Account for BG music looping if video duration > music dur.',
        `- transitions: ${maxTr} cues using exact card_id + tag from the catalog below.`,
        `- zooms: ${maxZm} keyframed speaker-only head-anchored punch-ins (target_zoom 1.08-1.30, speed: slow|medium|snappy|instant). Overlays/subs stay fixed.`,
        '- cuts: optional dead-pause trims (action="trim"). Protect comedic reaction beats and solemn quote pauses.',
        '- audio_changes: set_preset (e.g. warm_mix) plus optional duck_deep/swell cues aligned to music shifts or punchlines.',
        '- ONLY use real card_id / theme_id values from the catalog below.',
        '',
        'COMPACT AI ASSET CATALOG:',
        compactAll,
        '',
        'COMPACT SRT (start-end|text):',
        compactedSrt.text || '(no SRT attached)',
        '',
        'REQUIRED OUTPUT FORMAT (JSON ONLY — fill this skeleton):',
        '```json',
        skeleton,
        '```',
      ]
        .filter((line) => line !== undefined)
        .join('\n');

      res.json({
        ok: true,
        prompt: fullPrompt,
        skeleton,
        estTokens: estimateTokens(fullPrompt),
        catalogCards: allCards.length,
        genresCount: genreRules.genres.length,
        srtCuesSent: compactedSrt.sampledCount,
        srtCuesTotal: compactedSrt.cueCount,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to build external AI prompt.' });
    }
  });

  // Zero-quota External AI EDL Importer: validates & normalizes pasted JSON from any external AI
  app.post('/api/ai/director-import-edl', express.json({ limit: '5mb' }), async (req, res) => {
    try {
      const rawJson = typeof req.body?.rawJson === 'string' ? req.body.rawJson.trim() : '';
      if (!rawJson) {
        res.status(400).json({ ok: false, error: 'Paste the JSON EDL output from your external AI first.' });
        return;
      }
      const cleaned = rawJson.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      let parsed: unknown;
      try {
        parsed = JSON.parse(cleaned);
      } catch (err) {
        res.status(400).json({
          ok: false,
          error: `Invalid JSON: ${err instanceof Error ? err.message : 'Check quotes, commas, and braces.'}`,
        });
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        res.status(400).json({ ok: false, error: 'EDL JSON must be an object ({ ... }).' });
        return;
      }
      const obj = parsed as Record<string, unknown>;
      const hasEdlKey =
        Array.isArray(obj.transitions) ||
        Array.isArray(obj.zooms) ||
        Array.isArray(obj.theme_scenes) ||
        Array.isArray(obj.themeScenes) ||
        Array.isArray(obj.cuts) ||
        typeof obj.primary_theme_id === 'string' ||
        typeof obj.primaryThemeId === 'string';
      if (!hasEdlKey) {
        res.status(400).json({
          ok: false,
          error: 'JSON is missing EDL fields (expected primary_theme_id, theme_scenes, transitions, zooms, or cuts).',
        });
        return;
      }

      const durationSec = Math.max(1, Number(req.body?.durationSec) || 10);
      const currentThemeId = typeof req.body?.currentThemeId === 'string' ? req.body.currentThemeId.trim() : '';
      const catalog = await readAiCatalogFile();
      const edl = validateAndNormalizeEdl(obj, {
        durationSec,
        mode: 'text',
        catalogCards: catalog.cards,
        fallbackThemeId: currentThemeId || undefined,
      });
      res.json({ ok: true, edl });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to import EDL JSON.' });
    }
  });

  app.post('/api/ai/director-plan', express.json({ limit: '10mb' }), async (req, res) => {
    const mode: 'text' | 'vision' = req.body?.analysisMode === 'vision' ? 'vision' : 'text';
    const selectedModel = resolveEditorModel(req.body?.model);
    const step1Model = selectedModel;
    const step2Model = selectedModel;
    try {
      if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server. Set it in Settings > Secrets.',
        });
        return;
      }

      const goalPrompt = typeof req.body?.goalPrompt === 'string' ? req.body.goalPrompt.trim() : '';
      const ctx = (req.body?.context && typeof req.body.context === 'object') ? req.body.context : {};
      const durationSec = Math.max(1, Number(ctx.durationSec) || 10);
      const rawSrt = typeof ctx.srtText === 'string' ? ctx.srtText.trim() : '';
      const faceCutTimes = Array.isArray(ctx.faceCutTimes) ? ctx.faceCutTimes.slice(0, 200) : [];
      const currentThemeId = typeof ctx.currentThemeId === 'string' ? ctx.currentThemeId.trim() : '';
      const bgMusicName = typeof ctx.bgMusicName === 'string' ? ctx.bgMusicName.trim() : '';

      const [catalog, genreRules, deepLearning] = await Promise.all([
        readAiCatalogFile(),
        readGenreRulesFile(),
        readDeepLearningFile(),
      ]);
      const allCards = catalog.cards;
      const compactAll = compileCompactCatalogPrompt(allCards);
      // Keep Step 1 lean (1-line genre summary) to cut RPM/TPM pressure and latency
      const compactGenresStep1 = genreRules.genres
        .map((g) => `[${g.id}] ${g.default_for} | switch_when: ${g.switch_signals.slice(0, 5).join(', ')}`)
        .join('\n');

      const musicContextLine = buildDirectorMusicContext(allCards, bgMusicName);
      const directorStartMs = Date.now();

      // Step 1: Cast & Route call using selected model
      const step1Srt = compactSrtForAi(rawSrt, 2400);
      const step1Prompt = [
        'STEP 1 — AI VIDEO DIRECTOR (CAST & ROUTE).',
        `Duration: ${durationSec.toFixed(1)}s | Current theme: ${currentThemeId || 'auto'}`,
        musicContextLine,
        `Face-track scene cuts (s): ${faceCutTimes.length ? faceCutTimes.map((t: number) => Number(t).toFixed(1)).join(', ') : 'none'}`,
        `User goal: ${goalPrompt || 'Pick the strongest edit style, pacing, transitions, and zoom plan like a senior human editor.'}`,
        '',
        'GENRE TENDENCY & DYNAMIC SWITCHING:',
        '- Choose ONE dominant_genre that best matches the overall video, AND list any secondary_genres whose rules should be borrowed for specific mid-video moments (e.g., comedy_standup for a dry joke inside a serious_documentary talk, religious_lecture for a quoted verse, storytelling_narrative for an anecdote).',
        compactGenresStep1,
        deepLearning.version > 0 ? `\nGLOBAL FEEDBACK MEMORY (v${deepLearning.version}): ${deepLearning.summaryPromptBlock.slice(0, 700)}` : '',
        '',
        'COHESION, MUSIC & SCENE-SYNC JUDGMENT:',
        '- You are FREE to keep 1 cohesive theme across the whole video OR intentionally switch themes/full-video effect layers at major scene cuts or music section shifts (build -> peak -> strip_back -> outro).',
        '- Weigh conflicts_with seriously: do NOT clash visually incompatible shells mid-sentence just for variety. Only set use_scene_theme_switches=true when transcript, scene cut, or music arc gives a genuine narrative reason.',
        '- Choose a short, tight palette of transitions/modules/audio cards (typically 2-6 transitions, 1-5 modules, 1 audio preset + matched music card).',
        '',
        'COMPACT AI ASSET CATALOG:',
        compactAll,
        '',
        'SAMPLED SRT:',
        step1Srt.text,
        '',
        'Return ONLY valid JSON matching the schema.',
      ].join('\n');

      const step1StartMs = Date.now();
      const step1Res = await withCallTimeout(
        geminiAi.interactions.create({
          model: step1Model,
          system_instruction:
            'You are a senior video editor selecting the dominant genre, any switchable secondary genres for tone-shift moments, the exact theme(s), and a tight asset palette from the compact catalog. Use ONLY real card IDs and genre IDs.',
          input: step1Prompt,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                primary_theme_id: { type: 'string' },
                dominant_genre: { type: 'string' },
                secondary_genres: { type: 'array', items: { type: 'string' } },
                use_scene_theme_switches: { type: 'boolean' },
                secondary_theme_ids: { type: 'array', items: { type: 'string' } },
                selected_module_ids: { type: 'array', items: { type: 'string' } },
                selected_transition_ids: { type: 'array', items: { type: 'string' } },
                selected_audio_ids: { type: 'array', items: { type: 'string' } },
                rationale: { type: 'string' },
              },
              required: [
                'primary_theme_id',
                'dominant_genre',
                'use_scene_theme_switches',
                'secondary_theme_ids',
                'selected_module_ids',
                'selected_transition_ids',
                'selected_audio_ids',
                'rationale',
              ],
            },
          },
          ...(buildThinkingConfig(step1Model, 'minimal')
            ? { generation_config: buildThinkingConfig(step1Model, 'minimal') }
            : {}),
          store: false,
        }),
        35000,
        `Step 1 (${step1Model})`,
      );
      const step1Ms = Date.now() - step1StartMs;

      let step1: DirectorStep1Selection;
      try {
        step1 = JSON.parse(step1Res.output_text ?? '{}') as DirectorStep1Selection;
      } catch {
        step1 = {
          primary_theme_id: currentThemeId || allCards.find((c) => c.kind === 'theme')?.id || 'music_player_eq_card',
          use_scene_theme_switches: false,
          secondary_theme_ids: [],
          selected_module_ids: [],
          selected_transition_ids: allCards.filter((c) => c.kind === 'transition').slice(0, 3).map((c) => c.id),
          selected_audio_ids: ['warm_mix'],
          rationale: 'Fallback selection.',
        };
      }

      const validIdSet = new Set(allCards.map((c) => c.id));
      const shortlistedIds = Array.from(
        new Set(
          [
            step1.primary_theme_id,
            ...(step1.use_scene_theme_switches ? step1.secondary_theme_ids || [] : []),
            ...(step1.selected_module_ids || []),
            ...(step1.selected_transition_ids || []),
            ...(step1.selected_audio_ids || []),
          ].filter((id) => typeof id === 'string' && validIdSet.has(id)),
        ),
      );
      const shortlistedCards = allCards.filter((c) => shortlistedIds.includes(c.id));
      const compactShortlist = compileCompactCatalogPrompt(
        shortlistedCards.length ? shortlistedCards : allCards.slice(0, 8),
      );

      // Step 2: Direct Executable EDL using ONLY the shortlisted palette
      const step2Srt = compactSrtForAi(rawSrt, mode === 'text' ? 8500 : 10000);
      const compactGenresStep2 = compileCompactGenreRulesPrompt(genreRules, {
        dominantGenreHint: step1.dominant_genre || '',
        maxMustsPerSecondary: 4,
      });
      const maxTr = durationSec >= 180 ? '6-10' : durationSec >= 60 ? '4-7' : '2-5';
      const maxZm = durationSec >= 180 ? '6-10' : durationSec >= 60 ? '4-7' : '2-5';

      const step2Text = [
        'STEP 2 — DIRECT EXECUTABLE EDL (JSON TIMELINE).',
        `Duration: ${durationSec.toFixed(2)}s | Face-track scene cuts (s): ${faceCutTimes.length ? faceCutTimes.map((t: number) => Number(t).toFixed(1)).join(', ') : 'none'}`,
        musicContextLine,
        `Step 1 decision: primary=${step1.primary_theme_id} | dominant_genre=${step1.dominant_genre || 'auto'} | secondary_genres=${(step1.secondary_genres || []).join(',') || 'none'} | scene_switches=${Boolean(step1.use_scene_theme_switches)} | rationale=${step1.rationale || ''}`,
        `User goal: ${goalPrompt || 'High-retention, cohesive, human-level edit.'}`,
        '',
        compactGenresStep2,
        deepLearning.version > 0 ? `\nGLOBAL FEEDBACK MEMORY (v${deepLearning.version}): ${deepLearning.summaryPromptBlock.slice(0, 700)}` : '',
        '',
        'SHORTLISTED ASSETS (use ONLY these IDs):',
        compactShortlist,
        '',
        'COMPACT SRT (start-end|text):',
        step2Srt.text,
        '',
        'RULES:',
        `- Anchor by default to dominant_genre (${step1.dominant_genre || 'auto'}) MUST/MUST_NOT rules across the video, BUT freely switch a segment's editing feel to a secondary genre (e.g. comedy_standup for a joke/ironic aside, religious_lecture for a quoted verse, storytelling_narrative for an anecdote) whenever the transcript tone shifts — tag that scene with theme_scenes[].genre and note [GENRE:id] in reason, then return smoothly to dominant_genre.`,
        `- Spread edits across 0s to ${durationSec.toFixed(1)}s (strong hook < 2s, middle build/peak, clean outro).`,
        '- Prioritize placing major transitions on face-track scene cuts (and loop-adjusted BG music section shifts such as build, percussive_mid, peak, strip_back, outro). Add mid-scene contextual transitions ONLY when speech emphasis genuinely warrants it.',
        '- When a BG music shift coincides with a major topic pivot, consider pairing a short transition (<=0.6s) with a module_layer / color-grade shift instead of just firing a lone flash.',
        `- theme_scenes: cover key ranges using primary_theme_id${step1.use_scene_theme_switches ? ' and chosen secondary theme(s) only where narratively justified' : ''}, tagging each scene's active genre.`,
        `- transitions: ${maxTr} cues with exact card_id + tag; respect min_transition_gap_sec and the active segment genre.`,
        `- zooms: ${maxZm} keyframed speaker punch-ins (target_zoom 1.08–1.30, speed: slow|medium|snappy|instant) on key claims, numbers, or punch words (main speaker video only — overlays/subs stay fixed).`,
        '- cuts: optional dead-pause trims (action="trim"). Respect genre pause rules (e.g., protect comedic reaction beats and solemn quote pauses).',
        '- audio_changes: set_preset (e.g. warm_mix) plus optional duck_deep/swell moments aligned with music section transitions or punchlines.',
        'Return ONLY valid JSON matching the schema.',
      ].join('\n');

      const step2Input: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; data: string; mime_type: 'image/jpeg' | 'image/png' }
      > = [];
      let imageAttached = false;
      if (mode === 'vision') {
        const rawImg = typeof req.body?.previewImageDataUrl === 'string' ? req.body.previewImageDataUrl.trim() : '';
        const imgMatch = rawImg.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
        if (imgMatch && imgMatch[2].length <= 6 * 1024 * 1024) {
          step2Input.push({
            type: 'image',
            data: imgMatch[2],
            mime_type: imgMatch[1] as 'image/png' | 'image/jpeg',
          });
          imageAttached = true;
        }
      }
      step2Input.push({ type: 'text', text: step2Text });

      const step2StartMs = Date.now();
      const step2Res = await withCallTimeout(
        geminiAi.interactions.create({
        model: step2Model,
        system_instruction:
          'You are a master video editor outputting a strictly timed executable EDL JSON. Every card_id/theme_id MUST come from the shortlisted assets. Return ONLY valid JSON.',
        input: step2Input,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              primary_theme_id: { type: 'string' },
              dominant_genre: { type: 'string' },
              director_notes: { type: 'string' },
              theme_scenes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    start_sec: { type: 'number' },
                    end_sec: { type: 'number' },
                    theme_id: { type: 'string' },
                    genre: { type: 'string' },
                    reason: { type: 'string' },
                  },
                  required: ['start_sec', 'end_sec', 'theme_id', 'reason'],
                },
              },
              module_layers: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    card_id: { type: 'string' },
                    start_sec: { type: 'number' },
                    end_sec: { type: 'number' },
                    intensity: { type: 'number' },
                    reason: { type: 'string' },
                  },
                  required: ['card_id', 'start_sec', 'end_sec', 'reason'],
                },
              },
              zooms: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    start_sec: { type: 'number' },
                    end_sec: { type: 'number' },
                    target_zoom: { type: 'number' },
                    speed: { type: 'string', enum: ['slow', 'medium', 'snappy', 'instant'] },
                    reason: { type: 'string' },
                  },
                  required: ['start_sec', 'end_sec', 'target_zoom', 'speed', 'reason'],
                },
              },
              transitions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    time_sec: { type: 'number' },
                    card_id: { type: 'string' },
                    tag: { type: 'string' },
                    duration_sec: { type: 'number' },
                    reason: { type: 'string' },
                  },
                  required: ['time_sec', 'tag', 'reason'],
                },
              },
              cuts: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    start_sec: { type: 'number' },
                    end_sec: { type: 'number' },
                    action: { type: 'string', enum: ['keep', 'trim', 'speed'] },
                    reason: { type: 'string' },
                  },
                  required: ['start_sec', 'end_sec', 'action', 'reason'],
                },
              },
              audio_changes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    time_sec: { type: 'number' },
                    end_sec: { type: 'number' },
                    preset_or_card_id: { type: 'string' },
                    action: { type: 'string', enum: ['set_preset', 'duck_deep', 'swell', 'sfx_hit'] },
                    reason: { type: 'string' },
                  },
                  required: ['time_sec', 'preset_or_card_id', 'action', 'reason'],
                },
              },
            },
            required: ['primary_theme_id', 'director_notes', 'theme_scenes', 'zooms', 'transitions'],
          },
        },
        ...(buildThinkingConfig(step2Model, mode === 'vision' ? 'low' : 'minimal')
          ? { generation_config: buildThinkingConfig(step2Model, mode === 'vision' ? 'low' : 'minimal') }
          : {}),
        store: false,
      }),
      45000,
      `Step 2 (${step2Model})`,
    );
      const step2Ms = Date.now() - step2StartMs;

      const edl = validateAndNormalizeEdl(step2Res.output_text ?? '{}', {
        durationSec,
        mode,
        catalogCards: allCards,
        fallbackThemeId: step1.primary_theme_id || currentThemeId,
        fallbackGenre: step1.dominant_genre,
      });
      edl.selectedPaletteIds = shortlistedIds;

      const step1EstTokens = estimateTokens(step1Prompt);
      const step2EstTokens = estimateTokens(step2Text) + (imageAttached ? 1100 : 0);

      res.json({
        ok: true,
        edl,
        step1,
        usage: {
          mode,
          step1Model,
          step2Model,
          step1Ms,
          step2Ms,
          totalMs: Date.now() - directorStartMs,
          step1EstTokens,
          step2EstTokens,
          totalEstTokens: step1EstTokens + step2EstTokens,
          catalogCardsTotal: allCards.length,
          catalogCardsShortlisted: shortlistedIds.length,
          srtCuesTotal: step2Srt.cueCount,
          srtCuesSent: step2Srt.sampledCount,
          imageAttached,
        },
      });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const msg = err instanceof Error ? err.message : '2-Step AI Director failed.';
      if (status === 403 || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
        res.status(403).json({ error: 'Gemini API key error. Check GEMINI_API_KEY in Settings > Secrets.' });
        return;
      }
      if (status === 504) {
        res.status(504).json({ error: msg });
        return;
      }
      if (status === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error:
            mode === 'vision'
              ? 'Gemini quota limit reached in Vision Director mode. Switch to Text Data Only (low quota) and retry.'
              : 'Gemini quota limit reached. Wait a moment for the rate limit to reset, or use Copy Skeleton + Prompt with another AI.',
        });
        return;
      }
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/ai/background-plan', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server. Set it in Settings > Secrets.',
        });
        return;
      }
      const rawTranscript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : '';
      const rawTopic = typeof req.body?.topicHint === 'string' ? req.body.topicHint.trim() : '';
      const textSource = [rawTopic, rawTranscript].filter(Boolean).join('\n\n').slice(0, 6000);
      if (!textSource) {
        res.status(400).json({
          error: 'Provide subtitle SRT text or a topic/mood hint first.',
        });
        return;
      }

      const interaction = await geminiAi.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are a film director and colorist selecting atmospheric, text-free vertical background media for short-form videos. Return ONLY valid JSON matching the requested schema.',
        input: [
          {
            type: 'text',
            text:
              `Analyze the concept, tone, emotion, and visual atmosphere of this video transcript/hint for a 9:16 vertical Shorts music-player-style layout.\n` +
              `Return:\n` +
              `- theme_summary: concise 1-2 sentence summary\n` +
              `- atmosphere: short slug (e.g. 'epic-dark', 'serene-divine', 'solemn-night', 'warm-hopeful', 'calm-study')\n` +
              `- color_palette: 2-3 hex colors matching the mood\n` +
              `- search_queries: 5 concise English stock-footage search queries (2-4 words each) for clean, moody, text-free backgrounds (no talking heads)\n` +
              `- recommended_blur: integer 0..22\n` +
              `- recommended_dim: float 0.10..0.60\n` +
              `- rationale: brief explanation of visual and blur/dim decisions\n\n` +
              `CONTENT:\n${textSource}`,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              theme_summary: { type: 'string' },
              atmosphere: { type: 'string' },
              color_palette: { type: 'array', items: { type: 'string' } },
              search_queries: { type: 'array', items: { type: 'string' } },
              recommended_blur: { type: 'number' },
              recommended_dim: { type: 'number' },
              rationale: { type: 'string' },
            },
            required: ['theme_summary', 'atmosphere', 'search_queries', 'recommended_blur', 'recommended_dim', 'rationale'],
          },
        },
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      const raw = (interaction.output_text ?? '{}').trim();
      const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
      const parsed = JSON.parse(cleaned) as {
        theme_summary?: string;
        atmosphere?: string;
        color_palette?: string[];
        search_queries?: string[];
        recommended_blur?: number;
        recommended_dim?: number;
        rationale?: string;
      };

      const queries = Array.isArray(parsed.search_queries)
        ? parsed.search_queries.map((q) => String(q || '').trim()).filter(Boolean).slice(0, 6)
        : [];
      const recBlur = Math.max(0, Math.min(30, Math.round(Number(parsed.recommended_blur ?? 6))));
      const recDim = Math.max(0, Math.min(0.85, Number(Number(parsed.recommended_dim ?? 0.25).toFixed(2))));

      res.json({
        ok: true,
        plan: {
          themeSummary: String(parsed.theme_summary || ''),
          atmosphere: String(parsed.atmosphere || 'moody-cinematic'),
          colorPalette: Array.isArray(parsed.color_palette)
            ? parsed.color_palette.map((c) => String(c || '').trim()).filter((c) => /^#[0-9a-f]{3,8}$/i.test(c)).slice(0, 4)
            : [],
          searchQueries: queries,
          recommendedBlur: recBlur,
          recommendedDim: recDim,
          rationale: String(parsed.rationale || ''),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI background planning failed.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/ai/search-background', async (req, res) => {
    try {
      const query = typeof req.body?.query === 'string' ? req.body.query.trim().slice(0, 120) : '';
      const rawProvider = typeof req.body?.provider === 'string' ? req.body.provider.trim().toLowerCase() : 'auto';
      const useImage = Boolean(req.body?.useImage);
      if (!query) {
        res.status(400).json({ error: 'Search query is required.' });
        return;
      }

      type StockCandidate = {
        id: string;
        provider: 'coverr' | 'pixabay' | 'unsplash' | 'vecteezy' | 'wikimedia';
        kind: 'video' | 'image';
        title: string;
        previewUrl: string;
        downloadUrl: string;
        width?: number;
        height?: number;
        durationSec?: number;
        ext: string;
      };

      const candidates: StockCandidate[] = [];
      const errors: string[] = [];
      const coverrKey = (process.env.COVERR_API_KEY || '').trim();
      const pixabayKey = (process.env.PIXABAY_API_KEY || '').trim();
      const unsplashKey = (process.env.UNSPLASH_ACCESS_KEY || '').trim();
      const vecteezyAccountId = (process.env.VECTEEZY_ACCOUNT_ID || '').trim();
      const vecteezyKey = (process.env.VECTEEZY_API_KEY || '').trim();

      const wantProvider = (id: string) => rawProvider === 'auto' || rawProvider === id;

      // 1. Coverr.co (videos + poster images)
      // NOTE: Coverr rejects mixing multiple auth methods (e.g. Bearer + ?api_key=) with HTTP 400.
      // Send a single auth method and include urls=true so download URLs appear in list responses.
      if (wantProvider('coverr') && coverrKey) {
        try {
          const baseUrl = `https://api.coverr.co/videos?query=${encodeURIComponent(query)}&page_size=8&urls=true`;
          let resp = await fetch(baseUrl, {
            headers: {
              Accept: 'application/json',
              'x-api-key': coverrKey,
              'User-Agent': 'ASS-EQ-Studio/5.0',
            },
            signal: AbortSignal.timeout(15000),
          });
          if (resp.status === 400 || resp.status === 401 || resp.status === 403) {
            resp = await fetch(`${baseUrl}&api_key=${encodeURIComponent(coverrKey)}`, {
              headers: { Accept: 'application/json', 'User-Agent': 'ASS-EQ-Studio/5.0' },
              signal: AbortSignal.timeout(15000),
            });
          }
          if (!resp.ok) {
            const errTxt = (await resp.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 140);
            errors.push(`Coverr HTTP ${resp.status}${errTxt ? `: ${errTxt}` : ''}`);
          } else {
            const data = (await resp.json()) as {
              hits?: Array<{
                id?: string | number;
                title?: string;
                description?: string;
                thumbnail?: string;
                poster?: string;
                duration?: number;
                max_width?: number;
                max_height?: number;
                urls?: { mp4_download?: string; mp4?: string; mp4_preview?: string };
              }>;
            };
            for (const hit of data.hits ?? []) {
              const poster = hit.poster || hit.thumbnail || '';
              if (useImage) {
                if (poster) {
                  candidates.push({
                    id: `coverr-img-${hit.id ?? candidates.length}`,
                    provider: 'coverr',
                    kind: 'image',
                    title: String(hit.title || hit.description || query),
                    previewUrl: poster,
                    downloadUrl: poster,
                    width: hit.max_width,
                    height: hit.max_height,
                    ext: '.jpg',
                  });
                }
              } else {
                const dl = hit.urls?.mp4_download || hit.urls?.mp4 || hit.urls?.mp4_preview || '';
                if (dl) {
                  candidates.push({
                    id: `coverr-vid-${hit.id ?? candidates.length}`,
                    provider: 'coverr',
                    kind: 'video',
                    title: String(hit.title || hit.description || query),
                    previewUrl: poster || dl,
                    downloadUrl: dl,
                    width: hit.max_width,
                    height: hit.max_height,
                    durationSec: typeof hit.duration === 'number' ? hit.duration : undefined,
                    ext: '.mp4',
                  });
                }
              }
            }
          }
        } catch (err) {
          errors.push(`Coverr: ${err instanceof Error ? err.message : 'failed'}`);
        }
      } else if (rawProvider === 'coverr' && !coverrKey) {
        errors.push('COVERR_API_KEY is not set on the server.');
      }

      // 2. Pixabay (videos & vertical photos)
      if (wantProvider('pixabay') && pixabayKey) {
        try {
          const url = useImage
            ? `https://pixabay.com/api/?key=${encodeURIComponent(pixabayKey)}&q=${encodeURIComponent(query)}&image_type=photo&orientation=vertical&per_page=8&safesearch=true`
            : `https://pixabay.com/api/videos/?key=${encodeURIComponent(pixabayKey)}&q=${encodeURIComponent(query)}&per_page=8&safesearch=true`;
          const resp = await fetch(url, { signal: AbortSignal.timeout(15000) });
          if (!resp.ok) {
            errors.push(`Pixabay HTTP ${resp.status}`);
          } else {
            const data = (await resp.json()) as {
              hits?: Array<{
                id?: number;
                tags?: string;
                duration?: number;
                largeImageURL?: string;
                webformatURL?: string;
                previewURL?: string;
                imageWidth?: number;
                imageHeight?: number;
                videos?: {
                  large?: { url?: string; width?: number; height?: number };
                  medium?: { url?: string; width?: number; height?: number };
                  small?: { url?: string; width?: number; height?: number };
                };
              }>;
            };
            for (const hit of data.hits ?? []) {
              if (useImage) {
                const dl = hit.largeImageURL || hit.webformatURL || '';
                if (dl) {
                  candidates.push({
                    id: `pixabay-img-${hit.id ?? candidates.length}`,
                    provider: 'pixabay',
                    kind: 'image',
                    title: String(hit.tags || query),
                    previewUrl: hit.webformatURL || hit.previewURL || dl,
                    downloadUrl: dl,
                    width: hit.imageWidth,
                    height: hit.imageHeight,
                    ext: '.jpg',
                  });
                }
              } else {
                const pick = hit.videos?.large?.url
                  ? hit.videos.large
                  : hit.videos?.medium?.url
                    ? hit.videos.medium
                    : hit.videos?.small;
                if (pick?.url) {
                  candidates.push({
                    id: `pixabay-vid-${hit.id ?? candidates.length}`,
                    provider: 'pixabay',
                    kind: 'video',
                    title: String(hit.tags || query),
                    previewUrl: pick.url,
                    downloadUrl: pick.url,
                    width: pick.width,
                    height: pick.height,
                    durationSec: typeof hit.duration === 'number' ? hit.duration : undefined,
                    ext: '.mp4',
                  });
                }
              }
            }
          }
        } catch (err) {
          errors.push(`Pixabay: ${err instanceof Error ? err.message : 'failed'}`);
        }
      } else if (rawProvider === 'pixabay' && !pixabayKey) {
        errors.push('PIXABAY_API_KEY is not set on the server.');
      }

      // 3. Unsplash (images only)
      if (wantProvider('unsplash') && useImage && unsplashKey) {
        try {
          const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&orientation=portrait&per_page=8`;
          const resp = await fetch(url, {
            headers: {
              Authorization: `Client-ID ${unsplashKey}`,
              'User-Agent': 'ASS-EQ-Studio/5.0',
            },
            signal: AbortSignal.timeout(15000),
          });
          if (!resp.ok) {
            errors.push(`Unsplash HTTP ${resp.status}`);
          } else {
            const data = (await resp.json()) as {
              results?: Array<{
                id?: string;
                alt_description?: string;
                description?: string;
                width?: number;
                height?: number;
                urls?: { regular?: string; small?: string; full?: string };
              }>;
            };
            for (const item of data.results ?? []) {
              const dl = item.urls?.regular || item.urls?.full || '';
              if (dl) {
                candidates.push({
                  id: `unsplash-img-${item.id ?? candidates.length}`,
                  provider: 'unsplash',
                  kind: 'image',
                  title: String(item.alt_description || item.description || query),
                  previewUrl: item.urls?.small || dl,
                  downloadUrl: dl,
                  width: item.width,
                  height: item.height,
                  ext: '.jpg',
                });
              }
            }
          }
        } catch (err) {
          errors.push(`Unsplash: ${err instanceof Error ? err.message : 'failed'}`);
        }
      } else if (rawProvider === 'unsplash' && !unsplashKey) {
        errors.push('UNSPLASH_ACCESS_KEY is not set on the server.');
      }

      // 3b. Vecteezy API v2 (videos & photos; uses server-side VECTEEZY_ACCOUNT_ID + VECTEEZY_API_KEY)
      if (wantProvider('vecteezy') && vecteezyAccountId && vecteezyKey) {
        try {
          const contentType = useImage ? 'photo' : 'video';
          const url = `https://api.vecteezy.com/v2/${encodeURIComponent(vecteezyAccountId)}/resources?term=${encodeURIComponent(query)}&content_type=${contentType}&per_page=8&page=1`;
          const resp = await fetch(url, {
            headers: {
              Accept: 'application/json',
              Authorization: `Bearer ${vecteezyKey}`,
              'User-Agent': 'ASS-EQ-Studio/5.0',
            },
            signal: AbortSignal.timeout(15000),
          });
          if (!resp.ok) {
            const errTxt = (await resp.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 140);
            errors.push(`Vecteezy HTTP ${resp.status}${errTxt ? `: ${errTxt}` : ''}`);
          } else {
            const data = (await resp.json()) as {
              resources?: Array<{
                id?: number | string;
                title?: string | null;
                content_type?: string;
                thumbnail_url?: string | null;
                thumbnail_2x_url?: string | null;
                preview_url?: string | null;
                dimensions?: { width?: number; height?: number } | null;
              }>;
            };
            for (const item of data.resources ?? []) {
              const id = item.id !== undefined && item.id !== null ? String(item.id) : '';
              const preview = item.preview_url || item.thumbnail_2x_url || item.thumbnail_url || '';
              if (!id || !preview) continue;
              candidates.push({
                id: `vecteezy-${contentType}-${id}`,
                provider: 'vecteezy',
                kind: useImage ? 'image' : 'video',
                title: String(item.title || query),
                previewUrl: preview,
                // Resolve signed expiring download URL lazily inside /api/ai/download-background
                // so searching does not consume Vecteezy download quota.
                downloadUrl: `vecteezy://${id}`,
                width: item.dimensions?.width,
                height: item.dimensions?.height,
                ext: useImage ? '.jpg' : '.mp4',
              });
            }
          }
        } catch (err) {
          errors.push(`Vecteezy: ${err instanceof Error ? err.message : 'failed'}`);
        }
      } else if (rawProvider === 'vecteezy' && (!vecteezyAccountId || !vecteezyKey)) {
        errors.push('VECTEEZY_ACCOUNT_ID and VECTEEZY_API_KEY must be set in server Secrets.');
      }

      // 4. Wikimedia Commons (no-key image fallback)
      if ((rawProvider === 'wikimedia' || (rawProvider === 'auto' && useImage && candidates.length === 0)) && useImage) {
        try {
          const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(`${query} filetype:bitmap`)}&gsrlimit=8&prop=imageinfo&iiprop=url|size&iiurlwidth=1280&format=json`;
          const resp = await fetch(url, {
            headers: { 'User-Agent': 'ASS-EQ-Studio/5.0' },
            signal: AbortSignal.timeout(15000),
          });
          if (resp.ok) {
            const data = (await resp.json()) as {
              query?: {
                pages?: Record<
                  string,
                  {
                    pageid?: number;
                    title?: string;
                    imageinfo?: Array<{ thumburl?: string; url?: string; width?: number; height?: number }>;
                  }
                >;
              };
            };
            for (const pg of Object.values(data.query?.pages ?? {})) {
              const info = pg.imageinfo?.[0];
              const dl = info?.thumburl || info?.url || '';
              if (dl && (info?.width ?? 0) >= 600 && (info?.height ?? 0) >= 600) {
                const rawExt = path.extname(new URL(dl).pathname).toLowerCase();
                const ext = ['.jpg', '.jpeg', '.png', '.webp'].includes(rawExt) ? rawExt : '.jpg';
                candidates.push({
                  id: `wikimedia-img-${pg.pageid ?? candidates.length}`,
                  provider: 'wikimedia',
                  kind: 'image',
                  title: String(pg.title || query).replace(/^File:/i, ''),
                  previewUrl: dl,
                  downloadUrl: dl,
                  width: info?.width,
                  height: info?.height,
                  ext,
                });
              }
            }
          }
        } catch (err) {
          errors.push(`Wikimedia: ${err instanceof Error ? err.message : 'failed'}`);
        }
      }

      res.json({
        ok: true,
        query,
        provider: rawProvider,
        useImage,
        candidates,
        warnings: errors,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Stock background search failed.' });
    }
  });

  app.post('/api/ai/download-background', async (req, res) => {
    let tempDownloadPath: string | null = null;
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : 'ai_background';
      const rawExt = typeof req.body?.ext === 'string' ? req.body.ext.trim().toLowerCase() : '';
      const allowedExts = ['.mp4', '.mov', '.webm', '.jpg', '.jpeg', '.png', '.webp'];
      if (!rawUrl) {
        res.status(400).json({ error: 'Missing stock media URL.' });
        return;
      }

      let resolveUrl = rawUrl;
      if (resolveUrl.startsWith('vecteezy://')) {
        const resId = resolveUrl.slice('vecteezy://'.length).trim();
        if (!/^\d+$/.test(resId)) {
          res.status(400).json({ error: 'Invalid Vecteezy resource ID.' });
          return;
        }
        const acctId = (process.env.VECTEEZY_ACCOUNT_ID || '').trim();
        const apiKey = (process.env.VECTEEZY_API_KEY || '').trim();
        if (!acctId || !apiKey) {
          res.status(400).json({ error: 'Vecteezy credentials are not set on the server.' });
          return;
        }
        const dlMetaResp = await fetch(
          `https://api.vecteezy.com/v2/${encodeURIComponent(acctId)}/resources/${encodeURIComponent(resId)}/download`,
          {
            headers: {
              Accept: 'application/json',
              Authorization: `Bearer ${apiKey}`,
              'User-Agent': 'ASS-EQ-Studio/5.0',
            },
            signal: AbortSignal.timeout(15000),
          },
        );
        if (!dlMetaResp.ok) {
          const errTxt = (await dlMetaResp.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 140);
          throw new Error(`Vecteezy download URL HTTP ${dlMetaResp.status}${errTxt ? `: ${errTxt}` : ''}`);
        }
        const dlMeta = (await dlMetaResp.json()) as { url?: string };
        if (!dlMeta?.url || typeof dlMeta.url !== 'string') {
          throw new Error('Vecteezy did not return a downloadable URL for this resource.');
        }
        resolveUrl = dlMeta.url;
      }

      await assertSafeExternalUrl(resolveUrl);
      const upstream = await fetchExternalWithSafeRedirects(resolveUrl);
      if (!upstream.ok || !upstream.body) {
        throw new Error(`Download failed (HTTP ${upstream.status}).`);
      }

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      let ext = allowedExts.includes(rawExt) ? rawExt : '';
      if (!ext) {
        if (ct.includes('video/webm')) ext = '.webm';
        else if (ct.includes('video/')) ext = '.mp4';
        else if (ct.includes('image/png')) ext = '.png';
        else if (ct.includes('image/webp')) ext = '.webp';
        else ext = '.jpg';
      }

      const safeStem = rawTitle
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40) || 'ai_bg';
      const saveToCache = Boolean(req.body?.saveToCache);
      const destDir = saveToCache ? BG_CACHE_DIR : EXTRACTED_DIR;
      const relPrefix = saveToCache ? 'bg_cache' : 'temp_audio';
      const safeName = `ai_bg_${safeStem}_${Date.now().toString(36)}${ext}`;
      const targetPath = path.resolve(destDir, safeName);
      if (!targetPath.startsWith(destDir + path.sep)) {
        throw new Error('Invalid destination path.');
      }

      tempDownloadPath = safeTempPath(ext);
      const arrBuf = await upstream.arrayBuffer();
      const maxBytes = 100 * 1024 * 1024;
      if (arrBuf.byteLength === 0) throw new Error('Downloaded file is empty.');
      if (arrBuf.byteLength > maxBytes) throw new Error('Stock media exceeds 100 MB limit.');
      await fsp.writeFile(tempDownloadPath, Buffer.from(arrBuf));
      await fsp.copyFile(tempDownloadPath, targetPath);

      const isVideo = ['.mp4', '.mov', '.webm'].includes(ext);
      const resolvedMime = isVideo
        ? ext === '.webm'
          ? 'video/webm'
          : 'video/mp4'
        : ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : 'image/jpeg';

      const savedRelPath = `${relPrefix}/${safeName}`;
      res.json({
        ok: true,
        filename: safeName,
        savedPath: savedRelPath,
        mime: resolvedMime,
        kind: isVideo ? 'video' : 'image',
        sizeBytes: arrBuf.byteLength,
        streamUrl: saveToCache
          ? `/api/media-stream?path=${encodeURIComponent(savedRelPath)}`
          : `/api/temp-audio/${encodeURIComponent(safeName)}`,
      });
    } catch (err) {
      res.status(422).json({
        error: err instanceof Error ? err.message : 'Failed to download stock background.',
      });
    } finally {
      await unlinkSafe(tempDownloadPath);
    }
  });

  // ── Background & Footage Cache Manager (bg_cache/, style_cache/, temp_audio/ ai_bg_*) ──
  const BG_VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.avi']);
  const BG_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
  const BG_AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac', '.opus']);

  app.get('/api/bg-cache', async (_req, res) => {
    try {
      const scanFolder = async (
        dir: string,
        folderLabel: 'bg_cache' | 'style_cache' | 'temp_audio',
        onlyAiBg = false,
      ) => {
        try {
          const entries = await fsp.readdir(dir, { withFileTypes: true });
          const out: Array<{
            id: string;
            name: string;
            folder: string;
            relPath: string;
            kind: 'video' | 'image' | 'audio';
            sizeBytes: number;
            mtimeMs: number;
            streamUrl: string;
          }> = [];
          for (const ent of entries) {
            if (!ent.isFile()) continue;
            const ext = path.extname(ent.name).toLowerCase();
            const isVideo = BG_VIDEO_EXTS.has(ext);
            const isImage = BG_IMAGE_EXTS.has(ext);
            const isAudio = BG_AUDIO_EXTS.has(ext);
            if (!isVideo && !isImage && !isAudio) continue;
            if (onlyAiBg && !ent.name.startsWith('ai_bg_')) continue;
            const full = path.join(dir, ent.name);
            const st = await fsp.stat(full).catch(() => null);
            if (!st || !st.isFile()) continue;
            const relPath = `${folderLabel}/${ent.name}`;
            out.push({
              id: relPath,
              name: ent.name,
              folder: folderLabel,
              relPath,
              kind: isVideo ? 'video' : isAudio ? 'audio' : 'image',
              sizeBytes: st.size,
              mtimeMs: st.mtimeMs,
              streamUrl: `/api/media-stream?path=${encodeURIComponent(relPath)}`,
            });
          }
          return out;
        } catch {
          return [];
        }
      };

      const [bgItems, styleItems, tempAiItems] = await Promise.all([
        scanFolder(BG_CACHE_DIR, 'bg_cache', false),
        scanFolder(STYLE_CACHE_DIR, 'style_cache', false),
        scanFolder(EXTRACTED_DIR, 'temp_audio', true),
      ]);
      const items = [...bgItems, ...styleItems, ...tempAiItems].sort((a, b) => b.mtimeMs - a.mtimeMs);
      res.json({ ok: true, items });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list cached backgrounds.' });
    }
  });

  app.post('/api/bg-cache/upload', upload.single('media'), async (req, res) => {
    const tmpPath = req.file?.path;
    try {
      if (!req.file || !tmpPath) {
        res.status(400).json({ error: 'No media file uploaded.' });
        return;
      }
      const ext = path.extname(req.file.originalname).toLowerCase();
      if (!BG_VIDEO_EXTS.has(ext) && !BG_IMAGE_EXTS.has(ext) && !BG_AUDIO_EXTS.has(ext)) {
        res.status(400).json({ error: 'Only video, image, or audio files can be stored in the media cache.' });
        return;
      }
      const safeBase = path
        .basename(req.file.originalname, ext)
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 64) || 'footage';
      const finalName = `${safeBase}_${Date.now().toString(36)}${ext}`;
      const dest = path.resolve(BG_CACHE_DIR, finalName);
      if (!dest.startsWith(BG_CACHE_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid destination path.' });
        return;
      }
      await fsp.copyFile(tmpPath, dest);
      const st = await fsp.stat(dest);
      const relPath = `bg_cache/${finalName}`;
      res.json({
        ok: true,
        item: {
          id: relPath,
          name: finalName,
          folder: 'bg_cache',
          relPath,
          kind: BG_VIDEO_EXTS.has(ext) ? 'video' : BG_AUDIO_EXTS.has(ext) ? 'audio' : 'image',
          sizeBytes: st.size,
          mtimeMs: st.mtimeMs,
          streamUrl: `/api/media-stream?path=${encodeURIComponent(relPath)}`,
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to upload footage to cache.' });
    } finally {
      await unlinkSafe(tmpPath);
    }
  });

  app.delete('/api/bg-cache', async (req, res) => {
    try {
      const rawPath = String(req.query.path || req.body?.relPath || '').trim().replace(/\\/g, '/');
      if (!rawPath || rawPath.includes('..')) {
        res.status(400).json({ error: 'Invalid cache path.' });
        return;
      }
      const isAllowed =
        rawPath.startsWith('bg_cache/') ||
        rawPath.startsWith('style_cache/') ||
        (rawPath.startsWith('temp_audio/ai_bg_'));
      if (!isAllowed) {
        res.status(403).json({ error: 'Only cached background files may be deleted here.' });
        return;
      }
      const abs = resolveSafeMediaFilePath(rawPath);
      if (!abs || !fs.existsSync(abs)) {
        res.status(404).json({ error: 'Cached file not found.' });
        return;
      }
      await fsp.unlink(abs);
      res.json({ ok: true, deleted: rawPath });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete cached file.' });
    }
  });

  // ── Update #8: Mozart AI v1 Background Music Generation Proxy ──
  const MOZART_API_BASE = 'https://api.mozartai.com/v1';
  const getMozartKey = () => (process.env.MOZART_AI_API_KEY || '').trim();

  app.get('/api/mozart/status', (_req, res) => {
    res.json({
      ok: true,
      configured: Boolean(getMozartKey()),
      envVar: 'MOZART_AI_API_KEY',
      defaultModel: 'hans-2',
    });
  });

  app.post('/api/mozart/generate', async (req, res) => {
    const apiKey = getMozartKey();
    if (!apiKey) {
      res.status(503).json({
        error: 'MOZART_AI_API_KEY is not configured on the server. Add it under Settings > Secrets.',
      });
      return;
    }
    try {
      const prompt = String(req.body?.prompt || '').trim().slice(0, 600);
      if (!prompt) {
        res.status(400).json({ error: 'Enter a music prompt before generating.' });
        return;
      }
      const instrumental = req.body?.instrumental !== false;
      const model = String(req.body?.model || 'hans-2').trim().replace(/[^a-zA-Z0-9._-]/g, '') || 'hans-2';
      const idempotencyKey = crypto.randomUUID();
      const upstream = await fetch(`${MOZART_API_BASE}/songs`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({ model, prompt, instrumental }),
      });
      const rawText = await upstream.text().catch(() => '');
      let data: Record<string, unknown> = {};
      try {
        data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
      } catch {
        data = {};
      }
      if (!upstream.ok) {
        const msg =
          typeof data.error === 'string'
            ? data.error
            : typeof (data.error as { message?: unknown } | undefined)?.message === 'string'
              ? String((data.error as { message: string }).message)
              : rawText.replace(/\s+/g, ' ').slice(0, 180) || `Mozart AI HTTP ${upstream.status}`;
        res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).json({ error: msg });
        return;
      }
      const jobObj = (data.job && typeof data.job === 'object' ? data.job : null) as { id?: string; status?: string } | null;
      const jobId = String(jobObj?.id || data.job_id || data.id || '').trim();
      const songIds = Array.isArray(data.song_ids)
        ? data.song_ids.map((s) => String(s)).filter(Boolean)
        : Array.isArray(data.songs)
          ? (data.songs as Array<{ id?: unknown }>).map((s) => String(s?.id || '')).filter(Boolean)
          : [];
      res.status(202).json({
        ok: true,
        jobId,
        status: String(jobObj?.status || data.status || 'queued'),
        songIds,
        raw: data,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Mozart AI request failed.' });
    }
  });

  app.post('/api/mozart/wait', async (req, res) => {
    const apiKey = getMozartKey();
    if (!apiKey) {
      res.status(503).json({
        error: 'MOZART_AI_API_KEY is not configured on the server. Add it under Settings > Secrets.',
      });
      return;
    }
    try {
      const jobId = String(req.body?.jobId || '').trim();
      if (!jobId) {
        res.status(400).json({ error: 'Missing jobId.' });
        return;
      }
      const waitSeconds = Math.max(5, Math.min(25, Number(req.body?.waitSeconds) || 20));
      const upstream = await fetch(`${MOZART_API_BASE}/jobs/wait`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ job_ids: [jobId], until: 'complete', wait_seconds: waitSeconds }),
      });
      const rawText = await upstream.text().catch(() => '');
      let data: Record<string, unknown> = {};
      try {
        data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
      } catch {
        data = {};
      }
      if (!upstream.ok) {
        const msg = rawText.replace(/\s+/g, ' ').slice(0, 180) || `Mozart AI wait HTTP ${upstream.status}`;
        res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).json({ error: msg });
        return;
      }
      const jobsArr = Array.isArray(data.jobs) ? (data.jobs as Array<Record<string, unknown>>) : [];
      const first = jobsArr[0] || (data.job && typeof data.job === 'object' ? (data.job as Record<string, unknown>) : data);
      const status = String(first?.status || 'pending').toLowerCase();
      const songIds = Array.isArray(first?.song_ids)
        ? (first.song_ids as unknown[]).map((s) => String(s)).filter(Boolean)
        : Array.isArray(data.song_ids)
          ? (data.song_ids as unknown[]).map((s) => String(s)).filter(Boolean)
          : Array.isArray(first?.songs)
            ? (first.songs as Array<{ id?: unknown }>).map((s) => String(s?.id || '')).filter(Boolean)
            : [];
      res.json({
        ok: true,
        jobId,
        status,
        songIds,
        error: typeof first?.error === 'string' ? first.error : null,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Mozart AI polling failed.' });
    }
  });

  app.post('/api/mozart/download', async (req, res) => {
    const apiKey = getMozartKey();
    if (!apiKey) {
      res.status(503).json({
        error: 'MOZART_AI_API_KEY is not configured on the server. Add it under Settings > Secrets.',
      });
      return;
    }
    let tempDownloadPath: string | null = null;
    try {
      const songId = String(req.body?.songId || '').trim().replace(/[^a-zA-Z0-9._-]/g, '');
      const rawTitle = String(req.body?.title || 'mozart_bg_music').trim();
      const rawProjectId = String(req.body?.projectId || '').trim();
      if (!songId) {
        res.status(400).json({ error: 'Missing songId.' });
        return;
      }
      const metaResp = await fetch(`${MOZART_API_BASE}/songs/${encodeURIComponent(songId)}/download`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ format: 'mp3' }),
      });
      const metaText = await metaResp.text().catch(() => '');
      let metaJson: { url?: string; download_url?: string } = {};
      try {
        metaJson = metaText ? (JSON.parse(metaText) as { url?: string; download_url?: string }) : {};
      } catch {
        metaJson = {};
      }
      const downloadUrl = String(metaJson.url || metaJson.download_url || '').trim();
      if (!metaResp.ok || !downloadUrl) {
        throw new Error(metaText.replace(/\s+/g, ' ').slice(0, 180) || `Mozart AI download HTTP ${metaResp.status}`);
      }
      await assertSafeExternalUrl(downloadUrl);
      const audioResp = await fetchExternalWithSafeRedirects(downloadUrl);
      if (!audioResp.ok) {
        throw new Error(`Audio download failed (HTTP ${audioResp.status}).`);
      }
      const arrBuf = await audioResp.arrayBuffer();
      const maxBytes = 60 * 1024 * 1024;
      if (arrBuf.byteLength === 0) throw new Error('Downloaded music file is empty.');
      if (arrBuf.byteLength > maxBytes) throw new Error('Generated music file exceeds 60 MB limit.');

      const safeStem =
        rawTitle
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 42) || 'mozart_bg_music';
      const filename = `mozart_${safeStem}_${Date.now().toString(36)}.mp3`;
      tempDownloadPath = safeTempPath('.mp3');
      await fsp.writeFile(tempDownloadPath, Buffer.from(arrBuf));

      const cacheDest = path.resolve(BG_CACHE_DIR, filename);
      if (!cacheDest.startsWith(BG_CACHE_DIR + path.sep)) {
        throw new Error('Invalid cache path.');
      }
      await fsp.copyFile(tempDownloadPath, cacheDest);
      let savedPath = `bg_cache/${filename}`;

      if (rawProjectId && /^[a-zA-Z0-9_-]+$/.test(rawProjectId)) {
        const projDir = path.resolve(PROJECTS_DIR, rawProjectId);
        if (projDir.startsWith(PROJECTS_DIR + path.sep) && fs.existsSync(projDir)) {
          const projDest = path.resolve(projDir, filename);
          if (projDest.startsWith(projDir + path.sep)) {
            await fsp.copyFile(tempDownloadPath, projDest);
            savedPath = `temp_projects/${rawProjectId}/${filename}`;
          }
        }
      }

      res.json({
        ok: true,
        filename,
        savedPath,
        cachePath: `bg_cache/${filename}`,
        sizeBytes: arrBuf.byteLength,
        streamUrl: `/api/media-stream?path=${encodeURIComponent(savedPath)}`,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to download generated music.' });
    } finally {
      await unlinkSafe(tempDownloadPath);
    }
  });

  // ── Update #6: Async Face-Track JSON Builder (fast keyframe scan + gemini-3.5-flash-lite + live polling) ──
  // NOTE: POST /api/generate-srt-gemini (model: 'gemini-helium') above remains 100% UNTOUCHED.
  interface FaceTrackJobResult {
    ok: true;
    filename: string;
    savedPath: string;
    sceneCount: number;
    usedSpeakerRef: boolean;
    engineUsed: string;
    jsonText: string;
    data: Record<string, unknown>;
  }
  interface FaceTrackJob {
    id: string;
    status: 'running' | 'done' | 'error';
    stage: string;
    percent: number;
    logs: string[];
    createdAt: number;
    updatedAt: number;
    result?: FaceTrackJobResult;
    error?: string;
  }
  const faceTrackJobs = new Map<string, FaceTrackJob>();
  const pushJobLog = (job: FaceTrackJob | null, stage: string, percent: number, line?: string) => {
    if (!job) return;
    const stamp = new Date().toISOString().slice(11, 19);
    job.stage = stage;
    job.percent = Math.max(job.percent, Math.min(100, Math.round(percent)));
    job.updatedAt = Date.now();
    if (line) {
      job.logs.push(`[${stamp}] ${line}`);
      if (job.logs.length > 60) job.logs.splice(0, job.logs.length - 60);
    }
    console.log(`[FACE-TRACK ${job.id.slice(0, 6)}] ${job.percent}% ${line || stage}`);
  };
  const cleanupOldFaceJobs = () => {
    const cutoff = Date.now() - 20 * 60 * 1000;
    for (const [k, v] of faceTrackJobs) {
      if (v.updatedAt < cutoff) faceTrackJobs.delete(k);
    }
  };

  const resolveServerVideoPath = (
    uploadedPath: string | undefined,
    uploadedName: string,
    rawSavedPath: string,
    rawFilename: string,
    rawProjectId: string,
  ): { videoPath: string | null; originalName: string } => {
    if (uploadedPath && fs.existsSync(uploadedPath)) {
      return { videoPath: uploadedPath, originalName: uploadedName || path.basename(uploadedPath) };
    }
    if (rawSavedPath) {
      const cleanRel = rawSavedPath.replace(/\\/g, '/').replace(/^\/+/, '');
      if (cleanRel.startsWith('temp_projects/')) {
        const parts = cleanRel.split('/');
        if (parts.length >= 3) {
          const pDir = path.resolve(PROJECTS_DIR, path.basename(parts[1]));
          const cand = path.resolve(pDir, path.basename(parts.slice(2).join('/')));
          if (cand.startsWith(PROJECTS_DIR + path.sep) && fs.existsSync(cand)) {
            return { videoPath: cand, originalName: path.basename(cand) };
          }
        }
      } else {
        const cand = path.resolve(EXTRACTED_DIR, path.basename(cleanRel));
        if (cand.startsWith(EXTRACTED_DIR + path.sep) && fs.existsSync(cand)) {
          return { videoPath: cand, originalName: path.basename(cand) };
        }
      }
    }
    if (rawFilename) {
      const rawBase = path.basename(rawFilename);
      const safeBase = rawBase.replace(/[^a-zA-Z0-9_.\- ]+/g, '_').replace(/\s+/g, '_');
      for (const nameCand of [safeBase, rawBase]) {
        if (rawProjectId) {
          const pDir = path.resolve(PROJECTS_DIR, path.basename(rawProjectId));
          const pCand = path.resolve(pDir, nameCand);
          if (pCand.startsWith(PROJECTS_DIR + path.sep) && fs.existsSync(pCand)) {
            return { videoPath: pCand, originalName: nameCand };
          }
        }
        const eCand = path.resolve(EXTRACTED_DIR, nameCand);
        if (eCand.startsWith(EXTRACTED_DIR + path.sep) && fs.existsSync(eCand)) {
          return { videoPath: eCand, originalName: nameCand };
        }
      }
    }
    return { videoPath: null, originalName: '' };
  };

  async function runFaceTrackBuild(
    opts: {
      videoPath: string;
      originalName: string;
      rawProjectId: string;
      engineReq: string;
      sceneThr: number;
      targetFh: number;
      minZoom: number;
      maxZoom: number;
      sampleOffsetX: number;
      sampleOffsetY: number;
      sampleZoom: number;
      sampleHeadroomBias: number;
      speakerRefTimeSec: number;
      speakerRefDataUrl: string;
      cleanupUploadedPath?: string;
    },
    job: FaceTrackJob | null,
  ): Promise<FaceTrackJobResult> {
    const tempFiles: string[] = [];
    const {
      videoPath,
      originalName,
      rawProjectId,
      engineReq,
      sceneThr,
      targetFh,
      minZoom,
      maxZoom,
      sampleOffsetX,
      sampleOffsetY,
      sampleZoom,
      sampleHeadroomBias,
      speakerRefTimeSec,
      speakerRefDataUrl,
    } = opts;
    try {
      if (engineReq === 'python') {
        pushJobLog(
          job,
          'Starting Studio Vision tracker (OpenCV unavailable on server)…',
          8,
          'Python OpenCV (cv2) is not installed on this Studio server — using fast FFmpeg scene scan + Vision AI to build the exact same JSON (Colab/Windows uses OpenCV when selected).',
        );
      } else {
        pushJobLog(job, 'Probing video metadata…', 8, `Analyzing "${originalName}" (${engineReq} engine)`);
      }

      // 1. Probe duration & dimensions
      let durSec = 0;
      let srcW = 1920;
      let srcH = 1080;
      const probe = await runCommand(
        'ffprobe',
        [
          '-v', 'error',
          '-select_streams', 'v:0',
          '-show_entries', 'stream=width,height:format=duration',
          '-of', 'json',
          videoPath,
        ],
        15000,
      );
      if (probe.code === 0) {
        try {
          const pd = JSON.parse(probe.stdout) as {
            streams?: Array<{ width?: number; height?: number }>;
            format?: { duration?: string };
          };
          srcW = Number(pd.streams?.[0]?.width) || srcW;
          srcH = Number(pd.streams?.[0]?.height) || srcH;
          durSec = Number(pd.format?.duration) || durSec;
        } catch {
          // keep defaults
        }
      }
      if (!Number.isFinite(durSec) || durSec <= 0) durSec = 10;
      pushJobLog(job, 'Scanning scene cuts (fast keyframe pass)…', 18, `Video probed: ${srcW}x${srcH}, ${durSec.toFixed(1)}s`);

      // 2. Fast keyframe + 320p scene cut detection (~3x faster than full-res decode)
      const scanT0 = Date.now();
      const cuts: number[] = [0];
      const sceneScan = await runCommand(
        'ffmpeg',
        [
          '-hide_banner',
          '-skip_frame', 'nokey',
          '-i', videoPath,
          '-filter:v', `scale=320:-2,select='gt(scene,${sceneThr.toFixed(2)})',showinfo`,
          '-f', 'null',
          '-',
        ],
        45000,
      );
      const ptsMatches = sceneScan.stderr.matchAll(/pts_time:([0-9.]+)/g);
      for (const m of ptsMatches) {
        const t = Number(m[1]);
        if (Number.isFinite(t) && t > 0.35 && t < durSec - 0.35 && t - cuts[cuts.length - 1] >= 0.8) {
          cuts.push(Number(t.toFixed(3)));
        }
      }
      let scenes: Array<[number, number]> = [];
      for (let i = 0; i < cuts.length; i++) {
        const st = cuts[i];
        const en = i + 1 < cuts.length ? cuts[i + 1] : Number(durSec.toFixed(3));
        if (en - st >= 0.25) scenes.push([st, en]);
      }
      if (scenes.length === 1 && durSec > 10) {
        const segLen = Math.max(4, Math.min(8, durSec / 6));
        scenes = [];
        for (let t = 0; t < durSec - 0.25; t += segLen) {
          scenes.push([Number(t.toFixed(3)), Number(Math.min(durSec, t + segLen).toFixed(3))]);
        }
      }
      if (scenes.length > 24) {
        const step = scenes.length / 24;
        const sampled: Array<[number, number]> = [];
        for (let i = 0; i < 24; i++) sampled.push(scenes[Math.floor(i * step)]);
        scenes = sampled;
      }
      pushJobLog(
        job,
        `Found ${scenes.length} scene(s) — preparing speaker reference…`,
        32,
        `Scene scan finished in ${((Date.now() - scanT0) / 1000).toFixed(1)}s -> ${scenes.length} scene(s)`,
      );

      // 3. Prepare optional speaker reference image (browser-snapped JPEG preferred, else FFmpeg frame at speakerRefTimeSec)
      let refBase64: string | null = null;
      let refMime = 'image/jpeg';
      if (speakerRefDataUrl.startsWith('data:image/')) {
        const m = speakerRefDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
        if (m) {
          refMime = m[1];
          refBase64 = m[2];
          pushJobLog(job, 'Loaded snapped speaker reference image', 38, 'Using snapped browser speaker reference image.');
        }
      } else if (Number.isFinite(speakerRefTimeSec) && speakerRefTimeSec >= 0 && speakerRefTimeSec <= durSec) {
        const refTmp = safeTempPath('.jpg');
        tempFiles.push(refTmp);
        const rr = await runCommand(
          'ffmpeg',
          [
            '-y', '-hide_banner', '-loglevel', 'error',
            '-ss', speakerRefTimeSec.toFixed(3),
            '-i', videoPath,
            '-frames:v', '1',
            '-vf', "scale='min(640,iw)':-2",
            '-q:v', '5',
            refTmp,
          ],
          15000,
        );
        if (rr.code === 0 && fs.existsSync(refTmp)) {
          refBase64 = (await fsp.readFile(refTmp)).toString('base64');
          pushJobLog(job, 'Extracted speaker reference frame', 38, `Extracted reference frame at t=${speakerRefTimeSec.toFixed(2)}s`);
        }
      }

      // 4. Extract mid-scene keyframes & send in fast batches to gemini-3.5-flash-lite (~1s/batch, helium fallback)
      const results: Array<{
        start: number;
        end: number;
        cx: number;
        cy: number;
        fw: number;
        fh: number;
        adaptiveZoom: number;
        headroomBias: number;
        note: string;
      }> = [];

      const batchSize = 6;
      const totalBatches = Math.max(1, Math.ceil(scenes.length / batchSize));
      let visionModelUsed = 'gemini-3.5-flash-lite';

      for (let bStart = 0; bStart < scenes.length; bStart += batchSize) {
        const batchNum = Math.floor(bStart / batchSize) + 1;
        const batch = scenes.slice(bStart, bStart + batchSize);
        const pctBase = 40 + ((batchNum - 1) / totalBatches) * 50;

        const inputs: Array<
          | { type: 'image'; data: string; mime_type: string }
          | { type: 'text'; text: string }
        > = [];

        if (refBase64) {
          inputs.push({ type: 'image', data: refBase64, mime_type: refMime });
          inputs.push({
            type: 'text',
            text: 'REFERENCE SPEAKER IMAGE: Multiple people may appear below. Locate and track ONLY the face/head matching this reference speaker across every numbered scene image.',
          });
        }

        const frameMeta: Array<{ localIdx: number; st: number; en: number; midT: number }> = [];
        for (let i = 0; i < batch.length; i++) {
          const [st, en] = batch[i];
          const midT = (st + en) * 0.5;
          const jpgTmp = safeTempPath('.jpg');
          tempFiles.push(jpgTmp);
          const fr = await runCommand(
            'ffmpeg',
            [
              '-y', '-hide_banner', '-loglevel', 'error',
              '-ss', midT.toFixed(3),
              '-i', videoPath,
              '-frames:v', '1',
              '-vf', "scale='min(640,iw)':-2",
              '-q:v', '5',
              jpgTmp,
            ],
            15000,
          );
          if (fr.code !== 0 || !fs.existsSync(jpgTmp)) continue;
          const b64 = (await fsp.readFile(jpgTmp)).toString('base64');
          const localIdx = i + 1;
          inputs.push({ type: 'image', data: b64, mime_type: 'image/jpeg' });
          inputs.push({ type: 'text', text: `Scene image ${localIdx} (t=${midT.toFixed(2)}s)` });
          frameMeta.push({ localIdx, st, en, midT });
        }

        if (frameMeta.length === 0) continue;

        inputs.push({
          type: 'text',
          text:
            (refBase64
              ? 'For each numbered scene image above, return the tight HEAD/FACE bounding box ONLY (top of hair/forehead down to bottom of chin — do NOT include shoulders, chest, or torso) of the person matching the REFERENCE SPEAKER image. '
              : 'For each numbered scene image above, return the tight HEAD/FACE bounding box ONLY (top of hair/forehead down to bottom of chin — do NOT include shoulders, chest, or torso) of the MAIN SPEAKER / SUBJECT FACE (largest or clearly speaking person holding a mic / facing camera). ') +
            'Return normalized integer coordinates from 0 to 1000: ymin, xmin, ymax, xmax. Set found=false if no matching face is visible.',
        });

        pushJobLog(
          job,
          `Detecting faces (batch ${batchNum}/${totalBatches})…`,
          pctBase + 10,
          `Sending batch ${batchNum}/${totalBatches} (${frameMeta.length} frame(s)) to ${visionModelUsed}…`,
        );

        const aiT0 = Date.now();
        let interaction;
        try {
          interaction = await geminiAi.interactions.create({
            model: 'gemini-3.5-flash-lite',
            system_instruction:
              'You are a precision video face tracker. Return ONLY a JSON array matching the requested schema with tight face-only 0..1000 bounding boxes (hairline to chin, no shoulders/torso).',
            input: inputs,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    image_index: { type: 'number' },
                    found: { type: 'boolean' },
                    ymin: { type: 'number' },
                    xmin: { type: 'number' },
                    ymax: { type: 'number' },
                    xmax: { type: 'number' },
                  },
                  required: ['image_index', 'found', 'ymin', 'xmin', 'ymax', 'xmax'],
                },
              },
            },
            store: false,
          });
        } catch (fastErr) {
          pushJobLog(
            job,
            'Retrying batch with fallback vision model…',
            pctBase + 15,
            `gemini-3.5-flash-lite failed (${fastErr instanceof Error ? fastErr.message.slice(0, 80) : 'error'}); retrying with gemini-helium…`,
          );
          visionModelUsed = 'gemini-helium';
          interaction = await geminiAi.interactions.create({
            model: 'gemini-helium',
            system_instruction:
              'You are a precision video face tracker. Return ONLY a JSON array matching the requested schema with tight face-only 0..1000 bounding boxes (hairline to chin, no shoulders/torso).',
            input: inputs,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    image_index: { type: 'number' },
                    found: { type: 'boolean' },
                    ymin: { type: 'number' },
                    xmin: { type: 'number' },
                    ymax: { type: 'number' },
                    xmax: { type: 'number' },
                  },
                  required: ['image_index', 'found', 'ymin', 'xmin', 'ymax', 'xmax'],
                },
              },
            },
            generation_config: { thinking_level: 'low' },
            store: false,
          });
        }

        const rawOut = (interaction.output_text ?? '[]').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
        const parsed = JSON.parse(rawOut) as Array<{
          image_index?: number;
          found?: boolean;
          ymin?: number;
          xmin?: number;
          ymax?: number;
          xmax?: number;
        }>;
        const byIdx = new Map<number, (typeof parsed)[number]>();
        for (const it of Array.isArray(parsed) ? parsed : []) {
          if (it && typeof it.image_index === 'number') byIdx.set(Math.round(it.image_index), it);
        }

        let batchFound = 0;
        for (const fm of frameMeta) {
          const it = byIdx.get(fm.localIdx);
          if (!it || !it.found) continue;
          const x1 = Math.max(0, Math.min(1, Number(it.xmin ?? 0) / 1000));
          const y1 = Math.max(0, Math.min(1, Number(it.ymin ?? 0) / 1000));
          const x2 = Math.max(x1 + 0.01, Math.min(1, Number(it.xmax ?? 0) / 1000));
          const y2 = Math.max(y1 + 0.01, Math.min(1, Number(it.ymax ?? 0) / 1000));
          const cx = (x1 + x2) * 0.5;
          const cy = (y1 + y2) * 0.5;
          const fw = x2 - x1;
          const fh = y2 - y1;
          const rawZoom = fh > 0.02 ? (targetFh / fh) * (sampleZoom > 1.01 ? sampleZoom * 0.85 : 1.0) : sampleZoom;
          const az = Number(Math.max(minZoom, Math.min(maxZoom, rawZoom)).toFixed(2));
          results.push({
            start: fm.st,
            end: fm.en,
            cx: Number(cx.toFixed(4)),
            cy: Number(cy.toFixed(4)),
            fw: Number(fw.toFixed(4)),
            fh: Number(fh.toFixed(4)),
            adaptiveZoom: az,
            headroomBias: Number(sampleHeadroomBias.toFixed(2)),
            note: refBase64 ? `ref-matched scene ${bStart + fm.localIdx} (z=${az}x)` : `${visionModelUsed} scene ${bStart + fm.localIdx} (z=${az}x)`,
          });
          batchFound += 1;
        }
        pushJobLog(
          job,
          `Processed batch ${batchNum}/${totalBatches}`,
          40 + (batchNum / totalBatches) * 52,
          `Batch ${batchNum}/${totalBatches} done in ${((Date.now() - aiT0) / 1000).toFixed(1)}s — matched ${batchFound}/${frameMeta.length} scene(s).`,
        );
      }

      if (results.length === 0) {
        throw new Error(
          'No matching speaker faces were detected across the video scenes. Try clearing the reference frame or lowering scene sensitivity.',
        );
      }

      const stem =
        path.basename(originalName || 'video', path.extname(originalName || ''))
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '') || 'video';
      const jsonFilename = `${stem}.json`;
      const payload: Record<string, unknown> = {
        engine: refBase64 ? `${visionModelUsed}-ref-matched` : visionModelUsed,
        requested_engine: engineReq,
        source_video: originalName || 'video.mp4',
        width: srcW,
        height: srcH,
        duration_sec: Number(durSec.toFixed(3)),
        speaker_ref_time_sec: Number.isFinite(speakerRefTimeSec) && speakerRefTimeSec >= 0 ? Number(speakerRefTimeSec.toFixed(2)) : null,
        sample_framing: {
          offsetX: sampleOffsetX,
          offsetY: sampleOffsetY,
          zoom: sampleZoom,
          headroomBias: sampleHeadroomBias,
          targetFaceHeight: targetFh,
        },
        scenes: results,
      };

      const targetDir = rawProjectId
        ? path.resolve(PROJECTS_DIR, path.basename(rawProjectId))
        : EXTRACTED_DIR;
      fs.mkdirSync(targetDir, { recursive: true });
      const targetJsonPath = path.resolve(targetDir, jsonFilename);
      const jsonText = JSON.stringify(payload, null, 2);
      if (targetJsonPath.startsWith(targetDir + path.sep)) {
        await fsp.writeFile(targetJsonPath, jsonText, 'utf8');
      }
      const relSaved = rawProjectId
        ? `temp_projects/${path.basename(rawProjectId)}/${jsonFilename}`
        : `temp_audio/${jsonFilename}`;

      pushJobLog(job, `Saved ${jsonFilename}`, 100, `Saved ${results.length} scene(s) -> ${relSaved}`);
      return {
        ok: true,
        filename: jsonFilename,
        savedPath: relSaved,
        sceneCount: results.length,
        usedSpeakerRef: Boolean(refBase64),
        engineUsed: refBase64 ? `${visionModelUsed}-ref-matched` : visionModelUsed,
        jsonText,
        data: payload,
      };
    } finally {
      await unlinkSafe(opts.cleanupUploadedPath);
      for (const tf of tempFiles) {
        await unlinkSafe(tf);
      }
    }
  }

  app.get('/api/face-track/jobs/:jobId', (req, res) => {
    cleanupOldFaceJobs();
    const job = faceTrackJobs.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Face-track job not found or expired.' });
      return;
    }
    res.json({
      jobId: job.id,
      status: job.status,
      stage: job.stage,
      percent: job.percent,
      logs: job.logs,
      result: job.result,
      error: job.error,
    });
  });

  app.post('/api/face-track/create-json', upload.single('media'), async (req, res) => {
    const uploadedPath = req.file?.path;
    const asyncMode = req.query.async === '1' || req.query.async === 'true';
    try {
      if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
        await unlinkSafe(uploadedPath);
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server. Set it in Settings > Secrets.',
        });
        return;
      }

      const rawSavedPath = typeof req.body?.savedPath === 'string' ? req.body.savedPath.trim() : '';
      const rawFilename = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
      const rawProjectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
      const engineReq = typeof req.body?.engine === 'string' ? req.body.engine.trim().toLowerCase() : 'gemini';

      if (engineReq === 'json_only') {
        await unlinkSafe(uploadedPath);
        res.status(400).json({
          error: 'Engine is set to "Existing JSON only". Switch engine to Gemini Vision or Python OpenCV, or click Load Existing JSON.',
        });
        return;
      }

      const resolved = resolveServerVideoPath(
        uploadedPath,
        req.file?.originalname || '',
        rawSavedPath,
        rawFilename,
        rawProjectId,
      );
      if (!resolved.videoPath) {
        await unlinkSafe(uploadedPath);
        res.status(400).json({
          error: 'Main video was not found on the server yet. Wait for video upload to finish or reload the video.',
        });
        return;
      }

      const sceneThr = Math.max(0.08, Math.min(0.85, Number(req.body?.sceneThreshold ?? 0.3) || 0.3));
      const targetFh = Math.max(0.1, Math.min(0.7, Number(req.body?.targetFaceHeight ?? 0.32) || 0.32));
      const minZoom = Math.max(1.0, Math.min(3.5, Number(req.body?.minZoom ?? 1.0) || 1.0));
      const maxZoom = Math.max(minZoom, Math.min(5.0, Number(req.body?.maxZoom ?? 5.0) || 5.0));
      const sampleOffsetX = Number(req.body?.sampleOffsetX ?? 0) || 0;
      const sampleOffsetY = Number(req.body?.sampleOffsetY ?? 0) || 0;
      const sampleZoom = Math.max(1.0, Math.min(5.0, Number(req.body?.sampleZoom ?? 1.0) || 1.0));
      const sampleHeadroomBias = Math.max(0.15, Math.min(0.65, Number(req.body?.sampleHeadroomBias ?? 0.38) || 0.38));
      const speakerRefTimeSecRaw = req.body?.speakerRefTimeSec;
      const speakerRefTimeSec =
        speakerRefTimeSecRaw !== null && speakerRefTimeSecRaw !== undefined && speakerRefTimeSecRaw !== ''
          ? Number(speakerRefTimeSecRaw)
          : NaN;
      const speakerRefDataUrl = typeof req.body?.speakerRefDataUrl === 'string' ? req.body.speakerRefDataUrl.trim() : '';

      const opts = {
        videoPath: resolved.videoPath,
        originalName: resolved.originalName,
        rawProjectId,
        engineReq,
        sceneThr,
        targetFh,
        minZoom,
        maxZoom,
        sampleOffsetX,
        sampleOffsetY,
        sampleZoom,
        sampleHeadroomBias,
        speakerRefTimeSec,
        speakerRefDataUrl,
        cleanupUploadedPath: uploadedPath,
      };

      if (asyncMode) {
        cleanupOldFaceJobs();
        const jobId = crypto.randomUUID();
        const job: FaceTrackJob = {
          id: jobId,
          status: 'running',
          stage: 'Queued…',
          percent: 3,
          logs: [`[${new Date().toISOString().slice(11, 19)}] Job queued for "${resolved.originalName}"`],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        faceTrackJobs.set(jobId, job);
        res.status(202).json({
          jobId,
          status: job.status,
          stage: job.stage,
          percent: job.percent,
          logs: job.logs,
        });
        void runFaceTrackBuild(opts, job)
          .then((result) => {
            job.status = 'done';
            job.result = result;
            job.updatedAt = Date.now();
          })
          .catch((err) => {
            const msg = err instanceof Error ? err.message : 'Face-track JSON generation failed.';
            job.status = 'error';
            job.error = msg;
            pushJobLog(job, 'Failed', job.percent, `ERROR: ${msg}`);
          });
        return;
      }

      const result = await runFaceTrackBuild(opts, null);
      res.json(result);
    } catch (err) {
      await unlinkSafe(uploadedPath);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Face-track JSON generation failed.',
      });
    }
  });

  // ── EnginePY (Phase 1 · enginepy.v1) In-Studio Runner (Gemini Helium on Server) ──
  const extractEnginePyPcmRmsEnvelope = async (videoPath: string, binSec = 0.25): Promise<number[]> => {
    const sr = 8000;
    return await new Promise<number[]>((resolve) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      const MAX_BYTES = 16 * 1024 * 1024; // ~17 min of 8kHz mono s16le
      const child = spawn(
        'ffmpeg',
        ['-v', 'error', '-i', videoPath, '-vn', '-ac', '1', '-ar', String(sr), '-f', 's16le', '-'],
        { shell: false, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve([]);
      }, 25000);
      child.stdout.on('data', (chunk: Buffer) => {
        if (totalBytes < MAX_BYTES) {
          chunks.push(chunk);
          totalBytes += chunk.length;
        }
      });
      child.on('error', () => {
        clearTimeout(timer);
        resolve([]);
      });
      child.on('close', () => {
        clearTimeout(timer);
        const raw = Buffer.concat(chunks);
        const usable = raw.length - (raw.length % 2);
        if (usable < 4) {
          resolve([]);
          return;
        }
        const sampleCount = usable / 2;
        const step = Math.max(1, Math.floor(sr * binSec));
        const env: number[] = [];
        for (let i = 0; i < sampleCount; i += step) {
          const end = Math.min(sampleCount, i + step);
          let sq = 0;
          for (let j = i; j < end; j++) {
            const s = raw.readInt16LE(j * 2);
            sq += s * s;
          }
          const rms = Math.sqrt(sq / Math.max(1, end - i)) / 32768;
          env.push(Math.round(rms * 100000) / 100000);
        }
        resolve(env);
      });
    });
  };

  app.post('/api/enginepy/run', express.json({ limit: '15mb' }), async (req, res) => {
    const startMs = Date.now();
    try {
      if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured on the server. Set it in Settings > Secrets.',
        });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const srtText = typeof body.srtText === 'string' ? body.srtText : '';
      const transcriptionJsonText = typeof body.transcriptionJsonText === 'string' ? body.transcriptionJsonText : '';
      const rawModel = typeof body.model === 'string' ? body.model.trim() : '';
      const modelName = ALLOWED_EDITOR_MODELS.has(rawModel) ? rawModel : 'gemini-helium';
      const titleHint = typeof body.title === 'string' ? body.title.trim() : '';
      const subtitleHint = typeof body.subtitle === 'string' ? body.subtitle.trim() : '';
      const dateHint = typeof body.dateLabel === 'string' ? body.dateLabel.trim() : '';
      const includeBumper = Boolean(body.includeBrandBumper);
      const rawSavedPath = typeof body.savedMainPath === 'string' ? body.savedMainPath.trim() : '';
      const activeProjectId = typeof body.activeProjectId === 'string' ? body.activeProjectId.trim() : '';

      const cues = parseSrtForEnginePy(srtText);
      const words = parseWordTimestampsJson(transcriptionJsonText);
      const speakers = buildSpeakerTimelineFromFaceTrack(body.faceTrack);

      const safeVideoPath = rawSavedPath ? resolveSafeMediaFilePath(rawSavedPath) : null;
      const hasServerVideo = Boolean(safeVideoPath && fs.existsSync(safeVideoPath));

      if (cues.length === 0 && !hasServerVideo) {
        res.status(400).json({
          error: 'Please load an SRT subtitle file in the Subs tab (or upload a video to the Studio server) before running EnginePY.',
        });
        return;
      }

      const lastCueEnd = cues.length ? cues[cues.length - 1].end : 0;
      const fallbackDur = Math.max(1, Number(body.durationSec) || lastCueEnd || 30);
      const meta: EnginePyMediaMeta = {
        width: Math.max(2, (Number(body.width) || 1920) & ~1),
        height: Math.max(2, (Number(body.height) || 1080) & ~1),
        fps: Math.max(15, Math.min(60, Number(body.fps) || 30)),
        duration: Math.round(fallbackDur * 1000) / 1000,
        has_audio: hasServerVideo,
      };

      const silences: EnginePySilenceInterval[] = [];
      const cuts: number[] = [];
      let rmsEnv: number[] = [];
      const extraNotes: string[] = [];
      let signalMode: 'server_video_full' | 'srt_and_face' = 'srt_and_face';

      if (hasServerVideo && safeVideoPath) {
        signalMode = 'server_video_full';
        const probed = await probeMediaMetaWithFfprobe(safeVideoPath);
        if (probed.width > 0) meta.width = probed.width & ~1;
        if (probed.height > 0) meta.height = probed.height & ~1;
        if (probed.duration > 0) meta.duration = Math.round(probed.duration * 1000) / 1000;

        // Detect pauses, scene cuts, and PCM RMS envelope in parallel (non-fatal if any fails)
        const [silRes, cutRes, envRes] = await Promise.all([
          runCommand(
            'ffmpeg',
            ['-v', 'info', '-i', safeVideoPath, '-af', 'silencedetect=noise=-32dB:d=0.35', '-f', 'null', '-'],
            25000,
          ).catch(() => null),
          runCommand(
            'ffmpeg',
            ['-v', 'info', '-i', safeVideoPath, '-vf', "select='gt(scene,0.22)',showinfo", '-f', 'null', '-'],
            25000,
          ).catch(() => null),
          extractEnginePyPcmRmsEnvelope(safeVideoPath, 0.25).catch(() => [] as number[]),
        ]);

        if (silRes?.stderr) {
          let curStart: number | null = null;
          for (const line of silRes.stderr.split(/\r?\n/)) {
            const ms = line.match(/silence_start:\s*([0-9.]+)/);
            if (ms) {
              curStart = Number(ms[1]);
              continue;
            }
            const me = line.match(/silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/);
            if (me && curStart !== null) {
              const endT = Number(me[1]);
              silences.push({
                start: Math.round(curStart * 1000) / 1000,
                end: Math.round(endT * 1000) / 1000,
                mid: Math.round(((curStart + endT) / 2) * 1000) / 1000,
                dur: Math.round(Number(me[2]) * 1000) / 1000,
              });
              curStart = null;
            }
          }
        }

        if (cutRes?.stderr) {
          const matches = cutRes.stderr.matchAll(/pts_time:([0-9.]+)/g);
          for (const m of matches) {
            const t = Math.round(Number(m[1]) * 1000) / 1000;
            if (!cuts.length || t - cuts[cuts.length - 1] > 0.6) cuts.push(t);
          }
        }

        rmsEnv = envRes;
        extraNotes.push('Analyzed server video file directly (ffprobe, pauses, scene cuts, PCM RMS).');
      } else {
        // Infer natural pause midpoints from inter-cue SRT gaps (>= 0.55s)
        for (let i = 1; i < cues.length; i++) {
          const prev = cues[i - 1];
          const cur = cues[i];
          const gap = cur.start - prev.end;
          if (gap >= 0.55) {
            silences.push({
              start: Math.round(prev.end * 1000) / 1000,
              end: Math.round(cur.start * 1000) / 1000,
              mid: Math.round(((prev.end + cur.start) / 2) * 1000) / 1000,
              dur: Math.round(gap * 1000) / 1000,
            });
          }
        }
        if (speakers.length > 0) {
          extraNotes.push('Ran in Studio SRT + Face-Track mode (video not on server disk; pauses derived from SRT gaps).');
        } else {
          extraNotes.push('Ran in Studio SRT mode (video & face JSON not on server disk; pauses derived from SRT gaps).');
        }
      }

      const annotatedCues = annotateEnginePyCues(cues, rmsEnv, silences, cuts);
      const signalModeLabel =
        signalMode === 'server_video_full'
          ? 'full video+audio (pauses, cuts, PCM RMS)'
          : 'SRT inter-cue gaps + WPM' + (speakers.length ? ' + Studio Face Track' : '');

      const prompt = buildEnginePyDirectorPrompt({
        meta,
        annotatedCues,
        silences,
        cuts,
        speakers,
        titleHint,
        subtitleHint,
        dateHint,
        signalModeLabel,
      });

      const interaction = await withCallTimeout(
        geminiAi.interactions.create({
          model: modelName,
          system_instruction:
            'You are a precise cinematic film editor filling typed empty templates. Always respond with valid JSON matching the exact schema.',
          input: prompt,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                language: { type: 'string' },
                direction: { type: 'string', enum: ['rtl', 'ltr'] },
                topic_domain: { type: 'string' },
                emotional_arc: { type: 'string' },
                proposals: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      archetype: {
                        type: 'string',
                        enum: ['duality_split_slot', 'monochrome_beat_slot', 'concept_callout_slot'],
                      },
                      cue_start_id: { type: 'number' },
                      cue_end_id: { type: 'number' },
                      split_mode: { type: 'string', enum: ['color_left_bw_right', 'bw_left_color_right'] },
                      kicker: { type: 'string' },
                      headline: { type: 'string' },
                      citation: { type: 'string' },
                      confidence: { type: 'number' },
                      scores: {
                        type: 'object',
                        properties: {
                          intensity: { type: 'number' },
                          gravity: { type: 'number' },
                          contrast: { type: 'number' },
                        },
                        required: ['intensity', 'gravity', 'contrast'],
                      },
                      reason: { type: 'string' },
                    },
                    required: ['id', 'archetype', 'cue_start_id', 'cue_end_id', 'confidence', 'scores', 'reason'],
                  },
                },
                credit_card: {
                  type: 'object',
                  properties: {
                    duration: { type: 'number' },
                    title: { type: 'string' },
                    subtitle: { type: 'string' },
                    date_line: { type: 'string' },
                  },
                  required: ['duration', 'title', 'subtitle', 'date_line'],
                },
              },
              required: ['language', 'direction', 'topic_domain', 'emotional_arc', 'proposals', 'credit_card'],
            },
          },
          store: false,
        }),
        60000,
        `EnginePY (${modelName})`,
      );

      const rawText = extractInteractionJsonText(interaction);
      if (!rawText) {
        res.status(502).json({ error: `${modelName} returned an empty response.` });
        return;
      }

      const rawDir = extractEnginePyJsonBlock(rawText);
      const plan = solveAndSnapEnginePyPlan({
        rawDir,
        meta,
        annotatedCues,
        words,
        silences,
        cuts,
        speakers,
        modelName,
        mode: 'helium',
        includeBumper,
        extraNotes,
      });

      const summary = formatEnginePySummary(plan);
      const jsonOut = JSON.stringify(plan, null, 2);

      // Persist per-video history copy (never overwrites previous videos) + latest + active project copy
      const rawSourceHint = typeof body.sourceVideoName === 'string' && body.sourceVideoName.trim()
        ? body.sourceVideoName.trim()
        : rawSavedPath
          ? path.basename(rawSavedPath)
          : activeProjectId || (plan.profile?.topic_domain || 'video');
      const safeStem = rawSourceHint
        .replace(/\.[a-z0-9]{2,5}$/i, '')
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^[._-]+|[._-]+$/g, '')
        .slice(0, 48) || 'video';
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const historyName = `${safeStem}__${stamp}.json`;

      await fsp.mkdir(OUTPUT_DIR, { recursive: true });
      await fsp.mkdir(ENGINEPY_PLANS_DIR, { recursive: true });
      await fsp.writeFile(path.join(OUTPUT_DIR, 'enginepy_plan.json'), jsonOut, 'utf8');
      await fsp.writeFile(path.join(ENGINEPY_PLANS_DIR, historyName), jsonOut, 'utf8');
      let savedPath = `output/enginepy_plans/${historyName}`;
      const projectDir = activeProjectId ? resolveProjectDir(activeProjectId) : null;
      if (projectDir) {
        await fsp.mkdir(projectDir, { recursive: true });
        await fsp.writeFile(path.join(projectDir, 'enginepy_plan.json'), jsonOut, 'utf8');
        savedPath = `temp_projects/${path.basename(projectDir)}/enginepy_plan.json`;
      }

      res.json({
        ok: true,
        plan,
        summary,
        savedPath,
        historyRelPath: `output/enginepy_plans/${historyName}`,
        signalMode,
        elapsedMs: Date.now() - startMs,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'EnginePY failed to run.';
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? (err as { status: number }).status
          : 502;
      console.error('[EnginePY Run Error]', msg);
      res.status(status).json({ ok: false, error: msg });
    }
  });

  // Safe path resolver restricted strictly to output/ or temp_projects/ JSON plan files.
  const resolveEnginePyPlanPath = (rawRel: unknown): { absPath: string; relPath: string; deletable: boolean } | null => {
    const rel = String(rawRel || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || !rel.toLowerCase().endsWith('.json') || rel.includes('\0') || rel.includes('..')) return null;
    const root = process.cwd();
    const abs = path.resolve(root, rel);
    if (abs.startsWith(ENGINEPY_PLANS_DIR + path.sep)) {
      return { absPath: abs, relPath: path.relative(root, abs).replace(/\\/g, '/'), deletable: true };
    }
    if (abs === path.join(OUTPUT_DIR, 'enginepy_plan.json')) {
      return { absPath: abs, relPath: 'output/enginepy_plan.json', deletable: false };
    }
    if (abs.startsWith(PROJECTS_DIR + path.sep) && path.basename(abs).toLowerCase() === 'enginepy_plan.json') {
      return { absPath: abs, relPath: path.relative(root, abs).replace(/\\/g, '/'), deletable: false };
    }
    return null;
  };

  app.get('/api/enginepy/plans', async (_req, res) => {
    try {
      const items: Array<{
        id: string;
        label: string;
        source: 'project' | 'history' | 'latest';
        relPath: string;
        projectId: string | null;
        modifiedAt: number;
        deletable: boolean;
        language: string;
        direction: 'rtl' | 'ltr';
        topicDomain: string;
        durationSec: number;
        cueCount: number;
        splitCount: number;
        bwSharePct: number;
        calloutCount: number;
        dissolveCount: number;
      }> = [];

      const candidates: Array<{ absPath: string; relPath: string; source: 'project' | 'history' | 'latest'; projectId: string | null; deletable: boolean }> = [];

      const latestAbs = path.join(OUTPUT_DIR, 'enginepy_plan.json');
      if (fs.existsSync(latestAbs)) {
        candidates.push({ absPath: latestAbs, relPath: 'output/enginepy_plan.json', source: 'latest', projectId: null, deletable: false });
      }

      if (fs.existsSync(ENGINEPY_PLANS_DIR)) {
        const histFiles = await fsp.readdir(ENGINEPY_PLANS_DIR, { withFileTypes: true });
        for (const f of histFiles) {
          if (f.isFile() && f.name.toLowerCase().endsWith('.json')) {
            candidates.push({
              absPath: path.join(ENGINEPY_PLANS_DIR, f.name),
              relPath: `output/enginepy_plans/${f.name}`,
              source: 'history',
              projectId: null,
              deletable: true,
            });
          }
        }
      }

      if (fs.existsSync(PROJECTS_DIR)) {
        const projDirs = await fsp.readdir(PROJECTS_DIR, { withFileTypes: true });
        for (const d of projDirs) {
          if (!d.isDirectory()) continue;
          const pAbs = path.join(PROJECTS_DIR, d.name, 'enginepy_plan.json');
          if (fs.existsSync(pAbs)) {
            candidates.push({
              absPath: pAbs,
              relPath: `temp_projects/${d.name}/enginepy_plan.json`,
              source: 'project',
              projectId: d.name,
              deletable: false,
            });
          }
        }
      }

      for (const c of candidates) {
        try {
          const stat = await fsp.stat(c.absPath);
          const raw = await fsp.readFile(c.absPath, 'utf8');
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (parsed?.schema_version !== 'enginepy.v1') continue;
          const media = (parsed.media && typeof parsed.media === 'object' ? parsed.media : {}) as Record<string, unknown>;
          const profile = (parsed.profile && typeof parsed.profile === 'object' ? parsed.profile : {}) as Record<string, unknown>;
          const timeline = (parsed.timeline && typeof parsed.timeline === 'object' ? parsed.timeline : {}) as Record<string, unknown>;
          const audit = (parsed.audit && typeof parsed.audit === 'object' ? parsed.audit : {}) as Record<string, unknown>;
          const baseName = path.basename(c.absPath, '.json');
          const label =
            c.source === 'project' && c.projectId
              ? c.projectId
              : c.source === 'latest'
                ? 'Latest plan'
                : baseName.replace(/__\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/, '').replace(/_/g, ' ');
          items.push({
            id: c.relPath,
            label,
            source: c.source,
            relPath: c.relPath,
            projectId: c.projectId,
            modifiedAt: stat.mtimeMs,
            deletable: c.deletable,
            language: String(profile.language || 'unknown'),
            direction: profile.direction === 'rtl' ? 'rtl' : 'ltr',
            topicDomain: String(profile.topic_domain || ''),
            durationSec: Number(media.duration || 0),
            cueCount: Number(media.cue_count || 0),
            splitCount: Array.isArray(timeline.split_screen_segments) ? timeline.split_screen_segments.length : 0,
            bwSharePct: Number(audit.bw_share_pct || 0),
            calloutCount: Array.isArray(timeline.gold_callouts) ? timeline.gold_callouts.length : 0,
            dissolveCount: Array.isArray(timeline.blur_dissolves) ? timeline.blur_dissolves.length : 0,
          });
        } catch {
          // Skip malformed/unreadable JSON files safely
        }
      }

      items.sort((a, b) => b.modifiedAt - a.modifiedAt);
      res.json({ ok: true, plans: items });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to list EnginePY plans.' });
    }
  });

  app.get('/api/enginepy/plan', async (req, res) => {
    try {
      const resolved = resolveEnginePyPlanPath(req.query.relPath);
      if (!resolved || !fs.existsSync(resolved.absPath)) {
        res.status(404).json({ ok: false, error: 'EnginePY plan not found.' });
        return;
      }
      const raw = await fsp.readFile(resolved.absPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.schema_version !== 'enginepy.v1') {
        res.status(400).json({ ok: false, error: 'File is not a valid enginepy.v1 plan.' });
        return;
      }
      res.json({
        ok: true,
        plan: parsed,
        summary: formatEnginePySummary(parsed),
        relPath: resolved.relPath,
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to read EnginePY plan.' });
    }
  });

  app.delete('/api/enginepy/plan', async (req, res) => {
    try {
      const resolved = resolveEnginePyPlanPath(req.query.relPath);
      if (!resolved || !resolved.deletable || !fs.existsSync(resolved.absPath)) {
        res.status(404).json({ ok: false, error: 'Plan not found or cannot be deleted.' });
        return;
      }
      await fsp.unlink(resolved.absPath);
      res.json({ ok: true, deleted: resolved.relPath });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to delete EnginePY plan.' });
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
