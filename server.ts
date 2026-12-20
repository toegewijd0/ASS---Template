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

/**
 * Extracts the primary audio track using FFmpeg stream copy (-c:a copy) with zero re-encoding.
 */
async function extractAudioStreamCopy(inputPath: string): Promise<{
  outputPath: string;
  codec: string;
  mime: string;
  ext: string;
}> {
  const probe = await runCommand('ffprobe', [
    '-v', 'error',
    '-select_streams', 'a:0',
    '-show_entries', 'stream=codec_name',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    inputPath,
  ], 15000);

  const codec = probe.stdout.trim().split('\n')[0] || '';
  if (!codec) {
    throw new Error('No audio track found inside the selected file.');
  }

  const target = codecToContainer(codec);
  let outputPath = safeTempPath(target.ext);
  let result = await runCommand('ffmpeg', [
    '-y',
    '-i', inputPath,
    '-vn',
    '-map', '0:a:0',
    '-c:a', 'copy',
    outputPath,
  ], 60000);

  // If the specific container rejects -c:a copy (e.g., exotic codec inside mp4), try Matroska audio (.mka) with -c:a copy
  if (result.code !== 0 && target.ext !== '.mka') {
    await unlinkSafe(outputPath);
    outputPath = safeTempPath('.mka');
    result = await runCommand('ffmpeg', [
      '-y',
      '-i', inputPath,
      '-vn',
      '-map', '0:a:0',
      '-c:a', 'copy',
      outputPath,
    ], 60000);
    if (result.code === 0) {
      return { outputPath, codec, mime: 'audio/x-matroska', ext: '.mka' };
    }
  }

  if (result.code !== 0) {
    await unlinkSafe(outputPath);
    throw new Error(`FFmpeg stream copy failed for codec "${codec}".`);
  }

  return { outputPath, codec, mime: target.mime, ext: target.ext };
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

  // Health/capability info for frontend
  app.get('/api/capabilities', (_req, res) => {
    res.json({ ffmpegCopy: true, youtubeCli: false });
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

      const extracted = await extractAudioStreamCopy(inputPath);
      outputPath = extracted.outputPath;
      const baseName = path.basename(req.file.originalname || 'media', path.extname(req.file.originalname || ''));

      res.setHeader('Content-Type', extracted.mime);
      res.setHeader('X-Extracted-Codec', extracted.codec);
      res.setHeader('X-Extracted-Ext', extracted.ext);
      res.setHeader('X-FFmpeg-Method', 'ffmpeg -vn -c:a copy');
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
