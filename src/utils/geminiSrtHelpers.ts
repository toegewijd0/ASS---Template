import { cuesToSrtText, type ExtractedSrtCue } from './jsonSrtExtractor';

export interface GeminiRawSegment {
  start_sec?: unknown;
  end_sec?: unknown;
  text?: unknown;
}

export interface NormalizedGeminiSrtResult {
  cues: ExtractedSrtCue[];
  srtText: string;
  cueCount: number;
}

export function clampMaxWordsPerLine(value: unknown, fallback = 4): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(12, Math.round(n)));
}

function splitCueByMaxWords(cue: ExtractedSrtCue, maxWords: number): ExtractedSrtCue[] {
  const words = cue.text.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return [cue];

  const chunks: string[][] = [];
  for (let i = 0; i < words.length; i += maxWords) {
    chunks.push(words.slice(i, i + maxWords));
  }
  const weights = chunks.map((chunk) =>
    Math.max(1, chunk.reduce((sum, w) => sum + Math.max(1, w.length), 0)),
  );
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const totalDur = Math.max(0.15 * chunks.length, cue.endSec - cue.startSec);

  const out: ExtractedSrtCue[] = [];
  let cursor = cue.startSec;
  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    const share = (weights[i] / totalWeight) * totalDur;
    const nextEnd = isLast ? cue.endSec : Math.min(cue.endSec - 0.05 * (chunks.length - 1 - i), cursor + Math.max(0.15, share));
    out.push({
      startSec: cursor,
      endSec: Math.max(cursor + 0.1, nextEnd),
      text: chunks[i].join(' '),
    });
    cursor = Math.max(cursor + 0.1, nextEnd + 0.01);
  }
  return out;
}

/**
 * Parses and normalizes Gemini's structured timestamped transcript output into
 * clean, monotonic, non-overlapping SRT cues. When maxWordsPerLine is provided,
 * any overlong cue is split proportionally so each line obeys the cap and ends sooner.
 */
export function normalizeGeminiSegmentsToSrt(
  rawJsonText: string,
  maxDurationSec?: number,
  maxWordsPerLine?: number,
): NormalizedGeminiSrtResult {
  const cleaned = rawJsonText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    return { cues: [], srtText: '', cueCount: 0 };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error('Gemini returned malformed JSON for subtitle timings. Please try again.');
  }

  const list: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { segments?: unknown[] }).segments)
      ? (parsed as { segments: unknown[] }).segments
      : [];

  const durationCap =
    typeof maxDurationSec === 'number' && Number.isFinite(maxDurationSec) && maxDurationSec > 0
      ? maxDurationSec
      : undefined;

  const wordCap =
    typeof maxWordsPerLine === 'number' && Number.isFinite(maxWordsPerLine) && maxWordsPerLine >= 1
      ? clampMaxWordsPerLine(maxWordsPerLine)
      : undefined;

  const valid: ExtractedSrtCue[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const seg = item as GeminiRawSegment;
    const text = typeof seg.text === 'string' ? seg.text.replace(/\s+/g, ' ').trim() : '';
    const startRaw = Number(seg.start_sec);
    const endRaw = Number(seg.end_sec);
    if (!text || !Number.isFinite(startRaw) || !Number.isFinite(endRaw)) continue;

    let startSec = Math.max(0, startRaw);
    let endSec = Math.max(startSec + 0.15, endRaw);
    if (durationCap !== undefined) {
      if (startSec >= durationCap) continue;
      endSec = Math.min(durationCap, endSec);
      if (endSec - startSec < 0.08) continue;
    }

    const baseCue: ExtractedSrtCue = { startSec, endSec, text };
    if (wordCap !== undefined) {
      valid.push(...splitCueByMaxWords(baseCue, wordCap));
    } else {
      valid.push(baseCue);
    }
  }

  valid.sort((a, b) => a.startSec - b.startSec);

  // Enforce non-overlapping sequential boundaries
  const cues: ExtractedSrtCue[] = [];
  for (const cue of valid) {
    if (cues.length > 0) {
      const prev = cues[cues.length - 1];
      if (cue.startSec < prev.endSec) {
        if (cue.startSec > prev.startSec + 0.15) {
          prev.endSec = Number((cue.startSec - 0.02).toFixed(3));
        } else {
          cue.startSec = Number((prev.endSec + 0.02).toFixed(3));
          cue.endSec = Math.max(cue.startSec + 0.15, cue.endSec);
        }
      }
    }
    if (durationCap !== undefined && cue.startSec >= durationCap) continue;
    cues.push({
      startSec: Number(cue.startSec.toFixed(3)),
      endSec: Number((durationCap !== undefined ? Math.min(durationCap, cue.endSec) : cue.endSec).toFixed(3)),
      text: cue.text,
    });
  }

  return {
    cues,
    srtText: cuesToSrtText(cues),
    cueCount: cues.length,
  };
}
