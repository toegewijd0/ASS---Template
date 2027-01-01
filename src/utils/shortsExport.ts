import type { EqualizerConfig } from '../types/equalizer';
import {
  computeShortsCardLayout,
  type ShortsCardLayout,
  type ShortsTemplateConfig,
} from '../types/template';
import {
  buildBlueprintFfmpegFilters,
  type VideoStyleBlueprint,
} from '../types/videoStyle';
import type { FaceCropTarget, RecordedFaceTrackPlan } from './faceFraming';
import type { DirectorEdlPlan } from '../types/aiCatalog';
import type { EnginePyPlan } from '../types/enginePy';

export type AssBurnMode = 'merged' | 'eq' | 'subs' | 'none';

export interface ShortsExportMeta {
  bgFilename?: string;
  bgIsVideo?: boolean;
  savedBgPath?: string;
  mainFilename?: string;
  mainIsVideo?: boolean;
  savedMainPath?: string;
  audioFilename?: string;
  overlayFilename?: string;
  assFilename?: string;
  subtitleAssFilename?: string;
  mergedAssFilename?: string;
  includeSubtitlesInRender?: boolean;
  outputFilename?: string;
  durationSec?: number;
  faceJsonFilename?: string;
  faceTargets?: FaceCropTarget[];
  includeAssInRender?: boolean;
  appRoot?: string;
  fontsDir?: string;
  customMotionPySnippet?: string;
  customMotionStyleId?: string;
  videoStyle?: VideoStyleBlueprint | null;
  enginePyPlan?: EnginePyPlan | null;
  enginePyIncludeBumper?: boolean;
  recordedFaceTrack?: RecordedFaceTrackPlan | null;
  /** Temp project folder id (created under temp_projects/ on the PC and inside Colab). */
  projectId?: string;
  /** Universal output directory for the final MP4 (relative to app root, default "output"). */
  outputDir?: string;
  /** Background music track file (mixed under the main audio). */
  bgMusicFilename?: string;
  bgMusicSavedPath?: string;
  bgMusicDriveColabPath?: string;
  bgMusicDriveFileId?: string;
  /** Direct downloadable URL for selected AI/free background music (Approach b: Colab auto-downloads into temp folder). */
  bgMusicDirectUrl?: string;
  bgMusicDirectExt?: string;
  /** Optional env var / Colab Secret name (never the secret value itself) used to authenticate the direct music download. */
  bgMusicKeyEnv?: string;
  bgMusicTitle?: string;
  /** Smart automatic background music dynamics (static | python | gemini | both). */
  bgMusicSmartMode?: 'static' | 'python' | 'warm_mix' | 'gemini' | 'both';
  bgMusicDuckLevel?: number;
  bgMusicAutomation?: Array<{
    start_sec: number;
    end_sec: number;
    gain: number;
    mood_cue: string;
    reason: string;
  }>;
  /** Optional linked VHS glitch transition SFX volume (0..1). */
  vhsGlitchSfxVolume?: number;
  /** Extra overlay background layers for multi-layer compositing. */
  bgLayers?: ShortsTemplateConfig['bgLayers'];
  /** Which .ass file gets burned in: merged (EQ+subs), EQ only, subtitles only, or none. */
  assBurnMode?: AssBurnMode;
  /** When true, emit section "Main Video Framing" #@param controls in the generated Colab cell (default false = hidden). */
  includeColabFramingParams?: boolean;
  /** When true, emit section "Audio" #@param controls in the generated Colab cell (default false = hidden). */
  includeColabAudioParams?: boolean;
  /** When true, run MasafAutomation "RTL correction - All lines" on generated subtitle cues before karaoke FX. */
  rtlCorrectionAllLines?: boolean;
  /** Active subtitle style template synced from the Subs & EQ tab into the Colab cell. */
  activeSubtitleStyle?: {
    id: string;
    name: string;
    styleName: string;
    styleLines: string[];
    playResX?: number;
    playResY?: number;
    hasKaraokeTemplate?: boolean;
    requiredFonts?: string[];
  };
  /** Update #5: skip transcription / SRT editing and reuse existing subtitle.srt. */
  useExistingSrt?: boolean;
  /** Update #5: run Gemini spell-check pass on generated SRT cues. */
  spellCheckSrtWithGemini?: boolean;
  /** Update #5: stock background provider ('auto' | 'coverr' | 'pixabay' | 'unsplash' | 'wikimedia'). */
  aiBgProvider?: 'auto' | 'coverr' | 'pixabay' | 'unsplash' | 'wikimedia';
  /** Update #5: auto-face detector engine when no JSON exists yet. */
  autoFaceEngine?: 'python' | 'gemini' | 'json_only';
  /** Update #5: optional snapped frame timestamp (seconds) for speaker-specific face recognition. */
  speakerRefFrameTimeSec?: number | null;
  /** Update #6: resolved Google Drive Colab paths & file IDs for zero-edit ONE-GO runs. */
  mainDriveColabPath?: string;
  mainDriveFileId?: string;
  bgDriveColabPath?: string;
  bgDriveFileId?: string;
  /** Update #6: selected AI stock footage direct download URL (never embeds secret API keys). */
  aiBgDirectUrl?: string;
  aiBgSelectedProvider?: string;
  aiBgSelectedKind?: 'video' | 'image';
  aiBgSelectedTitle?: string;
  /** Update #6: embedded project assets for zero-edit self-extracting ONE-GO Colab bundle. */
  embeddedEqAssText?: string;
  embeddedSubtitleAssText?: string;
  embeddedMergedAssText?: string;
  embeddedFaceJsonText?: string;
  embeddedOverlayPngDataUrl?: string;
  /** Update #6: optional sample XY/Zoom framing anchor used when generating face-track JSON. */
  sampleFraming?: {
    offsetX: number;
    offsetY: number;
    zoom: number;
    headroomBias: number;
  };
  /** Standalone channel.ass file & multi-line group preset fields. */
  channelAssFilename?: string;
  embeddedChannelAssText?: string;
  channelTopLine?: string;
  channelGroupX?: number;
  channelPresetLines?: Array<{
    role: string;
    style: string;
    text: string;
    dx: number;
    dy: number;
    extraTags: string;
    layer: number;
  }>;
  channelPresetStyleLines?: string[];
  channelPresetPlayResX?: number;
  channelPresetPlayResY?: number;
  /** Optional ONE-GO Colab single-frame preview toggle (omitted completely from script when false). */
  oneGoPreviewOnly?: boolean;
  oneGoPreviewTimeSec?: number;
  /** Manual timeline transition markers (e.g. #Bokeh) and saved transitions bank metadata. */
  transitionMarkers?: Array<{
    id: string;
    timeSec: number;
    tag: string;
    transitionId?: string;
    note?: string;
  }>;
  /** Executable AI Director EDL (theme scenes, keyframed zooms, transitions, cuts, audio changes). */
  edlPlan?: DirectorEdlPlan | null;
  transitionsBank?: Array<{
    id: string;
    name: string;
    tag: string;
    effectKind?: 'transition' | 'overlay';
    kind: 'bokeh-overlay' | 'glitch-procedural' | 'strobe-procedural' | 'overlay-footage' | 'custom';
    durationSec: number;
    cutOffsetSec: number;
    effectChain?: string[];
    params?: {
      brightnessPeak: number;
      brightnessHalfFrames: number;
      contrast: number;
      blurPeak: number;
      blurEnd: number;
      blurHalfFrames: number;
      repeatEdgePixels: boolean;
      fps: number;
    };
    assets: Array<{
      id: string;
      label: string;
      url: string;
      driveFileId?: string;
      blendMode: 'screen' | 'normal' | 'add';
      blendModeCode?: number;
      opacityStart: number;
      opacityEnd: number;
      fadeInFrames?: number;
      role: 'overlay';
    }>;
  }>;
}

export interface ShortsSpecDocument {
  format: 'ass-eq-studio-shorts-spec/v1';
  canvas: { width: number; height: number; fps: number; durationSec: number };
  files: {
    background: string;
    backgroundType: 'image' | 'video' | 'default-gradient';
    mainVideo: string;
    mainType: 'video' | 'image' | 'placeholder';
    overlayPng: string;
    equalizerAss: string;
    faceTrackingJson: string | null;
    outputMp4: string;
  };
  layersOrderBottomToTop: string[];
  background: {
    fit: ShortsTemplateConfig['bgFit'];
    blurPx: number;
    dimOpacity: number;
    extraLayersCount?: number;
  };
  glassCard: {
    x: number;
    y: number;
    w: number;
    h: number;
    centerX: number;
    centerY: number;
    cornerRadiusPx: number;
    tintHex: string;
    fillOpacity: number;
    backdropBlurPx: number;
    borderOpacity: number;
  };
  mainVideoFrame: {
    x: number;
    y: number;
    w: number;
    h: number;
    cornerRadiusPx: number;
    fit: ShortsTemplateConfig['videoFit'];
    framingMode: ShortsTemplateConfig['videoFrameMode'];
    zoom: number;
    manualOffsetXPct: number;
    manualOffsetYPct: number;
    faceHeadroomBias: number;
    autoFaceScaleMatch: boolean;
    faceScaleMode: ShortsTemplateConfig['faceScaleMode'];
    faceMinZoom: number;
    faceMaxZoom: number;
    faceTransitionMode: ShortsTemplateConfig['faceTransitionMode'];
    sceneCount: number;
  };
  playerControls: {
    enabled: boolean;
    deviceLabel: string;
    showAirplayIcon: boolean;
    showProgressBar: boolean;
    showTransportButtons: boolean;
    isPausedIcon: boolean;
    showVolumeSlider: boolean;
    volumeLevel: number;
    colorHex: string;
    opacity: number;
    rects: {
      controlsBox: ShortsCardLayout['controls'];
      progressBar: ShortsCardLayout['progressBar'];
      volumeTrack: ShortsCardLayout['volTrack'];
    };
  };
  equalizer: {
    enabled: boolean;
    style: EqualizerConfig['style'];
    themeId: string;
    centerX: number;
    centerY: number;
    scale: number;
    bandCount: number;
    primaryColor: string;
    secondaryColor: string;
    useSecondaryColor: boolean;
    opacityPct: number;
    blur: number;
    fps: number;
  };
  handleWatermark: {
    enabled: boolean;
    text: string;
    centerX: number;
    centerY: number;
    fontSizePx: number;
    letterSpacingPx: number;
    colorHex: string;
    opacity: number;
    fontFamily: string;
  };
  faceTrackingTargets?: FaceCropTarget[];
  recordedFaceTrack?: RecordedFaceTrackPlan | null;
}

function sanitizeFilename(name: string | undefined, fallback: string): string {
  if (!name || !name.trim()) return fallback;
  return name.trim().replace(/["\n\r]/g, '');
}

function quoteShellArg(value: string, target: 'bash' | 'windows'): string {
  if (target === 'windows') {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function escapeFilterValue(value: string): string {
  return value.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

export function buildShortsSpec(
  eq: EqualizerConfig,
  tpl: ShortsTemplateConfig,
  meta: ShortsExportMeta = {},
): ShortsSpecDocument {
  const layout = computeShortsCardLayout(tpl);
  const bgFile = sanitizeFilename(meta.bgFilename, 'background.jpg');
  const mainFile = sanitizeFilename(meta.mainFilename, 'main_video.mp4');
  const slug = tpl.width > tpl.height ? 'youtube' : 'shorts';
  const overlayFile = sanitizeFilename(meta.overlayFilename, `${slug}_card_overlay_transparent.png`);
  const assFile = sanitizeFilename(meta.assFilename, `${slug}_${tpl.width}x${tpl.height}_equalizer.ass`);
  const outFile = sanitizeFilename(meta.outputFilename, `${slug}_final_render.mp4`);
  const durationSec = Math.max(0.5, Number((meta.durationSec ?? 15).toFixed(2)));
  const targets = meta.faceTargets ?? [];
  const eqCenterX = Math.round(tpl.width / 2 + (tpl.eqXOffset ?? 0));

  return {
    format: 'ass-eq-studio-shorts-spec/v1',
    canvas: { width: tpl.width, height: tpl.height, fps: tpl.fps, durationSec },
    files: {
      background: meta.bgFilename ? bgFile : '(default moody gradient)',
      backgroundType: meta.bgFilename ? (meta.bgIsVideo ? 'video' : 'image') : 'default-gradient',
      mainVideo: meta.mainFilename ? mainFile : '(placeholder)',
      mainType: meta.mainFilename ? (meta.mainIsVideo === false ? 'image' : 'video') : 'placeholder',
      overlayPng: overlayFile,
      equalizerAss: assFile,
      faceTrackingJson: meta.faceJsonFilename ? sanitizeFilename(meta.faceJsonFilename, 'general_data.json') : null,
      outputMp4: outFile,
    },
    layersOrderBottomToTop: [
      `1. Background (${tpl.bgFit}, blur=${tpl.bgBlur}px, dim=${Math.round(tpl.bgDim * 100)}%)`,
      `2. Frosted card blur patch (${layout.card.w}x${layout.card.h} at ${layout.card.x},${layout.card.y}, blur=${tpl.cardBlur}px)`,
      `3. Main speaker video (${layout.video.w}x${layout.video.h} at ${layout.video.x},${layout.video.y}, mode=${tpl.videoFrameMode}, zoom=${tpl.videoZoom.toFixed(2)}x)`,
      `4. Transparent overlay PNG (${overlayFile} — glass tint, rounded cutout window, player UI, watermark)`,
      ...(tpl.showEqualizer && meta.includeAssInRender !== false
        ? [`5. Equalizer .ass overlay (${assFile} centered at ${eqCenterX},${Math.round(tpl.eqY)})`]
        : []),
    ],
    background: {
      fit: tpl.bgFit,
      blurPx: tpl.bgBlur,
      dimOpacity: tpl.bgDim,
      extraLayersCount: (tpl.bgLayers ?? []).filter((l) => l.enabled).length,
    },
    glassCard: {
      x: layout.card.x,
      y: layout.card.y,
      w: layout.card.w,
      h: layout.card.h,
      centerX: tpl.cardX,
      centerY: tpl.cardY,
      cornerRadiusPx: tpl.cardRadius,
      tintHex: tpl.cardTint,
      fillOpacity: tpl.cardOpacity,
      backdropBlurPx: tpl.cardBlur,
      borderOpacity: tpl.cardBorderOpacity,
    },
    mainVideoFrame: {
      x: layout.video.x,
      y: layout.video.y,
      w: layout.video.w,
      h: layout.video.h,
      cornerRadiusPx: tpl.videoRadius,
      fit: tpl.videoFit,
      framingMode: tpl.videoFrameMode,
      zoom: tpl.videoZoom,
      manualOffsetXPct: tpl.videoOffsetX,
      manualOffsetYPct: tpl.videoOffsetY,
      faceHeadroomBias: tpl.faceHeadroomBias,
      autoFaceScaleMatch: tpl.autoFaceScaleMatch,
      faceScaleMode: tpl.faceScaleMode,
      faceMinZoom: tpl.faceMinZoom,
      faceMaxZoom: tpl.faceMaxZoom,
      faceTransitionMode: tpl.faceTransitionMode,
      sceneCount: meta.recordedFaceTrack?.sceneCount ?? new Set(targets.map((t) => t.sceneIndex)).size,
    },
    playerControls: {
      enabled: tpl.showPlayerControls,
      deviceLabel: tpl.deviceLabel,
      showAirplayIcon: tpl.showAirplayIcon,
      showProgressBar: tpl.showProgressBar,
      showTransportButtons: tpl.showTransportButtons,
      isPausedIcon: tpl.isPausedIcon,
      showVolumeSlider: tpl.showVolumeSlider,
      volumeLevel: tpl.volumeLevel,
      colorHex: tpl.controlColor,
      opacity: tpl.controlOpacity,
      rects: {
        controlsBox: layout.controls,
        progressBar: layout.progressBar,
        volumeTrack: layout.volTrack,
      },
    },
    equalizer: {
      enabled: tpl.showEqualizer,
      style: eq.style,
      themeId: eq.activeThemeId,
      centerX: eqCenterX,
      centerY: Math.round(tpl.eqY),
      scale: tpl.eqScale,
      bandCount: eq.bandCount,
      primaryColor: eq.primaryColor,
      secondaryColor: eq.secondaryColor,
      useSecondaryColor: eq.useSecondaryColor,
      opacityPct: eq.opacity,
      blur: eq.blur,
      fps: eq.fps,
    },
    handleWatermark: {
      enabled: tpl.showHandle,
      text: tpl.handleText,
      centerX: Math.round(tpl.width / 2),
      centerY: Math.round(tpl.handleY),
      fontSizePx: tpl.handleSize,
      letterSpacingPx: tpl.handleSpacing,
      colorHex: tpl.handleColor,
      opacity: tpl.handleOpacity,
      fontFamily: tpl.handleFont,
    },
    ...(targets.length > 0 ? { faceTrackingTargets: targets } : {}),
    ...(meta.recordedFaceTrack ? { recordedFaceTrack: meta.recordedFaceTrack } : {}),
  };
}

/**
 * Generates an exact FFmpeg CLI command using the exported transparent overlay PNG,
 * background media, main speaker video (with manual pan/zoom or auto-face scene crops),
 * frosted glass blur patch under the card, and optional .ass equalizer overlay.
 */
export function generateShortsFfmpegCommand(
  eq: EqualizerConfig,
  tpl: ShortsTemplateConfig,
  meta: ShortsExportMeta = {},
  shell: 'bash' | 'windows' = 'windows',
): string {
  const layout = computeShortsCardLayout(tpl);
  const bgFile = sanitizeFilename(meta.bgFilename, 'background.jpg');
  const mainFile = sanitizeFilename(meta.mainFilename, 'main_video.mp4');
  const slug = tpl.width > tpl.height ? 'youtube' : 'shorts';
  const overlayFile = sanitizeFilename(meta.overlayFilename, `${slug}_card_overlay_transparent.png`);
  const assFile = sanitizeFilename(meta.assFilename, `${slug}_${tpl.width}x${tpl.height}_equalizer.ass`);
  const subFile = sanitizeFilename(meta.subtitleAssFilename, 'subtitle.ass');
  const mergedFile = sanitizeFilename(meta.mergedAssFilename, 'merged_eq_and_subs.ass');
  const outFile = sanitizeFilename(meta.outputFilename, `${slug}_final_render.mp4`);
  const dur = Math.max(0.5, Number((meta.durationSec ?? 15).toFixed(2)));
  const bgIsVideo = Boolean(meta.bgIsVideo);
  const mainIsVideo = meta.mainIsVideo !== false;
  const includeAss = tpl.showEqualizer && meta.includeAssInRender !== false;
  const includeSubs = Boolean(meta.includeSubtitlesInRender);
  const burnAssFile = includeAss && includeSubs ? mergedFile : includeAss ? assFile : includeSubs ? subFile : '';

  const q = (v: string) => quoteShellArg(v, shell);
  const cont = shell === 'windows' ? '^' : '\\';
  const w = tpl.width;
  const h = tpl.height;

  const inputs: string[] = [];
  if (bgIsVideo) {
    inputs.push(`-stream_loop -1 -i ${q(bgFile)}`);
  } else {
    inputs.push(`-loop 1 -t ${dur} -i ${q(bgFile)}`);
  }

  if (mainIsVideo) {
    inputs.push(`-i ${q(mainFile)}`);
  } else {
    inputs.push(`-loop 1 -t ${dur} -i ${q(mainFile)}`);
  }
  inputs.push(`-loop 1 -t ${dur} -i ${q(overlayFile)}`);

  // Background filter chain (cover/contain + blur + dim)
  const bgScale =
    tpl.bgFit === 'contain'
      ? `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black`
      : `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`;
  const bgExtras: string[] = [];
  if (tpl.bgBlur > 0) {
    const sigma = Math.max(1, Math.round(tpl.bgBlur * 0.7));
    bgExtras.push(`gblur=sigma=${sigma}`);
  }
  if (tpl.bgDim > 0) {
    bgExtras.push(`drawbox=x=0:y=0:w=iw:h=ih:color=black@${tpl.bgDim.toFixed(2)}:t=fill`);
  }
  const bgChain = `[0:v]${bgScale},fps=${tpl.fps},setsar=1${bgExtras.length ? ',' + bgExtras.join(',') : ''},format=rgba[bgraw]`;

  // Frosted blur behind card region (skipped for custom full-frame blueprint/VHS styles)
  const isBlueprint = meta.videoStyle?.rendererKind === 'blueprint';
  const isVhs = meta.videoStyle?.rendererKind === 'vhs-grunge' || meta.videoStyle?.rendererKind === 'vhs2';
  const isVhs1 = meta.videoStyle?.rendererKind === 'vhs-grunge';
  let glassChain: string;
  if (!isBlueprint && !isVhs && tpl.cardBlur > 0) {
    const sigma = Math.max(1, Math.round(tpl.cardBlur * 0.65));
    glassChain =
      `[bgraw]split=2[bgbase][bgforblur];` +
      `[bgforblur]crop=${layout.card.w}:${layout.card.h}:${layout.card.x}:${layout.card.y},gblur=sigma=${sigma}[bgblur];` +
      `[bgbase][bgblur]overlay=${layout.card.x}:${layout.card.y}:shortest=1[stage0]`;
  } else {
    glassChain = `[bgraw]copy[stage0]`;
  }

  // Main video filter chain (manual pan/zoom OR per-scene auto-face crop)
  const vw = isBlueprint ? w - (w % 2) : layout.video.w;
  const vh = isBlueprint ? h - (h % 2) : layout.video.h;
  const vx = isBlueprint ? 0 : layout.video.x;
  const vy = isBlueprint ? 0 : layout.video.y;
  const safeZoom = Math.max(1, Math.min(5, tpl.videoZoom));
  const oxNorm = (Math.max(-100, Math.min(100, tpl.videoOffsetX)) + 100) / 200; // 0..1
  const oyNorm = (Math.max(-100, Math.min(100, tpl.videoOffsetY)) + 100) / 200; // 0..1
  const targets = (meta.faceTargets ?? []).filter((t) => t.startTime < dur);

  const recordedKeyframes = (meta.recordedFaceTrack?.keyframes ?? []).filter((k) => k.startTime < dur);
  let mainChain: string;
  if (tpl.videoFit === 'contain') {
    mainChain = `[1:v]scale=${vw}:${vh}:force_original_aspect_ratio=decrease,pad=${vw}:${vh}:(ow-iw)/2:(oh-ih)/2:black,fps=${tpl.fps},setsar=1[mainclip]`;
  } else if (tpl.videoFrameMode === 'auto-face' && (recordedKeyframes.length > 0 || targets.length > 0) && mainIsVideo) {
    const segs: string[] = [];
    const labels: string[] = [];
    const sceneList = recordedKeyframes.length > 0
      ? recordedKeyframes.slice(0, 24).map((k) => ({
          startTime: k.startTime,
          endTime: k.endTime,
          cx: k.cx,
          cy: k.cy,
          zoom: Math.max(1, Math.min(6, k.adaptiveZoom)),
          headroom: k.headroomBias,
        }))
      : targets.slice(0, 24).map((t) => ({
          startTime: t.startTime,
          endTime: t.endTime,
          cx: t.cx,
          cy: t.cy,
          zoom: safeZoom,
          headroom: tpl.faceHeadroomBias,
        }));
    for (let i = 0; i < sceneList.length; i++) {
      const s = sceneList[i];
      const st = Math.max(0, s.startTime).toFixed(2);
      const en = Math.min(dur, s.endTime).toFixed(2);
      const lbl = `fseg${i}`;
      labels.push(`[${lbl}]`);
      const xExpr = `max(0\\,min(iw-ow\\,iw*${s.cx.toFixed(4)}-ow/2))`;
      const yExpr = `max(0\\,min(ih-oh\\,ih*${s.cy.toFixed(4)}-oh*${s.headroom.toFixed(2)}))`;
      const cropW = `min(iw\\,ih*${(vw / vh).toFixed(4)}/${s.zoom.toFixed(3)})`;
      const cropH = `min(ih\\,iw/${(vw / vh).toFixed(4)}/${s.zoom.toFixed(3)})`;
      segs.push(
        `[1:v]trim=start=${st}:end=${en},setpts=PTS-STARTPTS,` +
          `crop=w='${cropW}':h='${cropH}':x='${xExpr}':y='${yExpr}',` +
          `scale=${vw}:${vh},fps=${tpl.fps},setsar=1[${lbl}]`,
      );
    }
    mainChain = `${segs.join(';')};${labels.join('')}concat=n=${labels.length}:v=1:a=0[mainclip]`;
  } else {
    // Cover-fit with manual zoom & pan
    const ratio = (vw / Math.max(1, vh)).toFixed(4);
    const cropW = `if(gt(iw/ih\\,${ratio})\\,ih*${ratio}/${safeZoom.toFixed(2)}\\,iw/${safeZoom.toFixed(2)})`;
    const cropH = `if(gt(iw/ih\\,${ratio})\\,ih/${safeZoom.toFixed(2)}\\,iw/${ratio}/${safeZoom.toFixed(2)})`;
    const cropX = `(iw-ow)*${oxNorm.toFixed(3)}`;
    const cropY = `(ih-oh)*${oyNorm.toFixed(3)}`;
    mainChain = `[1:v]crop=w='${cropW}':h='${cropH}':x='${cropX}':y='${cropY}',scale=${vw}:${vh},fps=${tpl.fps},setsar=1[mainclip]`;
  }

  // Composite main clip underneath the transparent overlay PNG cutout
  const fontsDirEsc = escapeFilterValue(meta.fontsDir || 'fonts');
  const styleFx = (isVhs || isBlueprint) ? buildBlueprintFfmpegFilters(meta.videoStyle, w, h) : null;
  const styleExtras: string[] = [];
  if (styleFx) {
    styleExtras.push(...styleFx.gradeFilters);
    if (isVhs1 && styleFx.scanlineFilter) styleExtras.push(styleFx.scanlineFilter);
    if (isVhs1 && styleFx.filmBorderHeightPx > 0) {
      const hex = styleFx.filmBorderColor.replace('#', '0x');
      styleExtras.push(
        `drawbox=x=0:y=0:w=iw:h=${styleFx.filmBorderHeightPx}:color=${hex}:t=fill`,
        `drawbox=x=0:y=ih-${styleFx.filmBorderHeightPx}:w=iw:h=${styleFx.filmBorderHeightPx}:color=${hex}:t=fill`,
      );
    }
  }
  const compChain =
    `[stage0][mainclip]overlay=${vx}:${vy}:eof_action=repeat[stage1];` +
    `[stage1][2:v]overlay=0:0:shortest=1` +
    (styleExtras.length ? `,${styleExtras.join(',')}` : '') +
    (burnAssFile ? `,ass='${escapeFilterValue(`temp_audio/${burnAssFile}`)}':fontsdir='${fontsDirEsc}'` : '') +
    `,format=yuv420p[vout]`;

  const filterComplex = [bgChain, glassChain, mainChain, compChain].join(';');

  const lines = [
    `ffmpeg -y ${cont}`,
    ...inputs.map((inp) => `  ${inp} ${cont}`),
    `  -filter_complex ${q(filterComplex)} ${cont}`,
    `  -map "[vout]" ${mainIsVideo ? '-map 1:a?' : '-map 0:a?'} ${cont}`,
    `  -c:v libx264 -preset ${tpl.mainPreset} -crf ${Math.round(tpl.mainCrf)} -c:a aac -b:a 192k -t ${dur} -movflags +faststart ${q(outFile)}`,
  ];

  const header =
    shell === 'windows'
      ? `:: Put ${bgFile}, ${mainFile}, ${overlayFile}${burnAssFile ? `, temp_audio/${burnAssFile}, and fonts inside fonts\\` : ''} in the app root.\n:: Export "${overlayFile}" using "Overlay PNG (cutout)" above first.\n:: (Run in Command Prompt / cmd.exe — for PowerShell, remove "^" line breaks and run on one line.)\n\n`
      : `# Put ${bgFile}, ${mainFile}, ${overlayFile}${burnAssFile ? `, temp_audio/${burnAssFile}, and fonts inside fonts/` : ''} in the app root.\n# Export "${overlayFile}" using "Overlay PNG (cutout)" above first.\n\n`;

  return header + lines.join('\n');
}

/**
 * Generates a standalone PC Python script (no Colab dependency) that uses the exported
 * transparent overlay PNG + FFmpeg to render the exact 9:16 Shorts composition.
 */
export function generateShortsPythonScript(
  eq: EqualizerConfig,
  tpl: ShortsTemplateConfig,
  meta: ShortsExportMeta = {},
): string {
  const layout = computeShortsCardLayout(tpl);
  const bgFile = sanitizeFilename(meta.bgFilename, 'background.jpg');
  const mainFile = sanitizeFilename(meta.mainFilename, 'main_video.mp4');
  const overlayFile = sanitizeFilename(meta.overlayFilename, 'shorts_card_overlay_transparent.png');
  const assFile = sanitizeFilename(meta.assFilename, 'shorts_1080x1920_equalizer.ass');
  const outFile = sanitizeFilename(meta.outputFilename, 'shorts_final_render.mp4');
  const dur = Math.max(0.5, Number((meta.durationSec ?? 15).toFixed(2)));
  const targets = (meta.faceTargets ?? []).filter((t) => t.startTime < dur);

  return `#!/usr/bin/env python3
"""
ASS EQ Studio — Standalone PC Shorts Renderer (FFmpeg + exact exported layout)
Place these files beside this script (or edit the paths below):
  - ${bgFile}
  - ${mainFile}
  - ${overlayFile}   (download from "Overlay PNG (cutout)")
  - ${assFile}       (optional — download from "Shorts EQ .ass (1080x1920)")
Requires: FFmpeg installed and available on PATH.
"""
import os
import shutil
import subprocess
import sys

BG_FILE = ${JSON.stringify(bgFile)}
MAIN_FILE = ${JSON.stringify(mainFile)}
OVERLAY_PNG = ${JSON.stringify(overlayFile)}
ASS_FILE = ${JSON.stringify(assFile)}
OUTPUT_MP4 = ${JSON.stringify(outFile)}

BG_IS_VIDEO = ${meta.bgIsVideo ? 'True' : 'False'}
MAIN_IS_VIDEO = ${meta.mainIsVideo === false ? 'False' : 'True'}
DURATION_SEC = ${dur}
FPS = ${tpl.fps}
CANVAS_W, CANVAS_H = ${tpl.width}, ${tpl.height}

BG_FIT = ${JSON.stringify(tpl.bgFit)}
BG_BLUR = ${tpl.bgBlur}
BG_DIM = ${tpl.bgDim.toFixed(2)}

CARD = (${layout.card.x}, ${layout.card.y}, ${layout.card.w}, ${layout.card.h})  # x, y, w, h
CARD_BLUR = ${tpl.cardBlur}

VIDEO_SLOT = (${layout.video.x}, ${layout.video.y}, ${layout.video.w}, ${layout.video.h})  # x, y, w, h
VIDEO_FIT = ${JSON.stringify(tpl.videoFit)}
FRAME_MODE = ${JSON.stringify(tpl.videoFrameMode)}
ZOOM = ${tpl.videoZoom.toFixed(2)}
OFFSET_X_PCT = ${tpl.videoOffsetX}  # -100..100
OFFSET_Y_PCT = ${tpl.videoOffsetY}  # -100..100
HEADROOM = ${tpl.faceHeadroomBias.toFixed(2)}
EQ_ENABLED = ${tpl.showEqualizer ? 'True' : 'False'}
EQ_STYLE = ${JSON.stringify(eq.style)}

AUTO_FACE_SCALE_MATCH = ${tpl.autoFaceScaleMatch ? 'True' : 'False'}
FACE_MIN_ZOOM = ${tpl.faceMinZoom.toFixed(2)}
FACE_MAX_ZOOM = ${tpl.faceMaxZoom.toFixed(2)}
FACE_SCALE_SENSITIVITY = ${tpl.faceScaleSensitivity.toFixed(2)}
FACE_TRANSITION_MODE = ${JSON.stringify(tpl.faceTransitionMode)}

RECORDED_FACE_KEYFRAMES = ${JSON.stringify((meta.recordedFaceTrack?.keyframes ?? []).slice(0, 48), null, 2)}
FACE_TARGETS = ${JSON.stringify(targets.slice(0, 48), null, 2)}

def escape_filter_path(p: str) -> str:
    return p.replace("\\\\", "/").replace(":", "\\\\:").replace("'", "\\\\'")

def main():
    if not shutil.which("ffmpeg"):
        sys.exit("Error: ffmpeg not found on PATH. Install FFmpeg first.")
    for required in (BG_FILE, MAIN_FILE, OVERLAY_PNG):
        if not os.path.exists(required):
            sys.exit(f"Missing file: {required}")

    bg_inputs = (["-stream_loop", "-1", "-i", BG_FILE] if BG_IS_VIDEO
                 else ["-loop", "1", "-t", str(DURATION_SEC), "-i", BG_FILE])
    main_inputs = (["-i", MAIN_FILE] if MAIN_IS_VIDEO
                   else ["-loop", "1", "-t", str(DURATION_SEC), "-i", MAIN_FILE])
    ov_inputs = ["-loop", "1", "-t", str(DURATION_SEC), "-i", OVERLAY_PNG]

    if BG_FIT == "contain":
        bg_scale = f"scale={CANVAS_W}:{CANVAS_H}:force_original_aspect_ratio=decrease,pad={CANVAS_W}:{CANVAS_H}:(ow-iw)/2:(oh-ih)/2:black"
    else:
        bg_scale = f"scale={CANVAS_W}:{CANVAS_H}:force_original_aspect_ratio=increase,crop={CANVAS_W}:{CANVAS_H}"

    bg_extras = []
    if BG_BLUR > 0:
        bg_extras.append(f"gblur=sigma={max(1, round(BG_BLUR * 0.7))}")
    if BG_DIM > 0:
        bg_extras.append(f"drawbox=x=0:y=0:w=iw:h=ih:color=black@{BG_DIM:.2f}:t=fill")
    bg_chain = f"[0:v]{bg_scale},fps={FPS},setsar=1" + ("," + ",".join(bg_extras) if bg_extras else "") + ",format=rgba[bgraw]"

    cx, cy, cw, ch = CARD
    if CARD_BLUR > 0:
        sigma = max(1, round(CARD_BLUR * 0.65))
        glass_chain = (
            f"[bgraw]split=2[bgbase][bgforblur];"
            f"[bgforblur]crop={cw}:{ch}:{cx}:{cy},gblur=sigma={sigma}[bgblur];"
            f"[bgbase][bgblur]overlay={cx}:{cy}:shortest=1[stage0]"
        )
    else:
        glass_chain = "[bgraw]copy[stage0]"

    vx, vy, vw, vh = VIDEO_SLOT
    ratio = vw / max(1, vh)
    if VIDEO_FIT == "contain":
        main_chain = f"[1:v]scale={vw}:{vh}:force_original_aspect_ratio=decrease,pad={vw}:{vh}:(ow-iw)/2:(oh-ih)/2:black,fps={FPS},setsar=1[mainclip]"
    elif FRAME_MODE == "auto-face" and (RECORDED_FACE_KEYFRAMES or FACE_TARGETS) and MAIN_IS_VIDEO:
        segs, labels = [], []
        active_scenes = RECORDED_FACE_KEYFRAMES if RECORDED_FACE_KEYFRAMES else FACE_TARGETS
        for idx, t in enumerate(active_scenes):
            st = max(0.0, float(t["startTime"]))
            en = min(DURATION_SEC, float(t["endTime"]))
            if en <= st + 0.02:
                continue
            seg_zoom = max(1.0, min(6.0, float(t.get("adaptiveZoom") or ZOOM)))
            seg_head = float(t.get("headroomBias") or HEADROOM)
            lbl = f"fseg{idx}"
            labels.append(f"[{lbl}]")
            cw_expr = f"min(iw\\\\,ih*{ratio:.4f}/{seg_zoom:.3f})"
            ch_expr = f"min(ih\\\\,iw/{ratio:.4f}/{seg_zoom:.3f})"
            x_expr = f"max(0\\\\,min(iw-ow\\\\,iw*{float(t['cx']):.4f}-ow/2))"
            y_expr = f"max(0\\\\,min(ih-oh\\\\,ih*{float(t['cy']):.4f}-oh*{seg_head:.2f}))"
            segs.append(
                f"[1:v]trim=start={st:.2f}:end={en:.2f},setpts=PTS-STARTPTS,"
                f"crop=w='{cw_expr}':h='{ch_expr}':x='{x_expr}':y='{y_expr}',"
                f"scale={vw}:{vh},fps={FPS},setsar=1[{lbl}]"
            )
        if labels:
            main_chain = ";".join(segs) + ";" + "".join(labels) + f"concat=n={len(labels)}:v=1:a=0[mainclip]"
        else:
            main_chain = f"[1:v]scale={vw}:{vh}:force_original_aspect_ratio=increase,crop={vw}:{vh},fps={FPS},setsar=1[mainclip]"
    else:
        ox = (max(-100, min(100, OFFSET_X_PCT)) + 100) / 200.0
        oy = (max(-100, min(100, OFFSET_Y_PCT)) + 100) / 200.0
        cw_expr = f"if(gt(iw/ih\\\\,{ratio:.4f})\\\\,ih*{ratio:.4f}/{ZOOM:.2f}\\\\,iw/{ZOOM:.2f})"
        ch_expr = f"if(gt(iw/ih\\\\,{ratio:.4f})\\\\,ih/{ZOOM:.2f}\\\\,iw/{ratio:.4f}/{ZOOM:.2f})"
        main_chain = (
            f"[1:v]crop=w='{cw_expr}':h='{ch_expr}':x='(iw-ow)*{ox:.3f}':y='(ih-oh)*{oy:.3f}',"
            f"scale={vw}:{vh},fps={FPS},setsar=1[mainclip]"
        )

    ass_part = ""
    if EQ_ENABLED and os.path.exists(ASS_FILE):
        ass_part = f",ass={escape_filter_path(ASS_FILE)}"
        print(f"Burning equalizer .ass ({EQ_STYLE}): {ASS_FILE}")

    comp_chain = (
        f"[stage0][mainclip]overlay={vx}:{vy}:shortest=1[stage1];"
        f"[stage1][2:v]overlay=0:0:shortest=1{ass_part},format=yuv420p[vout]"
    )

    cmd = [
        "ffmpeg", "-y",
        *bg_inputs, *main_inputs, *ov_inputs,
        "-filter_complex", ";".join([bg_chain, glass_chain, main_chain, comp_chain]),
        "-map", "[vout]",
        "-map", "1:a?" if MAIN_IS_VIDEO else "0:a?",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18",
        "-c:a", "aac", "-b:a", "192k",
        "-t", str(DURATION_SEC),
        "-movflags", "+faststart",
        OUTPUT_MP4,
    ]
    print("Running FFmpeg...")
    subprocess.check_call(cmd)
    print(f"Done! Saved: {OUTPUT_MP4}")

if __name__ == "__main__":
    main()
`;
}

/**
 * Generates a concise, exact natural-language + JSON blueprint prompt that can be
 * pasted directly into any AI tool to write custom FFmpeg / Python / Premiere scripts.
 */
export function generateShortsAiPrompt(
  eq: EqualizerConfig,
  tpl: ShortsTemplateConfig,
  meta: ShortsExportMeta = {},
): string {
  const spec = buildShortsSpec(eq, tpl, meta);
  const orientLabel = spec.canvas.width > spec.canvas.height ? 'widescreen 16:9 YouTube' : 'vertical 9:16 YouTube Shorts';
  const styleBlock = meta.videoStyle
    ? `\nWhole-video style blueprint: ${meta.videoStyle.name} (${meta.videoStyle.blueprint_name})\nFX palette items: ${meta.videoStyle.motion_and_vfx_palette.map((p) => p.id).join(', ')}\n`
    : '';
  return `Build a video editing render script (FFmpeg or Python) for a ${spec.canvas.width}x${spec.canvas.height} (${spec.canvas.fps} fps, ${spec.canvas.durationSec}s) ${orientLabel} template using these exact coordinates and assets:
${styleBlock}
Input files:
- Background (${spec.files.backgroundType}): ${spec.files.background}
- Main speaker clip (${spec.files.mainType}): ${spec.files.mainVideo}
- Transparent overlay PNG: ${spec.files.overlayPng}
- Equalizer Aegisub subtitle (.ass): ${spec.files.equalizerAss}
- Face-tracking JSON (optional): ${spec.files.faceTrackingJson ?? 'none'}
- Output MP4: ${spec.files.outputMp4}

Layer stack (bottom to top):
${spec.layersOrderBottomToTop.map((line) => `- ${line}`).join('\n')}

Exact geometry & style JSON spec:
\`\`\`json
${JSON.stringify(spec, null, 2)}
\`\`\`

Requirements:
1. Respect exact canvas resolution ${spec.canvas.width}x${spec.canvas.height} and keep EQ centered at (${spec.equalizer.centerX}, ${spec.equalizer.centerY}).
2. Place the main speaker video inside (${spec.mainVideoFrame.x}, ${spec.mainVideoFrame.y}, ${spec.mainVideoFrame.w}x${spec.mainVideoFrame.h}) using ${spec.mainVideoFrame.framingMode} framing (zoom ${spec.mainVideoFrame.zoom}x, manual pan ${spec.mainVideoFrame.manualOffsetXPct}%/${spec.mainVideoFrame.manualOffsetYPct}%).
3. Composite ${spec.files.overlayPng} directly over the frame (it already contains the rounded transparent cutout hole, style tint/frame, controls, and watermark).
4. Burn in ${spec.files.equalizerAss} if present and keep audio from the main video.`;
}
