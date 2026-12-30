const EXTENSION_MIME_MAP: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  zip: 'application/zip',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  json: 'application/json',
  srt: 'text/plain',
  ass: 'text/plain',
  csv: 'text/csv',
  txt: 'text/plain',
};

const MIME_EXTENSION_MAP: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'video/x-matroska': '.mkv',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'application/zip': '.zip',
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'application/json': '.json',
  'text/csv': '.csv',
  'text/plain': '.txt',
};

export function sanitizeFilename(raw: string): string {
  const cleaned =
    raw
      .trim()
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .split(/[\\/]/)
      .pop() || '';
  return cleaned.trim();
}

export function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;
  const extendedMatch = header.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')?([^;\r\n]+)/i);
  if (extendedMatch?.[1]) {
    const rawValue = extendedMatch[1].trim().replace(/^["']|["']$/g, '');
    try {
      const decoded = sanitizeFilename(decodeURIComponent(rawValue));
      if (decoded) return decoded;
    } catch {
      const fallback = sanitizeFilename(rawValue);
      if (fallback) return fallback;
    }
  }
  const standardMatch = header.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)/i);
  const matched = standardMatch?.[1] ?? standardMatch?.[2];
  if (matched) {
    const cleaned = sanitizeFilename(matched.replace(/^["']|["']$/g, ''));
    if (cleaned) return cleaned;
  }
  return null;
}

export function extractFilenameFromUrl(urlString: string): string | null {
  if (!urlString.trim()) return null;
  try {
    const parsed = new URL(urlString.trim());
    const rcd = parsed.searchParams.get('response-content-disposition');
    if (rcd) {
      const fromRcd = parseContentDispositionFilename(rcd);
      if (fromRcd) return fromRcd;
    }
    const queryFilename = parsed.searchParams.get('filename') || parsed.searchParams.get('file');
    if (queryFilename) {
      const cleanQuery = sanitizeFilename(queryFilename);
      if (cleanQuery) return cleanQuery;
    }
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length > 0) {
      const last = segments[segments.length - 1];
      try {
        const decoded = sanitizeFilename(decodeURIComponent(last));
        if (decoded && decoded !== '.' && decoded !== '..') {
          return decoded;
        }
      } catch {
        const cleaned = sanitizeFilename(last);
        if (cleaned) return cleaned;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function inferMimeTypeFromFilename(filename: string | null | undefined): string {
  if (!filename) return 'application/octet-stream';
  const dotIndex = filename.lastIndexOf('.');
  if (dotIndex === -1 || dotIndex === filename.length - 1) {
    return 'application/octet-stream';
  }
  const ext = filename.slice(dotIndex + 1).toLowerCase();
  return EXTENSION_MIME_MAP[ext] ?? 'application/octet-stream';
}

export function normalizeMimeType(rawMime: string | null | undefined): string {
  if (!rawMime) return 'application/octet-stream';
  const base = rawMime.split(';')[0]?.trim().toLowerCase();
  return base || 'application/octet-stream';
}

export function resolveTargetFilename(options: {
  customFilename?: string;
  contentDisposition?: string | null;
  url?: string;
  mimeType?: string | null;
}): string {
  const custom = options.customFilename ? sanitizeFilename(options.customFilename) : '';
  if (custom) return custom;
  const fromDisposition = parseContentDispositionFilename(options.contentDisposition ?? null);
  if (fromDisposition) return fromDisposition;
  const fromUrl = options.url ? extractFilenameFromUrl(options.url) : null;
  if (fromUrl) return fromUrl;
  const normalizedMime = normalizeMimeType(options.mimeType);
  const ext = MIME_EXTENSION_MAP[normalizedMime] ?? '';
  return `downloaded_file${ext}`;
}

export function formatBytesReadable(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, exponent);
  const decimals = exponent === 0 ? 0 : exponent === 1 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[exponent]}`;
}
