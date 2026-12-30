import type { EqualizerConfig, SpectrumFrame } from '../types/equalizer';
import type { ShortsTemplateConfig } from '../types/template';
import {
  getPaletteParams,
  hexToRgbTuple,
  type VideoStyleBlueprint,
} from '../types/videoStyle';
import { drawEqualizerAtOrigin, drawRoundedRectFill, drawRoundedRectPath } from './eqDraw';
import {
  computeVideoCropRect,
  type ParsedFaceTrack,
  resolveFaceTargetAtTime,
} from './faceFraming';
import type { ParsedPreviewSubtitleDoc } from './assSubtitlePreview';
import { drawAssSubtitlesAtTime } from './assSubtitlePreview';

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  el: HTMLImageElement | HTMLVideoElement,
  srcW: number,
  srcH: number,
  dstX: number,
  dstY: number,
  dstW: number,
  dstH: number,
  tpl: ShortsTemplateConfig,
  faceTrack: ParsedFaceTrack | null,
  currentTime: number,
) {
  if (tpl.videoFit === 'contain') {
    const srcRatio = srcW / srcH;
    const dstRatio = dstW / dstH;
    let dw = dstW;
    let dh = dstH;
    if (srcRatio > dstRatio) dh = dstW / srcRatio;
    else dw = dstH * srcRatio;
    ctx.drawImage(el, dstX + (dstW - dw) / 2, dstY + (dstH - dh) / 2, dw, dh);
    return;
  }
  const activeTarget =
    tpl.videoFrameMode === 'auto-face' ? resolveFaceTargetAtTime(faceTrack, currentTime) : null;
  const crop = computeVideoCropRect({
    srcW,
    srcH,
    dstW,
    dstH,
    zoom: tpl.videoZoom,
    offsetXPercent: tpl.videoOffsetX,
    offsetYPercent: tpl.videoOffsetY,
    autoFaceTarget: activeTarget,
    headroomBias: tpl.faceHeadroomBias,
  });
  ctx.drawImage(el, crop.sx, crop.sy, crop.sw, crop.sh, dstX, dstY, dstW, dstH);
}

const scanlineTileCache = new Map<string, HTMLCanvasElement>();

function getScanlineTile(periodPx: number, opacity: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const step = Math.max(2, Math.round(periodPx));
  const op = Math.min(0.65, Number(opacity.toFixed(2)));
  const key = `${step}_${op}`;
  const cached = scanlineTileCache.get(key);
  if (cached) return cached;
  const tile = document.createElement('canvas');
  tile.width = 4;
  tile.height = step;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;
  tctx.fillStyle = `rgba(0, 0, 0, ${op})`;
  tctx.fillRect(0, 0, 4, Math.max(1, Math.round(step * 0.42)));
  scanlineTileCache.set(key, tile);
  return tile;
}

function drawScanlines(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  periodPx: number,
  opacity: number,
) {
  if (opacity <= 0) return;
  const tile = getScanlineTile(periodPx, opacity);
  if (tile) {
    const pattern = ctx.createPattern(tile, 'repeat');
    if (pattern) {
      ctx.save();
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      return;
    }
  }
  const step = Math.max(2, Math.round(periodPx));
  ctx.save();
  ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.65, opacity)})`;
  for (let y = 0; y < h; y += step) {
    ctx.fillRect(0, y, w, Math.max(1, Math.round(step * 0.42)));
  }
  ctx.restore();
}

function drawFilmGrain(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  intensity: number,
  timeSec: number,
) {
  if (intensity <= 0) return;
  const seedBase = Math.floor(timeSec * 24) * 131 + 17;
  const count = Math.min(260, Math.round(intensity * 1600));
  ctx.save();
  for (let i = 0; i < count; i++) {
    const r1 = Math.sin((seedBase + i) * 12.9898) * 43758.5453;
    const r2 = Math.sin((seedBase + i) * 78.233) * 43758.5453;
    const r3 = Math.sin((seedBase + i) * 45.164) * 43758.5453;
    const fx = x + (r1 - Math.floor(r1)) * w;
    const fy = y + (r2 - Math.floor(r2)) * h;
    const bright = r3 - Math.floor(r3) > 0.5;
    ctx.fillStyle = bright
      ? `rgba(255, 224, 210, ${(intensity * 0.35).toFixed(3)})`
      : `rgba(18, 6, 4, ${(intensity * 0.42).toFixed(3)})`;
    ctx.fillRect(fx, fy, 3, 2);
  }
  ctx.restore();
}

function drawSprocketRow(
  ctx: CanvasRenderingContext2D,
  w: number,
  borderH: number,
  yTop: number,
  count: number,
  bgFill: string,
) {
  const safeCount = Math.max(4, Math.min(28, Math.round(count)));
  ctx.fillStyle = bgFill;
  ctx.fillRect(0, yTop, w, borderH);

  const cellW = w / safeCount;
  // Rounded 4:3 sprocket cutout centered in each cell
  const holeH = Math.max(10, Math.round(borderH * 0.48));
  const holeW = Math.min(cellW * 0.56, holeH * (4 / 3));
  const holeR = Math.max(3, Math.round(holeH * 0.16));
  const hy = yTop + (borderH - holeH) / 2;

  ctx.save();
  ctx.fillStyle = '#090504';
  ctx.strokeStyle = 'rgba(210, 155, 130, 0.18)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < safeCount; i++) {
    const hx = i * cellW + (cellW - holeW) / 2;
    drawRoundedRectPath(ctx, hx, hy, holeW, holeH, holeR);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();

  // Subtle horizontal film rail line
  ctx.fillStyle = 'rgba(201, 138, 122, 0.12)';
  ctx.fillRect(0, yTop === 0 ? borderH - 2 : yTop, w, 2);
}

/**
 * Renders the VHS Red Grunge Locked-Off Talkhead blueprint (and compatible custom JSON blueprints)
 * live on the preview canvas & overlay PNG.
 */
export function renderVhsBlueprintScene(params: {
  ctx: CanvasRenderingContext2D;
  tpl: ShortsTemplateConfig;
  blueprint: VideoStyleBlueprint;
  eqConfig: EqualizerConfig;
  frame: SpectrumFrame | null;
  mainEl: HTMLImageElement | HTMLVideoElement | null;
  faceTrack: ParsedFaceTrack | null;
  currentTime: number;
  effectiveDuration: number;
  mode: 'preview' | 'overlay';
  subtitleDoc: ParsedPreviewSubtitleDoc | null;
  previewMergedAss?: boolean;
  mergedDoc?: ParsedPreviewSubtitleDoc | null;
}) {
  const {
    ctx,
    tpl,
    blueprint,
    eqConfig,
    frame,
    mainEl,
    faceTrack,
    currentTime,
    effectiveDuration,
    mode,
    subtitleDoc,
    previewMergedAss = false,
    mergedDoc = null,
  } = params;
  const { width, height } = tpl;

  const strip = getPaletteParams(blueprint, 'film_strip_frame_mask');
  const grade = getPaletteParams(blueprint, 'red_sepia_crush_grade');
  const scan = getPaletteParams(blueprint, 'crt_scanline_overlay');
  const coldOpen = getPaletteParams(blueprint, 'audio_waveform_cold_open');
  const glitch = getPaletteParams(blueprint, 'glitch_displacement_accent');
  const captionStyle = getPaletteParams(blueprint, 'sentence_subtitles_highlight_bar');
  const outro = getPaletteParams(blueprint, 'outro_title_card');

  const borderRatio = strip ? Math.max(0.05, Math.min(0.24, Number(strip.border_height_ratio ?? 0.12))) : 0.12;
  const borderColor = strip ? String(strip.border_color ?? '#1a0d0a') : '#1a0d0a';
  const sprockets = strip ? Number(strip.sprocket_holes_per_row ?? 14) : 14;
  const winRadius = strip ? Number(strip.footage_window_corner_radius_px ?? 6) : 6;
  const borderH = Math.round(height * borderRatio);
  const winX = Math.round(width * 0.025);
  const winY = borderH + Math.round(height * 0.01);
  const winW = width - winX * 2;
  const winH = height - (borderH + Math.round(height * 0.01)) * 2;

  ctx.clearRect(0, 0, width, height);

  // Overlay PNG mode: transparent cutout window + dark film strip mask with sprockets
  if (mode === 'overlay') {
    ctx.fillStyle = borderColor;
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    drawRoundedRectFill(ctx, winX, winY, winW, winH, winRadius);
    ctx.restore();
    drawSprocketRow(ctx, width, borderH, 0, sprockets, borderColor);
    drawSprocketRow(ctx, width, borderH, height - borderH, sprockets, borderColor);
    return;
  }

  // Check cold open (0.0 - 0.9s) and outro title card (final 2.8s)
  const coldOpenDur = coldOpen ? Number(coldOpen.duration_sec ?? 0.9) : 0;
  const outroDur = outro ? Number(outro.duration_sec ?? 2.8) : 0;
  const darkLeadSec = outro ? Number(outro.dark_lead_sec ?? 0.4) : 0.4;
  const inColdOpen = coldOpen !== null && currentTime >= 0 && currentTime < coldOpenDur;
  const inOutro =
    outro !== null &&
    effectiveDuration > outroDur + coldOpenDur + 1 &&
    currentTime >= effectiveDuration - outroDur;

  if (inColdOpen) {
    // 0.0 - 0.9s audio waveform cold open on #120806 with CRT warp scanlines
    ctx.fillStyle = String(coldOpen?.background ?? '#120806');
    ctx.fillRect(0, 0, width, height);
    const wfColor = String(coldOpen?.waveform_color ?? '#d8b0a0');
    const centerY = height / 2;
    const bars = 48;
    const barGap = width * 0.008;
    const usableW = width * 0.68;
    const startX = (width - usableW) / 2;
    const barW = Math.max(4, usableW / bars - barGap);
    ctx.save();
    ctx.fillStyle = wfColor;
    ctx.shadowColor = 'rgba(216, 176, 160, 0.45)';
    ctx.shadowBlur = 14;
    for (let i = 0; i < bars; i++) {
      const ratio = i / Math.max(1, bars - 1);
      const env = Math.sin(ratio * Math.PI);
      const fftVal = frame && frame.values.length > 0 ? frame.values[Math.min(frame.values.length - 1, Math.floor(ratio * frame.values.length))] : 0.45;
      const pulse = 0.25 + 0.75 * Math.abs(Math.sin(currentTime * 11 + i * 0.42));
      const bh = Math.max(8, (fftVal * 0.65 + pulse * 0.35) * env * height * 0.22);
      const bx = startX + i * (barW + barGap);
      ctx.fillRect(bx, centerY - bh / 2, barW, bh);
    }
    ctx.restore();
    drawScanlines(ctx, width, height, Number(scan?.line_period_px ?? 3.5), 0.26);
    drawSprocketRow(ctx, width, borderH, 0, sprockets, borderColor);
    drawSprocketRow(ctx, width, borderH, height - borderH, sprockets, borderColor);
    return;
  }

  if (inOutro) {
    // Final 2.8s: 0.4s dark frame then static 3-tier typography outro card
    const outroBg = String(outro?.background ?? '#0d0908');
    ctx.fillStyle = outroBg;
    ctx.fillRect(0, 0, width, height);
    const localT = currentTime - (effectiveDuration - outroDur);
    if (localT >= darkLeadSec) {
      const t1Color = String(outro?.tier1_color ?? '#ffffff');
      const t2Hi = String(outro?.tier2_highlight_color ?? '#e8c33a');
      const t2Base = String(outro?.tier2_base_color ?? '#ffffff');
      const t3Color = String(outro?.tier3_color ?? '#ffffff');
      const scale = Math.min(width, height) / 1080;

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.fillStyle = t1Color;
      ctx.globalAlpha = 0.85;
      ctx.font = `600 ${Math.round(30 * scale)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText((tpl.outroSpeaker || 'SPEAKER NAME').toUpperCase(), width / 2, height * 0.39);

      ctx.globalAlpha = 1;
      ctx.fillStyle = t2Base;
      ctx.font = `800 ${Math.round(62 * scale)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(tpl.outroTitle || 'The Core Question Of', width / 2, height * 0.47);

      ctx.fillStyle = t2Hi;
      ctx.font = `800 ${Math.round(70 * scale)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText((tpl.outroHighlight || 'HISTORY & TRUTH').toUpperCase(), width / 2, height * 0.55);

      ctx.fillStyle = t3Color;
      ctx.globalAlpha = 0.72;
      ctx.font = `500 ${Math.round(28 * scale)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(tpl.outroDate || '2026 · FULL LECTURE', width / 2, height * 0.63);
      ctx.restore();
    }
    drawScanlines(ctx, width, height, Number(scan?.line_period_px ?? 3.5), 0.14);
    return;
  }

  // Base background fill (dark espresso black behind film window)
  ctx.fillStyle = borderColor;
  ctx.fillRect(0, 0, width, height);

  // Active footage window with red-sepia crushed color grade
  const contrast = Number(grade?.eq_contrast ?? 1.25);
  const sat = Number(grade?.eq_saturation ?? 0.75);
  const shadowRgb = hexToRgbTuple(String(grade?.tint_shadows ?? '#3a1410'), [58, 20, 16]);
  const hiRgb = hexToRgbTuple(String(grade?.tint_highlights ?? '#c98a7a'), [201, 138, 122]);
  const grain = Number(grade?.grain_intensity ?? 0.12);

  ctx.save();
  drawRoundedRectPath(ctx, winX, winY, winW, winH, winRadius);
  ctx.clip();

  const hasMainDrawable =
    mainEl &&
    ((mainEl instanceof HTMLImageElement && mainEl.complete && mainEl.naturalWidth > 0) ||
      (mainEl instanceof HTMLVideoElement && mainEl.readyState >= 2 && mainEl.videoWidth > 0));

  if (hasMainDrawable && mainEl) {
    const mW = mainEl instanceof HTMLVideoElement ? mainEl.videoWidth : mainEl.naturalWidth;
    const mH = mainEl instanceof HTMLVideoElement ? mainEl.videoHeight : mainEl.naturalHeight;
    ctx.save();
    ctx.filter = `contrast(${(contrast * 100).toFixed(0)}%) saturate(${(sat * 100).toFixed(0)}%) brightness(92%) sepia(32%)`;
    drawCoverImage(ctx, mainEl, mW, mH, winX, winY, winW, winH, tpl, faceTrack, currentTime);
    ctx.restore();
  } else {
    // Moody analog red-sepia studio placeholder frame
    const ph = ctx.createRadialGradient(
      width * 0.5,
      height * 0.44,
      Math.min(width, height) * 0.05,
      width * 0.5,
      height * 0.48,
      Math.max(width, height) * 0.58,
    );
    ph.addColorStop(0, `rgb(${Math.min(255, hiRgb[0] - 42)}, ${Math.min(255, hiRgb[1] - 46)}, ${Math.min(255, hiRgb[2] - 42)})`);
    ph.addColorStop(0.55, `rgb(${shadowRgb[0] + 22}, ${shadowRgb[1] + 8}, ${shadowRgb[2] + 6})`);
    ph.addColorStop(1, '#120706');
    ctx.fillStyle = ph;
    ctx.fillRect(winX, winY, winW, winH);

    // Subtle film framing reticle + label
    ctx.strokeStyle = 'rgba(201, 138, 122, 0.28)';
    ctx.lineWidth = 2;
    ctx.strokeRect(winX + 28, winY + 28, winW - 56, winH - 56);

    ctx.fillStyle = 'rgba(245, 224, 214, 0.85)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const sc = Math.min(width, height) / 1080;
    ctx.font = `700 ${Math.round(34 * sc)}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillText('VHS RED GRUNGE · TALKHEAD WINDOW', width / 2, height * 0.47);
    ctx.fillStyle = 'rgba(216, 176, 160, 0.65)';
    ctx.font = `500 ${Math.round(22 * sc)}px "JetBrains Mono", monospace`;
    ctx.fillText(`${winW} × ${winH} · Load speaker video below`, width / 2, height * 0.52);
  }

  // Red-sepia shadow/highlight wash
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = `rgba(${hiRgb[0]}, ${hiRgb[1]}, ${hiRgb[2]}, 0.42)`;
  ctx.fillRect(winX, winY, winW, winH);
  ctx.restore();

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = `rgba(${shadowRgb[0]}, ${shadowRgb[1]}, ${shadowRgb[2]}, 0.34)`;
  ctx.fillRect(winX, winY, winW, winH);
  ctx.restore();

  // Oval vignette matching PI/4.5
  const vig = ctx.createRadialGradient(
    width / 2,
    height / 2,
    Math.min(winW, winH) * 0.28,
    width / 2,
    height / 2,
    Math.max(winW, winH) * 0.66,
  );
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(18, 6, 4, 0.72)');
  ctx.fillStyle = vig;
  ctx.fillRect(winX, winY, winW, winH);

  // Subtle transient VHS glitch tear accent right before outro
  const preOutroStart = effectiveDuration - outroDur - Number(glitch?.duration_sec ?? 0.16);
  const inGlitch =
    glitch !== null &&
    effectiveDuration > outroDur + 2 &&
    currentTime >= preOutroStart &&
    currentTime < effectiveDuration - outroDur;
  if (inGlitch) {
    const bandCount = Math.max(2, Number(glitch?.bands ?? 3));
    const splitPx = Number(glitch?.chromatic_split_px ?? 4);
    for (let b = 0; b < bandCount; b++) {
      const by = winY + ((b + 0.5) / bandCount) * winH;
      const bh = Math.round(winH * 0.06);
      ctx.fillStyle = `rgba(255, 60, 40, 0.28)`;
      ctx.fillRect(winX - splitPx * 3, by, winW, bh);
      ctx.fillStyle = `rgba(40, 230, 240, 0.22)`;
      ctx.fillRect(winX + splitPx * 3, by + 4, winW, bh);
    }
  }

  // CRT scanlines & subtle analog grain
  if (scan) {
    drawScanlines(
      ctx,
      width,
      height,
      Number(scan.line_period_px ?? 3.5),
      Number(scan.line_opacity ?? 0.18),
    );
  }
  drawFilmGrain(ctx, winX, winY, winW, winH, grain, currentTime);

  ctx.restore();

  // Persistent film-strip sprocket bars top & bottom
  drawSprocketRow(ctx, width, borderH, 0, sprockets, borderColor);
  drawSprocketRow(ctx, width, borderH, height - borderH, sprockets, borderColor);

  // When "Preview: merged.ass" switch is ON, render the exact merged.ass (EQ + channel.ass + subtitles)
  if (mode === 'preview' && previewMergedAss && mergedDoc) {
    drawAssSubtitlesAtTime(ctx, mergedDoc, currentTime, width, height);
    return;
  }

  // Optional live equalizer positioned with eqXOffset / eqY / eqScale
  if (tpl.showEqualizer) {
    ctx.save();
    ctx.translate(width / 2 + tpl.eqXOffset, tpl.eqY);
    ctx.scale(tpl.eqScale, tpl.eqScale);
    drawEqualizerAtOrigin(ctx, eqConfig, frame);
    ctx.restore();
  }

  // Optional live subtitles preview
  if (mode === 'preview' && subtitleDoc) {
    drawAssSubtitlesAtTime(ctx, subtitleDoc, currentTime, width, height);
  }

  // Watermark logo/handle centered inside bottom strip (moving @far + handle rigidly as a group)
  if (mode === 'preview' && tpl.showHandle && (tpl.handleText.trim() || (tpl.handleTopLine ?? '').trim())) {
    const gx = Math.round(tpl.handleX ?? width / 2);
    const gy = Math.round(tpl.handleY || height - borderH / 2);
    const topLine = (tpl.handleTopLine ?? '@far').trim();
    const mainLine = tpl.handleText.trim();
    const hFs = Math.max(16, Math.round(borderH * 0.22));
    const gap = Math.round(height * (56 / 1920));
    ctx.save();
    ctx.fillStyle = tpl.handleColor;
    ctx.globalAlpha = Math.max(0.4, tpl.handleOpacity);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (topLine) {
      ctx.font = `600 ${Math.max(13, Math.round(hFs * 0.82))}px ${tpl.handleFont}`;
      ctx.fillText(topLine, gx, gy - gap);
    }
    if (mainLine) {
      ctx.font = `600 ${hFs}px ${tpl.handleFont}`;
      ctx.fillText(mainLine, gx, gy);
    }
    ctx.restore();
  }
}

const vhs2ScanlineCache = new Map<string, HTMLCanvasElement>();

function getVhs2ScanlineCanvas(width: number, height: number, opacity: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const period = Math.max(8, Math.round(height * 0.0117));
  const key = `${width}x${height}_${period}_${opacity.toFixed(2)}`;
  const cached = vhs2ScanlineCache.get(key);
  if (cached) return cached;
  const tile = document.createElement('canvas');
  tile.width = 4;
  tile.height = period;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;
  const imgData = tctx.createImageData(4, period);
  const data = imgData.data;
  for (let y = 0; y < period; y++) {
    const wave = 0.5 + 0.5 * Math.cos((y / period) * Math.PI * 2);
    const fine = y % 3 === 0 ? 0.14 : 0;
    const alpha = Math.min(255, Math.round((wave * opacity + fine) * 255));
    for (let x = 0; x < 4; x++) {
      const idx = (y * 4 + x) * 4;
      data[idx] = 10;
      data[idx + 1] = 2;
      data[idx + 2] = 2;
      data[idx + 3] = alpha;
    }
  }
  tctx.putImageData(imgData, 0, 0);
  vhs2ScanlineCache.set(key, tile);
  return tile;
}

const vhs2MaskCache = new Map<string, HTMLCanvasElement>();

function drawVhs2SprocketBarMask(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  topH: number,
  botH: number,
  winX: number,
  winY: number,
  winW: number,
  winH: number,
  winR: number,
  bleedAlpha: number,
) {
  const key = `${w}x${h}:${topH}:${botH}:${winX}:${winY}:${winW}:${winH}:${winR}:${bleedAlpha.toFixed(2)}`;
  let mask = vhs2MaskCache.get(key);
  if (!mask) {
    mask = document.createElement('canvas');
    mask.width = w;
    mask.height = h;
    const mctx = mask.getContext('2d');
    if (!mctx) return;

    mctx.fillStyle = '#030101';
    mctx.fillRect(0, 0, w, h);

    // Punch out crisp main rounded window (100% transparent) on the offscreen mask
    // so compositing this mask onto the live canvas never erases the main video!
    mctx.globalCompositeOperation = 'destination-out';
    drawRoundedRectFill(mctx, winX, winY, winW, winH, winR);

    // Top translucent espresso border strip (0% .. 1.8% h)
    mctx.globalAlpha = 0.65;
    mctx.fillRect(0, 0, w, Math.round(h * 0.018));

    // Exact 8-column sprocket holes (7 full + 2 half edge cutouts) measured from source_vhs.mp4
    // Pitch = 12.5% width, holeW = 8.2% width, gap = 4.3% width
    const pitch = w / 8;
    const holeW = w * 0.082;
    const holeR = Math.max(4, Math.round(w * 0.014));
    const topHoleY = Math.round(h * 0.026);
    const topHoleH = Math.max(16, Math.round(topH - topHoleY - h * 0.016));
    const botHoleY = Math.round(h - botH + h * 0.012);
    const botHoleH = Math.max(16, Math.round(botH - h * 0.022));

    // Punch semi-transparent holes so warm blurred video bleeds through just like Source-VHS!
    mctx.globalAlpha = Math.max(0.18, Math.min(0.45, 1 - bleedAlpha + 0.14));
    for (let i = -1; i <= 8; i++) {
      const cx = (i + 0.5) * pitch;
      const hx = cx - holeW / 2;
      if (hx + holeW < 0 || hx > w) continue;
      drawRoundedRectFill(mctx, hx, topHoleY, holeW, topHoleH, holeR);
      drawRoundedRectFill(mctx, hx, botHoleY, holeW, botHoleH, holeR);
    }

    // Keep cache bounded to avoid leaking canvases across resizes
    if (vhs2MaskCache.size >= 8) {
      const firstKey = vhs2MaskCache.keys().next().value;
      if (firstKey) vhs2MaskCache.delete(firstKey);
    }
    vhs2MaskCache.set(key, mask);
  }

  ctx.save();
  ctx.drawImage(mask, 0, 0);
  ctx.restore();
}

function drawVhs2OutroCard(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  tpl: ShortsTemplateConfig,
  blueprint: VideoStyleBlueprint,
  localT: number,
) {
  const outro = getPaletteParams(blueprint, 'outro_title_card');
  const bg = String(outro?.background ?? '#060303');
  const railColor = String(outro?.rail_color ?? '#1e0e0b');
  const t1Color = String(outro?.tier1_color ?? '#f4e5e5');
  const t2Hi = String(outro?.tier2_highlight_color ?? '#e5b935');
  const t2Base = String(outro?.tier2_base_color ?? '#f4e5e5');
  const t3Color = String(outro?.tier3_color ?? '#f4e5e5');
  const topBand = Math.round(h * 0.145);
  const botBand = Math.round(h * 0.13);

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Warm dim espresso top & bottom film bands matching src_outro_665.png
  const topGrad = ctx.createLinearGradient(0, 0, 0, topBand);
  topGrad.addColorStop(0, railColor);
  topGrad.addColorStop(1, '#090404');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, w, topBand);

  const botGrad = ctx.createLinearGradient(0, h - botBand, 0, h);
  botGrad.addColorStop(0, '#090404');
  botGrad.addColorStop(1, '#261412');
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, h - botBand, w, botBand);

  // Subtle horizontal divider glow at top/bottom card edge
  ctx.fillStyle = 'rgba(205, 145, 130, 0.24)';
  ctx.fillRect(0, topBand, w, 2);
  ctx.fillRect(0, h - botBand, w, 2);

  // Serrated vertical film teeth along left and right edges inside outro frame
  const toothW = Math.max(8, Math.round(w * 0.024));
  const toothH = Math.max(4, Math.round(h * 0.008));
  const toothGap = Math.max(4, Math.round(toothH * 0.9));
  ctx.fillStyle = 'rgba(130, 75, 65, 0.24)';
  for (let y = topBand + 6; y < h - botBand - toothH; y += toothH + toothGap) {
    ctx.fillRect(0, y, toothW, toothH);
    ctx.fillRect(w - toothW, y, toothW, toothH);
  }

  const darkLead = Number(outro?.dark_lead_sec ?? 0.25);
  if (localT < darkLead) return;

  const alpha = Math.min(1, (localT - darkLead) / 0.35);
  const sc = Math.min(w, h) / 1080;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(210, 120, 110, 0.35)';
  ctx.shadowBlur = Math.round(14 * sc);

  ctx.fillStyle = t1Color;
  ctx.font = `700 ${Math.round(54 * sc)}px "Vazirmatn", "Plus Jakarta Sans", sans-serif`;
  ctx.fillText(tpl.outroSpeaker || 'Speaker Name', w / 2, h * 0.24);

  ctx.font = `800 ${Math.round(68 * sc)}px "Vazirmatn", "Plus Jakarta Sans", sans-serif`;
  ctx.fillStyle = t2Base;
  ctx.fillText(tpl.outroTitle || 'Title Line', w / 2, h * 0.44);

  ctx.fillStyle = t2Hi;
  ctx.shadowColor = 'rgba(229, 185, 53, 0.32)';
  ctx.fillText(tpl.outroHighlight || 'HIGHLIGHT PHRASE', w / 2, h * 0.54);

  ctx.shadowColor = 'rgba(210, 120, 110, 0.30)';
  ctx.fillStyle = t3Color;
  ctx.font = `700 ${Math.round(54 * sc)}px "Vazirmatn", "Plus Jakarta Sans", sans-serif`;
  ctx.fillText(tpl.outroDate || '2026', w / 2, h * 0.74);
  ctx.restore();
}

/**
 * Reverse-engineered VHS2 renderer matching Source-VHS (720x1280):
 * - 8-col translucent film-strip sprocket mask with warm blurred video bleed-through
 * - Dusty crimson-sepia analog color grade that kills greens/blues into rose-copper
 * - Bold ~22px sinusoidal horizontal CRT scanlines inside the footage window
 * - Dynamic audio-reactive vertical column displacement glitch reveal at intro (0.00 - 0.55s) & scene cuts (0.45s)
 * - Horizontal red-crimson CRT tracking smear dissolve before outro (0.70s)
 * - Serrated vertical film-teeth 3-tier glowing outro card (final 2.9s)
 * - Supports optional .ass subtitles and merged.ass preview.
 */
export function renderVhs2BlueprintScene(params: {
  ctx: CanvasRenderingContext2D;
  tpl: ShortsTemplateConfig;
  blueprint: VideoStyleBlueprint;
  eqConfig: EqualizerConfig;
  frame: SpectrumFrame | null;
  mainEl: HTMLImageElement | HTMLVideoElement | null;
  faceTrack: ParsedFaceTrack | null;
  currentTime: number;
  effectiveDuration: number;
  mode: 'preview' | 'overlay';
  subtitleDoc?: ParsedPreviewSubtitleDoc | null;
  previewMergedAss?: boolean;
  mergedDoc?: ParsedPreviewSubtitleDoc | null;
}) {
  const {
    ctx,
    tpl,
    blueprint,
    eqConfig,
    frame,
    mainEl,
    faceTrack,
    currentTime,
    effectiveDuration,
    mode,
    subtitleDoc = null,
    previewMergedAss = false,
    mergedDoc = null,
  } = params;
  const { width, height } = tpl;

  const strip = getPaletteParams(blueprint, 'film_strip_frame_mask');
  const scan = getPaletteParams(blueprint, 'crt_scanline_overlay');
  const intro = getPaletteParams(blueprint, 'audio_waveform_cold_open');
  const smear = getPaletteParams(blueprint, 'pre_outro_crt_smear');
  const outro = getPaletteParams(blueprint, 'outro_title_card');

  const topRatio = strip ? Number(strip.border_height_ratio ?? 0.145) : 0.145;
  const botRatio = strip ? Number(strip.border_bottom_ratio ?? 0.11) : 0.11;
  const xRatio = strip ? Number(strip.window_x_ratio ?? 0.028) : 0.028;
  const winR = strip ? Number(strip.footage_window_corner_radius_px ?? Math.round(width * 0.024)) : Math.round(width * 0.024);
  const bleedAlpha = strip ? Number(strip.sprocket_bleed_alpha ?? 0.78) : 0.78;

  const topH = Math.round(height * topRatio);
  const botH = Math.round(height * botRatio);
  const winX = Math.round(width * xRatio);
  const winY = topH;
  const rawWinW = width - winX * 2;
  const rawWinH = height - topH - botH;
  const winW = Math.max(2, rawWinW - (rawWinW % 2));
  const winH = Math.max(2, rawWinH - (rawWinH % 2));

  ctx.clearRect(0, 0, width, height);

  if (mode === 'overlay') {
    drawVhs2SprocketBarMask(ctx, width, height, topH, botH, winX, winY, winW, winH, winR, bleedAlpha);
    return;
  }

  const introDur = intro ? Number(intro.duration_sec ?? 0.55) : 0.55;
  const smearDur = smear ? Number(smear.duration_sec ?? 0.7) : 0.7;
  const outroDur = outro ? Number(outro.duration_sec ?? 2.9) : 2.9;

  const hasOutro = effectiveDuration > outroDur + smearDur + introDur + 1.0;
  const outroStart = hasOutro ? effectiveDuration - outroDur : Infinity;
  const smearStart = hasOutro ? outroStart - smearDur : Infinity;

  if (currentTime >= outroStart) {
    drawVhs2OutroCard(ctx, width, height, tpl, blueprint, currentTime - outroStart);
    return;
  }

  const hasMainDrawable =
    mainEl &&
    ((mainEl instanceof HTMLImageElement && mainEl.complete && mainEl.naturalWidth > 0) ||
      (mainEl instanceof HTMLVideoElement && mainEl.readyState >= 2 && mainEl.videoWidth > 0));

  // Base full-frame blurred dusty red-sepia copy (bleeds through translucent sprocket cutouts!)
  ctx.fillStyle = '#180a08';
  ctx.fillRect(0, 0, width, height);
  if (hasMainDrawable && mainEl) {
    const mW = mainEl instanceof HTMLVideoElement ? mainEl.videoWidth : mainEl.naturalWidth;
    const mH = mainEl instanceof HTMLVideoElement ? mainEl.videoHeight : mainEl.naturalHeight;
    ctx.save();
    ctx.filter = 'blur(18px) sepia(72%) hue-rotate(-26deg) saturate(135%) brightness(65%) contrast(115%)';
    drawCoverImage(ctx, mainEl, mW, mH, 0, 0, width, height, tpl, faceTrack, currentTime);
    ctx.restore();
  }

  // Main rounded speaker window with measured dusty crimson-sepia VHS2 grade
  ctx.save();
  drawRoundedRectPath(ctx, winX, winY, winW, winH, winR);
  ctx.clip();

  if (hasMainDrawable && mainEl) {
    const mW = mainEl instanceof HTMLVideoElement ? mainEl.videoWidth : mainEl.naturalWidth;
    const mH = mainEl instanceof HTMLVideoElement ? mainEl.videoHeight : mainEl.naturalHeight;

    // Audio-reactive vertical column displacement glitch at intro (0.00 - 0.55s) AND at scene cuts (0.45s)
    const sceneCutDur = 0.45;
    let activeCutStart: number | null = null;
    if (faceTrack && Array.isArray(faceTrack.targets) && faceTrack.targets.length > 1) {
      for (let i = 1; i < faceTrack.targets.length; i++) {
        const st = Number(faceTrack.targets[i].startTime ?? 0);
        if (st > introDur + 0.3 && st < smearStart - 0.2 && currentTime >= st && currentTime < st + sceneCutDur) {
          activeCutStart = st;
          break;
        }
      }
    }
    if (currentTime >= 0 && currentTime < introDur) {
      const fadeIn = Number(intro?.fade_in_sec ?? 0.18);
      if (currentTime < fadeIn) {
        ctx.fillStyle = '#080303';
        ctx.fillRect(winX, winY, winW, winH);
        ctx.globalAlpha = Math.max(0.08, currentTime / Math.max(0.01, fadeIn));
      }
      ctx.filter = 'sepia(76%) hue-rotate(-28deg) saturate(130%) contrast(122%) brightness(92%)';
      const cols = 48;
      const colW = winW / cols;
      const progress = Math.max(0, Math.min(1, (currentTime - fadeIn) / Math.max(0.01, introDur - fadeIn)));
      const strength = (1 - progress * progress) * winH * 0.42;
      for (let c = 0; c < cols; c++) {
        const fft =
          frame && frame.values.length > 0
            ? frame.values[Math.min(frame.values.length - 1, Math.floor((c / cols) * frame.values.length))]
            : 0.45;
        const env = Math.sin((c / Math.max(1, cols - 1)) * Math.PI);
        const wave = Math.sin(c * 0.9 + currentTime * 42) * 0.65 + Math.cos(c * 1.9 - currentTime * 31) * 0.35;
        const dy = Math.round(wave * (0.35 + fft * 0.95) * (0.35 + env) * strength);
        ctx.save();
        ctx.beginPath();
        ctx.rect(winX + c * colW, winY, colW + 1, winH);
        ctx.clip();
        drawCoverImage(ctx, mainEl, mW, mH, winX, winY + dy, winW, winH, tpl, faceTrack, currentTime);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
    } else if (activeCutStart !== null) {
      const localT = currentTime - activeCutStart;
      ctx.filter = 'sepia(76%) hue-rotate(-28deg) saturate(134%) contrast(124%) brightness(94%)';
      const cols = 48;
      const colW = winW / cols;
      const progress = Math.max(0, Math.min(1, localT / sceneCutDur));
      const strength = Math.sin(progress * Math.PI) * winH * 0.34;
      for (let c = 0; c < cols; c++) {
        const fft =
          frame && frame.values.length > 0
            ? frame.values[Math.min(frame.values.length - 1, Math.floor((c / cols) * frame.values.length))]
            : 0.45;
        const env = Math.sin((c / Math.max(1, cols - 1)) * Math.PI);
        const wave = Math.sin(c * 1.05 + currentTime * 46) * 0.65 + Math.cos(c * 2.1 - currentTime * 33) * 0.35;
        const dy = Math.round(wave * (0.35 + fft * 0.95) * (0.35 + env) * strength);
        ctx.save();
        ctx.beginPath();
        ctx.rect(winX + c * colW, winY, colW + 1, winH);
        ctx.clip();
        drawCoverImage(ctx, mainEl, mW, mH, winX, winY + dy, winW, winH, tpl, faceTrack, currentTime);
        ctx.restore();
      }
      ctx.filter = 'none';
    } else if (currentTime >= smearStart && currentTime < outroStart) {
      // Pre-outro horizontal dark red-crimson CRT tracking smear dissolve
      const p = Math.max(0, Math.min(1, (currentTime - smearStart) / Math.max(0.01, smearDur)));
      ctx.fillStyle = '#060202';
      ctx.fillRect(winX, winY, winW, winH);
      ctx.filter = `blur(${Math.round(8 + p * 34)}px) sepia(85%) hue-rotate(-32deg) saturate(165%) brightness(${Math.round(88 * (1 - p * 0.72))}%)`;
      drawCoverImage(ctx, mainEl, mW, mH, winX - p * 80, winY, winW + p * 160, winH, tpl, faceTrack, currentTime);
      ctx.filter = 'none';
      ctx.fillStyle = `rgba(95, 16, 18, ${(0.28 * (1 - p * 0.5)).toFixed(3)})`;
      ctx.fillRect(winX, winY + winH * 0.24, winW, winH * 0.14);
      ctx.fillRect(winX, winY + winH * 0.68, winW, winH * 0.12);
    } else {
      ctx.filter = 'sepia(68%) hue-rotate(-26deg) saturate(122%) contrast(122%) brightness(92%)';
      drawCoverImage(ctx, mainEl, mW, mH, winX, winY, winW, winH, tpl, faceTrack, currentTime);
      ctx.filter = 'none';
    }
  } else {
    const grad = ctx.createRadialGradient(
      width / 2,
      height * 0.48,
      Math.min(width, height) * 0.08,
      width / 2,
      height * 0.5,
      Math.max(width, height) * 0.62,
    );
    grad.addColorStop(0, '#7e4338');
    grad.addColorStop(0.55, '#3b1c19');
    grad.addColorStop(1, '#140807');
    ctx.fillStyle = grad;
    ctx.fillRect(winX, winY, winW, winH);
  }

  // Soft dusty rose-sepia tonal wash + dark vignette
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = 'rgba(182, 118, 108, 0.28)';
  ctx.fillRect(winX, winY, winW, winH);
  ctx.restore();

  const vig = ctx.createRadialGradient(
    width / 2,
    winY + winH / 2,
    Math.min(winW, winH) * 0.30,
    width / 2,
    winY + winH / 2,
    Math.max(winW, winH) * 0.68,
  );
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(10, 2, 2, 0.72)');
  ctx.fillStyle = vig;
  ctx.fillRect(winX, winY, winW, winH);

  // Bold ~22px sinusoidal horizontal CRT scanlines (inside footage window ONLY)
  const scanTile = getVhs2ScanlineCanvas(width, height, Number(scan?.line_opacity ?? 0.30));
  if (scanTile) {
    const pat = ctx.createPattern(scanTile, 'repeat');
    if (pat) {
      ctx.save();
      ctx.fillStyle = pat;
      ctx.fillRect(winX, winY, winW, winH);
      ctx.restore();
    }
  }

  drawFilmGrain(ctx, winX, winY, winW, winH, 0.08, currentTime);
  ctx.restore();

  // Translucent 8-column film-strip mask letting warm blurred frame bleed through sprocket holes
  drawVhs2SprocketBarMask(ctx, width, height, topH, botH, winX, winY, winW, winH, winR, bleedAlpha);

  // When "Preview: merged.ass" switch is ON, render the exact merged.ass (EQ + channel.ass + subtitles)
  if (mode === 'preview' && previewMergedAss && mergedDoc) {
    drawAssSubtitlesAtTime(ctx, mergedDoc, currentTime, width, height);
    return;
  }

  // Optional live equalizer
  if (tpl.showEqualizer) {
    ctx.save();
    ctx.translate(width / 2 + tpl.eqXOffset, tpl.eqY);
    ctx.scale(tpl.eqScale, tpl.eqScale);
    drawEqualizerAtOrigin(ctx, eqConfig, frame);
    ctx.restore();
  }

  // Optional live subtitles preview
  if (mode === 'preview' && subtitleDoc) {
    drawAssSubtitlesAtTime(ctx, subtitleDoc, currentTime, width, height);
  }

  // Optional channel handle watermark
  if (tpl.showHandle && (tpl.handleText.trim() || (tpl.handleTopLine ?? '').trim())) {
    const gx = Math.round(tpl.handleX ?? width / 2);
    const gy = Math.round(tpl.handleY || height - botH / 2);
    const topLine = (tpl.handleTopLine ?? '@far').trim();
    const mainLine = tpl.handleText.trim();
    const hFs = Math.max(16, Math.round(botH * 0.22));
    const gap = Math.round(height * (48 / 1920));
    ctx.save();
    ctx.fillStyle = tpl.handleColor;
    ctx.globalAlpha = Math.max(0.4, tpl.handleOpacity);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (topLine) {
      ctx.font = `600 ${Math.max(13, Math.round(hFs * 0.82))}px ${tpl.handleFont}`;
      ctx.fillText(topLine, gx, gy - gap);
    }
    if (mainLine) {
      ctx.font = `600 ${hFs}px ${tpl.handleFont}`;
      ctx.fillText(mainLine, gx, gy);
    }
    ctx.restore();
  }
}
