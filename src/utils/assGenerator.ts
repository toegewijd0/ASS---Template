import type { EqualizerConfig, GeneratedAssResult, SpectrumFrame } from '../types/equalizer';

/**
 * Formats seconds into Aegisub timestamp format: H:MM:SS.cc (centiseconds).
 */
export function formatAssTime(seconds: number): string {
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

/**
 * Converts HTML hex color (#RRGGBB) to Aegisub BGR format (&HBBGGRR&).
 */
export function hexToAssColor(hex: string): string {
  const cleaned = hex.trim().replace(/^#/, '');
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned.padEnd(6, '0').slice(0, 6);
  const r = full.slice(0, 2).toUpperCase();
  const g = full.slice(2, 4).toUpperCase();
  const b = full.slice(4, 6).toUpperCase();
  return `&H${b}${g}${r}&`;
}

/**
 * Converts HTML hex color (#RRGGBB) and opacity (0..100) to ASS Style color (&HAABBGGRR).
 * In ASS, alpha 00 = fully opaque and FF = fully transparent.
 */
export function hexToAssStyleColor(hex: string, opacityPercent = 100): string {
  const alpha = opacityToAssAlphaByte(opacityPercent);
  const cleaned = hex.trim().replace(/^#/, '');
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned.padEnd(6, '0').slice(0, 6);
  const r = full.slice(0, 2).toUpperCase();
  const g = full.slice(2, 4).toUpperCase();
  const b = full.slice(4, 6).toUpperCase();
  return `&H${alpha}${b}${g}${r}`;
}

export function opacityToAssAlphaByte(opacityPercent: number): string {
  const clamped = Math.max(0, Math.min(100, opacityPercent));
  const alphaInt = Math.round(((100 - clamped) / 100) * 255);
  return alphaInt.toString(16).toUpperCase().padStart(2, '0');
}

function q(val: number, step: number): number {
  const s = Math.max(1, step);
  return Math.round(val / s) * s;
}

/**
 * Appends a single rectangle (or smooth rounded capsule) subpath in ASS \p1 syntax.
 */
function rectSubpath(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.max(0, Math.min(radius, Math.floor(Math.min(w, h) / 2)));
  const x2 = x + w;
  const y2 = y + h;
  if (r <= 1) {
    return `m ${x} ${y} l ${x2} ${y} ${x2} ${y2} ${x} ${y2}`;
  }
  const k = Math.max(1, Math.round(r * 0.45));
  return [
    `m ${x + r} ${y}`,
    `l ${x2 - r} ${y}`,
    `b ${x2 - k} ${y} ${x2} ${y + k} ${x2} ${y + r}`,
    `l ${x2} ${y2 - r}`,
    `b ${x2} ${y2 - k} ${x2 - k} ${y2} ${x2 - r} ${y2}`,
    `l ${x + r} ${y2}`,
    `b ${x + k} ${y2} ${x} ${y2 - k} ${x} ${y2 - r}`,
    `l ${x} ${y + r}`,
    `b ${x} ${y + k} ${x + k} ${y} ${x + r} ${y}`,
  ].join(' ');
}

/**
 * Tapered glowing horizon needle line (sharp needles at both ends, sleek center thickness).
 */
function taperedHorizonSubpath(
  centerX: number,
  halfSpan: number,
  centerY: number,
  halfThick: number,
  step: number,
): string {
  const xL = q(centerX - halfSpan, step);
  const xR = q(centerX + halfSpan, step);
  const xMidL = q(centerX - halfSpan * 0.42, step);
  const xMidR = q(centerX + halfSpan * 0.42, step);
  const yT = q(centerY - halfThick, step);
  const yB = q(centerY + halfThick, step);
  const yC = q(centerY, step);
  return [
    `m ${xL} ${yC}`,
    `b ${xMidL} ${yT} ${xMidR} ${yT} ${xR} ${yC}`,
    `b ${xMidR} ${yB} ${xMidL} ${yB} ${xL} ${yC}`,
  ].join(' ');
}

/**
 * Builds the ASS \p1 vector path for one complete frame, positioned directly in
 * absolute positive canvas coordinates around (config.posX, config.posY).
 * Anchored with \an7\pos(0,0) so Aegisub, libass, VSFilter, VLC, and MPV never
 * shift or jump bounding boxes frame-to-frame!
 */
export function buildFrameDrawings(
  frame: SpectrumFrame,
  config: EqualizerConfig,
): { primary: string; secondary: string } {
  const { values, peaks } = frame;
  const n = values.length;
  const step = Math.max(1, config.quantizeStep);
  const bw = Math.max(2, q(config.barWidth, step));
  const gap = Math.max(0, q(config.barGap, step));
  const maxH = Math.max(10, config.maxHeight);
  const minH = Math.max(2, config.minHeight);
  const totalW = n * bw + Math.max(0, n - 1) * gap;
  const ox = Math.round(config.posX);
  const oy = Math.round(config.posY);
  const leftStart = -totalW / 2;

  const primaryParts: string[] = [];
  const secondaryParts: string[] = [];

  if (config.style === 'horizon') {
    const scaleHint = Math.max(0.45, Math.min(1.6, bw / 8));
    const baseY = q(-6 * scaleHint, step);
    const pillRadius = Math.max(config.cornerRadius, Math.floor(bw / 2));
    for (let i = 0; i < n; i++) {
      const h = Math.max(bw, q(minH + values[i] * (maxH - minH), step));
      const x = q(ox + leftStart + i * (bw + gap), step);
      const y = q(oy + baseY - h, step);
      primaryParts.push(rectSubpath(x, y, bw, h, pillRadius));
    }
    if (config.showHorizonLine) {
      secondaryParts.push(
        taperedHorizonSubpath(
          ox,
          totalW * 0.56,
          q(oy + 14 * scaleHint, step),
          Math.max(1.5, 3.5 * scaleHint),
          step,
        ),
      );
    }
  } else if (config.style === 'bars' || config.style === 'peaks') {
    const baseY = maxH / 2;
    for (let i = 0; i < n; i++) {
      const h = Math.max(minH, q(minH + values[i] * (maxH - minH), step));
      const x = q(ox + leftStart + i * (bw + gap), step);
      const y = q(oy + baseY - h, step);
      primaryParts.push(rectSubpath(x, y, bw, h, config.cornerRadius));

      if (config.style === 'peaks' && config.useSecondaryColor) {
        const capH = Math.max(3, Math.min(8, Math.round(bw * 0.32)));
        const peakY = q(oy + baseY - Math.max(minH, peaks[i] * maxH) - capH - 4, step);
        secondaryParts.push(rectSubpath(x, peakY, bw, capH, Math.min(2, config.cornerRadius)));
      }
    }
    if (config.showHorizonLine) {
      secondaryParts.push(taperedHorizonSubpath(ox, totalW * 0.54, oy + baseY + 12, 2.5, step));
    }
  } else if (config.style === 'mirror') {
    for (let i = 0; i < n; i++) {
      const h = Math.max(minH, q(minH + values[i] * (maxH - minH), step));
      const halfH = Math.max(2, Math.round(h / 2));
      const x = q(ox + leftStart + i * (bw + gap), step);
      const y = q(oy - halfH, step);
      primaryParts.push(rectSubpath(x, y, bw, halfH * 2, config.cornerRadius));

      if (config.useSecondaryColor) {
        const capH = Math.max(2, Math.min(6, Math.round(bw * 0.25)));
        const peakHalf = Math.max(halfH, q(peaks[i] * (maxH / 2), step));
        secondaryParts.push(rectSubpath(x, oy - peakHalf - capH - 3, bw, capH, 1));
        secondaryParts.push(rectSubpath(x, oy + peakHalf + 3, bw, capH, 1));
      }
    }
    if (config.showHorizonLine) {
      secondaryParts.push(taperedHorizonSubpath(ox, totalW * 0.54, oy, 2, step));
    }
  } else if (config.style === 'diamonds') {
    for (let i = 0; i < n; i++) {
      const cx = q(ox + leftStart + i * (bw + gap) + bw / 2, step);
      const halfH = Math.max(Math.round(minH / 2), q((minH + values[i] * (maxH - minH)) / 2, step));
      const halfW = Math.max(3, q(bw * 0.65, step));
      primaryParts.push(`m ${cx} ${oy - halfH} l ${cx + halfW} ${oy} ${cx} ${oy + halfH} ${cx - halfW} ${oy}`);
      if (config.useSecondaryColor) {
        const dotR = 3;
        const py = q(peaks[i] * (maxH / 2) + 10, step);
        secondaryParts.push(`m ${cx} ${oy - py - dotR} l ${cx + dotR} ${oy - py} ${cx} ${oy - py + dotR} ${cx - dotR} ${oy - py}`);
        secondaryParts.push(`m ${cx} ${oy + py - dotR} l ${cx + dotR} ${oy + py} ${cx} ${oy + py + dotR} ${cx - dotR} ${oy + py}`);
      }
    }
    if (config.showHorizonLine) {
      secondaryParts.push(taperedHorizonSubpath(ox, totalW * 0.55, oy, 2, step));
    }
  } else if (config.style === 'waveform') {
    const baseY = oy + maxH / 2;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) {
      const x = q(ox + leftStart + (n <= 1 ? 0 : (i / (n - 1)) * totalW), step);
      const h = Math.max(minH, q(minH + values[i] * (maxH - minH), step));
      pts.push([x, q(baseY - h, step)]);
    }
    if (pts.length >= 2) {
      const firstX = pts[0][0];
      const lastX = pts[pts.length - 1][0];
      const path = [
        `m ${firstX} ${q(baseY, step)}`,
        ...pts.map(([x, y]) => `l ${x} ${y}`),
        `l ${lastX} ${q(baseY, step)}`,
      ].join(' ');
      primaryParts.push(path);

      if (config.useSecondaryColor) {
        const stroke = 3;
        const ribbon = [
          `m ${pts[0][0]} ${pts[0][1] - stroke}`,
          ...pts.map(([x, y]) => `l ${x} ${y - stroke}`),
          ...pts
            .slice()
            .reverse()
            .map(([x, y]) => `l ${x} ${y + stroke}`),
        ].join(' ');
        secondaryParts.push(ribbon);
      }
    }
  } else if (config.style === 'arc') {
    const innerR = Math.max(120, config.radialInnerRadius);
    const halfW = Math.max(1.5, bw * 0.45);
    const span = Math.PI * 0.68;
    const startAngle = -Math.PI / 2 - span / 2;
    for (let i = 0; i < n; i++) {
      const angle = startAngle + (n <= 1 ? 0 : (i / (n - 1)) * span);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const px = -sin * halfW;
      const py = cos * halfW;
      const len = Math.max(minH, minH + values[i] * maxH * 0.78);
      const outerR = innerR + len;
      const shiftY = innerR * 0.72;

      const x1 = q(ox + cos * innerR + px, step);
      const y1 = q(oy + sin * innerR + py + shiftY, step);
      const x2 = q(ox + cos * innerR - px, step);
      const y2 = q(oy + sin * innerR - py + shiftY, step);
      const x3 = q(ox + cos * outerR - px, step);
      const y3 = q(oy + sin * outerR - py + shiftY, step);
      const x4 = q(ox + cos * outerR + px, step);
      const y4 = q(oy + sin * outerR + py + shiftY, step);
      primaryParts.push(`m ${x1} ${y1} l ${x4} ${y4} ${x3} ${y3} ${x2} ${y2}`);

      if (config.useSecondaryColor) {
        const peakR = Math.max(outerR + 5, innerR + peaks[i] * maxH * 0.78 + 5);
        const capLen = 4;
        const cx1 = q(ox + cos * peakR + px, step);
        const cy1 = q(oy + sin * peakR + py + shiftY, step);
        const cx2 = q(ox + cos * peakR - px, step);
        const cy2 = q(oy + sin * peakR - py + shiftY, step);
        const cx3 = q(ox + cos * (peakR + capLen) - px, step);
        const cy3 = q(oy + sin * (peakR + capLen) - py + shiftY, step);
        const cx4 = q(ox + cos * (peakR + capLen) + px, step);
        const cy4 = q(oy + sin * (peakR + capLen) + py + shiftY, step);
        secondaryParts.push(`m ${cx1} ${cy1} l ${cx4} ${cy4} ${cx3} ${cy3} ${cx2} ${cy2}`);
      }
    }
  } else if (config.style === 'radial') {
    const innerR = Math.max(30, config.radialInnerRadius);
    const halfW = Math.max(1.5, bw * 0.42);
    for (let i = 0; i < n; i++) {
      const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const px = -sin * halfW;
      const py = cos * halfW;
      const len = Math.max(minH, minH + values[i] * maxH * 0.65);
      const outerR = innerR + len;

      const x1 = q(ox + cos * innerR + px, step);
      const y1 = q(oy + sin * innerR + py, step);
      const x2 = q(ox + cos * innerR - px, step);
      const y2 = q(oy + sin * innerR - py, step);
      const x3 = q(ox + cos * outerR - px, step);
      const y3 = q(oy + sin * outerR - py, step);
      const x4 = q(ox + cos * outerR + px, step);
      const y4 = q(oy + sin * outerR + py, step);

      primaryParts.push(`m ${x1} ${y1} l ${x4} ${y4} ${x3} ${y3} ${x2} ${y2}`);

      if (config.useSecondaryColor) {
        const peakR = Math.max(outerR + 4, innerR + peaks[i] * maxH * 0.65 + 4);
        const capLen = 5;
        const cx1 = q(ox + cos * peakR + px, step);
        const cy1 = q(oy + sin * peakR + py, step);
        const cx2 = q(ox + cos * peakR - px, step);
        const cy2 = q(oy + sin * peakR - py, step);
        const cx3 = q(ox + cos * (peakR + capLen) - px, step);
        const cy3 = q(oy + sin * (peakR + capLen) - py, step);
        const cx4 = q(ox + cos * (peakR + capLen) + px, step);
        const cy4 = q(oy + sin * (peakR + capLen) + py, step);
        secondaryParts.push(`m ${cx1} ${cy1} l ${cx4} ${cy4} ${cx3} ${cy3} ${cx2} ${cy2}`);
      }
    }
  } else if (config.style === 'simple-lines') {
    const lineW = Math.max(2, Math.min(6, bw));
    const stepX = n <= 1 ? 0 : totalW / Math.max(1, n - 1);
    for (let i = 0; i < n; i++) {
      const halfH = Math.max(2, q((minH + values[i] * (maxH - minH)) / 2, step));
      const x = q(ox + leftStart + i * stepX - lineW / 2, step);
      primaryParts.push(rectSubpath(x, q(oy - halfH, step), lineW, halfH * 2, 0));
    }
    if (config.showHorizonLine) {
      secondaryParts.push(rectSubpath(q(ox + leftStart, step), q(oy - 1, step), q(totalW, step), 2, 0));
    }
  } else if (config.style === 'segmented-led') {
    const baseY = oy + maxH / 2;
    const segH = Math.max(5, Math.min(12, q(maxH / 16, step)));
    const segGap = Math.max(3, q(segH * 0.45, step));
    const stride = segH + segGap;
    const hotStart = Math.max(1, Math.floor((maxH / stride) * 0.72));
    for (let i = 0; i < n; i++) {
      const h = Math.max(minH, minH + values[i] * (maxH - minH));
      const count = Math.max(1, Math.floor(h / stride));
      const x = q(ox + leftStart + i * (bw + gap), step);
      for (let s = 0; s < count; s++) {
        const y = q(baseY - (s + 1) * stride + segGap, step);
        const target = s >= hotStart && config.useSecondaryColor ? secondaryParts : primaryParts;
        target.push(rectSubpath(x, y, bw, segH, Math.min(2, config.cornerRadius)));
      }
      if (config.useSecondaryColor) {
        const peakSeg = Math.max(count, Math.floor((peaks[i] * maxH) / stride));
        const peakY = q(baseY - (peakSeg + 1) * stride + segGap, step);
        secondaryParts.push(rectSubpath(x, peakY, bw, Math.max(3, Math.round(segH * 0.65)), 1));
      }
    }
    if (config.showHorizonLine) {
      primaryParts.push(taperedHorizonSubpath(ox, totalW * 0.54, baseY + 10, 2, step));
    }
  } else if (config.style === 'dual-wave') {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) {
      const x = q(ox + leftStart + (n <= 1 ? 0 : (i / (n - 1)) * totalW), step);
      const halfH = Math.max(Math.round(minH / 2), q((minH + values[i] * (maxH - minH)) / 2, step));
      pts.push([x, halfH]);
    }
    if (pts.length >= 2) {
      const upper = pts.map(([x, hh]) => `l ${x} ${q(oy - hh, step)}`);
      const lower = pts.slice().reverse().map(([x, hh]) => `l ${x} ${q(oy + hh, step)}`);
      primaryParts.push([`m ${pts[0][0]} ${q(oy - pts[0][1], step)}`, ...upper.slice(1), ...lower].join(' '));
      if (config.useSecondaryColor) {
        const stroke = 2;
        const topRibbon = [
          `m ${pts[0][0]} ${q(oy - pts[0][1] - stroke, step)}`,
          ...pts.slice(1).map(([x, hh]) => `l ${x} ${q(oy - hh - stroke, step)}`),
          ...pts.slice().reverse().map(([x, hh]) => `l ${x} ${q(oy - hh + stroke, step)}`),
        ].join(' ');
        const botRibbon = [
          `m ${pts[0][0]} ${q(oy + pts[0][1] - stroke, step)}`,
          ...pts.slice(1).map(([x, hh]) => `l ${x} ${q(oy + hh - stroke, step)}`),
          ...pts.slice().reverse().map(([x, hh]) => `l ${x} ${q(oy + hh + stroke, step)}`),
        ].join(' ');
        secondaryParts.push(topRibbon, botRibbon);
      }
    }
    if (config.showHorizonLine) {
      secondaryParts.push(taperedHorizonSubpath(ox, totalW * 0.54, oy, 2, step));
    }
  } else if (config.style === 'dot-matrix') {
    const baseY = oy + maxH / 2;
    const dotSize = Math.max(4, Math.min(12, bw));
    const dotGap = Math.max(4, Math.round(dotSize * 0.72));
    const stride = dotSize + dotGap;
    const halfD = Math.max(2, Math.round(dotSize / 2));
    for (let i = 0; i < n; i++) {
      const h = Math.max(minH, minH + values[i] * (maxH - minH));
      const count = Math.max(1, Math.floor(h / stride));
      const cx = q(ox + leftStart + i * (bw + gap) + bw / 2, step);
      for (let s = 0; s < count; s++) {
        const cy = q(baseY - s * stride - halfD, step);
        const target = s === count - 1 && config.useSecondaryColor ? secondaryParts : primaryParts;
        target.push(rectSubpath(cx - halfD, cy - halfD, halfD * 2, halfD * 2, halfD));
      }
      if (config.useSecondaryColor) {
        const peakCount = Math.max(count, Math.floor((peaks[i] * maxH) / stride));
        const pCy = q(baseY - peakCount * stride - halfD, step);
        const pR = Math.max(2, Math.round(dotSize * 0.42));
        secondaryParts.push(rectSubpath(cx - pR, pCy - pR, pR * 2, pR * 2, pR));
      }
    }
  } else if (config.style === 'pulse-ring') {
    const avg = values.reduce((acc, v) => acc + v, 0) / Math.max(1, n);
    const baseR = Math.max(36, config.radialInnerRadius);
    const ringR = baseR + avg * maxH * 0.22;
    const ringThick = Math.max(2, Math.min(8, Math.round(bw * 0.55)));
    const ringSegs = 40;
    for (let s = 0; s < ringSegs; s++) {
      const a1 = (s / ringSegs) * Math.PI * 2;
      const a2 = ((s + 1) / ringSegs) * Math.PI * 2;
      const rIn = ringR - ringThick / 2;
      const rOut = ringR + ringThick / 2;
      primaryParts.push(
        `m ${q(ox + Math.cos(a1) * rIn, step)} ${q(oy + Math.sin(a1) * rIn, step)} l ${q(ox + Math.cos(a1) * rOut, step)} ${q(oy + Math.sin(a1) * rOut, step)} ${q(ox + Math.cos(a2) * rOut, step)} ${q(oy + Math.sin(a2) * rOut, step)} ${q(ox + Math.cos(a2) * rIn, step)} ${q(oy + Math.sin(a2) * rIn, step)}`,
      );
    }
    const halfW = Math.max(1.2, bw * 0.34);
    for (let i = 0; i < n; i++) {
      const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const px = -sin * halfW;
      const py = cos * halfW;
      const inner = ringR + 5;
      const outer = inner + Math.max(4, values[i] * maxH * 0.52);
      const target = config.useSecondaryColor && i % 2 === 1 ? secondaryParts : primaryParts;
      target.push(
        `m ${q(ox + cos * inner + px, step)} ${q(oy + sin * inner + py, step)} l ${q(ox + cos * outer + px, step)} ${q(oy + sin * outer + py, step)} ${q(ox + cos * outer - px, step)} ${q(oy + sin * outer - py, step)} ${q(ox + cos * inner - px, step)} ${q(oy + sin * inner - py, step)}`,
      );
      if (i % 2 === 0) {
        const inward = Math.max(10, ringR - 6 - values[i] * maxH * 0.18);
        const rEdge = ringR - 4;
        const ipx = px * 0.7;
        const ipy = py * 0.7;
        target.push(
          `m ${q(ox + cos * inward + ipx, step)} ${q(oy + sin * inward + ipy, step)} l ${q(ox + cos * rEdge + ipx, step)} ${q(oy + sin * rEdge + ipy, step)} ${q(ox + cos * rEdge - ipx, step)} ${q(oy + sin * rEdge - ipy, step)} ${q(ox + cos * inward - ipx, step)} ${q(oy + sin * inward - ipy, step)}`,
        );
      }
    }
  }

  return {
    primary: primaryParts.join(' '),
    secondary: secondaryParts.join(' '),
  };
}

/**
 * Generates individual per-bar ASS drawings so each band sits on its own Dialogue line.
 */
function buildPerBarDrawings(
  frame: SpectrumFrame,
  config: EqualizerConfig,
): Array<{ effect: string; path: string; colorHex: string; layerOffset: number }> {
  const { values } = frame;
  const n = values.length;
  const step = Math.max(1, config.quantizeStep);
  const bw = Math.max(2, q(config.barWidth, step));
  const gap = Math.max(0, q(config.barGap, step));
  const maxH = Math.max(10, config.maxHeight);
  const minH = Math.max(2, config.minHeight);
  const totalW = n * bw + Math.max(0, n - 1) * gap;
  const ox = Math.round(config.posX);
  const oy = Math.round(config.posY);
  const leftStart = -totalW / 2;
  const items: Array<{ effect: string; path: string; colorHex: string; layerOffset: number }> = [];

  for (let i = 0; i < n; i++) {
    const colorHex =
      config.useSecondaryColor && i % 2 === 1 ? config.secondaryColor : config.primaryColor;
    if (config.style === 'radial') {
      const innerR = Math.max(30, config.radialInnerRadius);
      const halfW = Math.max(1.5, bw * 0.42);
      const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const px = -sin * halfW;
      const py = cos * halfW;
      const outerR = innerR + Math.max(minH, minH + values[i] * maxH * 0.65);
      const p = `m ${q(ox + cos * innerR + px, step)} ${q(oy + sin * innerR + py, step)} l ${q(ox + cos * outerR + px, step)} ${q(oy + sin * outerR + py, step)} ${q(ox + cos * outerR - px, step)} ${q(oy + sin * outerR - py, step)} ${q(ox + cos * innerR - px, step)} ${q(oy + sin * innerR - py, step)}`;
      items.push({ effect: `eq-b${i + 1}`, path: p, colorHex, layerOffset: 0 });
    } else if (config.style === 'mirror' || config.style === 'diamonds') {
      const h = Math.max(minH, q(minH + values[i] * (maxH - minH), step));
      const halfH = Math.max(2, Math.round(h / 2));
      const x = q(ox + leftStart + i * (bw + gap), step);
      items.push({
        effect: `eq-b${i + 1}`,
        path: rectSubpath(x, oy - halfH, bw, halfH * 2, config.cornerRadius),
        colorHex,
        layerOffset: 0,
      });
    } else if (config.style === 'horizon') {
      const scaleHint = Math.max(0.45, Math.min(1.6, bw / 8));
      const h = Math.max(bw, q(minH + values[i] * (maxH - minH), step));
      const x = q(ox + leftStart + i * (bw + gap), step);
      const pillRadius = Math.max(config.cornerRadius, Math.floor(bw / 2));
      items.push({
        effect: `eq-b${i + 1}`,
        path: rectSubpath(x, q(oy - 6 * scaleHint - h, step), bw, h, pillRadius),
        colorHex,
        layerOffset: 0,
      });
    } else {
      const baseY = oy + maxH / 2;
      const h = Math.max(minH, q(minH + values[i] * (maxH - minH), step));
      const x = q(ox + leftStart + i * (bw + gap), step);
      items.push({
        effect: `eq-b${i + 1}`,
        path: rectSubpath(x, q(baseY - h, step), bw, h, config.cornerRadius),
        colorHex,
        layerOffset: 0,
      });
    }
  }
  return items;
}

/**
 * Optional extras appended to a generated .ass document.
 */
export interface AssDocumentExtras {
  /**
   * Writes the "Channel handle below EQ" watermark as its own dedicated Style + Dialogue line
   * inside the EQ .ass (instead of baking it into the overlay PNG), e.g.:
   *   Style: Channel,Terminal Greek 737 (437G),67,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1
   *   Dialogue: 0,0:00:00.00,0:01:30.00,Channel,,0,0,0,,{\pos(540,1660)}Masaf Fars
   * The Dialogue end time is matched to the main video duration.
   */
  channelHandle?: {
    text: string;
    /** When false, writes the line as a Comment: instead of Dialogue: so it stays inside EQ.ass. */
    enabled?: boolean;
    /** Center X position in canvas pixels (default: canvas center). */
    x: number;
    /** Baseline Y position in canvas pixels (default: 1660, from template.handleY). */
    y: number;
    /** Total duration in seconds — used for the Dialogue end timestamp. */
    durationSec: number;
    /** Optional font override (default Terminal Greek 737 (437G)). */
    font?: string;
    /** Optional font size override (default 67). */
    size?: number;
    /** Optional bold override (default true -> -1). */
    bold?: boolean;
  };
}

/**
 * Generates a full Aegisub .ass script plus paste-ready Dialogue lines and Style line.
 */
export function generateAssDocument(
  frames: SpectrumFrame[],
  config: EqualizerConfig,
  sourceTitle = 'Audio Equalizer',
  extras?: AssDocumentExtras,
): GeneratedAssResult {
  const safeStyleName = config.styleName.replace(/[^a-zA-Z0-9_-]/g, '') || 'AudioEQ';
  const stylePrimary = hexToAssStyleColor(config.primaryColor, config.opacity);
  const styleBorder = hexToAssStyleColor(config.borderColor, config.opacity);
  const styleLine = `Style: ${safeStyleName},Arial,20,${stylePrimary},&H000000FF,${styleBorder},&H00000000,0,0,0,0,100,100,0,0,1,${config.borderWidth},0,7,0,0,0,1`;

  const alphaByte = opacityToAssAlphaByte(config.opacity);
  const primaryAss = hexToAssColor(config.primaryColor);
  const secondaryAss = hexToAssColor(config.secondaryColor);
  const borderAss = hexToAssColor(config.borderColor);
  const blurTag = config.blur > 0 ? `\\blur${Number(config.blur.toFixed(1))}` : '';
  const bordTag = `\\bord${config.borderWidth}`;
  const bordColorTag = config.borderWidth > 0 ? `\\3c${borderAss}` : '';
  const alphaTag = alphaByte !== '00' ? `\\1a&H${alphaByte}&` : '';

  const frameDur = 1 / Math.max(1, config.fps);
  const baseOffset = config.timeOffset;
  const startBase = frames.length > 0 ? frames[0].time : config.trimStart;
  const events: string[] = [];
  let mergedCount = 0;

  if (frames.length > 0) {
    if (config.exportMode === 'compact') {
      const compactEntries: Array<{
        start: number;
        end: number;
        primary: string;
        secondary: string;
      }> = [];

      for (let i = 0; i < frames.length; i++) {
        const frame = frames[i];
        const relStart = frame.time - startBase;
        const start = baseOffset + relStart;
        const end = start + frameDur;
        const { primary, secondary } = buildFrameDrawings(frame, config);

        const prev = compactEntries[compactEntries.length - 1];
        if (
          config.mergeIdentical &&
          prev &&
          prev.primary === primary &&
          prev.secondary === secondary
        ) {
          prev.end = end;
          mergedCount++;
        } else {
          compactEntries.push({ start, end, primary, secondary });
        }
      }

      for (const entry of compactEntries) {
        const s = formatAssTime(entry.start);
        const e = formatAssTime(entry.end);
        const baseTags = `\\an7\\pos(0,0)${bordTag}${bordColorTag}${blurTag}${alphaTag}\\shad0`;
        events.push(
          `Dialogue: ${config.layer},${s},${e},${safeStyleName},,0,0,0,eq-main,{${baseTags}\\1c${primaryAss}\\p1}${entry.primary}{\\p0}`,
        );
        if (entry.secondary) {
          const secBlur = config.style === 'horizon' ? `\\blur${Number(Math.max(1.2, config.blur * 1.6).toFixed(1))}` : blurTag;
          const secTags = `\\an7\\pos(0,0)${bordTag}${bordColorTag}${secBlur}${alphaTag}\\shad0`;
          events.push(
            `Dialogue: ${config.layer + 1},${s},${e},${safeStyleName},,0,0,0,eq-peak,{${secTags}\\1c${secondaryAss}\\p1}${entry.secondary}{\\p0}`,
          );
        }
      }
    } else {
      for (let i = 0; i < frames.length; i++) {
        const frame = frames[i];
        const start = baseOffset + (frame.time - startBase);
        const end = start + frameDur;
        const s = formatAssTime(start);
        const e = formatAssTime(end);
        const bars = buildPerBarDrawings(frame, config);
        for (const bar of bars) {
          const cAss = hexToAssColor(bar.colorHex);
          events.push(
            `Dialogue: ${config.layer + bar.layerOffset},${s},${e},${safeStyleName},,0,0,0,${bar.effect},{\\an7\\pos(0,0)${bordTag}${bordColorTag}${blurTag}${alphaTag}\\shad0\\1c${cAss}\\p1}${bar.path}{\\p0}`,
          );
        }
      }
    }
  }

  const rx = Math.round(config.playResX);
  const ry = Math.round(config.playResY);
  // Dedicated "Channel" style + Dialogue line for the channel-handle watermark
  // (defaults per spec: Terminal Greek 737 (437G) 67 bold, white, positioned via \pos).
  let channelStyleLine =
    'Style: Channel,Terminal Greek 737 (437G),67,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1';
  const handleLines: string[] = [];
  if (extras?.channelHandle && extras.channelHandle.text.trim()) {
    const ch = extras.channelHandle;
    const chFont =
      (ch.font || 'Terminal Greek 737 (437G)').replace(/,/g, ' ').trim() || 'Terminal Greek 737 (437G)';
    const chSize = Math.max(8, Math.round(ch.size ?? 67));
    const chBold = ch.bold === undefined ? -1 : ch.bold ? -1 : 0;
    if (ch.font || ch.size !== undefined || ch.bold !== undefined) {
      channelStyleLine = `Style: Channel,${chFont},${chSize},&H00FFFFFF,&H000000FF,&H00000000,&H00000000,${chBold},0,0,0,100,100,0,0,1,2,2,2,10,10,10,1`;
    }
    const chEnd = formatAssTime(Math.max(0, ch.durationSec || 0));
    const eventKind = ch.enabled === false ? 'Comment' : 'Dialogue';
    // Dedicated one-line channel handle event, positioned exactly on the canvas.
    // Disabled handle falls under Comment: so it stays inside EQ.ass and merged.ass.
    handleLines.push(
      `${eventKind}: 0,0:00:00.00,${chEnd},Channel,,0,0,0,,{\\pos(${Math.round(ch.x)},${Math.round(ch.y)})}${ch.text.trim()}`,
    );
  }
  const headerLines = [
    '[Script Info]',
    `; Generated by ASS EQ Studio`,
    `; Source: ${sourceTitle}`,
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
    styleLine,
    channelStyleLine,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const dialogueLines = events.join('\n');
  const allDialogue = [dialogueLines, ...handleLines].filter(Boolean).join('\n');
  const fullAss = `${headerLines.join('\n')}\n${allDialogue}\n`;
  const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  const byteSize = encoder ? encoder.encode(fullAss).length : fullAss.length;

  const firstStart = baseOffset;
  const lastEnd =
    frames.length > 0 ? baseOffset + (frames[frames.length - 1].time - startBase) + frameDur : baseOffset;

  return {
    fullAss,
    dialogueLines: allDialogue,
    styleLine,
    lineCount: events.length + handleLines.length,
    frameCount: frames.length,
    mergedCount,
    byteSize,
    startAssTime: formatAssTime(firstStart),
    endAssTime: formatAssTime(lastEnd),
    sampleDialogueLine: events[0] ?? '',
  };
}

export interface ChannelHandleAssOptions {
  enabled: boolean;
  text: string;
  fontName?: string;
  fontSize?: number;
  bold?: boolean;
  x?: number;
  y?: number;
  colorHex?: string;
  opacity?: number; // 0..1
  spacing?: number;
  outline?: number;
  shadow?: number;
  durationSec: number;
  startSec?: number;
}

/**
 * Emits the exact Channel style and Dialogue line to be placed inside EQ.ass.
 * Default matches:
 *   Style: Channel,Terminal Greek 737 (437G),67,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1
 *   Dialogue: 0,0:00:00.00,<DUR>,Channel,,0,0,0,,{\pos(540,1660)}Masaf Fars
 */
export function buildChannelHandleAssLines(
  opts: ChannelHandleAssOptions & { commentWhenDisabled?: boolean },
): {
  styleLine: string;
  dialogueLine: string;
} | null {
  const cleanText = (opts.text || '').trim();
  if (!cleanText) return null;
  if (!opts.enabled && !opts.commentWhenDisabled) return null;
  const font =
    (opts.fontName || 'Terminal Greek 737 (437G)').split(',')[0].trim().replace(/['"]/g, '') ||
    'Terminal Greek 737 (437G)';
  const size = Math.max(8, Math.round(opts.fontSize ?? 67));
  const boldFlag = opts.bold === false ? 0 : -1;
  const opacityPct = Math.max(0, Math.min(100, (opts.opacity ?? 1) * 100));
  const primaryCol = hexToAssStyleColor(opts.colorHex || '#FFFFFF', opacityPct);
  const spacing = Number((opts.spacing ?? 0).toFixed(1));
  const outline = Number((opts.outline ?? 2).toFixed(1));
  const shadow = Number((opts.shadow ?? 2).toFixed(1));
  const styleLine = `Style: Channel,${font},${size},${primaryCol},&H000000FF,&H00000000,&H00000000,${boldFlag},0,0,0,100,100,${spacing},0,1,${outline},${shadow},2,10,10,10,1`;

  const startStr = formatAssTime(Math.max(0, opts.startSec ?? 0));
  const endStr = formatAssTime(Math.max(0.5, opts.durationSec));
  const px = Math.round(opts.x ?? 540);
  const py = Math.round(opts.y ?? 1660);
  const safeText = cleanText.replace(/\r?\n/g, '\\N');
  const eventKind = opts.enabled ? 'Dialogue' : 'Comment';
  const dialogueLine = `${eventKind}: 0,${startStr},${endStr},Channel,,0,0,0,,{\\pos(${px},${py})}${safeText}`;
  return { styleLine, dialogueLine };
}

/**
 * Inserts the Channel style & Dialogue (or Comment when disabled) line into an existing ASS document
 * (replacing any previous Channel Dialogue/Comment line).
 */
export function injectChannelHandleIntoAss(assText: string, opts: ChannelHandleAssOptions): string {
  const built = buildChannelHandleAssLines({ ...opts, commentWhenDisabled: true });
  if (!built) return assText;

  const lines = assText.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let section: 'none' | 'styles' | 'events' | 'other' = 'none';
  let insertedStyle = false;
  let insertedDialogue = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    const low = trimmed.toLowerCase();

    if (low === '[v4+ styles]' || low === '[v4 styles]') {
      section = 'styles';
      out.push(raw);
      continue;
    }
    if (low === '[events]') {
      if (!insertedStyle) {
        out.push(built.styleLine);
        out.push('');
        insertedStyle = true;
      }
      section = 'events';
      out.push(raw);
      continue;
    }
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      section = 'other';
      out.push(raw);
      continue;
    }

    if (section === 'styles' && /^style:\s*channel\s*,/i.test(trimmed)) {
      if (!insertedStyle) {
        out.push(built.styleLine);
        insertedStyle = true;
      }
      continue;
    }
    if (section === 'events' && /^(?:dialogue|comment):\s*\d+,[^,]*,[^,]*,channel\s*,/i.test(trimmed)) {
      if (!insertedDialogue) {
        out.push(built.dialogueLine);
        insertedDialogue = true;
      }
      continue;
    }

    out.push(raw);

    if (section === 'styles' && low.startsWith('format:') && !insertedStyle) {
      // Wait to see if a Style: Channel already exists; otherwise append at end of styles
    }
    if (section === 'events' && low.startsWith('format:') && !insertedDialogue) {
      out.push(built.dialogueLine);
      insertedDialogue = true;
    }
  }

  if (!insertedStyle) {
    const eventsIdx = out.findIndex((l) => l.trim().toLowerCase() === '[events]');
    if (eventsIdx >= 0) {
      out.splice(eventsIdx, 0, built.styleLine, '');
    } else {
      out.push('[V4+ Styles]', built.styleLine);
    }
  }
  if (!insertedDialogue) {
    out.push(built.dialogueLine);
  }
  return out.join('\n').replace(/\n*$/, '\n');
}

/**
 * Merges an EQ.ass document (including Channel line) and a subtitle.ass document into a single resolution-locked .ass file.
 */
export function mergeAssDocuments(
  eqAssText: string,
  subAssText: string,
  width: number,
  height: number,
): string {
  const extract = (text: string) => {
    const styles: string[] = [];
    const events: string[] = [];
    let sec: '' | 'styles' | 'events' | 'other' = '';
    for (const raw of (text || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const line = raw.trim();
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
        sec = 'other';
        continue;
      }
      if (sec === 'styles' && low.startsWith('style:')) styles.push(line);
      if (sec === 'events' && (low.startsWith('dialogue:') || low.startsWith('comment:'))) events.push(line);
    }
    return { styles, events };
  };

  const eq = extract(eqAssText);
  const sub = extract(subAssText);
  const seen = new Set<string>();
  const styles: string[] = [];
  for (const ln of [...eq.styles, ...sub.styles]) {
    const name = ln.includes(':') ? ln.split(':', 2)[1].split(',', 2)[0].trim().toLowerCase() : ln.toLowerCase();
    if (!seen.has(name)) {
      seen.add(name);
      styles.push(ln);
    }
  }

  const rx = Math.round(width);
  const ry = Math.round(height);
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
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  return `${[...header, ...eq.events, ...sub.events].join('\n')}\n`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const AEGISUB_LUA_HELPER = `-- ASS EQ Batch Helper (Aegisub Automation 4 Lua Script)
-- Save as "eq_batch_helper.lua" in Aegisub's automation/autoload folder.
-- Lets you quickly shift, recolor, or restyle pasted eq-main / eq-peak lines.

script_name = "EQ Batch Restyle & Shift"
script_description = "Shift timestamp or recolor pasted ASS EQ Studio lines"
script_author = "ASS EQ Studio"
script_version = "1.0"

function eq_batch_dialog(subs, sel)
  local config = {
    {class="label", x=0, y=0, label="Shift time (ms):"},
    {class="intedit", x=1, y=0, name="shift_ms", value=0},
    {class="label", x=0, y=1, label="Main color (&HBBGGRR&):"},
    {class="edit", x=1, y=1, name="main_color", value="&HFFFFFF&"},
    {class="label", x=0, y=2, label="Blur amount:"},
    {class="floatedit", x=1, y=2, name="blur", value=0.8, min=0, max=20},
    {class="checkbox", x=0, y=3, width=2, name="apply_color", label="Replace \\1c color on eq-main lines", value=true},
    {class="checkbox", x=0, y=4, width=2, name="apply_blur", label="Update \\blur value on all EQ lines", value=false}
  }
  local pressed, res = aegisub.dialog.display(config, {"Apply", "Cancel"})
  if pressed ~= "Apply" then return end

  local count = 0
  for i = 1, #subs do
    local line = subs[i]
    if line.class == "dialogue" and (line.effect == "eq-main" or line.effect == "eq-peak") then
      if res.shift_ms ~= 0 then
        line.start_time = math.max(0, line.start_time + res.shift_ms)
        line.end_time = math.max(0, line.end_time + res.shift_ms)
      end
      if res.apply_color and line.effect == "eq-main" then
        line.text = line.text:gsub("\\1c&H[0-9A-Fa-f]+&", "\\1c" .. res.main_color)
      end
      if res.apply_blur then
        if line.text:find("\\blur[0-9%.]+") then
          line.text = line.text:gsub("\\blur[0-9%.]+", "\\blur" .. tostring(res.blur))
        else
          line.text = line.text:gsub("^{", "{\\blur" .. tostring(res.blur))
        end
      end
      subs[i] = line
      count = count + 1
    end
  end
  aegisub.set_undo_point("EQ Batch Restyle")
  aegisub.log("Updated %d EQ lines.\\n", count)
end

aegisub.register_macro(script_name, script_description, eq_batch_dialog)
`;
