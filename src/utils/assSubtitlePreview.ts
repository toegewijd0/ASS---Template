/**
 * Lightweight Canvas 2D renderer for finalized `.ass` subtitle events on the live
 * Shorts Template preview canvas. Supports `\an1..9`, `\pos(x,y)`, `\fn`, `\fs`,
 * `\b`, `\i`, `\1c`/`\c`, `\1a`, `\3c`, `\3a`, `\bord`, `\shad`, `\p1` vector
 * drawings (m/l/b/c), `\clip(...)`, animated `\t(t1,t2,\clip(...))` wipes, and `\k` karaoke!
 */

import { type AssEventLine, type AssStyleDef, parseAssDocument } from './assKaraokeEngine';

export interface ParsedPreviewSubtitleDoc {
  playResX: number;
  playResY: number;
  styles: Map<string, AssStyleDef>;
  events: AssEventLine[];
}

export function parseAssForPreview(assText: string): ParsedPreviewSubtitleDoc | null {
  if (!assText || !assText.trim()) return null;
  const doc = parseAssDocument(assText);
  const styles = new Map<string, AssStyleDef>();
  for (const s of doc.styles) {
    styles.set(s.name.toLowerCase(), s);
  }
  const events = doc.events
    .filter((e) => e.kind === 'Dialogue')
    .sort((a, b) => a.layer - b.layer);
  if (events.length === 0) return null;
  return {
    playResX: doc.playResX || 1080,
    playResY: doc.playResY || 1920,
    styles,
    events,
  };
}

/** Converts ASS colour `&HAABBGGRR&` or `&HBBGGRR&` to RGB tuple + alpha (0=opaque, 1=transparent). */
function parseAssColor(raw: string | undefined): { r: number; g: number; b: number; alpha: number } {
  if (!raw) return { r: 255, g: 255, b: 255, alpha: 1 };
  const hex = raw.replace(/&H|&/gi, '').trim().replace(/^0x/i, '');
  if (hex.length === 8) {
    const aa = parseInt(hex.slice(0, 2), 16) || 0;
    const bb = parseInt(hex.slice(2, 4), 16) || 0;
    const gg = parseInt(hex.slice(4, 6), 16) || 0;
    const rr = parseInt(hex.slice(6, 8), 16) || 0;
    return { r: rr, g: gg, b: bb, alpha: Math.max(0, Math.min(1, 1 - aa / 255)) };
  }
  if (hex.length === 6) {
    const bb = parseInt(hex.slice(0, 2), 16) || 0;
    const gg = parseInt(hex.slice(2, 4), 16) || 0;
    const rr = parseInt(hex.slice(4, 6), 16) || 0;
    return { r: rr, g: gg, b: bb, alpha: 1 };
  }
  return { r: 255, g: 255, b: 255, alpha: 1 };
}

function parseAssAlphaByte(raw: string | undefined): number | null {
  if (!raw) return null;
  const hex = raw.replace(/&H|&/gi, '').trim();
  const aa = parseInt(hex, 16);
  if (!Number.isFinite(aa)) return null;
  return Math.max(0, Math.min(1, 1 - Math.max(0, Math.min(255, aa)) / 255));
}

function colorToRgba(c: { r: number; g: number; b: number; alpha: number }, overrideAlpha?: number | null): string {
  const a = overrideAlpha !== null && overrideAlpha !== undefined ? overrideAlpha : c.alpha;
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

interface RectClip {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  inverse: boolean;
}

function traceAssDrawingPath(ctx: CanvasRenderingContext2D, drawing: string, ox: number, oy: number) {
  const tokens = drawing.match(/[a-zA-Z]|-?\d+(?:\.\d+)?/g);
  if (!tokens) return;
  let cmd = '';
  let i = 0;
  ctx.beginPath();
  while (i < tokens.length) {
    const tok = tokens[i];
    if (/^[a-zA-Z]$/.test(tok)) {
      cmd = tok.toLowerCase();
      i++;
      continue;
    }
    if ((cmd === 'm' || cmd === 'n') && i + 1 < tokens.length) {
      ctx.moveTo(ox + Number(tokens[i]), oy + Number(tokens[i + 1]));
      i += 2;
    } else if (cmd === 'l' && i + 1 < tokens.length) {
      ctx.lineTo(ox + Number(tokens[i]), oy + Number(tokens[i + 1]));
      i += 2;
    } else if (cmd === 'b' && i + 5 < tokens.length) {
      ctx.bezierCurveTo(
        ox + Number(tokens[i]),
        oy + Number(tokens[i + 1]),
        ox + Number(tokens[i + 2]),
        oy + Number(tokens[i + 3]),
        ox + Number(tokens[i + 4]),
        oy + Number(tokens[i + 5]),
      );
      i += 6;
    } else if (cmd === 'c') {
      ctx.closePath();
    } else {
      i++;
    }
  }
}

function parseClipRect(tagStr: string): RectClip | null {
  const m = tagStr.match(/\\(i?clip)\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/i);
  if (!m) return null;
  return {
    inverse: m[1].toLowerCase() === 'iclip',
    x1: Number(m[2]),
    y1: Number(m[3]),
    x2: Number(m[4]),
    y2: Number(m[5]),
  };
}

function extractTBlocks(allTags: string): Array<{ t1: number; t2: number; body: string; start: number; end: number }> {
  const results: Array<{ t1: number; t2: number; body: string; start: number; end: number }> = [];
  let idx = 0;
  while (idx < allTags.length) {
    const start = allTags.indexOf('\\t(', idx);
    if (start === -1) break;
    let depth = 0;
    let end = -1;
    for (let i = start + 2; i < allTags.length; i++) {
      if (allTags[i] === '(') depth++;
      else if (allTags[i] === ')') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end === -1) break;
    const inside = allTags.slice(start + 3, end);
    const m = inside.match(/^\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*([\s\S]+)$/);
    if (m) {
      results.push({ t1: Number(m[1]), t2: Number(m[2]), body: m[3], start, end: end + 1 });
    }
    idx = end + 1;
  }
  return results;
}

function evaluateAnimatedClip(allTags: string, localMs: number): RectClip | null {
  const tBlocks = extractTBlocks(allTags);
  let stripped = '';
  let cursor = 0;
  for (const tb of tBlocks) {
    stripped += allTags.slice(cursor, tb.start);
    cursor = tb.end;
  }
  stripped += allTags.slice(cursor);

  let clip = parseClipRect(stripped);
  for (const tb of tBlocks) {
    const targetClip = parseClipRect(tb.body);
    if (!targetClip) continue;
    if (!clip) {
      clip = localMs >= tb.t2 ? targetClip : null;
      continue;
    }
    if (localMs <= tb.t1) continue;
    if (localMs >= tb.t2 || tb.t2 <= tb.t1) {
      clip = targetClip;
    } else {
      const k = (localMs - tb.t1) / (tb.t2 - tb.t1);
      clip = {
        inverse: targetClip.inverse,
        x1: clip.x1 + (targetClip.x1 - clip.x1) * k,
        y1: clip.y1 + (targetClip.y1 - clip.y1) * k,
        x2: clip.x2 + (targetClip.x2 - clip.x2) * k,
        y2: clip.y2 + (targetClip.y2 - clip.y2) * k,
      };
    }
  }
  return clip;
}

function extractTagVal(tags: string, regex: RegExp): string | undefined {
  const matches = Array.from(tags.matchAll(new RegExp(regex.source, 'gi')));
  return matches.length > 0 ? matches[matches.length - 1][1] : undefined;
}

/**
 * Draws all active finalized `.ass` subtitle events onto the preview canvas at `currentTimeSec`.
 */
export function drawAssSubtitlesAtTime(
  ctx: CanvasRenderingContext2D,
  doc: ParsedPreviewSubtitleDoc | null,
  currentTimeSec: number,
  targetW: number,
  targetH: number,
): void {
  if (!doc) return;
  const active = doc.events.filter(
    (e) => currentTimeSec >= e.startSec && currentTimeSec <= e.endSec,
  );
  if (active.length === 0) return;

  const scaleX = targetW / (doc.playResX || targetW);
  const scaleY = targetH / (doc.playResY || targetH);

  ctx.save();
  if (Math.abs(scaleX - 1) > 0.001 || Math.abs(scaleY - 1) > 0.001) {
    ctx.scale(scaleX, scaleY);
  }

  for (const ev of active) {
    const style = doc.styles.get(ev.style.toLowerCase()) || doc.styles.values().next().value;
    if (!style) continue;

    const localMs = Math.max(0, (currentTimeSec - ev.startSec) * 1000);

    // Split leading/inline override tags
    let tagBuf = '';
    const tagBlocks = ev.text.match(/\{[^}]*\}/g) || [];
    for (const tb of tagBlocks) tagBuf += tb.slice(1, -1);

    const visibleText = ev.text.replace(/\{[^}]*\}/g, '');
    const isDrawing = /\\p[1-9]\b/i.test(tagBuf);
    if (!visibleText && !isDrawing) continue;

    // Alignment (\an1..9)
    const anStr = extractTagVal(tagBuf, /\\an([1-9])/);
    const align = anStr ? Number(anStr) : style.alignment || 2;

    // Position (\pos(x,y)) or style margin fallback
    let x = doc.playResX / 2;
    let y = doc.playResY - style.marginV;
    const hAlign = (align - 1) % 3; // 0=left, 1=center, 2=right
    const vAlign = Math.floor((align - 1) / 3); // 0=bottom, 1=middle, 2=top
    if (hAlign === 0) x = style.marginL || 60;
    else if (hAlign === 2) x = doc.playResX - (style.marginR || 60);
    if (vAlign === 1) y = doc.playResY / 2;
    else if (vAlign === 2) y = style.marginV || 60;

    const posMatch = tagBuf.match(/\\pos\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/i);
    if (posMatch) {
      x = Number(posMatch[1]);
      y = Number(posMatch[2]);
    }

    // Colors & alphas
    const c1Tag = extractTagVal(tagBuf, /\\(?:1c|c)(&H[0-9A-Fa-f]+&?)/);
    const a1Tag = extractTagVal(tagBuf, /\\1a(&H[0-9A-Fa-f]+&?)/);
    const c3Tag = extractTagVal(tagBuf, /\\3c(&H[0-9A-Fa-f]+&?)/);
    const a3Tag = extractTagVal(tagBuf, /\\3a(&H[0-9A-Fa-f]+&?)/);

    const primaryCol = parseAssColor(c1Tag || style.primaryColour);
    const secondaryCol = parseAssColor(style.secondaryColour);
    const outlineCol = parseAssColor(c3Tag || style.outlineColour);
    const alpha1 = parseAssAlphaByte(a1Tag);
    const alpha3 = parseAssAlphaByte(a3Tag);

    // Animated / static clip
    const clip = evaluateAnimatedClip(tagBuf, localMs);

    ctx.save();
    if (clip && !clip.inverse) {
      ctx.beginPath();
      ctx.rect(clip.x1, clip.y1, Math.max(0, clip.x2 - clip.x1), Math.max(0, clip.y2 - clip.y1));
      ctx.clip();
    }

    if (isDrawing) {
      // Vector drawing (\p1) — e.g. ReelCap frosted glass pill bands!
      const pathText = visibleText.trim();
      traceAssDrawingPath(ctx, pathText, x, y);
      ctx.fillStyle = colorToRgba(primaryCol, alpha1);
      ctx.fill();
      ctx.restore();
      continue;
    }

    // Font properties
    const fnTag = extractTagVal(tagBuf, /\\fn([^\\]+)/);
    const fsTag = extractTagVal(tagBuf, /\\fs([0-9.]+)/);
    const bordTag = extractTagVal(tagBuf, /\\bord([0-9.]+)/);
    const shadTag = extractTagVal(tagBuf, /\\shad([0-9.]+)/);
    const boldTag = extractTagVal(tagBuf, /\\b([01])/);
    const italTag = extractTagVal(tagBuf, /\\i([01])/);

    const fontName = (fnTag || style.fontname || 'Arial').trim();
    const fontSize = Math.max(8, Number(fsTag) || style.fontsize || 48);
    const outlineW = bordTag !== undefined ? Number(bordTag) : style.outline || 0;
    const shadowW = shadTag !== undefined ? Number(shadTag) : style.shadow || 0;
    const isBold = boldTag !== undefined ? boldTag === '1' : style.bold !== 0;
    const isItalic = italTag !== undefined ? italTag === '1' : style.italic !== 0;

    ctx.font = `${isItalic ? 'italic ' : ''}${isBold ? 'bold ' : ''}${fontSize}px "${fontName}", Arial, sans-serif`;
    ctx.textAlign = hAlign === 0 ? 'left' : hAlign === 2 ? 'right' : 'center';
    ctx.textBaseline = vAlign === 2 ? 'top' : vAlign === 1 ? 'middle' : 'bottom';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    // Karaoke timing (`\k` start delay + duration): ReelCap emits `\k<start_cs>\k<dur_cs>`
    let fillStyleStr = colorToRgba(primaryCol, alpha1);
    const kAll = Array.from(tagBuf.matchAll(/\\k[fo]?(\d+)/gi)).map((m) => Number(m[1]) * 10);
    if (kAll.length >= 2) {
      const kStart = kAll[0];
      const kDur = Math.max(1, kAll[1]);
      if (localMs < kStart) {
        fillStyleStr = colorToRgba(secondaryCol, alpha1);
      } else if (localMs >= kStart && localMs <= kStart + kDur) {
        fillStyleStr = colorToRgba(primaryCol, alpha1);
      } else {
        fillStyleStr = colorToRgba(primaryCol, alpha1);
      }
    } else if (kAll.length === 1 && localMs < kAll[0]) {
      fillStyleStr = colorToRgba(secondaryCol, alpha1);
    }

    const lines = visibleText.split(/\\N|\\n/g);
    const lineH = fontSize * 1.18;
    let startY = y;
    if (vAlign === 1) startY = y - ((lines.length - 1) * lineH) / 2;
    else if (vAlign === 0) startY = y - (lines.length - 1) * lineH;

    for (let li = 0; li < lines.length; li++) {
      const lineTxt = lines[li];
      const ly = startY + li * lineH;
      if (shadowW > 0) {
        ctx.save();
        ctx.fillStyle = colorToRgba(parseAssColor(style.backColour));
        ctx.fillText(lineTxt, x + shadowW, ly + shadowW);
        ctx.restore();
      }
      if (outlineW > 0) {
        ctx.strokeStyle = colorToRgba(outlineCol, alpha3);
        ctx.lineWidth = outlineW * 2;
        ctx.strokeText(lineTxt, x, ly);
      }
      ctx.fillStyle = fillStyleStr;
      ctx.fillText(lineTxt, x, ly);
    }

    ctx.restore();
  }

  ctx.restore();
}
