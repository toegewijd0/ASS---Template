export interface ExtractedSrtCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface ExtractedSrtResult {
  srtText: string;
  cueCount: number;
  sourceField: string;
  format: 'raw-srt' | 'segments' | 'words';
  previewLines: string[];
}

const RAW_SRT_KEYS = [
  'srt',
  'srt_text',
  'srttext',
  'subtitle_srt',
  'subtitles_srt',
  'transcript_srt',
  'captions_srt',
  'srt_content',
  'srtcontent',
  'raw_srt',
];

const SEGMENT_ARRAY_KEYS = [
  'subtitles',
  'subtitle_cues',
  'cues',
  'captions',
  'segments',
  'transcript',
  'lines',
  'utterances',
  'entries',
  'events',
];

const WORD_ARRAY_KEYS = ['words', 'word_timestamps', 'tokens'];

export function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function cuesToSrtText(cues: ExtractedSrtCue[]): string {
  return cues
    .filter((c) => c.text.trim().length > 0)
    .map((cue, idx) => {
      const start = Math.max(0, cue.startSec);
      const end = Math.max(start + 0.05, cue.endSec);
      return `${idx + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${cue.text.trim()}`;
    })
    .join('\n\n');
}

function parseTimestampValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  // Numeric string (seconds)
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isFinite(n) ? Math.max(0, n) : null;
  }

  // HH:MM:SS,mmm or HH:MM:SS.mmm
  const hmsMatch = trimmed.match(/^(\d{1,3}):(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
  if (hmsMatch) {
    const h = Number(hmsMatch[1]);
    const m = Number(hmsMatch[2]);
    const s = Number(hmsMatch[3]);
    const msStr = (hmsMatch[4] || '0').padEnd(3, '0');
    return h * 3600 + m * 60 + s + Number(msStr) / 1000;
  }

  // MM:SS,mmm or MM:SS.mmm
  const msMatch = trimmed.match(/^(\d{1,3}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
  if (msMatch) {
    const m = Number(msMatch[1]);
    const s = Number(msMatch[2]);
    const fracStr = (msMatch[3] || '0').padEnd(3, '0');
    return m * 60 + s + Number(fracStr) / 1000;
  }

  return null;
}

function countSrtBlocks(raw: string): number {
  const matches = raw.match(/\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}/g);
  return matches ? matches.length : 0;
}

function looksLikeSrtString(value: string): boolean {
  return countSrtBlocks(value) > 0;
}

function pickStartEnd(item: Record<string, unknown>): { startSec: number; endSec: number } | null {
  const startRaw =
    item.start ??
    item.start_time ??
    item.startTime ??
    item.start_sec ??
    item.startSec ??
    item.t_start ??
    item.from ??
    item.begin ??
    item.offset;
  const endRaw =
    item.end ??
    item.end_time ??
    item.endTime ??
    item.end_sec ??
    item.endSec ??
    item.t_end ??
    item.to ??
    item.finish;

  let startSec = parseTimestampValue(startRaw);
  let endSec = parseTimestampValue(endRaw);

  // Support [start, end] tuple (e.g. timestamp: [0.5, 3.2])
  if (startSec === null && Array.isArray(item.timestamp) && item.timestamp.length >= 2) {
    startSec = parseTimestampValue(item.timestamp[0]);
    endSec = parseTimestampValue(item.timestamp[1]);
  }
  if (startSec === null && Array.isArray(item.timestamps) && item.timestamps.length >= 2) {
    startSec = parseTimestampValue(item.timestamps[0]);
    endSec = parseTimestampValue(item.timestamps[1]);
  }

  if (startSec === null) return null;

  // Handle millisecond-based integer fields if start_ms / end_ms / offset_ms / duration
  if (endSec === null) {
    const dur = parseTimestampValue(item.duration ?? item.dur ?? item.duration_sec);
    if (dur !== null && dur > 0) {
      endSec = startSec + dur;
    }
  }

  if (endSec === null) {
    endSec = startSec + 2;
  }

  return { startSec, endSec: Math.max(startSec + 0.05, endSec) };
}

function pickText(item: Record<string, unknown>): string | null {
  const raw =
    item.text ??
    item.content ??
    item.caption ??
    item.subtitle ??
    item.line ??
    item.sentence ??
    item.value;
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return null;
}

function pickWordText(item: Record<string, unknown>): string | null {
  const raw = item.word ?? item.token ?? item.text;
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return null;
}

function extractCuesFromArray(arr: unknown[]): ExtractedSrtCue[] {
  const cues: ExtractedSrtCue[] = [];
  for (const entry of arr) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const times = pickStartEnd(obj);
    const text = pickText(obj);
    if (times && text) {
      cues.push({
        startSec: times.startSec,
        endSec: times.endSec,
        text,
      });
    }
  }
  return cues;
}

function extractCuesFromWordsArray(arr: unknown[]): ExtractedSrtCue[] {
  interface WordItem {
    startSec: number;
    endSec: number;
    word: string;
  }
  const words: WordItem[] = [];
  for (const entry of arr) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const times = pickStartEnd(obj);
    const word = pickWordText(obj);
    if (times && word) {
      words.push({ startSec: times.startSec, endSec: times.endSec, word });
    }
  }
  if (words.length === 0) return [];

  const cues: ExtractedSrtCue[] = [];
  let bucket: WordItem[] = [];
  const flush = () => {
    if (bucket.length === 0) return;
    const joined = bucket
      .map((w) => w.word)
      .join(' ')
      .replace(/\s+([.,!?;:])/g, '$1')
      .trim();
    if (joined) {
      cues.push({
        startSec: bucket[0].startSec,
        endSec: bucket[bucket.length - 1].endSec,
        text: joined,
      });
    }
    bucket = [];
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (bucket.length > 0) {
      const prev = bucket[bucket.length - 1];
      const gap = w.startSec - prev.endSec;
      const endsSentence = /[.!?…]$/.test(prev.word);
      if (gap > 0.65 || bucket.length >= 8 || endsSentence) {
        flush();
      }
    }
    bucket.push(w);
  }
  flush();
  return cues;
}

function buildResult(
  srtText: string,
  cueCount: number,
  sourceField: string,
  format: ExtractedSrtResult['format'],
): ExtractedSrtResult {
  const normalized = srtText.replace(/\r\n/g, '\n').trim();
  const previewLines = normalized.split('\n').slice(0, 12);
  return {
    srtText: normalized,
    cueCount,
    sourceField,
    format,
    previewLines,
  };
}

function searchNodeForSrt(
  node: unknown,
  pathLabel: string,
  depth: number,
): ExtractedSrtResult | null {
  if (depth > 3 || node === null || node === undefined) return null;

  if (typeof node === 'string') {
    if (looksLikeSrtString(node)) {
      return buildResult(node, countSrtBlocks(node), pathLabel || 'root', 'raw-srt');
    }
    return null;
  }

  if (Array.isArray(node)) {
    const cues = extractCuesFromArray(node);
    if (cues.length > 0) {
      return buildResult(cuesToSrtText(cues), cues.length, pathLabel || 'root[]', 'segments');
    }
    const wordCues = extractCuesFromWordsArray(node);
    if (wordCues.length > 0) {
      return buildResult(cuesToSrtText(wordCues), wordCues.length, pathLabel || 'root[]', 'words');
    }
    return null;
  }

  if (typeof node !== 'object') return null;
  const obj = node as Record<string, unknown>;
  const entries = Object.entries(obj);

  // 1. Direct SRT string fields (highest priority)
  for (const [k, v] of entries) {
    if (typeof v === 'string' && RAW_SRT_KEYS.includes(k.toLowerCase()) && looksLikeSrtString(v)) {
      return buildResult(v, countSrtBlocks(v), pathLabel ? `${pathLabel}.${k}` : k, 'raw-srt');
    }
  }
  for (const [k, v] of entries) {
    if (typeof v === 'string' && looksLikeSrtString(v)) {
      return buildResult(v, countSrtBlocks(v), pathLabel ? `${pathLabel}.${k}` : k, 'raw-srt');
    }
  }

  // 2. Named cue/segment arrays (Whisper, OpenAI, AssemblyAI, custom)
  for (const [k, v] of entries) {
    if (Array.isArray(v) && SEGMENT_ARRAY_KEYS.includes(k.toLowerCase())) {
      const cues = extractCuesFromArray(v);
      if (cues.length > 0) {
        return buildResult(
          cuesToSrtText(cues),
          cues.length,
          pathLabel ? `${pathLabel}.${k}` : k,
          'segments',
        );
      }
      // Whisper segments sometimes contain nested words[] even without text
      const nestedWords = v.flatMap((seg) =>
        seg && typeof seg === 'object' && Array.isArray((seg as Record<string, unknown>).words)
          ? ((seg as Record<string, unknown>).words as unknown[])
          : [],
      );
      if (nestedWords.length > 0) {
        const wCues = extractCuesFromWordsArray(nestedWords);
        if (wCues.length > 0) {
          return buildResult(
            cuesToSrtText(wCues),
            wCues.length,
            pathLabel ? `${pathLabel}.${k}[].words` : `${k}[].words`,
            'words',
          );
        }
      }
    }
  }

  // 3. Named word arrays
  for (const [k, v] of entries) {
    if (Array.isArray(v) && WORD_ARRAY_KEYS.includes(k.toLowerCase())) {
      const wCues = extractCuesFromWordsArray(v);
      if (wCues.length > 0) {
        return buildResult(
          cuesToSrtText(wCues),
          wCues.length,
          pathLabel ? `${pathLabel}.${k}` : k,
          'words',
        );
      }
    }
  }

  // 4. Recurse into nested objects (e.g. data.subtitles, result.segments)
  for (const [k, v] of entries) {
    if (v && typeof v === 'object') {
      const childPath = pathLabel ? `${pathLabel}.${k}` : k;
      const found = searchNodeForSrt(v, childPath, depth + 1);
      if (found) return found;
    }
  }

  return null;
}

export function extractSrtFromJsonText(rawJson: string): ExtractedSrtResult {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    throw new Error('Paste JSON content or upload a .json file first.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('Invalid JSON syntax. Check for missing quotes, commas, or brackets.');
  }

  const found = searchNodeForSrt(parsed, '', 0);
  if (!found) {
    const looksLikeFaceTrack =
      parsed !== null &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      ('scenes' in parsed || 'face_targets' in parsed || 'targets' in parsed || 'blueprints' in parsed);
    if (looksLikeFaceTrack) {
      throw new Error(
        'No SRT subtitles found in this JSON. It appears to contain scene/face-tracking or style blueprint data only. Run Whisper to export a JSON with segments[] or paste an .srt file directly.',
      );
    }
    throw new Error(
      'No SRT text or timestamped subtitle arrays (srt, segments, subtitles, cues, captions, words) were found inside this JSON.',
    );
  }

  return found;
}
