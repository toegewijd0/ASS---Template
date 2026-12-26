/**
 * Port of the "RTL correction - All lines" logic from Majid110/MasafAutomation
 * (https://github.com/Majid110/MasafAutomation/blob/master/MasafAutomation.lua).
 *
 * Fixes bidirectional display issues in RTL subtitles (Persian / Arabic) for
 * renderers like VSFilter / libass before applying karaoke templates:
 * - Splits ASS override tags `{...}` from plain text so tags are never mutated.
 * - Normalizes duplicate spaces and spacing around punctuation and brackets
 *   (preserving `\N`, `\n`, `\h` line-break tokens intact).
 * - Wraps weak characters enclosed between digits (e.g. `1-2`, `1404/05/12`)
 *   with RLE (U+202B) ... PDF (U+202C).
 * - Places PDF + RLE before trailing sentence punctuation and RLE at line
 *   starts (including after `\N` line breaks).
 * - Respects `\dcrtl` ("Don't Correct RTL") and skips `{\p1...}` drawing lines.
 */

export const LRE_CHAR = '\u202A';
export const RLE_CHAR = '\u202B';
export const PDF_CHAR = '\u202C';
export const LRO_CHAR = '\u202D';
export const RLO_CHAR = '\u202E';

const RTL_CHARS_RE =
  /[ءآأابپتةثجچحخدذرزژسشصضطظعغفقکكگلمنوهیي۔]/;

// Weak characters from MasafAutomation.lua: "~!@#$%^&*\-+=;|×÷٪\?؟\\"
const WEAK_BETWEEN_DIGITS_RE = /(\d)([~!@#$%^&*\-+=;|×÷٪?؟\\/])(\d)/g;

// Punctuation marks from MasafAutomation.lua: ".,،?؟:؛!;۔"
const PUNCT_REMOVE_SPACE_BEFORE_RE = /\s+([.,،?؟:؛!;۔])/g;
const PUNCT_ADD_SPACE_AFTER_RE = /([.,،?؟:؛!;۔])([^\s.,،?؟:؛!;۔])/g;

// Brackets from MasafAutomation.lua
const START_BRACKETS_ADD_SPACE_BEFORE_RE = /([^\s({[<«“])([({[<«“])/g;
const START_BRACKETS_REMOVE_SPACE_AFTER_RE = /([({[<«“])\s+/g;
const END_BRACKETS_REMOVE_SPACE_BEFORE_RE = /\s+([)}\]>»”])/g;
const END_BRACKETS_ADD_SPACE_AFTER_RE = /([)}\]>»”])([^\s)}\]>»”.,،?؟:؛!;۔({[<«“])/g;

// Trailing punctuation at end of text segment
const LAST_PUNCT_MARK_RE = /([.,?!؟:،۔؛]\s*$)/;

// Background / vector drawing line pattern (`{\p1...}`)
const DRAWING_LINE_RE = /\{\\p[1-9]\d*/;

const DCRL_TAG = '\\dcrtl';

// Unique private-use sentinels to protect ASS line-break / hard-space escapes during punctuation normalization
const TOKEN_HARD_NL = '\uE000ASSNL\uE001';
const TOKEN_SOFT_NL = '\uE000ASSnl\uE001';
const TOKEN_HARD_SP = '\uE000ASSh\uE001';

export function removeRtlChars(s: string): string {
  return s
    .replaceAll(RLE_CHAR, '')
    .replaceAll(PDF_CHAR, '')
    .replaceAll(LRE_CHAR, '')
    .replaceAll(LRO_CHAR, '')
    .replaceAll(RLO_CHAR, '');
}

export function removeDoubleSpace(s: string): string {
  return s.replace(/ {2,}|\t+/g, ' ');
}

export function isRtlText(s: string): boolean {
  return RTL_CHARS_RE.test(s);
}

export function canCorrectRtl(text: string): boolean {
  return !text.includes(DCRL_TAG) && !DRAWING_LINE_RE.test(text);
}

/**
 * Splits an ASS event body into alternating `{...}` override tag blocks and plain text parts.
 */
export function getSubtitleTextParts(s: string): string[] {
  const parts: string[] = [];
  const re = /(\{[^}]*\})/g;
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    if (m.index > lastIndex) {
      parts.push(s.slice(lastIndex, m.index));
    }
    parts.push(m[1]);
    lastIndex = re.lastIndex;
  }
  if (lastIndex < s.length) {
    parts.push(s.slice(lastIndex));
  }
  return parts;
}

function normalizeSpacingPreserveAssEscapes(raw: string): string {
  // Temporarily shield ASS escapes (\N, \n, \h) so punctuation spacing rules never split them.
  let s = raw
    .replace(/\\N/g, TOKEN_HARD_NL)
    .replace(/\\n/g, TOKEN_SOFT_NL)
    .replace(/\\h/g, TOKEN_HARD_SP);

  s = removeRtlChars(s);
  s = removeDoubleSpace(s);
  s = s.replace(PUNCT_REMOVE_SPACE_BEFORE_RE, '$1');
  s = s.replace(PUNCT_ADD_SPACE_AFTER_RE, '$1 $2');
  s = s.replace(START_BRACKETS_ADD_SPACE_BEFORE_RE, '$1 $2');
  s = s.replace(START_BRACKETS_REMOVE_SPACE_AFTER_RE, '$1');
  s = s.replace(END_BRACKETS_REMOVE_SPACE_BEFORE_RE, '$1');
  s = s.replace(END_BRACKETS_ADD_SPACE_AFTER_RE, '$1 $2');

  // Remove accidental space introduced right before a protected line break after punctuation
  s = s
    .replaceAll(` ${TOKEN_HARD_NL}`, TOKEN_HARD_NL)
    .replaceAll(` ${TOKEN_SOFT_NL}`, TOKEN_SOFT_NL);

  return s
    .replaceAll(TOKEN_HARD_NL, '\\N')
    .replaceAll(TOKEN_SOFT_NL, '\\n')
    .replaceAll(TOKEN_HARD_SP, '\\h');
}

function addRleToNonAlphabeticChars(s: string): string {
  let replaced = s;
  // Iteratively wrap weak characters enclosed between digits (e.g. "1-2-3" -> "1<RLE>-<PDF>2<RLE>-<PDF>3")
  for (let pass = 0; pass < 16; pass++) {
    const next = replaced.replace(
      WEAK_BETWEEN_DIGITS_RE,
      `$1${RLE_CHAR}$2${PDF_CHAR}$3`,
    );
    if (next === replaced) break;
    replaced = next;
  }
  // Anchor trailing punctuation mark as RTL
  replaced = replaced.replace(LAST_PUNCT_MARK_RE, `${PDF_CHAR}${RLE_CHAR}$1`);
  // Insert RLE right after every ASS hard line break
  replaced = replaced.replace(/\\N/g, `\\N${RLE_CHAR}`);
  return `${RLE_CHAR}${replaced}`;
}

export function rtlCorrectNonCodeText(s: string, noNormalize = false): string {
  if (!s) return s;
  if (s.startsWith('{') && s.endsWith('}')) return s;

  let out = noNormalize ? s : normalizeSpacingPreserveAssEscapes(s);
  if (isRtlText(out)) {
    out = addRleToNonAlphabeticChars(out);
  }
  return out;
}

/**
 * Applies MasafAutomation RTL correction to a single ASS dialogue text body,
 * respecting `\dcrtl` and leaving `{...}` override tags untouched.
 */
export function rtlCorrectTextIfAllowed(text: string, noNormalize = false): string {
  if (!text || !canCorrectRtl(text)) return text;
  return getSubtitleTextParts(text)
    .map((part) => rtlCorrectNonCodeText(part, noNormalize))
    .join('');
}

/**
 * Runs MasafAutomation "RTL correction - All lines" across every eligible Dialogue
 * event inside an `.ass` document (`effect === ""`, not Comment, no `\dcrtl`, not `\p1`).
 */
export function applyRtlCorrectionToAssDocument(
  assContent: string,
  noNormalize = false,
): { ass: string; correctedLines: number } {
  const lines = assContent.replace(/\r\n/g, '\n').split('\n');
  let correctedLines = 0;
  let inEvents = false;

  const out = lines.map((line) => {
    const trimmed = line.trim();
    if (/^\[events\]$/i.test(trimmed)) {
      inEvents = true;
      return line;
    }
    if (/^\[[^\]]+\]$/.test(trimmed)) {
      inEvents = false;
      return line;
    }
    if (!inEvents || !/^Dialogue:/i.test(line)) {
      return line;
    }
    // Split into first 9 header fields + Text field (may contain commas)
    let commaCount = 0;
    let splitIdx = -1;
    for (let i = 0; i < line.length; i++) {
      if (line.charCodeAt(i) === 44) {
        commaCount++;
        if (commaCount === 9) {
          splitIdx = i;
          break;
        }
      }
    }
    if (splitIdx === -1) return line;
    const prefix = line.slice(0, splitIdx + 1);
    const fields = prefix.slice(9).split(',');
    const effect = (fields[8] ?? '').trim();
    if (effect !== '') return line;

    const text = line.slice(splitIdx + 1);
    if (!canCorrectRtl(text)) return line;

    const nextText = rtlCorrectTextIfAllowed(text, noNormalize);
    if (nextText !== text) {
      correctedLines++;
    }
    return prefix + nextText;
  });

  return { ass: out.join('\n'), correctedLines };
}
