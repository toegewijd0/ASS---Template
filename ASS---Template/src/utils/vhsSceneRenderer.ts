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

  // Optional live equalizer positioned with eqXOffset / eqY / eqScale
  if (tpl.showEqualizer) {
    ctx.save();
    ctx.translate(width / 2 + tpl.eqXOffset, tpl.eqY);
    ctx.scale(tpl.eqScale, tpl.eqScale);
    drawEqualizerAtOrigin(ctx, eqConfig, frame);
    ctx.restore();
  }

  // Subtitles: either finalized .ass document OR preview sample highlight-bar caption
  if (subtitleDoc) {
    drawAssSubtitlesAtTime(ctx, subtitleDoc, currentTime, width, height);
  } else if (captionStyle) {
    const fsRatio = Number(captionStyle.font_size_ratio_of_width ?? 0.055);
    const fs = Math.max(20, Math.round(Math.min(width, height * 1.1) * fsRatio * (width > height ? 0.62 : 1)));
    const textCol = String(captionStyle.text_color ?? '#f5f5f5');
    const boxCol = String(captionStyle.highlight_box_color ?? '#5a0f0f');
    const sampleLine = 'Sample highlight-bar caption';
    ctx.save();
    ctx.font = `800 ${fs}px "Plus Jakarta Sans", sans-serif`;
    const tw = ctx.measureText(sampleLine).width;
    const padX = Math.round(fs * 0.42);
    const padY = Math.round(fs * 0.22);
    const boxW = tw + padX * 2;
    const boxH = fs + padY * 2;
    const boxY = winY + winH - boxH - Math.round(winH * 0.08);
    ctx.fillStyle = boxCol;
    ctx.fillRect((width - boxW) / 2, boxY, boxW, boxH);
    ctx.fillStyle = textCol;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sampleLine, width / 2, boxY + boxH / 2);
    ctx.restore();
  }

  // Watermark logo/handle centered inside bottom strip below footage window
  // (overlay mode omits it: the handle ships as its own Dialogue line in the EQ .ass)
  if (mode === 'preview' && tpl.showHandle && tpl.handleText.trim()) {
    ctx.save();
    ctx.fillStyle = tpl.handleColor;
    ctx.globalAlpha = Math.max(0.4, tpl.handleOpacity);
    const hFs = Math.max(16, Math.round(borderH * 0.22));
    ctx.font = `600 ${hFs}px ${tpl.handleFont}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tpl.handleText.trim(), width / 2, height - borderH / 2);
    ctx.restore();
  }
}
