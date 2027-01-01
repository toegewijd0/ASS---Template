import type { EqualizerConfig, SpectrumFrame } from '../types/equalizer';

export function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  if (rad <= 0.5) {
    ctx.rect(x, y, w, h);
  } else {
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
  }
  ctx.closePath();
}

export function drawRoundedRectFill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  if (rad <= 0.5) {
    ctx.fillRect(x, y, w, h);
    return;
  }
  drawRoundedRectPath(ctx, x, y, w, h, rad);
  ctx.fill();
}

export function drawTaperedHorizon(
  ctx: CanvasRenderingContext2D,
  halfSpan: number,
  centerY: number,
  halfThick: number,
  color: string,
  blur: number,
) {
  ctx.save();
  const grad = ctx.createLinearGradient(-halfSpan, centerY, halfSpan, centerY);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.14, color);
  grad.addColorStop(0.5, '#FFFFFF');
  grad.addColorStop(0.86, color);
  grad.addColorStop(1, 'rgba(255,255,255,0)');

  ctx.fillStyle = grad;
  ctx.shadowColor = color;
  ctx.shadowBlur = Math.max(8, blur * 10);
  ctx.beginPath();
  ctx.moveTo(-halfSpan, centerY);
  ctx.bezierCurveTo(
    -halfSpan * 0.42,
    centerY - halfThick,
    halfSpan * 0.42,
    centerY - halfThick,
    halfSpan,
    centerY,
  );
  ctx.bezierCurveTo(
    halfSpan * 0.42,
    centerY + halfThick,
    -halfSpan * 0.42,
    centerY + halfThick,
    -halfSpan,
    centerY,
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Draws the active equalizer centered around (0, 0) in the caller's transformed context.
 */
export function drawEqualizerAtOrigin(
  ctx: CanvasRenderingContext2D,
  config: EqualizerConfig,
  frame: SpectrumFrame | null,
) {
  const values = frame?.values ?? new Array<number>(config.bandCount).fill(0.14);
  const peaks = frame?.peaks ?? values;
  const n = values.length;
  const bw = Math.max(2, config.barWidth);
  const gap = Math.max(0, config.barGap);
  const maxH = Math.max(10, config.maxHeight);
  const minH = Math.max(2, config.minHeight);
  const totalW = n * bw + Math.max(0, n - 1) * gap;
  const leftStart = -totalW / 2;

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, config.opacity / 100));

  if (config.blur > 0) {
    ctx.shadowColor = config.primaryColor;
    ctx.shadowBlur = Math.min(28, config.blur * 7);
  }

  const drawOutline = config.borderWidth > 0;
  if (drawOutline) {
    ctx.strokeStyle = config.borderColor;
    ctx.lineWidth = config.borderWidth * 1.5;
  }

  if (config.style === 'horizon') {
    const baseY = -6;
    const pillRadius = Math.max(config.cornerRadius, bw / 2);
    ctx.fillStyle = config.primaryColor;
    for (let i = 0; i < n; i++) {
      const h = Math.max(bw, minH + values[i] * (maxH - minH));
      const x = leftStart + i * (bw + gap);
      const y = baseY - h;
      drawRoundedRectFill(ctx, x, y, bw, h, pillRadius);
      if (drawOutline) {
        drawRoundedRectPath(ctx, x, y, bw, h, pillRadius);
        ctx.stroke();
      }
    }
    if (config.showHorizonLine) {
      drawTaperedHorizon(
        ctx,
        totalW * 0.56,
        14,
        3.8,
        config.secondaryColor,
        Math.max(0.8, config.blur),
      );
    }
  } else if (config.style === 'bars' || config.style === 'peaks') {
    const baseY = maxH / 2;
    for (let i = 0; i < n; i++) {
      const h = Math.max(minH, minH + values[i] * (maxH - minH));
      const x = leftStart + i * (bw + gap);
      const y = baseY - h;
      ctx.fillStyle = config.primaryColor;
      drawRoundedRectFill(ctx, x, y, bw, h, config.cornerRadius);
      if (drawOutline) {
        drawRoundedRectPath(ctx, x, y, bw, h, config.cornerRadius);
        ctx.stroke();
      }
      if (config.style === 'peaks' && config.useSecondaryColor) {
        const capH = Math.max(3, Math.min(8, Math.round(bw * 0.32)));
        const peakY = baseY - Math.max(minH, peaks[i] * maxH) - capH - 4;
        ctx.fillStyle = config.secondaryColor;
        drawRoundedRectFill(ctx, x, peakY, bw, capH, Math.min(2, config.cornerRadius));
      }
    }
    if (config.showHorizonLine) {
      drawTaperedHorizon(ctx, totalW * 0.54, baseY + 12, 2.5, config.secondaryColor, config.blur);
    }
  } else if (config.style === 'mirror') {
    for (let i = 0; i < n; i++) {
      const h = Math.max(minH, minH + values[i] * (maxH - minH));
      const halfH = Math.max(2, h / 2);
      const x = leftStart + i * (bw + gap);
      ctx.fillStyle = config.primaryColor;
      drawRoundedRectFill(ctx, x, -halfH, bw, halfH * 2, config.cornerRadius);
      if (drawOutline) {
        drawRoundedRectPath(ctx, x, -halfH, bw, halfH * 2, config.cornerRadius);
        ctx.stroke();
      }
      if (config.useSecondaryColor) {
        const capH = Math.max(2, Math.min(6, Math.round(bw * 0.25)));
        const peakHalf = Math.max(halfH, peaks[i] * (maxH / 2));
        ctx.fillStyle = config.secondaryColor;
        drawRoundedRectFill(ctx, x, -peakHalf - capH - 3, bw, capH, 1);
        drawRoundedRectFill(ctx, x, peakHalf + 3, bw, capH, 1);
      }
    }
    if (config.showHorizonLine) {
      drawTaperedHorizon(ctx, totalW * 0.54, 0, 2.2, config.secondaryColor, config.blur);
    }
  } else if (config.style === 'diamonds') {
    for (let i = 0; i < n; i++) {
      const cx = leftStart + i * (bw + gap) + bw / 2;
      const halfH = Math.max(minH / 2, (minH + values[i] * (maxH - minH)) / 2);
      const halfW = Math.max(3, bw * 0.65);
      ctx.fillStyle = config.primaryColor;
      ctx.beginPath();
      ctx.moveTo(cx, -halfH);
      ctx.lineTo(cx + halfW, 0);
      ctx.lineTo(cx, halfH);
      ctx.lineTo(cx - halfW, 0);
      ctx.closePath();
      ctx.fill();
      if (drawOutline) ctx.stroke();

      if (config.useSecondaryColor) {
        const dotR = 3.2;
        const py = peaks[i] * (maxH / 2) + 10;
        ctx.fillStyle = config.secondaryColor;
        ctx.beginPath();
        ctx.moveTo(cx, -py - dotR);
        ctx.lineTo(cx + dotR, -py);
        ctx.lineTo(cx, -py + dotR);
        ctx.lineTo(cx - dotR, -py);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(cx, py - dotR);
        ctx.lineTo(cx + dotR, py);
        ctx.lineTo(cx, py + dotR);
        ctx.lineTo(cx - dotR, py);
        ctx.closePath();
        ctx.fill();
      }
    }
    if (config.showHorizonLine) {
      drawTaperedHorizon(ctx, totalW * 0.55, 0, 2.0, config.secondaryColor, config.blur);
    }
  } else if (config.style === 'waveform') {
    const baseY = maxH / 2;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) {
      const x = leftStart + (n <= 1 ? 0 : (i / (n - 1)) * totalW);
      const h = Math.max(minH, minH + values[i] * (maxH - minH));
      pts.push([x, baseY - h]);
    }
    if (pts.length >= 2) {
      ctx.fillStyle = config.primaryColor;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], baseY);
      for (const [x, y] of pts) ctx.lineTo(x, y);
      ctx.lineTo(pts[pts.length - 1][0], baseY);
      ctx.closePath();
      ctx.fill();
      if (drawOutline) ctx.stroke();
      if (config.useSecondaryColor) {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.strokeStyle = config.secondaryColor;
        ctx.lineWidth = 6;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
    }
  } else if (config.style === 'arc') {
    const innerR = Math.max(120, config.radialInnerRadius);
    const halfW = Math.max(1.5, bw * 0.45);
    const span = Math.PI * 0.68;
    const startAngle = -Math.PI / 2 - span / 2;
    const shiftY = innerR * 0.72;
    for (let i = 0; i < n; i++) {
      const angle = startAngle + (n <= 1 ? 0 : (i / (n - 1)) * span);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const px = -sin * halfW;
      const py = cos * halfW;
      const len = Math.max(minH, minH + values[i] * maxH * 0.78);
      const outerR = innerR + len;
      ctx.fillStyle = config.primaryColor;
      ctx.beginPath();
      ctx.moveTo(cos * innerR + px, sin * innerR + py + shiftY);
      ctx.lineTo(cos * outerR + px, sin * outerR + py + shiftY);
      ctx.lineTo(cos * outerR - px, sin * outerR - py + shiftY);
      ctx.lineTo(cos * innerR - px, sin * innerR - py + shiftY);
      ctx.closePath();
      ctx.fill();
      if (drawOutline) ctx.stroke();
      if (config.useSecondaryColor) {
        const peakR = Math.max(outerR + 5, innerR + peaks[i] * maxH * 0.78 + 5);
        const capLen = 4;
        ctx.fillStyle = config.secondaryColor;
        ctx.beginPath();
        ctx.moveTo(cos * peakR + px, sin * peakR + py + shiftY);
        ctx.lineTo(cos * (peakR + capLen) + px, sin * (peakR + capLen) + py + shiftY);
        ctx.lineTo(cos * (peakR + capLen) - px, sin * (peakR + capLen) - py + shiftY);
        ctx.lineTo(cos * peakR - px, sin * peakR - py + shiftY);
        ctx.closePath();
        ctx.fill();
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
      ctx.fillStyle = config.primaryColor;
      ctx.beginPath();
      ctx.moveTo(cos * innerR + px, sin * innerR + py);
      ctx.lineTo(cos * outerR + px, sin * outerR + py);
      ctx.lineTo(cos * outerR - px, sin * outerR - py);
      ctx.lineTo(cos * innerR - px, sin * innerR - py);
      ctx.closePath();
      ctx.fill();
      if (drawOutline) ctx.stroke();
      if (config.useSecondaryColor) {
        const peakR = Math.max(outerR + 4, innerR + peaks[i] * maxH * 0.65 + 4);
        const capLen = 5;
        ctx.fillStyle = config.secondaryColor;
        ctx.beginPath();
        ctx.moveTo(cos * peakR + px, sin * peakR + py);
        ctx.lineTo(cos * (peakR + capLen) + px, sin * (peakR + capLen) + py);
        ctx.lineTo(cos * (peakR + capLen) - px, sin * (peakR + capLen) - py);
        ctx.lineTo(cos * peakR - px, sin * peakR - py);
        ctx.closePath();
        ctx.fill();
      }
    }
  } else if (config.style === 'simple-lines') {
    const lineW = Math.max(2, Math.min(6, bw));
    const stepX = n <= 1 ? 0 : totalW / Math.max(1, n - 1);
    const axisY = 0;
    ctx.lineCap = 'butt';
    ctx.fillStyle = config.primaryColor;
    for (let i = 0; i < n; i++) {
      const halfH = Math.max(2, (minH + values[i] * (maxH - minH)) / 2);
      const x = leftStart + i * stepX;
      ctx.fillRect(x - lineW / 2, axisY - halfH, lineW, halfH * 2);
    }
    if (config.showHorizonLine) {
      ctx.fillStyle = config.useSecondaryColor ? config.secondaryColor : config.primaryColor;
      ctx.globalAlpha = Math.max(0.25, (config.opacity / 100) * 0.42);
      ctx.fillRect(leftStart, axisY - 1, totalW, 2);
      // AE Loading Bar progress highlight accent across the left 42% of the axis in preview
      ctx.globalAlpha = Math.max(0.4, config.opacity / 100);
      ctx.fillRect(leftStart, axisY - 1.5, totalW * 0.42, 3);
    }
  } else if (config.style === 'segmented-led') {
    const baseY = maxH / 2;
    const segH = Math.max(5, Math.min(12, Math.round(maxH / 16)));
    const segGap = Math.max(3, Math.round(segH * 0.45));
    const stride = segH + segGap;
    for (let i = 0; i < n; i++) {
      const h = Math.max(minH, minH + values[i] * (maxH - minH));
      const count = Math.max(1, Math.floor(h / stride));
      const x = leftStart + i * (bw + gap);
      for (let s = 0; s < count; s++) {
        const y = baseY - (s + 1) * stride + segGap;
        const isHot = s >= Math.max(1, Math.floor((maxH / stride) * 0.72));
        ctx.fillStyle = isHot && config.useSecondaryColor ? config.secondaryColor : config.primaryColor;
        drawRoundedRectFill(ctx, x, y, bw, segH, Math.min(2, config.cornerRadius));
        if (drawOutline) {
          drawRoundedRectPath(ctx, x, y, bw, segH, Math.min(2, config.cornerRadius));
          ctx.stroke();
        }
      }
      if (config.useSecondaryColor) {
        const peakSeg = Math.max(count, Math.floor((peaks[i] * maxH) / stride));
        const peakY = baseY - (peakSeg + 1) * stride + segGap;
        ctx.fillStyle = config.secondaryColor;
        drawRoundedRectFill(ctx, x, peakY, bw, Math.max(3, Math.round(segH * 0.65)), 1);
      }
    }
    if (config.showHorizonLine) {
      drawTaperedHorizon(ctx, totalW * 0.54, baseY + 10, 2.0, config.primaryColor, config.blur);
    }
  } else if (config.style === 'dual-wave') {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) {
      const x = leftStart + (n <= 1 ? 0 : (i / (n - 1)) * totalW);
      const halfH = Math.max(minH / 2, (minH + values[i] * (maxH - minH)) / 2);
      pts.push([x, halfH]);
    }
    if (pts.length >= 2) {
      ctx.fillStyle = config.primaryColor;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], -pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], -pts[i][1]);
      for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      ctx.fill();
      if (drawOutline) ctx.stroke();
      if (config.useSecondaryColor) {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], -pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], -pts[i][1]);
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.strokeStyle = config.secondaryColor;
        ctx.lineWidth = 3;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
    }
    if (config.showHorizonLine) {
      drawTaperedHorizon(ctx, totalW * 0.54, 0, 2.2, config.useSecondaryColor ? config.secondaryColor : config.primaryColor, config.blur);
    }
  } else if (config.style === 'dot-matrix') {
    const baseY = maxH / 2;
    const dotSize = Math.max(4, Math.min(12, bw));
    const dotGap = Math.max(4, Math.round(dotSize * 0.72));
    const stride = dotSize + dotGap;
    for (let i = 0; i < n; i++) {
      const h = Math.max(minH, minH + values[i] * (maxH - minH));
      const count = Math.max(1, Math.floor(h / stride));
      const cx = leftStart + i * (bw + gap) + bw / 2;
      for (let s = 0; s < count; s++) {
        const cy = baseY - s * stride - dotSize / 2;
        ctx.fillStyle = s === count - 1 && config.useSecondaryColor ? config.secondaryColor : config.primaryColor;
        ctx.beginPath();
        ctx.arc(cx, cy, dotSize / 2, 0, Math.PI * 2);
        ctx.fill();
      }
      if (config.useSecondaryColor) {
        const peakCount = Math.max(count, Math.floor((peaks[i] * maxH) / stride));
        const peakCy = baseY - peakCount * stride - dotSize / 2;
        ctx.fillStyle = config.secondaryColor;
        ctx.beginPath();
        ctx.arc(cx, peakCy, Math.max(2.5, dotSize * 0.42), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (config.style === 'pulse-ring') {
    const avg = values.reduce((acc, v) => acc + v, 0) / Math.max(1, n);
    const baseR = Math.max(36, config.radialInnerRadius);
    const ringR = baseR + avg * maxH * 0.22;
    const ringThick = Math.max(2, Math.min(8, bw * 0.55));
    ctx.strokeStyle = config.primaryColor;
    ctx.lineWidth = ringThick;
    ctx.beginPath();
    ctx.arc(0, 0, ringR, 0, Math.PI * 2);
    ctx.stroke();

    if (config.useSecondaryColor) {
      ctx.save();
      ctx.globalAlpha = Math.max(0.25, (config.opacity / 100) * 0.45);
      ctx.strokeStyle = config.secondaryColor;
      ctx.lineWidth = Math.max(1.5, ringThick * 0.5);
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(14, ringR - 12), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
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
      const inward = Math.max(10, ringR - 6 - values[i] * maxH * 0.18);
      ctx.fillStyle = config.useSecondaryColor && i % 2 === 1 ? config.secondaryColor : config.primaryColor;
      ctx.beginPath();
      ctx.moveTo(cos * inner + px, sin * inner + py);
      ctx.lineTo(cos * outer + px, sin * outer + py);
      ctx.lineTo(cos * outer - px, sin * outer - py);
      ctx.lineTo(cos * inner - px, sin * inner - py);
      ctx.closePath();
      ctx.fill();
      if (i % 2 === 0) {
        ctx.beginPath();
        ctx.moveTo(cos * inward + px * 0.7, sin * inward + py * 0.7);
        ctx.lineTo(cos * (ringR - 4) + px * 0.7, sin * (ringR - 4) + py * 0.7);
        ctx.lineTo(cos * (ringR - 4) - px * 0.7, sin * (ringR - 4) - py * 0.7);
        ctx.lineTo(cos * inward - px * 0.7, sin * inward - py * 0.7);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  ctx.restore();
}
