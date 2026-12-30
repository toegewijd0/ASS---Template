/**
 * Standalone `channel.ass` generator & universal multi-line preset parser.
 * Supports pasting a complete `.ass` script containing `[V4+ Styles]` and
 * `Dialogue:` lines with `\pos(x,y)` coordinates. Moving the group anchor (X, Y)
 * relocates ALL lines rigidly while preserving the exact relative offsets (dx, dy)
 * between them.
 */

export interface ChannelAssLine {
  id: string;
  role: 'top' | 'main' | 'extra';
  style: string;
  text: string;
  /** Offset from the preset group anchor in PlayResX pixels. */
  dx: number;
  /** Offset from the preset group anchor in PlayResY pixels. */
  dy: number;
  /** Original override tags with \pos(...) stripped so group relocation replaces \pos cleanly. */
  extraTags: string;
  layer: number;
}

export interface ChannelAssPreset {
  id: string;
  name: string;
  playResX: number;
  playResY: number;
  anchorX: number;
  anchorY: number;
  styleLines: string[];
  lines: ChannelAssLine[];
  defaultFont: string;
  isBuiltIn?: boolean;
  rawAss?: string;
}

export const CHANNEL_PRESETS_STORAGE_KEY = 'ass_eq_channel_presets_v1';

export const DEFAULT_CHANNEL_TOP_LINE = '@far';

export function buildDefaultChannelPreset(width = 1080, height = 1920): ChannelAssPreset {
  const cx = Math.round(width / 2);
  const mainY = Math.round(height * (1660 / 1920));
  const gap = Math.round(height * (56 / 1920));
  return {
    id: 'builtin-default-channel',
    name: 'Default (@far + Handle)',
    playResX: width,
    playResY: height,
    anchorX: cx,
    anchorY: mainY,
    defaultFont: 'Georgia',
    isBuiltIn: true,
    styleLines: [
      'Style: ChannelTop,Arial,34,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,1,0,1,1.5,1,5,10,10,10,1',
      'Style: Channel,Georgia,42,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,2,0,1,2,1,5,10,10,10,1',
    ],
    lines: [
      {
        id: 'top',
        role: 'top',
        style: 'ChannelTop',
        text: DEFAULT_CHANNEL_TOP_LINE,
        dx: 0,
        dy: -gap,
        extraTags: '\\an5',
        layer: 5,
      },
      {
        id: 'main',
        role: 'main',
        style: 'Channel',
        text: 'Masaf Fars',
        dx: 0,
        dy: 0,
        extraTags: '\\an5',
        layer: 5,
      },
    ],
  };
}

export function slugifyChannelPresetId(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return `ch_${cleaned || Date.now().toString(36)}`;
}

function formatAssTime(sec: number): string {
  const s = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s - h * 3600 - m * 60;
  const whole = Math.floor(rem);
  const cs = Math.min(99, Math.round((rem - whole) * 100));
  return `${h}:${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function hexToAssColor(hex: string, opacity = 1): string {
  const clean = (hex || '#FFFFFF').trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, 'F').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 255;
  const g = parseInt(full.slice(2, 4), 16) || 255;
  const b = parseInt(full.slice(4, 6), 16) || 255;
  const alphaByte = Math.max(0, Math.min(255, Math.round((1 - Math.max(0, Math.min(1, opacity))) * 255)));
  return `&H${alphaByte.toString(16).toUpperCase().padStart(2, '0')}${b.toString(16).toUpperCase().padStart(2, '0')}${g.toString(16).toUpperCase().padStart(2, '0')}${r.toString(16).toUpperCase().padStart(2, '0')}`;
}

function parseOverrideFont(styleLines: string[], primaryStyle: string): string {
  const found =
    styleLines.find((ln) => ln.toLowerCase().startsWith(`style: ${primaryStyle.toLowerCase()},`)) ||
    styleLines[0] ||
    '';
  if (!found) return 'Arial';
  const parts = found.replace(/^style:\s*/i, '').split(',');
  return (parts[1] || 'Arial').trim() || 'Arial';
}

function replaceStyleFontAndSize(
  styleLine: string,
  fontOverride?: string,
  sizeOverride?: number,
  colorOverride?: string,
  spacingOverride?: number,
): string {
  if (!styleLine.trim().toLowerCase().startsWith('style:')) return styleLine;
  const body = styleLine.replace(/^style:\s*/i, '');
  const parts = body.split(',');
  if (parts.length < 23) return styleLine;
  if (fontOverride && fontOverride.trim()) {
    parts[1] = fontOverride.split(',')[0].trim().replace(/^['"]|['"]$/g, '') || parts[1];
  }
  if (typeof sizeOverride === 'number' && Number.isFinite(sizeOverride) && sizeOverride >= 8) {
    parts[2] = String(Math.round(sizeOverride));
  }
  if (colorOverride && /^#[0-9a-f]{3,6}$/i.test(colorOverride.trim())) {
    parts[3] = hexToAssColor(colorOverride, 1);
  }
  if (typeof spacingOverride === 'number' && Number.isFinite(spacingOverride) && spacingOverride >= 0) {
    parts[13] = String(Number(spacingOverride.toFixed(1)));
  }
  return `Style: ${parts.join(',')}`;
}

/**
 * Parses a complete pasted `.ass` script into a reusable ChannelAssPreset.
 * Preserves all `[V4+ Styles]` lines and every `Dialogue:` line's relative offset
 * from the group anchor (the bottom-most / last line, or average if single).
 */
export function parseChannelAssPreset(rawAss: string, presetName?: string): ChannelAssPreset {
  const cleaned = String(rawAss || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) {
    throw new Error('Paste a complete .ass script containing [V4+ Styles] and Dialogue: lines.');
  }

  const playResXMatch = cleaned.match(/^PlayResX:\s*(\d+)/im);
  const playResYMatch = cleaned.match(/^PlayResY:\s*(\d+)/im);
  const playResX = Math.max(1, Number(playResXMatch?.[1] || 1080));
  const playResY = Math.max(1, Number(playResYMatch?.[1] || 1920));

  const styleLines: string[] = [];
  const rawEvents: Array<{
    layer: number;
    style: string;
    x: number;
    y: number;
    extraTags: string;
    text: string;
  }> = [];

  let sec: 'none' | 'styles' | 'events' = 'none';
  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    const low = line.toLowerCase();
    if (low === '[v4+ styles]' || low === '[v4 styles]') {
      sec = 'styles';
      continue;
    }
    if (low === '[events]') {
      sec = 'events';
      continue;
    }
    if (line.startsWith('[') && line.endsWith(']')) {
      sec = 'none';
      continue;
    }
    if (sec === 'styles' && low.startsWith('style:')) {
      styleLines.push(line);
      continue;
    }
    if (sec === 'events' && low.startsWith('dialogue:')) {
      const rest = line.slice('dialogue:'.length).trim();
      const parts = rest.split(',');
      if (parts.length < 10) continue;
      const layer = Number(parts[0]) || 0;
      const style = parts[3].trim() || 'Default';
      const payload = parts.slice(9).join(',');
      let x = Math.round(playResX / 2);
      let y = Math.round(playResY * 0.86);
      const posMatch = payload.match(/\\pos\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/i);
      if (posMatch) {
        x = Math.round(Number(posMatch[1]));
        y = Math.round(Number(posMatch[2]));
      }
      // Extract leading/inline tags without \pos(...)
      const tagMatches = payload.match(/\{[^}]*\}/g) || [];
      const extraTags = tagMatches
        .map((tb) =>
          tb
            .slice(1, -1)
            .replace(/\\pos\(\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*\)/gi, '')
            .trim(),
        )
        .filter(Boolean)
        .join('');
      const visibleText = payload.replace(/\{[^}]*\}/g, '').trim();
      if (!visibleText) continue;
      rawEvents.push({ layer, style, x, y, extraTags, text: visibleText });
    }
  }

  if (styleLines.length === 0) {
    throw new Error('No "Style:" definition found in [V4+ Styles].');
  }
  if (rawEvents.length === 0) {
    throw new Error('No "Dialogue:" lines with text found in [Events].');
  }

  // Anchor at the bottom-most line (usually the primary channel handle) so moving Group Y moves the stack cleanly.
  const sortedByY = [...rawEvents].sort((a, b) => a.y - b.y);
  const anchorEv = sortedByY[sortedByY.length - 1];
  const anchorX = anchorEv.x;
  const anchorY = anchorEv.y;

  const lines: ChannelAssLine[] = sortedByY.map((ev, idx) => {
    const isLast = idx === sortedByY.length - 1;
    const isFirstMulti = sortedByY.length >= 2 && idx === 0;
    return {
      id: `ln_${idx}`,
      role: isLast ? 'main' : isFirstMulti ? 'top' : 'extra',
      style: ev.style,
      text: ev.text,
      dx: ev.x - anchorX,
      dy: ev.y - anchorY,
      extraTags: ev.extraTags,
      layer: ev.layer,
    };
  });

  const name = (presetName || '').trim() || `Channel Preset (${lines.length} line${lines.length > 1 ? 's' : ''})`;
  const defaultFont = parseOverrideFont(styleLines, anchorEv.style);

  return {
    id: slugifyChannelPresetId(name),
    name,
    playResX,
    playResY,
    anchorX,
    anchorY,
    styleLines,
    lines,
    defaultFont,
    isBuiltIn: false,
    rawAss: cleaned,
  };
}

function assColorToHex(assColor: string): string | undefined {
  const m = String(assColor || '').trim().match(/^&H(?:[0-9A-Fa-f]{2})?([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})&?$/);
  if (!m) return undefined;
  const [, bb, gg, rr] = m;
  return `#${rr}${gg}${bb}`.toLowerCase();
}

export function extractChannelPresetMetrics(preset: ChannelAssPreset): {
  font?: string;
  size?: number;
  color?: string;
  spacing?: number;
} {
  const mainStyleName = (preset.lines.find((l) => l.role === 'main')?.style || '').toLowerCase();
  const styleLine =
    preset.styleLines.find((ln) => {
      const name = ln.replace(/^style:\s*/i, '').split(',')[0]?.trim().toLowerCase();
      return mainStyleName && name === mainStyleName;
    }) || preset.styleLines[0];
  if (!styleLine) return {};
  const parts = styleLine.replace(/^style:\s*/i, '').split(',');
  if (parts.length < 15) return {};
  const font = (parts[1] || '').trim() || undefined;
  const sizeNum = Number(parts[2]);
  const size = Number.isFinite(sizeNum) && sizeNum >= 8 ? Math.round(sizeNum) : undefined;
  const color = assColorToHex(parts[3]);
  const spacingNum = Number(parts[13]);
  const spacing = Number.isFinite(spacingNum) && spacingNum >= 0 ? Number(spacingNum.toFixed(1)) : undefined;
  return { font, size, color, spacing };
}

export interface BuildChannelAssOptions {
  preset?: ChannelAssPreset | null;
  width: number;
  height: number;
  durationSec: number;
  showHandle: boolean;
  /** Desired group anchor X in target canvas coordinates. */
  groupX?: number;
  /** Desired group anchor Y in target canvas coordinates. */
  groupY?: number;
  /** Optional override for the top line (e.g. "@far"). */
  topLineText?: string;
  /** Optional override for the primary handle line (e.g. "Masaf Fars"). */
  mainLineText?: string;
  /** Optional font override applied to the primary style (and top line if unset). */
  fontOverride?: string;
  /** Optional size override applied to the primary handle style. */
  mainSizeOverride?: number;
  /** Optional color override (#RRGGBB) applied to primary handle style. */
  colorOverride?: string;
  /** Optional letter spacing override applied to primary handle style. */
  spacingOverride?: number;
  /** When true, keep the preset's exact [V4+ Styles] definitions verbatim (only scaling Fontsize if PlayResY differs). */
  preservePresetStyles?: boolean;
}

/**
 * Generates a standalone `channel.ass` document with all lines relocated rigidly
 * as a single group around `(groupX, groupY)` while preserving the exact relative
 * offsets `(dx, dy)` defined in the preset.
 */
export function buildChannelAssDocument(opts: BuildChannelAssOptions): string {
  const tw = Math.max(1, Math.round(opts.width || 1080));
  const th = Math.max(1, Math.round(opts.height || 1920));
  const preset = opts.preset || buildDefaultChannelPreset(tw, th);
  const sx = tw / Math.max(1, preset.playResX || tw);
  const sy = th / Math.max(1, preset.playResY || th);

  const anchorX =
    typeof opts.groupX === 'number' && Number.isFinite(opts.groupX)
      ? opts.groupX
      : Math.round(preset.anchorX * sx);
  const anchorY =
    typeof opts.groupY === 'number' && Number.isFinite(opts.groupY)
      ? opts.groupY
      : Math.round(preset.anchorY * sy);

  const endStr = formatAssTime(Math.max(0.5, opts.durationSec || 60));
  const evKind = opts.showHandle ? 'Dialogue' : 'Comment';
  const keepVerbatim = Boolean(opts.preservePresetStyles);

  const mainStyleName = (preset.lines.find((l) => l.role === 'main')?.style || '').toLowerCase();
  const rescaledStyles = preset.styleLines.map((rawLn) => {
    const parts = rawLn.replace(/^style:\s*/i, '').split(',');
    if (parts.length < 23) return rawLn;
    const styleName = parts[0].trim().toLowerCase();
    // Rescale fontsize to target resolution when PlayResY differs
    if (Math.abs(sy - 1) > 0.001) {
      const fs = Number(parts[2]);
      if (Number.isFinite(fs) && fs > 0) parts[2] = String(Math.max(8, Math.round(fs * sy)));
    }
    let stLine = `Style: ${parts.join(',')}`;
    if (!keepVerbatim) {
      const isMain = mainStyleName && styleName === mainStyleName;
      if (isMain) {
        stLine = replaceStyleFontAndSize(
          stLine,
          opts.fontOverride,
          opts.mainSizeOverride,
          opts.colorOverride,
          opts.spacingOverride,
        );
      } else if (opts.fontOverride && opts.fontOverride.trim() && preset.lines.length > 1) {
        stLine = replaceStyleFontAndSize(stLine, opts.fontOverride, undefined, opts.colorOverride, undefined);
      }
    }
    return stLine;
  });

  const eventLines: string[] = [];
  for (const ln of preset.lines) {
    let text = ln.text;
    if (ln.role === 'top' && opts.topLineText !== undefined) {
      text = opts.topLineText.trim();
    } else if (ln.role === 'main' && opts.mainLineText !== undefined) {
      text = opts.mainLineText.trim();
    }
    if (!text) continue;
    const safeText = text.replace(/\r\n/g, '\\N').replace(/\n/g, '\\N');
    const px = Math.round(anchorX + ln.dx * sx);
    const py = Math.round(anchorY + ln.dy * sy);
    const tags = `{${ln.extraTags ? ln.extraTags : ''}\\pos(${px},${py})}`;
    eventLines.push(`${evKind}: ${ln.layer || 5},0:00:00.00,${endStr},${ln.style},,0,0,0,,${tags}${safeText}`);
  }

  return [
    '[Script Info]',
    '; Standalone Channel Handle generated by ASS EQ Studio',
    'ScriptType: v4.00+',
    `PlayResX: ${tw}`,
    `PlayResY: ${th}`,
    `LayoutResX: ${tw}`,
    `LayoutResY: ${th}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...rescaledStyles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...eventLines,
    '',
  ].join('\n');
}

export function loadChannelPresetsFromStorage(): ChannelAssPreset[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CHANNEL_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is ChannelAssPreset =>
        Boolean(p && typeof p === 'object' && typeof p.id === 'string' && Array.isArray(p.lines) && Array.isArray(p.styleLines)),
    );
  } catch {
    return [];
  }
}

export function saveChannelPresetsToStorage(presets: ChannelAssPreset[]): void {
  if (typeof window === 'undefined') return;
  try {
    const customOnly = presets.filter((p) => !p.isBuiltIn);
    window.localStorage.setItem(CHANNEL_PRESETS_STORAGE_KEY, JSON.stringify(customOnly));
  } catch {
    // ignore storage quota errors
  }
}
