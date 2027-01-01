import type { EqualizerConfig, SpectrumFrame } from '../types/equalizer';
import type { ShortsTemplateConfig } from '../types/template';
import type { VideoStyleBlueprint } from '../types/videoStyle';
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

import type { EnginePyPlan } from '../types/enginePy';

export interface TafsirCinemaSceneOptions {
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
  enginePyPlan?: EnginePyPlan | null;
}

const SLANT_TAN = Math.tan((14 * Math.PI) / 180);
const RTL_CHAR_RE = /[\u0590-\u08FF\uFB1D-\uFDFD\uFE70-\uFEFC]/;

function isRtlText(text: string): boolean {
  return RTL_CHAR_RE.test(text);
}

function splitCueIntoCallout(rawText: string): { kicker: string; headline: string; citation: string } {
  const clean = rawText.replace(/\s+/g, ' ').trim();
  const words = clean.split(' ').filter(Boolean);
  if (words.length <= 4) {
    return { kicker: '', headline: clean, citation: '' };
  }
  return {
    kicker: words.slice(0, 2).join(' '),
    headline: words.slice(2, 7).join(' '),
    citation: '',
  };
}

function drawMediaCover(
  ctx: CanvasRenderingContext2D,
  mainEl: HTMLImageElement | HTMLVideoElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  zoom: number,
  offsetXPercent: number,
  offsetYPercent: number,
  faceTrack: ParsedFaceTrack | null,
  currentTime: number,
  headroomBias: number,
  autoFace: boolean,
) {
  const srcW =
    mainEl instanceof HTMLVideoElement ? mainEl.videoWidth : mainEl.naturalWidth || mainEl.width;
  const srcH =
    mainEl instanceof HTMLVideoElement ? mainEl.videoHeight : mainEl.naturalHeight || mainEl.height;
  if (srcW <= 0 || srcH <= 0) return;
  const target = autoFace ? resolveFaceTargetAtTime(faceTrack, currentTime) : null;
  const crop = computeVideoCropRect({
    srcW,
    srcH,
    dstW: dw,
    dstH: dh,
    zoom,
    offsetXPercent,
    offsetYPercent,
    autoFaceTarget: target,
    headroomBias,
  });
  ctx.drawImage(mainEl, crop.sx, crop.sy, crop.sw, crop.sh, dx, dy, dw, dh);
}

function drawPlaceholderStage(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  mono: boolean,
  speakerSide: 'left' | 'right',
) {
  const grad = ctx.createLinearGradient(0, 0, w, h);
  if (mono) {
    grad.addColorStop(0, '#141414');
    grad.addColorStop(0.55, '#2B2B2B');
    grad.addColorStop(1, '#0F0F0F');
  } else {
    grad.addColorStop(0, '#2E201F');
    grad.addColorStop(0.52, '#5D2F19');
    grad.addColorStop(1, '#1A110E');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle silhouette indicating speaker framing side
  const cx = speakerSide === 'right' ? w * 0.72 : w * 0.28;
  const cy = h * 0.52;
  ctx.save();
  ctx.fillStyle = mono ? 'rgba(255,255,255,0.08)' : 'rgba(241,197,83,0.08)';
  ctx.beginPath();
  ctx.arc(cx, cy - h * 0.11, Math.min(w, h) * 0.11, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, cy + h * 0.22, Math.min(w, h) * 0.21, Math.min(w, h) * 0.28, 0, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i++) {
    const next = `${cur} ${words[i]}`;
    if (ctx.measureText(next).width <= maxWidth) {
      cur = next;
    } else {
      lines.push(cur);
      cur = words[i];
    }
  }
  lines.push(cur);
  return lines.slice(0, 3);
}

function drawGoldCallout(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  barH: number,
  kicker: string,
  headline: string,
  citation: string,
  side: 'left' | 'right',
  alpha: number,
  faceCx?: number,
) {
  const activeH = h - barH * 2;
  const padX = Math.round(w * 0.055);
  const anchorX = side === 'left' ? padX : w - padX;
  const cy = Math.round(barH + activeH * 0.43);
  const isPortrait = h > w;
  const baseHeadPx = Math.max(22, Math.round(isPortrait ? w * 0.070 : activeH * 0.118));
  const fcx = typeof faceCx === 'number' && Number.isFinite(faceCx) ? faceCx : side === 'left' ? 0.7 : 0.3;
  const safeRatio = side === 'left' ? fcx - 0.11 : 1.0 - fcx - 0.11;
  const safeW = Math.round(Math.max(w * 0.30, Math.min(w * 0.44, w * safeRatio)));

  const rtl = isRtlText(headline || kicker || citation);
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.textAlign = side === 'left' ? 'left' : 'right';
  ctx.textBaseline = 'middle';
  ctx.direction = rtl ? 'rtl' : 'ltr';

  // Fit headline inside the safe side box (wraps up to 3 lines, auto-scales down if still wider)
  let headPx = baseHeadPx;
  ctx.font = `800 ${headPx}px "Vazirmatn", "Inter", "Tahoma", sans-serif`;
  let headLines = wrapTextLines(ctx, headline, safeW);
  const longestW = Math.max(1, ...headLines.map((ln) => ctx.measureText(ln).width));
  if (longestW > safeW) {
    headPx = Math.max(16, Math.round(headPx * (safeW / longestW)));
    ctx.font = `800 ${headPx}px "Vazirmatn", "Inter", "Tahoma", sans-serif`;
    headLines = wrapTextLines(ctx, headline, safeW);
  }
  const kickPx = Math.max(13, Math.round(headPx * 0.48));
  const citePx = Math.max(12, Math.round(headPx * 0.38));
  const lineH = headPx * 1.18;
  const blockH = Math.max(1, headLines.length) * lineH;

  // Subtle feathered dark scrim behind callout side for crisp gold contrast (no hard pill box)
  const scrimX = side === 'left' ? padX + safeW * 0.45 : w - padX - safeW * 0.45;
  const scrimR = Math.max(safeW * 0.72, blockH * 0.95);
  const scrim = ctx.createRadialGradient(scrimX, cy, scrimR * 0.12, scrimX, cy, scrimR);
  scrim.addColorStop(0, 'rgba(6, 4, 2, 0.56)');
  scrim.addColorStop(1, 'rgba(6, 4, 2, 0)');
  ctx.save();
  ctx.fillStyle = scrim;
  ctx.fillRect(0, barH, w, activeH);
  ctx.restore();

  ctx.shadowColor = 'rgba(20, 12, 4, 0.88)';
  ctx.shadowBlur = Math.round(headPx * 0.32);

  if (kicker) {
    ctx.fillStyle = '#EFE2C6';
    ctx.font = `500 ${kickPx}px "Vazirmatn", "Inter", "Tahoma", sans-serif`;
    ctx.fillText(kicker, anchorX, cy - blockH * 0.5 - kickPx * 0.85, safeW);
  }

  // Main warm gold headline (#F1C553)
  ctx.shadowColor = 'rgba(241, 197, 83, 0.28)';
  ctx.shadowBlur = Math.round(headPx * 0.36);
  ctx.fillStyle = '#F1C553';
  ctx.font = `800 ${headPx}px "Vazirmatn", "Inter", "Tahoma", sans-serif`;
  headLines.forEach((ln, idx) => {
    const ly = cy - (headLines.length - 1) * lineH * 0.5 + idx * lineH;
    ctx.fillText(ln, anchorX, ly, safeW);
  });

  if (citation) {
    ctx.shadowColor = 'rgba(0,0,0,0.78)';
    ctx.shadowBlur = 4;
    ctx.fillStyle = 'rgba(239, 226, 198, 0.74)';
    ctx.font = `400 ${citePx}px "Vazirmatn", "Inter", "Tahoma", sans-serif`;
    ctx.fillText(citation, anchorX, cy + blockH * 0.5 + citePx * 0.90, safeW);
  }
  ctx.restore();
}

function drawCreditCard(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  title: string,
  subtitle: string,
  metaLine: string,
) {
  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);

  const isPortrait = h > w;
  const titlePx = Math.max(24, Math.round((isPortrait ? w : h) * 0.068));
  const subPx = Math.max(15, Math.round(titlePx * 0.52));
  const metaPx = Math.max(13, Math.round(titlePx * 0.40));

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = isRtlText(`${title} ${subtitle} ${metaLine}`) ? 'rtl' : 'ltr';

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 ${titlePx}px "Vazirmatn", "Inter", "Tahoma", sans-serif`;
  ctx.fillText(title, w / 2, h * 0.455, Math.round(w * 0.86));

  if (subtitle) {
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.font = `400 ${subPx}px "Vazirmatn", "Inter", "Tahoma", sans-serif`;
    ctx.fillText(subtitle, w / 2, h * 0.528, Math.round(w * 0.82));
  }

  if (metaLine) {
    ctx.fillStyle = 'rgba(255,255,255,0.68)';
    ctx.font = `400 ${metaPx}px "Vazirmatn", "Inter", "Tahoma", sans-serif`;
    ctx.fillText(metaLine, w / 2, h * 0.585, Math.round(w * 0.72));
  }
  ctx.restore();
}

/**
 * Renders the Tafsir Cinema theme faithfully in both live browser Canvas preview
 * and transparent PNG overlay export (2.17:1 scope bars).
 */
export function renderTafsirCinemaScene(opts: TafsirCinemaSceneOptions) {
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
    previewMergedAss,
    mergedDoc,
    enginePyPlan,
  } = opts;

  const w = tpl.width;
  const h = tpl.height;
  const isPortrait = h > w;
  const barRatio = isPortrait ? 0.055 : 0.093;
  const barH = Math.round(h * barRatio);
  const dur = Math.max(4, effectiveDuration || enginePyPlan?.media.duration || 12);

  ctx.save();
  ctx.clearRect(0, 0, w, h);

  if (mode === 'overlay') {
    // Transparent overlay exports crisp symmetric cinema letterbox bars only
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, barH);
    ctx.fillRect(0, h - barH, w, barH);
    ctx.restore();
    return;
  }

  // Timeline choreography: driven directly by enginepy_plan.json when available
  const planCc = enginePyPlan?.timeline.credit_card;
  const ccDur = planCc?.enabled ? Math.max(1.5, Math.min(5.0, planCc.duration || 2.8)) : 2.8;
  const showCreditCard = enginePyPlan
    ? Boolean(planCc?.enabled) && dur >= ccDur + 2 && currentTime >= dur - ccDur
    : dur >= 7 && currentTime >= dur - 2.8;

  if (showCreditCard) {
    const title = planCc?.enabled
      ? planCc.title
      : (tpl.outroSpeaker || tpl.outroTitle || blueprint.name || 'Closing Title').trim();
    const sub = planCc?.enabled
      ? planCc.subtitle
      : (tpl.outroTitle && tpl.outroSpeaker ? tpl.outroTitle : tpl.handleText || '').trim();
    const meta = planCc?.enabled
      ? planCc.date_line
      : (tpl.outroDate || tpl.handleTopLine || '').trim();
    drawCreditCard(ctx, w, h, title, sub, meta);
    ctx.restore();
    return;
  }

  const activePlanSplit = enginePyPlan?.timeline.split_screen_segments.find(
    (s) => currentTime >= s.start && currentTime <= s.end,
  );
  const activePlanBw = enginePyPlan?.timeline.bw_segments.find(
    (b) => currentTime >= b.start && currentTime <= b.end,
  );
  const activePlanCallout = enginePyPlan?.timeline.gold_callouts.find(
    (c) => currentTime >= c.start && currentTime <= c.end,
  );
  const activeDissolve = enginePyPlan?.timeline.blur_dissolves.find((d) => {
    const half = Math.max(0.15, (d.dur || 0.45) * 0.5);
    return Math.abs(currentTime - d.at) <= half;
  });
  let dissolveBlurPx = 0;
  if (activeDissolve) {
    const half = Math.max(0.15, (activeDissolve.dur || 0.45) * 0.5);
    const norm = Math.max(0, 1 - Math.abs(currentTime - activeDissolve.at) / half);
    dissolveBlurPx = Math.round(norm * Math.min(22, (activeDissolve.sigma || 24) * 0.65));
  }

  const isSplitActive = enginePyPlan
    ? Boolean(activePlanSplit)
    : currentTime < Math.min(2.6, dur * 0.22) ||
      (dur >= 12 && currentTime >= dur * 0.72 && currentTime < dur * 0.84);
  const flip = activePlanSplit
    ? activePlanSplit.mode === 'bw_left_color_right'
    : dur >= 12 && currentTime >= dur * 0.72 && currentTime < dur * 0.84;
  const isBwSection = enginePyPlan
    ? !isSplitActive && Boolean(activePlanBw)
    : !isSplitActive && dur >= 8 && currentTime >= dur * 0.44 && currentTime < dur * 0.56;
  const activeEchoZoom = activePlanSplit?.echo_zoom ?? 1.28;

  const autoFace = tpl.videoFrameMode === 'auto-face';
  const activeTarget = autoFace ? resolveFaceTargetAtTime(faceTrack, currentTime) : null;
  const faceCx = activePlanCallout?.face_cx ?? activeTarget?.cx ?? 0.72;
  const speakerSide: 'left' | 'right' = faceCx < 0.48 ? 'left' : 'right';

  // Background fill behind active cinema window
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, barH, w, h - barH * 2);
  ctx.clip();

  if (isSplitActive) {
    // True 14-degree slanted diagonal duality split (/)
    const midX = w * 0.5;
    const halfShift = h * 0.5 * SLANT_TAN;
    const topX = midX + halfShift;
    const botX = midX - halfShift;
    const blurSuffix = dissolveBlurPx > 0 ? ` blur(${dissolveBlurPx}px)` : '';

    // Left panel
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(topX, 0);
    ctx.lineTo(botX, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.clip();
    if (flip) ctx.filter = `grayscale(1) contrast(1.22) brightness(0.95)${blurSuffix}`;
    else ctx.filter = `contrast(1.10) saturate(0.96) sepia(0.10)${blurSuffix}`;
    if (mainEl) {
      drawMediaCover(
        ctx,
        mainEl,
        0,
        barH,
        w * 0.62,
        h - barH * 2,
        tpl.videoZoom * (flip ? 1.0 : 1.02),
        tpl.videoOffsetX,
        tpl.videoOffsetY,
        faceTrack,
        currentTime,
        tpl.faceHeadroomBias,
        autoFace,
      );
    } else {
      drawPlaceholderStage(ctx, w, h, flip, 'left');
    }
    ctx.restore();

    // Right panel (echoed zoomed half honoring EnginePY echo_zoom & focus_face_cx)
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(topX, 0);
    ctx.lineTo(w, 0);
    ctx.lineTo(w, h);
    ctx.lineTo(botX, h);
    ctx.closePath();
    ctx.clip();
    if (!flip) ctx.filter = `grayscale(1) contrast(1.24) brightness(0.95)${blurSuffix}`;
    else ctx.filter = `contrast(1.12) saturate(0.98) sepia(0.12)${blurSuffix}`;
    if (mainEl) {
      drawMediaCover(
        ctx,
        mainEl,
        w * 0.36,
        barH,
        w * 0.66,
        h - barH * 2,
        tpl.videoZoom * activeEchoZoom,
        activePlanSplit ? (0.5 - activePlanSplit.focus_face_cx) * 28 : tpl.videoOffsetX,
        tpl.videoOffsetY,
        faceTrack,
        currentTime,
        tpl.faceHeadroomBias,
        autoFace,
      );
    } else {
      drawPlaceholderStage(ctx, w, h, !flip, 'right');
    }
    ctx.restore();

    // Crisp dark feathered shadow seam along the 14° slash
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.88)';
    ctx.lineWidth = Math.max(6, Math.round(w * 0.008));
    ctx.shadowColor = 'rgba(0,0,0,0.92)';
    ctx.shadowBlur = Math.max(10, Math.round(w * 0.015));
    ctx.beginPath();
    ctx.moveTo(topX, barH - 4);
    ctx.lineTo(botX, h - barH + 4);
    ctx.stroke();
    ctx.restore();
  } else {
    // Full-frame Warm Amber or Silver Monochrome B&W cutaway
    const blurSuffix = dissolveBlurPx > 0 ? ` blur(${dissolveBlurPx}px)` : '';
    ctx.save();
    ctx.filter = isBwSection
      ? `grayscale(1) contrast(1.22) brightness(0.96)${blurSuffix}`
      : `contrast(1.10) saturate(0.96) sepia(0.10)${blurSuffix}`;
    if (mainEl) {
      drawMediaCover(
        ctx,
        mainEl,
        0,
        barH,
        w,
        h - barH * 2,
        tpl.videoZoom,
        tpl.videoOffsetX,
        tpl.videoOffsetY,
        faceTrack,
        currentTime,
        tpl.faceHeadroomBias,
        autoFace,
      );
    } else {
      drawPlaceholderStage(ctx, w, h, isBwSection, speakerSide);
    }
    ctx.restore();

    // Subtle warm umber tint + soft vignette when in color polarity
    if (!isBwSection) {
      ctx.save();
      ctx.fillStyle = 'rgba(46, 32, 31, 0.14)';
      ctx.fillRect(0, barH, w, h - barH * 2);
      const vig = ctx.createRadialGradient(w / 2, h / 2, w * 0.25, w / 2, h / 2, w * 0.68);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(18,10,8,0.44)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, barH, w, h - barH * 2);
      ctx.restore();
    }

    // Face-aware two-tier gold callout slot opposite the speaker:
    // Priority 1: Active callout from loaded/generated enginepy_plan.json
    // Priority 2: Dynamic layout preview only when no EnginePY plan and no subtitle doc exist
    if (activePlanCallout) {
      const fadeIn = Math.min(1, Math.max(0, (currentTime - activePlanCallout.start) / 0.32));
      const fadeOut = Math.min(1, Math.max(0, (activePlanCallout.end - currentTime) / 0.28));
      drawGoldCallout(
        ctx,
        w,
        h,
        barH,
        activePlanCallout.kicker,
        activePlanCallout.headline,
        activePlanCallout.citation,
        activePlanCallout.side,
        Math.min(fadeIn, fadeOut),
        activePlanCallout.face_cx,
      );
    } else if (!enginePyPlan && !isBwSection && (!subtitleDoc || subtitleDoc.events.length === 0)) {
      const calloutSide: 'left' | 'right' = speakerSide === 'right' ? 'left' : 'right';
      const activeCue = mergedDoc?.events?.find(
        (ev) =>
          ev.kind === 'Dialogue' &&
          currentTime >= ev.startSec &&
          currentTime <= ev.endSec &&
          !/^EQ/i.test(ev.style) &&
          ev.text.replace(/\{[^}]*\}/g, '').trim().length > 0,
      );
      const dynamic = activeCue
        ? splitCueIntoCallout(activeCue.text.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, ' '))
        : {
            kicker: 'DYNAMIC KICKER',
            headline: 'Key Concept',
            citation: 'Generated per video by Gemini Helium',
          };
      drawGoldCallout(
        ctx,
        w,
        h,
        barH,
        dynamic.kicker,
        dynamic.headline,
        dynamic.citation,
        calloutSide,
        activeCue ? 0.96 : 0.62,
        faceCx,
      );
    }
  }

  // Optional live equalizer tucked neatly inside the bottom edge of the active window
  if (tpl.showEqualizer && !previewMergedAss) {
    ctx.save();
    ctx.translate(w / 2 + (tpl.eqXOffset || 0), tpl.eqY);
    ctx.scale(tpl.eqScale, tpl.eqScale);
    drawEqualizerAtOrigin(ctx, eqConfig, frame);
    ctx.restore();
  }

  if (previewMergedAss && mergedDoc) {
    drawAssSubtitlesAtTime(ctx, mergedDoc, currentTime, w, h);
  } else if (subtitleDoc && subtitleDoc.events.length > 0) {
    drawAssSubtitlesAtTime(ctx, subtitleDoc, currentTime, w, h);
  }

  ctx.restore();

  // Symmetric pure #000000 cinema scope letterbox bars on top
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, barH);
  ctx.fillRect(0, h - barH, w, barH);

  ctx.restore();
}
