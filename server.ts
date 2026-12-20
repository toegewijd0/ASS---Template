import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';

const PORT = 3000;
const MAX_UPLOAD_BYTES = 150 * 1024 * 1024; // 150 MB
const MAX_REMOTE_BYTES = 100 * 1024 * 1024; // 100 MB
const WORK_DIR = path.join(os.tmpdir(), 'ass-eq-studio');

fs.mkdirSync(WORK_DIR, { recursive: true });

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
  if (host === 'drive.google.com') {
    const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    const idParam = parsed.searchParams.get('id');
    const fileId = fileMatch?.[1] || idParam;
    if (fileId) {
      return {
        url: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`,
        source: 'gdrive',
      };
    }
  }
  return { url: rawUrl, source: 'url' };
}

async function fetchExternalWithSafeRedirects(startUrl: string, maxRedirects = 3): Promise<Response> {
  let current = startUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    await assertSafeExternalUrl(current);
    const res = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
      headers: {
        'User-Agent': 'ASS-EQ-Studio/1.0',
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('Redirect response missing target URL.');
      current = new URL(location, current).toString();
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects while fetching the media URL.');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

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
    });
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
      if (!res.headersSent) {
        res.status(422).json({ error: msg });
      }
    } finally {
      await unlinkSafe(inputPath);
      await unlinkSafe(outputPath);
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
      const zoom = Math.max(1, Math.min(2.5, Number(rawMeta.videoZoom) || 1));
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
      filters.push(
        `[stage1][${ovIdx}:v]overlay=0:0:shortest=1${useAss ? `,ass='${assEscaped}'` : ''},format=yuv420p[vout]`,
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
              ? 'This Google Drive file requires permission or returned a web page. Make it "Anyone with the link" or download and upload it directly.'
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
