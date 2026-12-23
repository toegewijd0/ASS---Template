/**
 * Pure multi-project temp folder & asset path helpers shared across UI, server, Python, and Colab.
 */

export const TEMP_AUDIO_ROOT = 'temp_audio';
export const DEFAULT_OUTPUT_DIR = 'output';
export const STYLE_CACHE_ROOT = 'style_cache';
export const PROJECT_ID_PREFIX = 'proj_';

const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;

/**
 * Generates a unique, filesystem-safe random temp project folder ID (e.g. "proj_k8f2x9a1").
 */
export function generateProjectTempId(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let token = '';
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(8);
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i++) {
      token += chars[bytes[i] % chars.length];
    }
  } else {
    for (let i = 0; i < 8; i++) {
      token += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  return `${PROJECT_ID_PREFIX}${token}`;
}

export function sanitizeProjectFolderName(raw: string | null | undefined): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 96);
  return cleaned;
}

/**
 * Extracts the immediate containing folder name from a POSIX, Windows, or webkitRelativePath string.
 * Returns null if the string has no directory component (e.g. bare "7merged.mp4").
 */
export function extractParentFolderName(mediaPath?: string | null): string | null {
  const normalized = String(mediaPath || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalized || !normalized.includes('/')) return null;
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const parent = parts[parts.length - 2];
  // Ignore drive roots like "C:" or generic temp folders
  if (!parent || /^[a-zA-Z]:$/.test(parent) || parent === '.' || parent === '..') return null;
  return sanitizeProjectFolderName(parent) || null;
}

/**
 * Derives the project temp folder ID from the folder containing the main video file.
 * Falls back to a sanitized filename stem or random proj_ ID when no folder name exists.
 */
export function deriveProjectIdFromMainVideo(
  mainVideoPath?: string | null,
  fallbackFilename?: string | null,
): string {
  const parent = extractParentFolderName(mainVideoPath);
  if (parent) return parent;
  const fromFallback = extractParentFolderName(fallbackFilename);
  if (fromFallback) return fromFallback;
  const rawName = String(fallbackFilename || mainVideoPath || '').replace(/\\/g, '/').split('/').pop() || '';
  const stem = sanitizeProjectFolderName(rawName.replace(/\.[^.]+$/, ''));
  return stem || generateProjectTempId();
}

/**
 * Picks a .json file from a list of candidates: returns null if empty, the single item if length 1,
 * or a random item if more than one exists.
 */
export function pickAutoJsonCandidate(
  filenames: string[],
  rng: () => number = Math.random,
): string | null {
  const jsonFiles = filenames.filter((n) => /\.json$/i.test(n.trim()));
  if (jsonFiles.length === 0) return null;
  if (jsonFiles.length === 1) return jsonFiles[0];
  const idx = Math.floor(Math.max(0, Math.min(0.999999, rng())) * jsonFiles.length);
  return jsonFiles[idx];
}

export function isValidProjectTempId(id: string | null | undefined): id is string {
  if (!id || typeof id !== 'string') return false;
  const trimmed = id.trim();
  if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) return false;
  return SAFE_PROJECT_ID_RE.test(trimmed);
}

/**
 * Returns the relative temp directory for a given project ID (e.g. "temp_audio/07_isfahan"),
 * or "temp_audio" when no project ID is specified.
 */
export function getProjectTempRelDir(projectId?: string | null): string {
  if (projectId && isValidProjectTempId(projectId)) {
    return `${TEMP_AUDIO_ROOT}/${projectId.trim()}`;
  }
  return TEMP_AUDIO_ROOT;
}

export function getProjectAssetRelPath(projectId: string | null | undefined, filename: string): string {
  const cleanName = filename.replace(/\\/g, '/').split('/').pop() || filename;
  return `${getProjectTempRelDir(projectId)}/${cleanName}`;
}

/**
 * Normalizes a universal output directory path (defaults to "output").
 */
export function normalizeOutputDir(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  return trimmed || DEFAULT_OUTPUT_DIR;
}

/**
 * Resolves the effective render duration in seconds:
 * - When `userDurationSec` is null / undefined / '' / <= 0, auto-matches `mainVideoDurationSec` (fallback `fallbackSec`).
 * - Otherwise uses `userDurationSec`.
 */
export function resolveEffectiveDurationSec(
  userDurationSec: number | string | null | undefined,
  mainVideoDurationSec: number | null | undefined,
  fallbackSec = 15,
): number {
  const parsedUser =
    typeof userDurationSec === 'string'
      ? userDurationSec.trim() === ''
        ? 0
        : Number(userDurationSec)
      : Number(userDurationSec ?? 0);
  if (Number.isFinite(parsedUser) && parsedUser > 0) {
    return Math.max(0.5, Number(parsedUser.toFixed(2)));
  }
  const parsedMain = Number(mainVideoDurationSec ?? 0);
  if (Number.isFinite(parsedMain) && parsedMain > 0) {
    return Math.max(0.5, Number(parsedMain.toFixed(2)));
  }
  return Math.max(0.5, Number(fallbackSec.toFixed(2)));
}
