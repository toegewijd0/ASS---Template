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

/**
 * Parses and normalizes Gemini's structured timestamped transcript output into
 * clean, monotonic, non-overlapping SRT cues.
 */
export function normalizeGeminiSegmentsToSrt(
  rawJsonText: string,
  maxDurationSec?: number,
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

    valid.push({ startSec, endSec, text });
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
