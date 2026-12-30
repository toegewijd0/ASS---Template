/**
 * Word-count subtitle splitter using the timing calculation from
 * Majid110/MasafAutomation `Split` / `changeLineTimeAfterSplit`:
 * https://github.com/Majid110/MasafAutomation/blob/master/MasafAutomation.lua
 *
 * Original Lua formula:
 *   local dur = endt - start
 *   local l = dur / utf8.len(text)
 *   line1.end_time = start + utf8.len(line1.text) * l
 *   line2.start_time = line1.end_time
 *
 * Instead of splitting at `||` or a character index, this splits each SRT cue
 * after `maxWords` words (default 4) and applies `changeLineTimeAfterSplit`
 * iteratively across the remaining words so every resulting cue has at most
 * `maxWords` words with contiguous, character-proportional timings.
 */

import { formatSrtTimestamp } from './jsonSrtExtractor';
import { parseSrtText } from './subtitles';

export interface SplitSrtCue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface SplitSrtResult {
  srtText: string;
  cues: SplitSrtCue[];
  originalCueCount: number;
  outputCueCount: number;
  splitCueCount: number;
  unchangedCueCount: number;
}

export function utf8CharLength(text: string): number {
  return Array.from(text).length;
}

export function clampSplitWordsCount(value: unknown, fallback = 4): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(20, Math.round(n)));
}

/**
 * Direct port of MasafAutomation.lua `changeLineTimeAfterSplit(text, line1, line2)`
 * operating in integer milliseconds to keep SRT timestamps exact and contiguous.
 */
export function changeLineTimeAfterSplit(
  originalText: string,
  line1StartMs: number,
  line2EndMs: number,
  line1Text: string,
): { line1EndMs: number; line2StartMs: number } {
  const durMs = Math.max(0, line2EndMs - line1StartMs);
  const fullLen = utf8CharLength(originalText);
  if (fullLen <= 0 || durMs === 0) {
    return { line1EndMs: line1StartMs, line2StartMs: line1StartMs };
  }
  const msPerChar = durMs / fullLen;
  const rawEnd = Math.round(line1StartMs + utf8CharLength(line1Text) * msPerChar);
  const line1EndMs = Math.max(line1StartMs, Math.min(line2EndMs, rawEnd));
  return {
    line1EndMs,
    line2StartMs: line1EndMs,
  };
}

function normalizeCueWordsText(rawCueText: string): string {
  return rawCueText
    .replace(/\\N/gi, ' ')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Splits a single cue into chunks of up to `maxWords` words using iterative
 * `changeLineTimeAfterSplit` timing. Cues already at or below `maxWords` are
 * returned unchanged (preserving original line breaks and timestamps).
 */
export function splitCueByWordsMasaf(
  cue: SplitSrtCue,
  maxWords = 4,
): { cues: SplitSrtCue[]; wasSplit: boolean } {
  const cap = clampSplitWordsCount(maxWords, 4);
  const flattened = normalizeCueWordsText(cue.text);
  const words = flattened ? flattened.split(' ').filter(Boolean) : [];

  if (words.length <= cap) {
    return { cues: [cue], wasSplit: false };
  }

  const out: SplitSrtCue[] = [];
  let remainingWords = words;
  let currentStartMs = cue.startMs;
  const finalEndMs = Math.max(cue.startMs, cue.endMs);

  while (remainingWords.length > cap) {
    const originalText = remainingWords.join(' ');
    const line1Words = remainingWords.slice(0, cap);
    const line2Words = remainingWords.slice(cap);
    const line1Text = line1Words.join(' ');

    const { line1EndMs, line2StartMs } = changeLineTimeAfterSplit(
      originalText,
      currentStartMs,
      finalEndMs,
      line1Text,
    );

    out.push({
      startMs: currentStartMs,
      endMs: line1EndMs,
      text: line1Text,
    });

    currentStartMs = line2StartMs;
    remainingWords = line2Words;
  }

  if (remainingWords.length > 0) {
    out.push({
      startMs: currentStartMs,
      endMs: finalEndMs,
      text: remainingWords.join(' '),
    });
  }

  return { cues: out, wasSplit: out.length > 1 };
}

function formatCuesAsSrtExact(cues: SplitSrtCue[]): string {
  return cues
    .filter((c) => c.text.trim().length > 0)
    .map((cue, idx) => {
      const startSec = Math.max(0, cue.startMs) / 1000;
      const endSec = Math.max(cue.startMs, cue.endMs) / 1000;
      return `${idx + 1}\n${formatSrtTimestamp(startSec)} --> ${formatSrtTimestamp(endSec)}\n${cue.text.trim()}`;
    })
    .join('\n\n');
}

/**
 * Splits every cue in an SRT string that exceeds `maxWords` words (default 4)
 * using MasafAutomation's `Split` / `changeLineTimeAfterSplit` timing formula.
 */
export function splitSrtByWordsMasaf(srtText: string, maxWords = 4): SplitSrtResult {
  const cap = clampSplitWordsCount(maxWords, 4);
  const parsed = parseSrtText(srtText);

  if (parsed.length === 0) {
    return {
      srtText: '',
      cues: [],
      originalCueCount: 0,
      outputCueCount: 0,
      splitCueCount: 0,
      unchangedCueCount: 0,
    };
  }

  const outCues: SplitSrtCue[] = [];
  let splitCueCount = 0;
  let unchangedCueCount = 0;

  for (const cue of parsed) {
    const startMs = Math.round(cue.startSec * 1000);
    const endMs = Math.round(cue.endSec * 1000);
    const res = splitCueByWordsMasaf(
      { startMs, endMs, text: cue.text },
      cap,
    );
    if (res.wasSplit) {
      splitCueCount += 1;
    } else {
      unchangedCueCount += 1;
    }
    outCues.push(...res.cues);
  }

  // Re-emit multi-line untouched cues with real newlines instead of ASS `\N`
  const restoredCues = outCues.map((c) => ({
    ...c,
    text: c.text.replace(/\\N/g, '\n'),
  }));

  return {
    srtText: formatCuesAsSrtExact(restoredCues),
    cues: restoredCues,
    originalCueCount: parsed.length,
    outputCueCount: restoredCues.length,
    splitCueCount,
    unchangedCueCount,
  };
}
