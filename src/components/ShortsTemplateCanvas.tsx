import { useEffect, useImperativeHandle, useMemo, useRef, forwardRef } from 'react';
import type { EqualizerConfig, SpectrumFrame } from '../types/equalizer';
import {
  computeShortsCardLayout,
  type BackgroundLayer,
  type BgBlendMode,
  type MediaFitMode,
  type ShortsTemplateConfig,
} from '../types/template';
import { drawEqualizerAtOrigin, drawRoundedRectFill, drawRoundedRectPath } from '../utils/eqDraw';
import {
  computeAdaptiveFaceZoom,
  computeVideoCropRect,
  getBaselineFaceHeight,
  type ParsedFaceTrack,
  resolveFaceTargetAtTime,
} from '../utils/faceFraming';
import { drawMotionBackground } from '../utils/motionBackgrounds';
import {
  drawAssSubtitlesAtTime,
  parseAssForPreview,
  type ParsedPreviewSubtitleDoc,
} from '../utils/assSubtitlePreview';
import { isVhsRendererKind, type VideoStyleBlueprint } from '../types/videoStyle';
import { renderVhs2BlueprintScene, renderVhsBlueprintScene } from '../utils/vhsSceneRenderer';
import { renderBlueprintScene } from '../utils/blueprintStyleRenderer';
import { renderTafsirCinemaScene } from '../utils/tafsirCinemaRenderer';
import type { EnginePyPlan } from '../types/enginePy';
import type { ChannelAssPreset } from '../utils/channelAss';

export interface MediaSourceHandle {
  type: 'image' | 'video';
  url: string;
  name: string;
  file?: File;
  fallbackImageUrl?: string;
  streamPath?: string;
}

export interface MediaDimensions {
  width: number;
  height: number;
  duration?: number;
}

export interface ShortsTemplateCanvasHandle {
  exportPng: (mode: 'preview' | 'overlay') => void;
  renderPngDataUrl: (mode: 'preview' | 'overlay') => string | null;
  renderPngBlob: (mode: 'preview' | 'overlay') => Promise<Blob | null>;
  renderBgFrameBlob: () => Promise<Blob | null>;
  captureMainFrameDataUrl: () => string | null;
}

interface ShortsTemplateCanvasProps {
  template: ShortsTemplateConfig;
  eqConfig: EqualizerConfig;
  frame: SpectrumFrame | null;
  progressRatio: number;
  bgMedia: MediaSourceHandle | null;
  mainMedia: MediaSourceHandle | null;
  faceTrack: ParsedFaceTrack | null;
  isPlaying: boolean;
  currentTime: number;
  effectiveDuration?: number;
  videoStyle?: VideoStyleBlueprint | null;
  finalizedSubtitleAss?: string | null;
  previewMergedAss?: boolean;
  mergedAssText?: string | null;
  channelPreset?: ChannelAssPreset | null;
  subtitleFontRevision?: number;
  enginePyPlan?: EnginePyPlan | null;
  onMediaMeta?: (slot: 'bg' | 'main', meta: MediaDimensions) => void;
  onMediaError?: (slot: 'bg' | 'main', error: string) => void;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

function drawFittedMedia(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  dstX: number,
  dstY: number,
  dstW: number,
  dstH: number,
  fit: MediaFitMode,
) {
  if (srcW <= 0 || srcH <= 0) return;
  const srcRatio = srcW / srcH;
  const dstRatio = dstW / dstH;
  if (fit === 'contain') {
    let dw = dstW;
    let dh = dstH;
    if (srcRatio > dstRatio) {
      dh = dstW / srcRatio;
    } else {
      dw = dstH * srcRatio;
    }
    ctx.drawImage(source, dstX + (dstW - dw) / 2, dstY + (dstH - dh) / 2, dw, dh);
  } else {
    let sw = srcW;
    let sh = srcH;
    if (srcRatio > dstRatio) {
      sw = srcH * dstRatio;
    } else {
      sh = srcW / dstRatio;
    }
    const sx = (srcW - sw) / 2;
    const sy = (srcH - sh) / 2;
    ctx.drawImage(source, sx, sy, sw, sh, dstX, dstY, dstW, dstH);
  }
}

function drawDefaultBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // Subtle moody warm-pillar atmospheric gradient evoking the Shorts aesthetic
  const base = ctx.createLinearGradient(0, 0, w, h);
  base.addColorStop(0, '#0F161D');
  base.addColorStop(0.52, '#1A1C1F');
  base.addColorStop(1, '#261E16');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  // Soft vertical golden light beam right-of-center
  const beam = ctx.createLinearGradient(w * 0.25, 0, w * 0.9, 0);
  beam.addColorStop(0, 'rgba(218, 178, 126, 0)');
  beam.addColorStop(0.45, 'rgba(196, 152, 102, 0.22)');
  beam.addColorStop(0.68, 'rgba(232, 194, 144, 0.42)');
  beam.addColorStop(0.84, 'rgba(196, 152, 102, 0.16)');
  beam.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = beam;
  ctx.fillRect(0, 0, w, h);

  // Warm ambient glow floor
  const floor = ctx.createRadialGradient(w * 0.56, h * 0.88, w * 0.05, w * 0.55, h * 0.85, w * 0.72);
  floor.addColorStop(0, 'rgba(235, 198, 148, 0.36)');
  floor.addColorStop(0.5, 'rgba(130, 100, 72, 0.16)');
  floor.addColorStop(1, 'rgba(14, 14, 15, 0.45)');
  ctx.fillStyle = floor;
  ctx.fillRect(0, 0, w, h);
}

function drawAirplayWaves(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  opacity: number,
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.globalAlpha = opacity * 0.8;
  ctx.lineCap = 'round';

  // Concentric broadcast rings
  const rings = [0.46, 0.72, 0.98];
  ctx.lineWidth = Math.max(2, r * 0.085);
  rings.forEach((factor, idx) => {
    const rad = r * factor;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, Math.PI * 0.72, Math.PI * 2.28);
    ctx.stroke();
    if (idx === 0) {
      // center dot
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.13, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  // small upward triangle at base
  ctx.beginPath();
  ctx.moveTo(cx, cy + r * 0.25);
  ctx.lineTo(cx - r * 0.26, cy + r * 0.85);
  ctx.lineTo(cx + r * 0.26, cy + r * 0.85);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTransportIcon(
  ctx: CanvasRenderingContext2D,
  kind: 'prev' | 'next' | 'pause' | 'play',
  cx: number,
  cy: number,
  size: number,
  color: string,
  opacity: number,
) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.globalAlpha = opacity;
  if (kind === 'pause') {
    const barW = size * 0.3;
    const barH = size * 1.15;
    const gap = size * 0.26;
    drawRoundedRectFill(ctx, cx - gap / 2 - barW, cy - barH / 2, barW, barH, barW * 0.25);
    drawRoundedRectFill(ctx, cx + gap / 2, cy - barH / 2, barW, barH, barW * 0.25);
  } else if (kind === 'play') {
    ctx.beginPath();
    ctx.moveTo(cx - size * 0.42, cy - size * 0.56);
    ctx.lineTo(cx + size * 0.56, cy);
    ctx.lineTo(cx - size * 0.42, cy + size * 0.56);
    ctx.closePath();
    ctx.fill();
  } else {
    const dir = kind === 'next' ? 1 : -1;
    const triW = size * 0.54;
    const triH = size * 0.44;
    // Double rounded triangles matching iOS player
    for (const offset of [-triW * 0.48, triW * 0.42]) {
      const ox = cx + dir * offset;
      ctx.beginPath();
      ctx.moveTo(ox - dir * (triW * 0.5), cy - triH);
      ctx.lineTo(ox + dir * (triW * 0.5), cy);
      ctx.lineTo(ox - dir * (triW * 0.5), cy + triH);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawSpeakerIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  loud: boolean,
  color: string,
  opacity: number,
) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.globalAlpha = opacity * 0.72;
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.45, cy - size * 0.22);
  ctx.lineTo(cx - size * 0.16, cy - size * 0.22);
  ctx.lineTo(cx + size * 0.14, cy - size * 0.48);
  ctx.lineTo(cx + size * 0.14, cy + size * 0.48);
  ctx.lineTo(cx - size * 0.16, cy + size * 0.22);
  ctx.lineTo(cx - size * 0.45, cy + size * 0.22);
  ctx.closePath();
  ctx.fill();

  ctx.lineWidth = Math.max(1.5, size * 0.1);
  ctx.lineCap = 'round';
  if (loud) {
    for (const rf of [0.34, 0.58]) {
      ctx.beginPath();
      ctx.arc(cx + size * 0.12, cy, size * rf, -Math.PI * 0.32, Math.PI * 0.32);
      ctx.stroke();
    }
  } else {
    ctx.beginPath();
    ctx.arc(cx + size * 0.12, cy, size * 0.3, -Math.PI * 0.28, Math.PI * 0.28);
    ctx.stroke();
  }
  ctx.restore();
}

function computeAudioEnergy(frame: SpectrumFrame | null): number {
  if (!frame || frame.values.length === 0) return 0;
  // Emphasize low-mid kick/voice bands for gentle atmospheric pulse
  const count = Math.min(12, frame.values.length);
  let sum = 0;
  for (let i = 0; i < count; i++) sum += frame.values[i];
  return Math.max(0, Math.min(1, sum / count));
}

function drawActiveBackdrop(
  ctx: CanvasRenderingContext2D,
  tpl: ShortsTemplateConfig,
  bgEl: HTMLImageElement | HTMLVideoElement | null,
  hasBgDrawable: boolean,
  bgSrcW: number,
  bgSrcH: number,
  motionTimeSec: number,
  audioEnergy: number,
) {
  const { width, height } = tpl;
  if (tpl.bgMode === 'none') {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    return;
  }
  if (tpl.bgMode === 'custom' && hasBgDrawable && bgEl) {
    drawFittedMedia(ctx, bgEl, bgSrcW, bgSrcH, 0, 0, width, height, tpl.bgFit);
  } else if (tpl.bgMode === 'motion') {
    drawMotionBackground(ctx, width, height, motionTimeSec, {
      style: tpl.motionBgStyle,
      baseColor: tpl.motionBgBaseColor,
      accentColor: tpl.motionBgAccentColor,
      speed: tpl.motionBgSpeed,
      intensity: tpl.motionBgIntensity,
      audioEnergy: tpl.motionBgAudioReactive ? audioEnergy : 0,
    });
  } else if (tpl.bgMode === 'default' || !hasBgDrawable) {
    drawDefaultBackdrop(ctx, width, height);
  } else if (bgEl) {
    drawFittedMedia(ctx, bgEl, bgSrcW, bgSrcH, 0, 0, width, height, tpl.bgFit);
  }
}

function mapBlendModeToCanvas(mode: BgBlendMode): GlobalCompositeOperation {
  switch (mode) {
    case 'screen':
      return 'screen';
    case 'multiply':
      return 'multiply';
    case 'overlay':
      return 'overlay';
    case 'lighten':
      return 'lighten';
    case 'darken':
      return 'darken';
    default:
      return 'source-over';
  }
}

function drawOverlayBgLayers(
  ctx: CanvasRenderingContext2D,
  tpl: ShortsTemplateConfig,
  layerEls: Map<string, HTMLImageElement | HTMLVideoElement>,
  motionTimeSec: number,
  audioEnergy: number,
) {
  const layers: BackgroundLayer[] = Array.isArray(tpl.bgLayers) ? tpl.bgLayers : [];
  if (layers.length === 0) return;
  const { width, height } = tpl;

  for (const layer of layers) {
    if (!layer || layer.enabled === false) continue;
    const opacity = Math.max(0, Math.min(1, Number(layer.opacity ?? 0.5)));
    if (opacity <= 0.001) continue;

    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.globalCompositeOperation = mapBlendModeToCanvas(layer.blendMode || 'normal');
    if (layer.mode === 'custom' && (layer.blur ?? 0) > 0) {
      ctx.filter = `blur(${layer.blur}px)`;
    }

    if (layer.mode === 'motion') {
      drawMotionBackground(ctx, width, height, motionTimeSec, {
        style: layer.motionStyle || tpl.motionBgStyle,
        baseColor: layer.baseColor || tpl.motionBgBaseColor,
        accentColor: layer.accentColor || tpl.motionBgAccentColor,
        speed: layer.speed ?? tpl.motionBgSpeed,
        intensity: layer.intensity ?? tpl.motionBgIntensity,
        audioEnergy: tpl.motionBgAudioReactive ? audioEnergy : 0,
      });
    } else if (layer.mode === 'default') {
      drawDefaultBackdrop(ctx, width, height);
    } else {
      const el = layerEls.get(layer.id);
      const ready = Boolean(
        el &&
          ((el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0) ||
            (el instanceof HTMLVideoElement && el.readyState >= 2 && el.videoWidth > 0)),
      );
      if (ready && el) {
        const sw = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
        const sh = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
        drawFittedMedia(ctx, el, sw, sh, 0, 0, width, height, layer.fit || 'cover');
      }
    }
    ctx.restore();

    if ((layer.dim ?? 0) > 0) {
      ctx.save();
      ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.85, (layer.dim ?? 0) * opacity)})`;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  }
}

function renderShortsScene(
  ctx: CanvasRenderingContext2D,
  tpl: ShortsTemplateConfig,
  eqConfig: EqualizerConfig,
  frame: SpectrumFrame | null,
  progressRatio: number,
  bgEl: HTMLImageElement | HTMLVideoElement | null,
  mainEl: HTMLImageElement | HTMLVideoElement | null,
  faceTrack: ParsedFaceTrack | null,
  currentTime: number,
  motionTimeSec: number,
  mode: 'preview' | 'overlay',
  subtitleDoc: ParsedPreviewSubtitleDoc | null = null,
  previewMergedAss = false,
  mergedDoc: ParsedPreviewSubtitleDoc | null = null,
  channelPreset: ChannelAssPreset | null = null,
  layerEls: Map<string, HTMLImageElement | HTMLVideoElement> | null = null,
) {
  const { width, height } = tpl;
  const layout = computeShortsCardLayout(tpl);
  const audioEnergy = computeAudioEnergy(frame);

  ctx.clearRect(0, 0, width, height);

  const hasBgDrawable = Boolean(
    bgEl &&
      ((bgEl instanceof HTMLImageElement && bgEl.complete && bgEl.naturalWidth > 0) ||
        (bgEl instanceof HTMLVideoElement && bgEl.readyState >= 2 && bgEl.videoWidth > 0)),
  );
  const bgSrcW = bgEl instanceof HTMLVideoElement ? bgEl.videoWidth : bgEl?.naturalWidth ?? 0;
  const bgSrcH = bgEl instanceof HTMLVideoElement ? bgEl.videoHeight : bgEl?.naturalHeight ?? 0;

  if (mode === 'preview') {
    // 1. Background: motion graphics, custom image/video, default backdrop, or disabled (solid black)
    if (tpl.bgMode === 'none') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);
    } else {
      ctx.save();
      if (tpl.bgMode === 'custom' && tpl.bgBlur > 0) {
        ctx.filter = `blur(${tpl.bgBlur}px)`;
      }
      drawActiveBackdrop(ctx, tpl, bgEl, hasBgDrawable, bgSrcW, bgSrcH, motionTimeSec, audioEnergy);
      ctx.restore();

      if (tpl.bgDim > 0) {
        ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.85, tpl.bgDim)})`;
        ctx.fillRect(0, 0, width, height);
      }
    }
    if (layerEls && (tpl.bgLayers?.length ?? 0) > 0) {
      drawOverlayBgLayers(ctx, tpl, layerEls, motionTimeSec, audioEnergy);
    }
  }

  // 2. Frosted glass card
  ctx.save();
  drawRoundedRectPath(ctx, layout.card.x, layout.card.y, layout.card.w, layout.card.h, tpl.cardRadius);
  ctx.clip();

  if (mode === 'preview' && tpl.cardBlur > 0 && tpl.bgMode !== 'none') {
    if (tpl.bgMode === 'motion') {
      // Motion backgrounds are already smooth atmospheric gradients; use a subtle frosted highlight instead of blurring twice per frame
      const frost = ctx.createLinearGradient(
        layout.card.x,
        layout.card.y,
        layout.card.x,
        layout.card.y + layout.card.h,
      );
      const blurStrength = Math.min(1, tpl.cardBlur / 45);
      frost.addColorStop(0, `rgba(255, 255, 255, ${(0.08 + blurStrength * 0.1).toFixed(3)})`);
      frost.addColorStop(1, `rgba(255, 255, 255, ${(0.02 + blurStrength * 0.04).toFixed(3)})`);
      ctx.fillStyle = frost;
      ctx.fillRect(layout.card.x, layout.card.y, layout.card.w, layout.card.h);
    } else {
      ctx.save();
      ctx.filter = `blur(${tpl.cardBlur}px)`;
      drawActiveBackdrop(ctx, tpl, bgEl, hasBgDrawable, bgSrcW, bgSrcH, motionTimeSec, audioEnergy);
      ctx.restore();
    }
    if (tpl.bgDim > 0) {
      ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.85, tpl.bgDim * 0.65)})`;
      ctx.fillRect(layout.card.x, layout.card.y, layout.card.w, layout.card.h);
    }
  }

  // Translucent frosted glass tint fill
  ctx.fillStyle = hexToRgba(tpl.cardTint, tpl.cardOpacity);
  ctx.fillRect(layout.card.x, layout.card.y, layout.card.w, layout.card.h);
  ctx.restore();

  // Subtle rim border around card
  if (tpl.cardBorderOpacity > 0) {
    ctx.save();
    drawRoundedRectPath(ctx, layout.card.x, layout.card.y, layout.card.w, layout.card.h, tpl.cardRadius);
    ctx.strokeStyle = `rgba(255, 255, 255, ${tpl.cardBorderOpacity})`;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  // 3. Left Main Video Rectangle Frame
  if (mode === 'overlay') {
    // Punch a crisp transparent window where the foreground speaker video sits underneath
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    drawRoundedRectFill(
      ctx,
      layout.video.x,
      layout.video.y,
      layout.video.w,
      layout.video.h,
      tpl.videoRadius,
    );
    ctx.restore();
  } else {
    ctx.save();
    drawRoundedRectPath(
      ctx,
      layout.video.x,
      layout.video.y,
      layout.video.w,
      layout.video.h,
      tpl.videoRadius,
    );
    ctx.clip();

    const hasMainDrawable =
      mainEl &&
      ((mainEl instanceof HTMLImageElement && mainEl.complete && mainEl.naturalWidth > 0) ||
        (mainEl instanceof HTMLVideoElement && mainEl.readyState >= 2 && mainEl.videoWidth > 0));
    if (hasMainDrawable && mainEl) {
      const mW = mainEl instanceof HTMLVideoElement ? mainEl.videoWidth : mainEl.naturalWidth;
      const mH = mainEl instanceof HTMLVideoElement ? mainEl.videoHeight : mainEl.naturalHeight;
      const activeTarget =
        tpl.videoFrameMode === 'auto-face' ? resolveFaceTargetAtTime(faceTrack, currentTime) : null;
      const baselineFh =
        tpl.videoFrameMode === 'auto-face' ? getBaselineFaceHeight(faceTrack) : null;
      const adaptiveResult =
        tpl.videoFrameMode === 'auto-face' && activeTarget
          ? computeAdaptiveFaceZoom({
              target: activeTarget,
              baselineFaceHeight: baselineFh,
              baseZoom: tpl.videoZoom,
              autoScaleMatch: tpl.autoFaceScaleMatch,
              scaleMode: tpl.faceScaleMode,
              targetHeightRatio: tpl.faceTargetHeightRatio,
              minZoom: tpl.faceMinZoom,
              maxZoom: tpl.faceMaxZoom,
              sensitivity: tpl.faceScaleSensitivity,
            })
          : null;
      if (tpl.videoFit === 'contain') {
        drawFittedMedia(
          ctx,
          mainEl,
          mW,
          mH,
          layout.video.x,
          layout.video.y,
          layout.video.w,
          layout.video.h,
          'contain',
        );
      } else {
        const crop = computeVideoCropRect({
          srcW: mW,
          srcH: mH,
          dstW: layout.video.w,
          dstH: layout.video.h,
          zoom: tpl.videoZoom,
          effectiveZoom: adaptiveResult?.zoom,
          offsetXPercent: tpl.videoOffsetX,
          offsetYPercent: tpl.videoOffsetY,
          autoFaceTarget: activeTarget,
          headroomBias: tpl.faceHeadroomBias,
        });
        ctx.drawImage(
          mainEl,
          crop.sx,
          crop.sy,
          crop.sw,
          crop.sh,
          layout.video.x,
          layout.video.y,
          layout.video.w,
          layout.video.h,
        );
        if (mode === 'preview' && tpl.videoFrameMode === 'auto-face' && tpl.showFaceGuide && activeTarget) {
          const fx = layout.video.x + ((activeTarget.cx * mW - crop.sx) / crop.sw) * layout.video.w;
          const fy = layout.video.y + ((activeTarget.cy * mH - crop.sy) / crop.sh) * layout.video.h;
          ctx.save();
          if (activeTarget.fw && activeTarget.fh) {
            const bw = ((activeTarget.fw * mW) / crop.sw) * layout.video.w;
            const bh = ((activeTarget.fh * mH) / crop.sh) * layout.video.h;
            ctx.strokeStyle = 'rgba(246, 184, 107, 0.72)';
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 4]);
            ctx.strokeRect(fx - bw / 2, fy - bh / 2, bw, bh);
            ctx.setLineDash([]);
          }
          ctx.strokeStyle = 'rgba(232, 106, 51, 0.9)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(fx, fy, 14, 0, Math.PI * 2);
          ctx.stroke();
          if (adaptiveResult) {
            const badgeText =
              tpl.autoFaceScaleMatch && adaptiveResult.detectedFh
                ? `S${activeTarget.sceneIndex + 1} · scale ${adaptiveResult.scaleRatio.toFixed(2)}× → ${adaptiveResult.zoom.toFixed(2)}×`
                : `S${activeTarget.sceneIndex + 1} · ${adaptiveResult.zoom.toFixed(2)}×`;
            ctx.font = '600 16px "JetBrains Mono", monospace';
            const tw = ctx.measureText(badgeText).width;
            const bx = Math.max(layout.video.x + 8, Math.min(layout.video.x + layout.video.w - tw - 20, layout.video.x + 10));
            const by = layout.video.y + 10;
            ctx.fillStyle = 'rgba(17, 19, 21, 0.82)';
            drawRoundedRectFill(ctx, bx, by, tw + 16, 26, 6);
            ctx.fillStyle = '#F6B86B';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(badgeText, bx + 8, by + 13);
          }
          ctx.restore();
        }
      }
    } else {
      // Studio placeholder for foreground speaker clip
      const ph = ctx.createLinearGradient(
        layout.video.x,
        layout.video.y,
        layout.video.x + layout.video.w,
        layout.video.y + layout.video.h,
      );
      ph.addColorStop(0, '#22282E');
      ph.addColorStop(1, '#14171A');
      ctx.fillStyle = ph;
      ctx.fillRect(layout.video.x, layout.video.y, layout.video.w, layout.video.h);

      ctx.fillStyle = 'rgba(230, 233, 237, 0.55)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '600 24px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        'Main Video Frame',
        layout.video.x + layout.video.w / 2,
        layout.video.y + layout.video.h / 2 - 14,
      );
      ctx.fillStyle = 'rgba(139, 147, 158, 0.72)';
      ctx.font = '500 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        `${layout.video.w} × ${layout.video.h}`,
        layout.video.x + layout.video.w / 2,
        layout.video.y + layout.video.h / 2 + 18,
      );
    }
    ctx.restore();
  }

  // 4. Right-side Now-Playing Controls
  if (tpl.showPlayerControls) {
    const cColor = tpl.controlColor;
    const cOp = tpl.controlOpacity;

    if (tpl.deviceLabel.trim()) {
      ctx.save();
      ctx.fillStyle = cColor;
      ctx.globalAlpha = cOp * 0.72;
      ctx.font = `500 ${Math.round(tpl.cardHeight * 0.044)}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(tpl.deviceLabel.trim(), layout.labelPos.x, layout.labelPos.y);
      ctx.restore();
    }

    if (tpl.showAirplayIcon) {
      drawAirplayWaves(
        ctx,
        layout.airplayCenter.x,
        layout.airplayCenter.y,
        layout.airplayCenter.r,
        cColor,
        cOp,
      );
    }

    if (tpl.showProgressBar) {
      ctx.save();
      ctx.fillStyle = cColor;
      ctx.globalAlpha = cOp * 0.36;
      drawRoundedRectFill(
        ctx,
        layout.progressBar.x,
        layout.progressBar.y,
        layout.progressBar.w,
        layout.progressBar.h,
        layout.progressBar.h / 2,
      );
      const prog = Math.max(0.02, Math.min(1, progressRatio));
      ctx.globalAlpha = cOp * 0.92;
      drawRoundedRectFill(
        ctx,
        layout.progressBar.x,
        layout.progressBar.y,
        Math.round(layout.progressBar.w * prog),
        layout.progressBar.h,
        layout.progressBar.h / 2,
      );
      ctx.restore();
    }

    if (tpl.showTransportButtons) {
      const iconSize = Math.round(tpl.cardHeight * 0.115);
      drawTransportIcon(
        ctx,
        'prev',
        layout.prevCenter.x,
        layout.prevCenter.y,
        iconSize * 0.86,
        cColor,
        cOp * 0.65,
      );
      drawTransportIcon(
        ctx,
        tpl.isPausedIcon ? 'pause' : 'play',
        layout.playPauseCenter.x,
        layout.playPauseCenter.y,
        iconSize,
        cColor,
        cOp * 0.85,
      );
      drawTransportIcon(
        ctx,
        'next',
        layout.nextCenter.x,
        layout.nextCenter.y,
        iconSize * 0.86,
        cColor,
        cOp * 0.65,
      );
    }

    if (tpl.showVolumeSlider) {
      const spkSize = Math.round(tpl.cardHeight * 0.044);
      drawSpeakerIcon(ctx, layout.volLowIconX, layout.volumeY, spkSize, false, cColor, cOp);
      drawSpeakerIcon(ctx, layout.volHighIconX, layout.volumeY, spkSize, true, cColor, cOp);

      ctx.save();
      ctx.fillStyle = cColor;
      ctx.globalAlpha = cOp * 0.34;
      drawRoundedRectFill(
        ctx,
        layout.volTrack.x,
        layout.volTrack.y,
        layout.volTrack.w,
        layout.volTrack.h,
        layout.volTrack.h / 2,
      );

      const filledW = Math.max(0, layout.volKnobX - layout.volTrack.x);
      ctx.globalAlpha = cOp * 0.88;
      drawRoundedRectFill(
        ctx,
        layout.volTrack.x,
        layout.volTrack.y,
        filledW,
        layout.volTrack.h,
        layout.volTrack.h / 2,
      );

      // Slider knob
      ctx.beginPath();
      ctx.arc(layout.volKnobX, layout.volumeY, layout.volKnobR, 0, Math.PI * 2);
      ctx.fillStyle = cColor;
      ctx.globalAlpha = Math.min(1, cOp + 0.1);
      ctx.fill();
      ctx.restore();
    }
  }

  // 5. Optional subtitle slot guide (only in preview mode, never baked into transparent overlay PNG)
  if (mode === 'preview' && tpl.showSubtitleGuide) {
    ctx.save();
    ctx.strokeStyle = 'rgba(232, 106, 51, 0.55)';
    ctx.setLineDash([10, 8]);
    ctx.lineWidth = 2;
    ctx.strokeRect(width * 0.16, tpl.subtitleGuideY - 56, width * 0.68, 86);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(246, 184, 107, 0.85)';
    ctx.font = '600 22px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Subtitle Zone (Phase 3 cell)', width / 2, tpl.subtitleGuideY - 13);
    ctx.restore();
  }

  // When "Preview: merged.ass" switch is ON, display the exact merged.ass (EQ + channel.ass + subtitles)
  // directly on the player screen instead of the app's live EQ/channel/subtitle UI layers.
  if (mode === 'preview' && previewMergedAss && mergedDoc) {
    drawAssSubtitlesAtTime(ctx, mergedDoc, currentTime, width, height);
    return;
  }

  // 6. Live Equalizer (preview mode renders live FFT; overlay PNG omits animated bars because they go in .ass!)
  if (mode === 'preview' && tpl.showEqualizer) {
    ctx.save();
    ctx.translate(width / 2 + tpl.eqXOffset, tpl.eqY);
    ctx.scale(tpl.eqScale, tpl.eqScale);
    drawEqualizerAtOrigin(ctx, eqConfig, frame);
    ctx.restore();
  }

  // 6b. Live Finalized Subtitles (.ass preview — never baked into transparent overlay PNG!)
  if (mode === 'preview' && subtitleDoc) {
    drawAssSubtitlesAtTime(ctx, subtitleDoc, currentTime, width, height);
  }

  // 7. Standalone Channel Handle preview (all preset lines move rigidly together around Group X/Y)
  if (mode === 'preview' && tpl.showHandle) {
    const gx = Math.round(tpl.handleX ?? width / 2);
    const gy = Math.round(tpl.handleY);
    const drawTrackedLine = (text: string, x: number, y: number, fontSize: number, spacing: number, fontFamily: string) => {
      ctx.font = `600 ${fontSize}px ${fontFamily || 'Georgia, serif'}`;
      if (spacing > 0 && typeof ctx.measureText === 'function') {
        const chars = Array.from(text);
        const widths = chars.map((ch) => ctx.measureText(ch).width);
        const total = widths.reduce((sum, v) => sum + v, 0) + spacing * Math.max(0, chars.length - 1);
        let cursor = x - total / 2;
        for (let i = 0; i < chars.length; i++) {
          ctx.fillText(chars[i], cursor + widths[i] / 2, y);
          cursor += widths[i] + spacing;
        }
      } else {
        ctx.fillText(text, x, y);
      }
    };
    const presetLines = channelPreset?.lines?.length ? channelPreset.lines : null;
    if (presetLines && channelPreset) {
      const sx = width / Math.max(1, channelPreset.playResX || width);
      const sy = height / Math.max(1, channelPreset.playResY || height);
      ctx.save();
      ctx.fillStyle = tpl.handleColor;
      ctx.globalAlpha = tpl.handleOpacity;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const ln of presetLines) {
        let text = ln.text;
        if (ln.role === 'top' && tpl.handleTopLine !== undefined) text = tpl.handleTopLine.trim();
        else if (ln.role === 'main' && tpl.handleText !== undefined) text = tpl.handleText.trim();
        if (!text) continue;
        const px = Math.round(gx + ln.dx * sx);
        const py = Math.round(gy + ln.dy * sy);
        const fontSize =
          ln.role === 'main' ? tpl.handleSize : Math.max(14, Math.round(tpl.handleSize * 0.82));
        const spacing = ln.role === 'main' ? tpl.handleSpacing : Math.max(0, tpl.handleSpacing * 0.5);
        drawTrackedLine(text, px, py, fontSize, spacing, tpl.handleFont || channelPreset.defaultFont);
      }
      ctx.restore();
    } else if (tpl.handleText.trim() || (tpl.handleTopLine ?? '').trim()) {
      const topLine = (tpl.handleTopLine ?? '@far').trim();
      const mainLine = tpl.handleText.trim();
      const gap = Math.round(height * (56 / 1920));
      ctx.save();
      ctx.fillStyle = tpl.handleColor;
      ctx.globalAlpha = tpl.handleOpacity;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (topLine) {
        drawTrackedLine(topLine, gx, gy - gap, Math.max(14, Math.round(tpl.handleSize * 0.85)), Math.max(0, tpl.handleSpacing * 0.5), tpl.handleFont);
      }
      if (mainLine) {
        drawTrackedLine(mainLine, gx, gy, tpl.handleSize, tpl.handleSpacing, tpl.handleFont);
      }
      ctx.restore();
    }
  }
}

export const ShortsTemplateCanvas = forwardRef<ShortsTemplateCanvasHandle, ShortsTemplateCanvasProps>(
  function ShortsTemplateCanvas(
    {
      template,
      eqConfig,
      frame,
      progressRatio,
      bgMedia,
      mainMedia,
      faceTrack,
      isPlaying,
      currentTime,
      effectiveDuration = 12,
      videoStyle,
      finalizedSubtitleAss,
      previewMergedAss = false,
      mergedAssText,
      channelPreset = null,
      subtitleFontRevision,
      enginePyPlan = null,
      onMediaMeta,
      onMediaError,
    },
    ref,
  ) {
    const parsedSubDoc = useMemo(
      () => (finalizedSubtitleAss ? parseAssForPreview(finalizedSubtitleAss) : null),
      [finalizedSubtitleAss],
    );
    const parsedMergedDoc = useMemo(
      () => (previewMergedAss && mergedAssText ? parseAssForPreview(mergedAssText) : null),
      [previewMergedAss, mergedAssText],
    );
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const bgElRef = useRef<HTMLImageElement | HTMLVideoElement | null>(null);
    const mainElRef = useRef<HTMLImageElement | HTMLVideoElement | null>(null);
    const bgLayerElsRef = useRef<Map<string, HTMLImageElement | HTMLVideoElement>>(new Map());
    const renderTickRef = useRef<() => void>(() => undefined);
    const onMediaMetaRef = useRef(onMediaMeta);
    const onMediaErrorRef = useRef(onMediaError);
    onMediaMetaRef.current = onMediaMeta;
    onMediaErrorRef.current = onMediaError;
    const currentTimeRef = useRef(currentTime);
    currentTimeRef.current = currentTime;
    const isPlayingRef = useRef(isPlaying);
    isPlayingRef.current = isPlaying;

    const attachMediaElement = (
      slot: 'bg' | 'main',
      media: MediaSourceHandle | null,
      targetRef: React.MutableRefObject<HTMLImageElement | HTMLVideoElement | null>,
    ) => {
      if (!media) {
        targetRef.current = null;
        renderTickRef.current();
        return undefined;
      }

      const activeUrl = media.fallbackImageUrl || media.url;
      const useImage = media.type === 'image' || Boolean(media.fallbackImageUrl);

      if (useImage) {
        const img = new Image();
        if (!activeUrl.startsWith('blob:') && !activeUrl.startsWith('data:')) {
          img.crossOrigin = 'anonymous';
        }
        img.onload = () => {
          targetRef.current = img;
          onMediaMetaRef.current?.(slot, {
            width: img.naturalWidth,
            height: img.naturalHeight,
          });
          renderTickRef.current();
        };
        img.onerror = () => {
          onMediaErrorRef.current?.(slot, `Could not load image "${media.name}".`);
        };
        img.src = activeUrl;
        return () => {
          img.onload = null;
          img.onerror = null;
          targetRef.current = null;
        };
      }

      const vid = document.createElement('video');
      vid.muted = true;
      vid.loop = true;
      vid.playsInline = true;
      vid.preload = activeUrl.startsWith('/api/media-stream') ? 'metadata' : 'auto';
      if (!activeUrl.startsWith('blob:') && !activeUrl.startsWith('/api/media-stream')) {
        vid.crossOrigin = 'anonymous';
      }

      let disposed = false;
      const notifyMeta = () => {
        if (disposed || vid.videoWidth <= 0) return;
        onMediaMetaRef.current?.(slot, {
          width: vid.videoWidth,
          height: vid.videoHeight,
          duration: Number.isFinite(vid.duration) ? vid.duration : undefined,
        });
      };

      const paintIfReady = () => {
        if (disposed) return;
        targetRef.current = vid;
        if (vid.readyState >= 2 && vid.videoWidth > 0) {
          notifyMeta();
          renderTickRef.current();
        }
      };

      vid.onloadedmetadata = () => {
        if (disposed) return;
        notifyMeta();
        if (Number.isFinite(vid.duration) && vid.duration > 0) {
          const t = isPlayingRef.current
            ? currentTimeRef.current % vid.duration
            : Math.min(vid.duration - 0.05, Math.max(0.05, currentTimeRef.current % vid.duration));
          try {
            vid.currentTime = t;
          } catch {
            // ignore seek errors before buffered
          }
        }
        if (isPlayingRef.current) {
          vid.play().catch(() => undefined);
        }
      };
      vid.onloadeddata = paintIfReady;
      vid.oncanplay = paintIfReady;
      vid.onseeked = paintIfReady;
      vid.onerror = () => {
        if (disposed) return;
        onMediaErrorRef.current?.(
          slot,
          `Browser cannot decode video "${media.name}" natively — trying FFmpeg preview frame…`,
        );
      };

      vid.src = activeUrl;
      vid.load();
      targetRef.current = vid;

      return () => {
        disposed = true;
        vid.onloadedmetadata = null;
        vid.onloadeddata = null;
        vid.oncanplay = null;
        vid.onseeked = null;
        vid.onerror = null;
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
        targetRef.current = null;
      };
    };

    // Load/attach background media element
    useEffect(() => {
      return attachMediaElement('bg', bgMedia, bgElRef);
    }, [bgMedia]);

    // Load/attach foreground video/image element
    useEffect(() => {
      return attachMediaElement('main', mainMedia, mainElRef);
    }, [mainMedia]);

    // Stable key for custom media URLs inside extra background overlay layers
    const bgLayersMediaKey = useMemo(() => {
      const list = template.bgLayers || [];
      return list
        .filter((l) => l.enabled !== false && l.mode === 'custom' && (l.mediaUrl || l.mediaPath))
        .map((l) => `${l.id}:${l.mediaKind || 'image'}:${l.mediaUrl || l.mediaPath}`)
        .join('|');
    }, [template.bgLayers]);

    useEffect(() => {
      const activeLayers = (template.bgLayers || []).filter(
        (l) => l.enabled !== false && l.mode === 'custom' && (l.mediaUrl || l.mediaPath),
      );
      const map = bgLayerElsRef.current;
      const keepIds = new Set(activeLayers.map((l) => l.id));

      for (const [id, el] of Array.from(map.entries())) {
        if (!keepIds.has(id)) {
          if (el instanceof HTMLVideoElement) {
            el.pause();
            el.removeAttribute('src');
            el.load();
          }
          map.delete(id);
        }
      }

      for (const layer of activeLayers) {
        const url =
          layer.mediaUrl ||
          (layer.mediaPath ? `/api/media-stream?path=${encodeURIComponent(layer.mediaPath)}` : '');
        if (!url) continue;
        const existing = map.get(layer.id);
        if (existing && existing.dataset.layerUrl === url) continue;
        if (existing instanceof HTMLVideoElement) {
          existing.pause();
          existing.removeAttribute('src');
          existing.load();
        }

        const isVideo =
          layer.mediaKind === 'video' || /\.(mp4|mov|webm|mkv|m4v|avi)(\?|$)/i.test(url);
        if (isVideo) {
          const vid = document.createElement('video');
          vid.muted = true;
          vid.loop = true;
          vid.playsInline = true;
          vid.preload = 'metadata';
          vid.dataset.layerUrl = url;
          vid.onloadeddata = () => renderTickRef.current();
          vid.oncanplay = () => renderTickRef.current();
          vid.onseeked = () => renderTickRef.current();
          vid.src = url;
          vid.load();
          if (isPlayingRef.current) vid.play().catch(() => undefined);
          map.set(layer.id, vid);
        } else {
          const img = new Image();
          img.dataset.layerUrl = url;
          if (!url.startsWith('blob:') && !url.startsWith('data:') && !url.startsWith('/api/')) {
            img.crossOrigin = 'anonymous';
          }
          img.onload = () => renderTickRef.current();
          img.src = url;
          map.set(layer.id, img);
        }
      }
      renderTickRef.current();
    }, [bgLayersMediaKey]);

    useEffect(() => {
      const map = bgLayerElsRef.current;
      return () => {
        for (const el of map.values()) {
          if (el instanceof HTMLVideoElement) {
            el.pause();
            el.removeAttribute('src');
            el.load();
          }
        }
        map.clear();
      };
    }, []);

    // Keep videos synced to play state / scrubber
    useEffect(() => {
      for (const el of [bgElRef.current, mainElRef.current]) {
        if (el instanceof HTMLVideoElement) {
          if (isPlaying) {
            el.play().catch(() => undefined);
          } else {
            el.pause();
            if (el.duration && Number.isFinite(el.duration) && el.readyState >= 1) {
              const target = Math.max(0, Math.min(el.duration - 0.02, currentTime % el.duration));
              if (Math.abs(el.currentTime - target) > 0.08) {
                try {
                  el.currentTime = target;
                } catch {
                  // ignore transient seek rejection
                }
              }
            }
          }
        }
      }
    }, [isPlaying, currentTime]);

    // Ambient clock for smooth procedural motion graphics animation (~20fps preview cap)
    const motionTimeRef = useRef(1.5);
    const hasMotionBgLayer = Boolean(
      (template.bgLayers || []).some((l) => l.enabled !== false && l.mode === 'motion'),
    );
    useEffect(() => {
      if (template.bgMode !== 'motion' && !hasMotionBgLayer) return;
      if (isVhsRendererKind(videoStyle?.rendererKind) && !isPlaying) return;
      let raf = 0;
      let lastPerf = performance.now();
      let accum = 0;
      const tick = (now: number) => {
        const dt = Math.min(0.1, (now - lastPerf) / 1000);
        lastPerf = now;
        motionTimeRef.current += dt;
        accum += dt;
        if (accum >= 1 / 20) {
          accum = 0;
          renderTickRef.current();
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }, [template.bgMode, hasMotionBgLayer, videoStyle?.rendererKind, isPlaying]);

    // Keep repainting smoothly while either <video> is actively playing
    useEffect(() => {
      if (!isPlaying) return;
      let raf = 0;
      const pump = () => {
        renderTickRef.current();
        raf = requestAnimationFrame(pump);
      };
      raf = requestAnimationFrame(pump);
      return () => cancelAnimationFrame(raf);
    }, [isPlaying]);

    // Main render callback (uses 0.5x internal preview resolution for smooth 60fps UI; exports stay full 1080x1920)
    useEffect(() => {
      const doRender = () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const previewScale = 0.5;
        const pw = Math.round(template.width * previewScale);
        const ph = Math.round(template.height * previewScale);
        if (canvas.width !== pw || canvas.height !== ph) {
          canvas.width = pw;
          canvas.height = ph;
        }
        ctx.save();
        ctx.setTransform(previewScale, 0, 0, previewScale, 0, 0);
        if (videoStyle && videoStyle.rendererKind === 'vhs2') {
          renderVhs2BlueprintScene({
            ctx,
            tpl: template,
            blueprint: videoStyle,
            eqConfig,
            frame,
            mainEl: mainElRef.current,
            faceTrack,
            currentTime,
            effectiveDuration,
            mode: 'preview',
            subtitleDoc: parsedSubDoc,
            previewMergedAss,
            mergedDoc: parsedMergedDoc,
          });
        } else if (videoStyle && videoStyle.rendererKind === 'vhs-grunge') {
          renderVhsBlueprintScene({
            ctx,
            tpl: template,
            blueprint: videoStyle,
            eqConfig,
            frame,
            mainEl: mainElRef.current,
            faceTrack,
            currentTime,
            effectiveDuration,
            mode: 'preview',
            subtitleDoc: parsedSubDoc,
            previewMergedAss,
            mergedDoc: parsedMergedDoc,
          });
        } else if (videoStyle && videoStyle.rendererKind === 'tafsir-cinema') {
          renderTafsirCinemaScene({
            ctx,
            tpl: template,
            blueprint: videoStyle,
            eqConfig,
            frame,
            mainEl: mainElRef.current,
            faceTrack,
            currentTime,
            effectiveDuration,
            mode: 'preview',
            subtitleDoc: parsedSubDoc,
            previewMergedAss,
            mergedDoc: parsedMergedDoc,
            enginePyPlan,
          });
        } else if (videoStyle && videoStyle.rendererKind === 'blueprint') {
          renderBlueprintScene({
            ctx,
            tpl: template,
            blueprint: videoStyle,
            eqConfig,
            frame,
            mainEl: mainElRef.current,
            faceTrack,
            currentTime,
            effectiveDuration,
            mode: 'preview',
            subtitleDoc: parsedSubDoc,
            previewMergedAss,
            mergedDoc: parsedMergedDoc,
          });
        } else {
          renderShortsScene(
            ctx,
            template,
            eqConfig,
            frame,
            progressRatio,
            bgElRef.current,
            mainElRef.current,
            faceTrack,
            currentTime,
            motionTimeRef.current,
            'preview',
            parsedSubDoc,
            previewMergedAss,
            parsedMergedDoc,
            channelPreset,
            bgLayerElsRef.current,
          );
        }
        ctx.restore();
      };
      renderTickRef.current = doRender;
      doRender();
    }, [
      template,
      eqConfig,
      frame,
      progressRatio,
      faceTrack,
      currentTime,
      effectiveDuration,
      videoStyle,
      bgMedia,
      mainMedia,
      parsedSubDoc,
      previewMergedAss,
      parsedMergedDoc,
      channelPreset,
      subtitleFontRevision,
      enginePyPlan,
    ]);

    const renderOffscreen = (mode: 'preview' | 'overlay'): HTMLCanvasElement | null => {
      const off = document.createElement('canvas');
      off.width = template.width;
      off.height = template.height;
      const ctx = off.getContext('2d');
      if (!ctx) return null;
      if (videoStyle && videoStyle.rendererKind === 'vhs2') {
        renderVhs2BlueprintScene({
          ctx,
          tpl: template,
          blueprint: videoStyle,
          eqConfig,
          frame,
          mainEl: mainElRef.current,
          faceTrack,
          currentTime,
          effectiveDuration,
          mode,
          subtitleDoc: mode === 'preview' ? parsedSubDoc : null,
          previewMergedAss,
          mergedDoc: mode === 'preview' ? parsedMergedDoc : null,
        });
      } else if (videoStyle && videoStyle.rendererKind === 'vhs-grunge') {
        renderVhsBlueprintScene({
          ctx,
          tpl: template,
          blueprint: videoStyle,
          eqConfig,
          frame,
          mainEl: mainElRef.current,
          faceTrack,
          currentTime,
          effectiveDuration,
          mode,
          subtitleDoc: mode === 'preview' ? parsedSubDoc : null,
        });
      } else if (videoStyle && videoStyle.rendererKind === 'tafsir-cinema') {
        renderTafsirCinemaScene({
          ctx,
          tpl: template,
          blueprint: videoStyle,
          eqConfig,
          frame,
          mainEl: mainElRef.current,
          faceTrack,
          currentTime,
          effectiveDuration,
          mode,
          subtitleDoc: mode === 'preview' ? parsedSubDoc : null,
          previewMergedAss,
          mergedDoc: mode === 'preview' ? parsedMergedDoc : null,
          enginePyPlan,
        });
      } else if (videoStyle && videoStyle.rendererKind === 'blueprint') {
        renderBlueprintScene({
          ctx,
          tpl: template,
          blueprint: videoStyle,
          eqConfig,
          frame,
          mainEl: mainElRef.current,
          faceTrack,
          currentTime,
          effectiveDuration,
          mode,
          subtitleDoc: mode === 'preview' ? parsedSubDoc : null,
          previewMergedAss,
          mergedDoc: mode === 'preview' ? parsedMergedDoc : null,
        });
      } else {
        renderShortsScene(
          ctx,
          template,
          eqConfig,
          frame,
          progressRatio,
          bgElRef.current,
          mainElRef.current,
          faceTrack,
          currentTime,
          motionTimeRef.current,
          mode,
          mode === 'preview' ? parsedSubDoc : null,
          false,
          null,
          channelPreset,
          bgLayerElsRef.current,
        );
      }
      return off;
    };

    useImperativeHandle(ref, () => ({
      exportPng(mode: 'preview' | 'overlay') {
        const off = renderOffscreen(mode);
        if (!off) return;
        off.toBlob((blob) => {
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download =
            mode === 'overlay'
              ? 'shorts_card_overlay_transparent.png'
              : 'shorts_template_preview.png';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          window.setTimeout(() => URL.revokeObjectURL(url), 1500);
        }, 'image/png');
      },
      renderPngDataUrl(mode: 'preview' | 'overlay') {
        const off = renderOffscreen(mode);
        if (!off) return null;
        return off.toDataURL('image/png');
      },
      renderPngBlob(mode: 'preview' | 'overlay') {
        const off = renderOffscreen(mode);
        if (!off) return Promise.resolve(null);
        return new Promise<Blob | null>((resolve) => {
          off.toBlob((blob) => resolve(blob), 'image/png');
        });
      },
      renderBgFrameBlob() {
        const off = document.createElement('canvas');
        off.width = template.width;
        off.height = template.height;
        const ctx = off.getContext('2d');
        if (!ctx) return Promise.resolve(null);
        drawActiveBackdrop(
          ctx,
          template,
          bgElRef.current,
          false,
          0,
          0,
          motionTimeRef.current,
          computeAudioEnergy(frame),
        );
        if (template.bgDim > 0) {
          ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.85, template.bgDim)})`;
          ctx.fillRect(0, 0, template.width, template.height);
        }
        drawOverlayBgLayers(ctx, template, bgLayerElsRef.current, motionTimeRef.current, computeAudioEnergy(frame));
        return new Promise<Blob | null>((resolve) => {
          off.toBlob((blob) => resolve(blob), 'image/png');
        });
      },
      captureMainFrameDataUrl() {
        const el = mainElRef.current;
        if (!el) return null;
        const srcW = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
        const srcH = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
        if (!srcW || !srcH) return null;
        const maxW = 480;
        const scale = Math.min(1, maxW / srcW);
        const off = document.createElement('canvas');
        off.width = Math.max(1, Math.round(srcW * scale));
        off.height = Math.max(1, Math.round(srcH * scale));
        const ctx = off.getContext('2d');
        if (!ctx) return null;
        try {
          ctx.drawImage(el, 0, 0, off.width, off.height);
          return off.toDataURL('image/jpeg', 0.86);
        } catch {
          return null;
        }
      },
    }));

    return (
      <div className="checker-stage flex w-full items-center justify-center overflow-hidden rounded-lg border border-[#262A30] p-3">
        <canvas
          ref={canvasRef}
          data-testid="shorts-template-canvas"
          aria-label={`Live ${template.width}×${template.height} video template preview`}
          style={{
            aspectRatio: `${template.width} / ${template.height}`,
            maxHeight: template.width > template.height ? '460px' : '560px',
          }}
          className="h-auto w-auto max-w-full rounded border border-[#2E343D] shadow-2xl"
        />
      </div>
    );
  },
);
