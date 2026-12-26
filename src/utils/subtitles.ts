import {
  applyKaraokeTemplateToCues,
  extractRequiredFontsFromAss,
  parseAssDocument,
  rescaleStyleDef,
} from './assKaraokeEngine';
import { rtlCorrectTextIfAllowed } from './assRtlCorrection';

export interface SubtitleStyleTemplate {
  id: string;
  name: string;
  styleName: string;
  /** Full raw [V4+ Styles] "Style: ..." line (or multiple lines if the user's .ass has several) */
  styleLines: string[];
  /** Full uploaded .ass template content (including `code` & `template` karaoke comments!) */
  rawAss?: string;
  playResX?: number;
  playResY?: number;
  hasKaraokeTemplate?: boolean;
  templateSummary?: string;
  requiredFonts?: string[];
  /** Optional header lines copied from the user's uploaded .ass */
  sourceNote?: string;
  isBuiltIn?: boolean;
}

export interface SrtCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
}

export const BUILT_IN_SUBTITLE_STYLES: SubtitleStyleTemplate[] = [
  {
    id: 'builtin-shorts-bold',
    name: 'Shorts Bold White',
    styleName: 'ShortsSub',
    styleLines: [
      'Style: ShortsSub,Arial,62,&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,2,60,60,640,1',
    ],
    playResX: 1080,
    playResY: 1920,
    requiredFonts: ['Arial'],
    sourceNote: 'Built-in clean bold white subtitle preset positioned above the EQ bar',
    isBuiltIn: true,
  },
  {
    id: 'builtin-editorial-gold',
    name: 'Editorial Gold',
    styleName: 'EditorialGold',
    styleLines: [
      'Style: EditorialGold,Georgia,56,&H00CDE3ED,&H006BB8F6,&H00121010,&H90000000,0,0,0,0,100,100,1.5,0,1,3,2,2,68,68,645,1',
    ],
    playResX: 1080,
    playResY: 1920,
    requiredFonts: ['Georgia'],
    sourceNote: 'Built-in warm champagne-gold serif style matching the Shorts glass card',
    isBuiltIn: true,
  },
];

function fmtAssTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const totalCs = Math.round(safe * 100);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function parseSrtTimestamp(raw: string): number | null {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const s = Number(m[3]);
  const ms = Number(m[4].padEnd(3, '0').slice(0, 3));
  return h * 3600 + min * 60 + s + ms / 1000;
}

/**
 * Parses standard .srt subtitle text into structured cue objects.
 */
export function parseSrtText(srtText: string): SrtCue[] {
  const normalized = srtText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return [];

  const blocks = normalized.split(/\n{2,}/);
  const cues: SrtCue[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd());
    if (lines.length < 2) continue;

    let timeLineIdx = 0;
    let index = cues.length + 1;
    if (/^\d+$/.test(lines[0].trim())) {
      index = Number(lines[0].trim());
      timeLineIdx = 1;
    }
    const timeLine = lines[timeLineIdx];
    if (!timeLine) continue;

    const match = timeLine.match(/(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})/);
    if (!match) continue;

    const startSec = parseSrtTimestamp(match[1]);
    const endSec = parseSrtTimestamp(match[2]);
    if (startSec === null || endSec === null) continue;

    const bodyLines = lines
      .slice(timeLineIdx + 1)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (bodyLines.length === 0) continue;

    cues.push({
      index,
      startSec,
      endSec: Math.max(startSec + 0.05, endSec),
      text: bodyLines.join('\\N'),
    });
  }
  return cues;
}

/**
 * Strips basic HTML/SRT formatting tags (<i>, <b>, <u>) into ASS override tags.
 */
function srtInlineToAss(text: string): string {
  return text
    .replace(/<i>/gi, '{\\i1}')
    .replace(/<\/i>/gi, '{\\i0}')
    .replace(/<b>/gi, '{\\b1}')
    .replace(/<\/b>/gi, '{\\b0}')
    .replace(/<u>/gi, '{\\u1}')
    .replace(/<\/u>/gi, '{\\u0}')
    .replace(/<font[^>]*>/gi, '')
    .replace(/<\/font>/gi, '');
}

/**
 * Parses an uploaded `.ass` style or Aegisub Karaoke Templater file, keeping
 * ALL styles, PlayRes dimensions, required font names, and `code`/`template` lines.
 */
export function slugifyStyleId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return `style_${slug || 'custom_style'}`;
}

export function parseAssStyleTemplate(assContent: string, fallbackName: string): SubtitleStyleTemplate {
  const normalized = assContent.replace(/^\uFEFF/, '');
  const parsed = parseAssDocument(normalized);

  if (parsed.styles.length === 0) {
    throw new Error('No "Style:" lines found inside [V4+ Styles] of this .ass file.');
  }

  const primaryStyleName = parsed.styles[0].name || 'Default';
  const cleanName =
    parsed.title.trim() ||
    fallbackName.replace(/\.ass$/i, '').trim() ||
    primaryStyleName;

  return {
    id: slugifyStyleId(cleanName),
    name: cleanName,
    styleName: primaryStyleName,
    styleLines: parsed.styles.map((s) => s.raw),
    rawAss: normalized,
    playResX: parsed.playResX,
    playResY: parsed.playResY,
    hasKaraokeTemplate: parsed.hasKaraokeTemplate,
    templateSummary: parsed.templateSummary || undefined,
    requiredFonts: parsed.requiredFonts,
    sourceNote: parsed.hasKaraokeTemplate
      ? `${parsed.templateSummary} · PlayRes ${parsed.playResX}×${parsed.playResY}`
      : `Imported from ${fallbackName} (${parsed.playResX}×${parsed.playResY})`,
    isBuiltIn: false,
  };
}

/**
 * Generates a standalone resolution-locked `subtitle.ass` from SRT cues + a selected style template.
 * When the selected style contains Aegisub karaoke `code`/`template` lines, runs the Karaoke
 * Templater engine to generate every FX line automatically and rescales coordinates to target PlayRes.
 */
export function buildSubtitleAssFromSrt(params: {
  srtText: string;
  styleTemplate: SubtitleStyleTemplate;
  playResX: number;
  playResY: number;
  layer?: number;
  timeOffsetSec?: number;
  rtlCorrectionAllLines?: boolean;
}): {
  fullAss: string;
  cueCount: number;
  appliedFxCount: number;
  usedKaraokeEngine: boolean;
  rtlCorrectedCount: number;
  requiredFonts: string[];
  rescaledFrom?: { x: number; y: number };
} {
  const { srtText, styleTemplate, playResX, playResY } = params;
  const layer = params.layer ?? 10;
  const offset = params.timeOffsetSec ?? 0;
  const runRtl = Boolean(params.rtlCorrectionAllLines);
  const cues = parseSrtText(srtText);

  if (cues.length === 0) {
    return {
      fullAss: '',
      cueCount: 0,
      appliedFxCount: 0,
      usedKaraokeEngine: false,
      rtlCorrectedCount: 0,
      requiredFonts: styleTemplate.requiredFonts ?? [],
    };
  }

  // Phase 1 (optional): MasafAutomation "RTL correction - All lines" on generated subtitle cues
  // BEFORE karaoke templating runs.
  let rtlCorrectedCount = 0;
  const preparedCues = cues.map((c) => {
    const assText = srtInlineToAss(c.text);
    if (!runRtl) return { ...c, text: assText };
    const fixed = rtlCorrectTextIfAllowed(assText);
    if (fixed !== assText) rtlCorrectedCount++;
    return { ...c, text: fixed };
  });

  // Phase 2: If the uploaded template includes Aegisub Karaoke Templater lines, execute the full FX engine!
  if (styleTemplate.rawAss && styleTemplate.hasKaraokeTemplate) {
    const result = applyKaraokeTemplateToCues({
      rawAssTemplate: styleTemplate.rawAss,
      primaryStyleName: styleTemplate.styleName,
      cues: preparedCues.map((c) => ({
        startSec: c.startSec,
        endSec: c.endSec,
        text: c.text,
      })),
      targetPlayResX: playResX,
      targetPlayResY: playResY,
      baseLayer: layer,
      timeOffsetSec: offset,
    });
    return {
      fullAss: result.fullAss,
      cueCount: cues.length,
      appliedFxCount: result.appliedFxCount,
      usedKaraokeEngine: true,
      rtlCorrectedCount,
      requiredFonts: extractRequiredFontsFromAss(result.fullAss),
      rescaledFrom: result.rescaledFrom,
    };
  }

  // Simple non-karaoke style template (also rescales font/margins if PlayRes differs)
  const srcX = styleTemplate.playResX || playResX;
  const srcY = styleTemplate.playResY || playResY;
  const sx = playResX / srcX;
  const sy = playResY / srcY;
  const parsedDoc = styleTemplate.rawAss ? parseAssDocument(styleTemplate.rawAss) : null;
  const outStyleLines =
    parsedDoc && parsedDoc.styles.length > 0
      ? parsedDoc.styles.map((s) => rescaleStyleDef(s, sx, sy).raw)
      : styleTemplate.styleLines;

  const rx = Math.round(playResX);
  const ry = Math.round(playResY);
  const needsRescale = Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001;
  const header = [
    '[Script Info]',
    `; Generated by ASS EQ Studio (Subtitle Template + SRT${needsRescale ? ` · matched ${srcX}x${srcY} -> ${rx}x${ry}` : ''})`,
    'ScriptType: v4.00+',
    `PlayResX: ${rx}`,
    `PlayResY: ${ry}`,
    `LayoutResX: ${rx}`,
    `LayoutResY: ${ry}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...outStyleLines,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const dialogues = preparedCues.map((cue) => {
    const start = fmtAssTime(Math.max(0, cue.startSec + offset));
    const end = fmtAssTime(Math.max(0.05, cue.endSec + offset));
    return `Dialogue: ${layer},${start},${end},${styleTemplate.styleName},,0,0,0,,${cue.text}`;
  });

  const fullAss = `${header.join('\n')}\n${dialogues.join('\n')}${dialogues.length ? '\n' : ''}`;
  return {
    fullAss,
    cueCount: cues.length,
    appliedFxCount: dialogues.length,
    usedKaraokeEngine: false,
    rtlCorrectedCount,
    requiredFonts: extractRequiredFontsFromAss(fullAss),
    rescaledFrom: needsRescale ? { x: srcX, y: srcY } : undefined,
  };
}

function extractAssSections(content: string): { styles: string[]; events: string[] } {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  const styles: string[] = [];
  const events: string[] = [];
  let section = '';

  for (const raw of lines) {
    const line = raw.trim();
    if (/^\[V4\+?\s*Styles\]$/i.test(line)) {
      section = 'styles';
      continue;
    }
    if (/^\[Events\]$/i.test(line)) {
      section = 'events';
      continue;
    }
    if (/^\[[^\]]+\]$/.test(line)) {
      section = 'other';
      continue;
    }
    if (section === 'styles' && /^Style:/i.test(line)) {
      styles.push(line);
    } else if (section === 'events' && /^(Dialogue|Comment):/i.test(line)) {
      events.push(line);
    }
  }

  return { styles, events };
}

/**
 * Merges an EQ .ass document and a Subtitle .ass document into a single resolution-locked .ass file
 * so FFmpeg libass renders both reliably in one pass (EQ underneath, subtitles above).
 */
export function mergeAssDocuments(params: {
  eqAss: string;
  channelAss?: string;
  subtitleAss: string;
  playResX: number;
  playResY: number;
}): string {
  const rx = Math.round(params.playResX);
  const ry = Math.round(params.playResY);
  const eqSec = extractAssSections(params.eqAss);
  const chSec = params.channelAss ? extractAssSections(params.channelAss) : { styles: [], events: [] };
  const subSec = extractAssSections(params.subtitleAss);

  // Deduplicate styles by Name
  const seenStyles = new Set<string>();
  const combinedStyles: string[] = [];
  for (const line of [...eqSec.styles, ...chSec.styles, ...subSec.styles]) {
    const name = line.replace(/^Style:\s*/i, '').split(',')[0].trim().toLowerCase();
    if (!seenStyles.has(name)) {
      seenStyles.add(name);
      combinedStyles.push(line);
    }
  }

  const header = [
    '[Script Info]',
    '; Merged EQ + Channel + Subtitles by ASS EQ Studio',
    'ScriptType: v4.00+',
    `PlayResX: ${rx}`,
    `PlayResY: ${ry}`,
    `LayoutResX: ${rx}`,
    `LayoutResY: ${ry}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...combinedStyles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const events = [...eqSec.events, ...chSec.events, ...subSec.events];
  return `${header.join('\n')}\n${events.join('\n')}${events.length ? '\n' : ''}`;
}
