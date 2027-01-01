import type { EqualizerConfig, SpectrumFrame } from '../types/equalizer';
import type { ShortsTemplateConfig } from '../types/template';
import {
  extractBlueprintOverlayConfig,
  hexToRgbTuple,
  type VideoStyleBlueprint,
} from '../types/videoStyle';
import { drawEqualizerAtOrigin } from './eqDraw';
import {
  computeVideoCropRect,
  type ParsedFaceTrack,
  resolveFaceTargetAtTime,
} from './faceFraming';
import {
  drawAssSubtitlesAtTime,
  type ParsedPreviewSubtitleDoc,
} from './assSubtitlePreview';

export interface BlueprintSceneOptions {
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
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

/**
 * Generates deterministic torn-paper edge points across the full canvas width
 * so the preview Canvas and PNG overlay export stay identical across frames.
 */
function buildTornBandPath(
  ctx: CanvasRenderingContext2D,
  w: number,
  yTop: number,
  yBot: number,
  jitterPx: number,
  seed: number,
) {
  const rng = seededRand(seed);
  const steps = Math.max(24, Math.min(72, Math.round(w / 24)));
  ctx.beginPath();
  ctx.moveTo(0, yTop + (rng() - 0.5) * jitterPx * 2);
  for (let i = 1; i <= steps; i++) {
    const x = (i / steps) * w;
    const tearSpike = rng() > 0.9 ? (rng() > 0.5 ? jitterPx * 1.45 : -jitterPx * 1.2) : 0;
    const y = yTop + (rng() - 0.5) * jitterPx * 2 + tearSpike;
    ctx.lineTo(x, y);
  }
  for (let i = steps; i >= 0; i--) {
    const x = (i / steps) * w;
    const tearSpike = rng() > 0.9 ? (rng() > 0.5 ? jitterPx * 1.45 : -jitterPx * 1.2) : 0;
    const y = yBot + (rng() - 0.5) * jitterPx * 2 + tearSpike;
    ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawTornBandOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  yTop: number,
  yBot: number,
  fillColor: string,
  opacity: number,
  shadowColor: string,
  jitterPx: number,
  seed: number,
) {
  const [sr, sg, sb] = hexToRgbTuple(shadowColor, [10, 18, 8]);
  const [fr, fg, fb] = hexToRgbTuple(fillColor, [15, 80, 105]);

  ctx.save();
  ctx.translate(0, Math.max(4, Math.round((yBot - yTop) * 0.04)));
  buildTornBandPath(ctx, w, yTop, yBot, jitterPx * 1.05, seed + 17);
  ctx.fillStyle = `rgba(${sr}, ${sg}, ${sb}, ${(Math.min(1, opacity) * 0.52).toFixed(3)})`;
  ctx.fill();
  ctx.restore();

  ctx.save();
  buildTornBandPath(ctx, w, yTop, yBot, jitterPx, seed);
  ctx.fillStyle = `rgba(${fr}, ${fg}, ${fb}, ${opacity.toFixed(3)})`;
  ctx.fill();
  ctx.restore();
}

function drawWatermarkPair(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  tpl: ShortsTemplateConfig,
  opacity: number,
  textHeightRatio: number,
  yRatio: number,
  leftRange: [number, number],
  rightRange: [number, number],
) {
  if (!tpl.showHandle) return;
  const leftText = (tpl.handleTopLine || '').trim();
  const rightText = (tpl.handleText || '').trim();
  if (!leftText && !rightText) return;
  const fontPx = Math.max(16, Math.round(h * textHeightRatio));
  const y = Math.round(h * yRatio);
  ctx.save();
  ctx.globalAlpha = Math.max(0.1, Math.min(1, opacity));
  ctx.font = `600 ${fontPx}px ui-monospace, "SF Mono", "Vazirmatn", "Roboto", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#FFFFFF';
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 4;
  if (leftText) {
    ctx.textAlign = 'center';
    const lx = w * ((leftRange[0] + leftRange[1]) / 2);
    ctx.fillText(leftText, lx, y);
  }
  if (rightText) {
    ctx.textAlign = 'center';
    const rx = w * ((rightRange[0] + rightRange[1]) / 2);
    ctx.fillText(rightText, rx, y);
  }
  ctx.restore();
}

/**
 * Renders any custom pasted JSON `rendererKind: 'blueprint'` theme faithfully in preview and
 * transparent PNG overlay export (never falls back to the Music Player frosted-glass card).
 */
export function renderBlueprintScene(opts: BlueprintSceneOptions) {
  const {
    ctx,
    tpl,
    blueprint,
    eqConfig,
    frame,
    mainEl,
    faceTrack,
    currentTime,
    mode,
    subtitleDoc,
    previewMergedAss,
    mergedDoc,
  } = opts;
  const w = tpl.width;
  const h = tpl.height;
  const bp = extractBlueprintOverlayConfig(blueprint);

  ctx.save();
  ctx.clearRect(0, 0, w, h);

  if (mode === 'preview') {
    const [shR, shG, shB] = hexToRgbTuple(bp.gradeShadowsHex, [32, 42, 58]);
    ctx.fillStyle = `rgb(${Math.max(8, shR - 12)}, ${Math.max(10, shG - 14)}, ${Math.max(16, shB - 14)})`;
    ctx.fillRect(0, 0, w, h);

    if (mainEl) {
      const srcW =
        mainEl instanceof HTMLVideoElement ? mainEl.videoWidth : mainEl.naturalWidth || mainEl.width;
      const srcH =
        mainEl instanceof HTMLVideoElement
          ? mainEl.videoHeight
          : mainEl.naturalHeight || mainEl.height;
      if (srcW > 0 && srcH > 0) {
        let zoom = tpl.videoZoom;
        if (bp.hasSlowPushIn && bp.pushInDurationSec > 0) {
          const cycle = (Math.max(0, currentTime) % bp.pushInDurationSec) / bp.pushInDurationSec;
          const pushScale = bp.pushInScaleStart + (bp.pushInScaleEnd - bp.pushInScaleStart) * cycle;
          zoom = Math.max(1.0, zoom * pushScale);
        }
        const activeTarget =
          tpl.videoFrameMode === 'auto-face' ? resolveFaceTargetAtTime(faceTrack, currentTime) : null;
        if (tpl.videoFit === 'contain') {
          const srcRatio = srcW / srcH;
          const dstRatio = w / h;
          let dw = w;
          let dh = h;
          if (srcRatio > dstRatio) dh = w / srcRatio;
          else dw = h * srcRatio;
          ctx.drawImage(mainEl, (w - dw) / 2, (h - dh) / 2, dw, dh);
        } else {
          const crop = computeVideoCropRect({
            srcW,
            srcH,
            dstW: w,
            dstH: h,
            zoom,
            offsetXPercent: tpl.videoOffsetX,
            offsetYPercent: tpl.videoOffsetY,
            autoFaceTarget: activeTarget,
            headroomBias: tpl.faceHeadroomBias,
          });
          ctx.drawImage(mainEl, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h);
        }
      }
    } else {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, bp.gradeShadowsHex);
      grad.addColorStop(0.55, '#1b2b3d');
      grad.addColorStop(1, '#0e1621');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.font = `600 ${Math.round(w * 0.032)}px "Inter", "Vazirmatn", sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(blueprint.name, w / 2, h * 0.34);
      ctx.font = `400 ${Math.round(w * 0.022)}px "Inter", sans-serif`;
      ctx.fillStyle = 'rgba(184,196,216,0.55)';
      ctx.fillText('Custom Blueprint Theme · Full-Frame Broadcast', w / 2, h * 0.385);
      ctx.restore();
    }

    if (bp.hasCoolGrade) {
      const [sr, sg, sb] = hexToRgbTuple(bp.gradeShadowsHex, [32, 42, 58]);
      const [hr, hg, hb] = hexToRgbTuple(bp.gradeHighlightsHex, [184, 196, 216]);
      ctx.save();
      ctx.fillStyle = `rgba(${sr}, ${sg}, ${sb}, 0.14)`;
      ctx.fillRect(0, 0, w, h);
      const hiGrad = ctx.createLinearGradient(0, 0, 0, h * 0.45);
      hiGrad.addColorStop(0, `rgba(${hr}, ${hg}, ${hb}, 0.10)`);
      hiGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = hiGrad;
      ctx.fillRect(0, 0, w, h * 0.45);
      ctx.restore();
    }
  }

  // Persistent torn caption band (present in both preview and transparent PNG overlay export)
  if (bp.hasTornBand) {
    const yTop = Math.round(h * bp.bandTopRatio);
    const yBot = Math.round(h * bp.bandBottomRatio);
    const jitterPx = Math.max(4, Math.round((yBot - yTop) * Math.max(0.055, bp.bandJitterRatio * 2.1)));
    drawTornBandOverlay(
      ctx,
      w,
      yTop,
      yBot,
      bp.bandColor,
      bp.bandOpacity,
      bp.bandShadowColor,
      jitterPx,
      4091,
    );
  }

  // Intro torn yellow banner (visible only during the opening intro window in preview)
  if (mode === 'preview' && bp.hasIntroBanner && currentTime < bp.introBannerDurSec) {
    const yTop = Math.round(h * bp.introBannerTopRatio);
    const yBot = Math.round(h * bp.introBannerBottomRatio);
    const jitterPx = Math.max(5, Math.round((yBot - yTop) * 0.08));
    drawTornBandOverlay(
      ctx,
      w,
      yTop,
      yBot,
      bp.introBannerColor,
      0.96,
      '#0A1208',
      jitterPx,
      9127,
    );
    const title = (tpl.outroTitle || blueprint.name).trim();
    if (title) {
      ctx.save();
      ctx.fillStyle = bp.introBannerTextColor;
      ctx.font = `800 ${Math.max(22, Math.round(h * bp.introBannerTextHeightRatio * 0.65))}px "Vazirmatn", "Inter", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(title, w / 2, (yTop + yBot) / 2, Math.round(w * 0.9));
      ctx.restore();
    }
  }

  if (bp.hasWatermarkPair) {
    drawWatermarkPair(
      ctx,
      w,
      h,
      tpl,
      bp.watermarkOpacity,
      bp.watermarkTextHeightRatio,
      bp.watermarkYRatio,
      bp.watermarkLeftRange,
      bp.watermarkRightRange,
    );
  }

  if (mode === 'preview') {
    if (tpl.showEqualizer && !previewMergedAss) {
      ctx.save();
      const eqCenterX = w / 2 + (tpl.eqXOffset || 0);
      ctx.translate(eqCenterX, tpl.eqY);
      ctx.scale(tpl.eqScale, tpl.eqScale);
      drawEqualizerAtOrigin(ctx, eqConfig, frame);
      ctx.restore();
    }

    if (previewMergedAss && mergedDoc) {
      drawAssSubtitlesAtTime(ctx, mergedDoc, currentTime, w, h);
    } else if (subtitleDoc && subtitleDoc.events.length > 0) {
      drawAssSubtitlesAtTime(ctx, subtitleDoc, currentTime, w, h);
    } else if (bp.hasTypewriterCaptions) {
      const cy = Math.round(h * bp.captionCenterYRatio);
      const fontPx = Math.max(24, Math.round(h * bp.captionFontRatio));
      ctx.save();
      ctx.fillStyle = bp.captionColor;
      ctx.font = `800 ${fontPx}px "Vazirmatn", "Vazir", "Tahoma", "Inter", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 4;
      const sampleText = bp.captionRtl ? 'نمونه زیرنویس تایپ‌رایتر' : 'Typewriter Caption Preview';
      ctx.fillText(sampleText, w / 2, cy, Math.round(w * 0.9));
      ctx.restore();
    }
  }

  ctx.restore();
}
