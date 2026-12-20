import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import type { EqualizerConfig, SpectrumFrame } from '../types/equalizer';
import {
  computeShortsCardLayout,
  type MediaFitMode,
  type ShortsTemplateConfig,
} from '../types/template';
import { drawEqualizerAtOrigin, drawRoundedRectFill, drawRoundedRectPath } from '../utils/eqDraw';
import {
  computeVideoCropRect,
  type ParsedFaceTrack,
  resolveFaceTargetAtTime,
} from '../utils/faceFraming';

export interface MediaSourceHandle {
  type: 'image' | 'video';
  url: string;
  name: string;
  file?: File;
  fallbackImageUrl?: string;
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
  mode: 'preview' | 'overlay',
) {
  const { width, height } = tpl;
  const layout = computeShortsCardLayout(tpl);

  ctx.clearRect(0, 0, width, height);

  const hasBgDrawable =
    bgEl &&
    ((bgEl instanceof HTMLImageElement && bgEl.complete && bgEl.naturalWidth > 0) ||
      (bgEl instanceof HTMLVideoElement && bgEl.readyState >= 2 && bgEl.videoWidth > 0));
  const bgSrcW = bgEl instanceof HTMLVideoElement ? bgEl.videoWidth : bgEl?.naturalWidth ?? 0;
  const bgSrcH = bgEl instanceof HTMLVideoElement ? bgEl.videoHeight : bgEl?.naturalHeight ?? 0;

  if (mode === 'preview') {
    // 1. Background image/video or default atmospheric backdrop
    ctx.save();
    if (tpl.bgBlur > 0) {
      ctx.filter = `blur(${tpl.bgBlur}px)`;
    }
    if (hasBgDrawable && bgEl) {
      drawFittedMedia(ctx, bgEl, bgSrcW, bgSrcH, 0, 0, width, height, tpl.bgFit);
    } else {
      drawDefaultBackdrop(ctx, width, height);
    }
    ctx.restore();

    if (tpl.bgDim > 0) {
      ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.85, tpl.bgDim)})`;
      ctx.fillRect(0, 0, width, height);
    }
  }

  // 2. Frosted glass card
  ctx.save();
  drawRoundedRectPath(ctx, layout.card.x, layout.card.y, layout.card.w, layout.card.h, tpl.cardRadius);
  ctx.clip();

  if (mode === 'preview' && tpl.cardBlur > 0) {
    ctx.save();
    ctx.filter = `blur(${tpl.cardBlur}px)`;
    if (hasBgDrawable && bgEl) {
      drawFittedMedia(ctx, bgEl, bgSrcW, bgSrcH, 0, 0, width, height, tpl.bgFit);
    } else {
      drawDefaultBackdrop(ctx, width, height);
    }
    ctx.restore();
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
          ctx.strokeStyle = 'rgba(232, 106, 51, 0.85)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(fx, fy, 18, 0, Math.PI * 2);
          ctx.stroke();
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

  // 6. Live Equalizer (preview mode renders live FFT; overlay PNG omits animated bars because they go in .ass!)
  if (mode === 'preview' && tpl.showEqualizer) {
    ctx.save();
    ctx.translate(width / 2, tpl.eqY);
    ctx.scale(tpl.eqScale, tpl.eqScale);
    drawEqualizerAtOrigin(ctx, eqConfig, frame);
    ctx.restore();
  }

  // 7. Handle / Watermark text
  if (tpl.showHandle && tpl.handleText.trim()) {
    const text = tpl.handleText.trim();
    ctx.save();
    ctx.fillStyle = tpl.handleColor;
    ctx.globalAlpha = tpl.handleOpacity;
    ctx.font = `500 ${tpl.handleSize}px ${tpl.handleFont}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (tpl.handleSpacing > 0 && typeof ctx.measureText === 'function') {
      const chars = Array.from(text);
      const widths = chars.map((ch) => ctx.measureText(ch).width);
      const total = widths.reduce((sum, v) => sum + v, 0) + tpl.handleSpacing * Math.max(0, chars.length - 1);
      let cursor = width / 2 - total / 2;
      for (let i = 0; i < chars.length; i++) {
        ctx.fillText(chars[i], cursor + widths[i] / 2, tpl.handleY);
        cursor += widths[i] + tpl.handleSpacing;
      }
    } else {
      ctx.fillText(text, width / 2, tpl.handleY);
    }
    ctx.restore();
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
      onMediaMeta,
      onMediaError,
    },
    ref,
  ) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const bgElRef = useRef<HTMLImageElement | HTMLVideoElement | null>(null);
    const mainElRef = useRef<HTMLImageElement | HTMLVideoElement | null>(null);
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
      vid.preload = 'auto';
      if (!activeUrl.startsWith('blob:')) {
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

    // Main render callback
    useEffect(() => {
      const doRender = () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        if (canvas.width !== template.width || canvas.height !== template.height) {
          canvas.width = template.width;
          canvas.height = template.height;
        }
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
          'preview',
        );
      };
      renderTickRef.current = doRender;
      doRender();
    }, [template, eqConfig, frame, progressRatio, faceTrack, currentTime, bgMedia, mainMedia]);

    const renderOffscreen = (mode: 'preview' | 'overlay'): HTMLCanvasElement | null => {
      const off = document.createElement('canvas');
      off.width = template.width;
      off.height = template.height;
      const ctx = off.getContext('2d');
      if (!ctx) return null;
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
        mode,
      );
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
    }));

    return (
      <div className="checker-stage flex w-full items-center justify-center overflow-hidden rounded-lg border border-[#262A30] p-3">
        <canvas
          ref={canvasRef}
          data-testid="shorts-template-canvas"
          aria-label="Live 9:16 YouTube Shorts template preview"
          style={{
            aspectRatio: `${template.width} / ${template.height}`,
            maxHeight: '560px',
          }}
          className="h-auto w-auto max-w-full rounded border border-[#2E343D] shadow-2xl"
        />
      </div>
    );
  },
);
