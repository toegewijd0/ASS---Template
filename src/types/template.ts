import type { VideoFrameMode } from '../utils/faceFraming';
import type { MotionBgStyle } from '../utils/motionBackgrounds';

export type MediaFitMode = 'cover' | 'contain';
export type BackgroundMode = 'default' | 'motion' | 'custom' | 'ai_auto' | 'none';
export type BgBlendMode = 'normal' | 'screen' | 'multiply' | 'overlay' | 'lighten' | 'darken';
export interface BackgroundLayer {
  id: string;
  enabled: boolean;
  label: string;
  mode: 'motion' | 'custom' | 'default';
  motionStyle?: MotionBgStyle;
  baseColor?: string;
  accentColor?: string;
  speed?: number;
  intensity?: number;
  mediaUrl?: string;
  mediaPath?: string;
  mediaName?: string;
  mediaKind?: 'video' | 'image';
  opacity: number; // 0..1
  blendMode: BgBlendMode;
  fit: MediaFitMode;
  blur: number; // 0..30
  dim: number; // 0..0.85
}
export type AiBgProvider = 'auto' | 'coverr' | 'pixabay' | 'unsplash' | 'wikimedia';
export type AutoFaceEngine = 'python' | 'gemini' | 'json_only';
export type X264Preset =
  | 'ultrafast'
  | 'superfast'
  | 'veryfast'
  | 'faster'
  | 'fast'
  | 'medium'
  | 'slow'
  | 'slower'
  | 'veryslow';

export const X264_PRESETS: X264Preset[] = [
  'ultrafast',
  'superfast',
  'veryfast',
  'faster',
  'fast',
  'medium',
  'slow',
  'slower',
  'veryslow',
];

export type { VideoFrameMode, MotionBgStyle };

export interface VideoFormatPreset {
  id: string;
  label: string;
  shortLabel: string;
  width: number;
  height: number;
  aspect: string;
}

export const VIDEO_FORMAT_PRESETS: VideoFormatPreset[] = [
  { id: 'shorts-1080x1920', label: 'Shorts / Reels (1080×1920 · 9:16)', shortLabel: '9:16 Shorts', width: 1080, height: 1920, aspect: '9:16' },
  { id: 'shorts-720x1280', label: 'Vertical HD (720×1280 · 9:16)', shortLabel: '720p 9:16', width: 720, height: 1280, aspect: '9:16' },
  { id: 'youtube-1920x1080', label: 'YouTube Full HD (1920×1080 · 16:9)', shortLabel: '16:9 YT', width: 1920, height: 1080, aspect: '16:9' },
  { id: 'youtube-1280x720', label: 'YouTube HD (1280×720 · 16:9)', shortLabel: '720p YT', width: 1280, height: 720, aspect: '16:9' },
  { id: 'youtube-3840x2160', label: 'YouTube 4K (3840×2160 · 16:9)', shortLabel: '4K YT', width: 3840, height: 2160, aspect: '16:9' },
  { id: 'square-1080x1080', label: 'Square (1080×1080 · 1:1)', shortLabel: '1:1 Sq', width: 1080, height: 1080, aspect: '1:1' },
  { id: 'portrait-1080x1350', label: 'Portrait Feed (1080×1350 · 4:5)', shortLabel: '4:5 Port', width: 1080, height: 1350, aspect: '4:5' },
];

export interface ShortsTemplateConfig {
  width: number;
  height: number;
  fps: number;
  // Whole-video style blueprint selection
  videoStyleId: string;
  // VHS Red Grunge outro title card fields
  outroSpeaker: string;
  outroTitle: string;
  outroHighlight: string;
  outroDate: string;
  // Background layer
  bgMode: BackgroundMode;
  motionBgStyle: MotionBgStyle;
  motionBgBaseColor: string;
  motionBgAccentColor: string;
  motionBgSpeed: number; // 0.2..2.5
  motionBgIntensity: number; // 0.2..1.5
  motionBgAudioReactive: boolean;
  bgDim: number; // 0..0.85
  bgBlur: number; // 0..30 px
  bgFit: MediaFitMode;
  // Optional extra overlay background layers stacked above the base background
  bgLayers?: BackgroundLayer[];
  // Frosted glass "Now Playing" card
  cardX: number; // center X in canvas pixels
  cardY: number; // center Y in canvas pixels
  cardWidth: number;
  cardHeight: number;
  cardRadius: number;
  cardOpacity: number; // 0.05..0.95
  cardTint: string; // hex color
  cardBlur: number; // 0..45 px
  cardBorderOpacity: number; // 0..0.6
  // Main foreground video rectangle inside left side of card
  videoPadding: number;
  videoWidthRatio: number; // 0.34..0.56 of inner card width
  videoRadius: number;
  videoFit: MediaFitMode;
  videoFrameMode: VideoFrameMode;
  videoZoom: number; // 1.0..5.0
  videoOffsetX: number; // -100..100 %
  videoOffsetY: number; // -100..100 %
  faceHeadroomBias: number; // 0.2..0.55
  showFaceGuide: boolean;
  autoFaceScaleMatch: boolean;
  faceScaleMode: 'auto-first' | 'manual-ratio';
  faceTargetHeightRatio: number; // 0.10..0.65
  faceMinZoom: number; // 1.0..3.0
  faceMaxZoom: number; // 1.2..5.0
  faceScaleSensitivity: number; // 0.25..1.5
  faceTransitionMode: 'cut' | 'smooth';
  // Right-side audio player UI chrome
  showPlayerControls: boolean;
  deviceLabel: string;
  showAirplayIcon: boolean;
  showProgressBar: boolean;
  progressRatio: number; // 0..1 manual fallback / preview position
  showTransportButtons: boolean;
  isPausedIcon: boolean;
  showVolumeSlider: boolean;
  volumeLevel: number; // 0..1
  controlColor: string; // hex
  controlOpacity: number; // 0.2..1
  // Equalizer integration below card
  showEqualizer: boolean;
  eqXOffset: number; // horizontal offset from canvas center in px
  eqY: number; // center Y in canvas pixels
  eqScale: number; // 0.35..1.4
  // Reserved subtitle slot guide (for future subtitle cell)
  showSubtitleGuide: boolean;
  subtitleGuideY: number;
  // Watermark / channel handle below EQ
  showHandle: boolean;
  handleText: string;
  handleTopLine?: string;
  handleX?: number;
  handleY: number;
  handleSize: number;
  handleSpacing: number; // letter-spacing px
  handleColor: string;
  handleOpacity: number; // 0.1..1
  handleFont: string;
  channelPresetId?: string;
  // Separate encoding & caching controls for Style background render vs Main video render
  stylePreset: X264Preset;
  styleCrf: number; // 0..51 (default 30)
  styleDurationSec: number; // 0 (empty UI) = auto match main duration
  mainPreset: X264Preset;
  mainCrf: number; // 0..51 (default 30)
  mainDurationSec: number; // 0 (empty UI) = auto match media duration
  // Universal output directory (relative to app root, created automatically)
  outputDir: string; // default "output"
  // Background music bed (mixed under the main video audio)
  bgMusicVolume: number; // 0..1 (0 = silent)
  mainAudioVolume: number; // 0..1 (1.0 = untouched)
  bgMusicFadeInSec: number; // seconds
  bgMusicFadeOutSec: number; // seconds
  bgMusicLoop: boolean; // loop the track to fill the main video duration
  bgMusicAiEnabled: boolean; // enable AI SRT-based vocalless background music section
  bgMusicSmartMode?: 'static' | 'python' | 'warm_mix' | 'gemini' | 'both'; // automatic smart music dynamics
  bgMusicDuckLevel?: number; // 0.05..0.95 (ducked music level during speech)
  vhsGlitchSfxVolume?: number; // 0..1 (linked VHS glitch transition sound effect volume)
  // Update #5 AI background, smart auto-face & speaker reference controls
  aiBgProvider: AiBgProvider;
  aiBgUseImage: boolean;
  aiBgApplyEffects: boolean;
  aiBgForceRefresh: boolean;
  useExistingSrt: boolean;
  spellCheckSrtWithGemini: boolean;
  autoFaceEngine: AutoFaceEngine;
  forceRedetectFace: boolean;
  autoFaceSceneThreshold: number;
  autoFaceTargetHeight: number;
  speakerRefFrameTimeSec: number | null;
}

export const DEFAULT_SHORTS_TEMPLATE: ShortsTemplateConfig = {
  width: 1080,
  height: 1920,
  fps: 30,
  videoStyleId: 'music_player_eq_card',
  outroSpeaker: 'SPEAKER NAME',
  outroTitle: 'The Core Question Of',
  outroHighlight: 'HISTORY & TRUTH',
  outroDate: '2026 · FULL LECTURE',
  bgMode: 'motion',
  motionBgStyle: 'ambient-pillar',
  motionBgBaseColor: '#0F161D',
  motionBgAccentColor: '#E8C290',
  motionBgSpeed: 1.0,
  motionBgIntensity: 1.0,
  motionBgAudioReactive: true,
  bgDim: 0.14,
  bgBlur: 0,
  bgFit: 'cover',
  cardX: 540,
  cardY: 822,
  cardWidth: 964,
  cardHeight: 540,
  cardRadius: 48,
  cardOpacity: 0.38,
  cardTint: '#7A756E',
  cardBlur: 24,
  cardBorderOpacity: 0.16,
  videoPadding: 44,
  videoWidthRatio: 0.48,
  videoRadius: 4,
  videoFit: 'cover',
  videoFrameMode: 'manual',
  videoZoom: 1.0,
  videoOffsetX: 0,
  videoOffsetY: 0,
  faceHeadroomBias: 0.38,
  showFaceGuide: true,
  autoFaceScaleMatch: true,
  faceScaleMode: 'auto-first',
  faceTargetHeightRatio: 0.28,
  faceMinZoom: 1.0,
  faceMaxZoom: 3.5,
  faceScaleSensitivity: 1.0,
  faceTransitionMode: 'cut',
  showPlayerControls: true,
  deviceLabel: 'AirPods',
  showAirplayIcon: true,
  showProgressBar: true,
  progressRatio: 0.0,
  showTransportButtons: true,
  isPausedIcon: true,
  showVolumeSlider: true,
  volumeLevel: 0.72,
  controlColor: '#FFFFFF',
  controlOpacity: 0.86,
  showEqualizer: true,
  eqXOffset: 0,
  eqY: 1384,
  eqScale: 0.68,
  showSubtitleGuide: false,
  subtitleGuideY: 1296,
  showHandle: true,
  handleText: 'Masaf Fars',
  handleTopLine: '@far',
  handleX: 540,
  handleY: 1660,
  handleSize: 32,
  handleSpacing: 4,
  handleColor: '#EDE3CD',
  handleOpacity: 0.78,
  handleFont: 'Georgia, serif',
  channelPresetId: 'builtin-default-channel',
  stylePreset: 'veryslow',
  styleCrf: 30,
  styleDurationSec: 0,
  mainPreset: 'veryslow',
  mainCrf: 30,
  mainDurationSec: 0,
  outputDir: 'output',
  bgMusicVolume: 0.35,
  mainAudioVolume: 1.0,
  bgMusicFadeInSec: 0.5,
  bgMusicFadeOutSec: 2,
  bgMusicLoop: true,
  bgMusicAiEnabled: true,
  bgMusicSmartMode: 'python',
  bgMusicDuckLevel: 0.30,
  vhsGlitchSfxVolume: 0.55,
  aiBgProvider: 'coverr',
  aiBgUseImage: false,
  aiBgApplyEffects: true,
  aiBgForceRefresh: false,
  useExistingSrt: false,
  spellCheckSrtWithGemini: true,
  autoFaceEngine: 'python',
  forceRedetectFace: false,
  autoFaceSceneThreshold: 0.30,
  autoFaceTargetHeight: 0.32,
  speakerRefFrameTimeSec: null,
};

/**
 * Cleanly adapts any template config to a new resolution (e.g. 9:16 Shorts <-> 16:9 YouTube <-> 4K <-> 1:1)
 * while preserving user choices (style, media prefs, colors, handle text, render preset/CRF).
 */
export function adaptTemplateForResolution(
  base: ShortsTemplateConfig,
  nextWidth: number,
  nextHeight: number,
): ShortsTemplateConfig {
  const w = Math.max(320, Math.round(nextWidth));
  const h = Math.max(240, Math.round(nextHeight));
  const isLandscape = w > h * 1.15;
  const isSquare = Math.abs(w - h) / Math.max(w, h) <= 0.15;

  if (isLandscape) {
    const s = h / 1080;
    return {
      ...base,
      width: w,
      height: h,
      cardX: Math.round(w / 2),
      cardY: Math.round(h * 0.43),
      cardWidth: Math.round(Math.min(w - 140 * s, 1320 * s)),
      cardHeight: Math.round(580 * s),
      cardRadius: Math.round(40 * s),
      videoPadding: Math.round(42 * s),
      videoWidthRatio: 0.52,
      eqXOffset: Math.round(base.eqXOffset * (w / Math.max(1, base.width))),
      eqY: Math.round(h * 0.80),
      eqScale: Number(Math.max(0.4, Math.min(1.4, 0.78 * s)).toFixed(2)),
      subtitleGuideY: Math.round(h * 0.73),
      handleY: Math.round(h * 0.90),
      handleSize: Math.round(28 * s),
      handleSpacing: Math.round(4 * s),
    };
  }

  if (isSquare) {
    const s = w / 1080;
    return {
      ...base,
      width: w,
      height: h,
      cardX: Math.round(w / 2),
      cardY: Math.round(h * 0.40),
      cardWidth: Math.round(w * 0.88),
      cardHeight: Math.round(h * 0.48),
      cardRadius: Math.round(38 * s),
      videoPadding: Math.round(36 * s),
      videoWidthRatio: 0.48,
      eqXOffset: Math.round(base.eqXOffset * (w / Math.max(1, base.width))),
      eqY: Math.round(h * 0.78),
      eqScale: Number(Math.max(0.4, Math.min(1.3, 0.64 * s)).toFixed(2)),
      subtitleGuideY: Math.round(h * 0.71),
      handleY: Math.round(h * 0.88),
      handleSize: Math.round(26 * s),
      handleSpacing: Math.round(3 * s),
    };
  }

  // Portrait (9:16 or 4:5)
  const sx = w / 1080;
  const sy = h / 1920;
  const is45 = h / w < 1.5;
  return {
    ...base,
    width: w,
    height: h,
    cardX: Math.round(w / 2),
    cardY: Math.round(is45 ? h * 0.41 : 822 * sy),
    cardWidth: Math.round(964 * sx),
    cardHeight: Math.round(is45 ? h * 0.42 : 540 * sy),
    cardRadius: Math.round(48 * sx),
    videoPadding: Math.round(44 * sx),
    videoWidthRatio: 0.48,
    eqXOffset: Math.round(base.eqXOffset * (w / Math.max(1, base.width))),
    eqY: Math.round(is45 ? h * 0.76 : 1384 * sy),
    eqScale: Number(Math.max(0.35, Math.min(1.35, 0.68 * sx)).toFixed(2)),
    subtitleGuideY: Math.round(is45 ? h * 0.69 : 1296 * sy),
    handleY: Math.round(is45 ? h * 0.87 : 1660 * sy),
    handleSize: Math.round(32 * sx),
    handleSpacing: Math.round(4 * sx),
  };
}

export const DEFAULT_YOUTUBE_TEMPLATE: ShortsTemplateConfig = adaptTemplateForResolution(
  DEFAULT_SHORTS_TEMPLATE,
  1920,
  1080,
);

export interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ShortsCardLayout {
  card: RectBox;
  video: RectBox;
  controls: RectBox;
  labelPos: { x: number; y: number };
  airplayCenter: { x: number; y: number; r: number };
  progressBar: RectBox;
  transportY: number;
  prevCenter: { x: number; y: number };
  playPauseCenter: { x: number; y: number };
  nextCenter: { x: number; y: number };
  volumeY: number;
  volLowIconX: number;
  volHighIconX: number;
  volTrack: RectBox;
  volKnobX: number;
  volKnobR: number;
}

/**
 * Pure geometry solver shared by the browser Canvas preview, overlay PNG exporter,
 * and mirrored in the generated Python/Colab/Flask renderers.
 */
export function computeShortsCardLayout(tpl: ShortsTemplateConfig): ShortsCardLayout {
  const rawCardW = Math.max(240, Math.min(tpl.width - 24, tpl.cardWidth));
  const rawCardH = Math.max(180, Math.min(tpl.height - 80, tpl.cardHeight));
  const cardW = Math.max(2, rawCardW - (rawCardW % 2));
  const cardH = Math.max(2, rawCardH - (rawCardH % 2));
  const cardX = Math.max(0, Math.min(tpl.width - cardW, Math.round(tpl.cardX - cardW / 2)));
  const cardY = Math.max(0, Math.min(tpl.height - cardH, Math.round(tpl.cardY - cardH / 2)));

  const pad = Math.max(12, Math.min(80, tpl.videoPadding));
  const innerH = Math.max(80, cardH - pad * 2);
  const availW = Math.max(160, cardW - pad * 2);
  const ratio = Math.max(0.32, Math.min(0.6, tpl.videoWidthRatio));
  const rawVidW = Math.round(Math.min(innerH, availW * ratio));
  const rawVidH = Math.round(innerH);
  // Guarantee even dimensions for libx264 yuv420p compatibility
  const vidW = Math.max(2, rawVidW - (rawVidW % 2));
  const vidH = Math.max(2, rawVidH - (rawVidH % 2));
  const vidX = cardX + pad;
  const vidY = cardY + Math.round((cardH - vidH) / 2);

  const ctrlLeft = vidX + vidW + Math.round(pad * 0.72);
  const ctrlRight = cardX + cardW - Math.round(pad * 0.85);
  const ctrlW = Math.max(120, ctrlRight - ctrlLeft);
  const ctrlTop = vidY + Math.round(vidH * 0.04);
  const ctrlH = Math.round(vidH * 0.92);

  const labelPos = {
    x: ctrlLeft,
    y: ctrlTop + Math.round(ctrlH * 0.04),
  };

  const airplayR = Math.max(18, Math.round(cardH * 0.056));
  const airplayCenter = {
    x: ctrlRight - airplayR,
    y: ctrlTop + Math.round(airplayR * 1.15),
    r: airplayR,
  };

  const progH = Math.max(5, Math.round(cardH * 0.014));
  const progressBar: RectBox = {
    x: ctrlLeft,
    y: ctrlTop + Math.round(ctrlH * 0.23),
    w: ctrlW,
    h: progH,
  };

  const transportY = ctrlTop + Math.round(ctrlH * 0.56);
  const playPauseCenter = { x: Math.round(ctrlLeft + ctrlW * 0.5), y: transportY };
  const btnSpread = Math.round(ctrlW * 0.29);
  const prevCenter = { x: playPauseCenter.x - btnSpread, y: transportY };
  const nextCenter = { x: playPauseCenter.x + btnSpread, y: transportY };

  const volumeY = ctrlTop + Math.round(ctrlH * 0.89);
  const iconPad = Math.max(24, Math.round(ctrlW * 0.1));
  const volLowIconX = ctrlLeft + Math.round(iconPad * 0.35);
  const volHighIconX = ctrlRight - Math.round(iconPad * 0.35);
  const trackLeft = ctrlLeft + iconPad;
  const trackRight = ctrlRight - iconPad;
  const trackW = Math.max(60, trackRight - trackLeft);
  const trackH = Math.max(4, Math.round(cardH * 0.009));
  const clampedVol = Math.max(0, Math.min(1, tpl.volumeLevel));
  const volKnobR = Math.max(10, Math.round(cardH * 0.032));
  const volKnobX = Math.round(trackLeft + trackW * clampedVol);

  return {
    card: { x: cardX, y: cardY, w: cardW, h: cardH },
    video: { x: vidX, y: vidY, w: vidW, h: vidH },
    controls: { x: ctrlLeft, y: ctrlTop, w: ctrlW, h: ctrlH },
    labelPos,
    airplayCenter,
    progressBar,
    transportY,
    prevCenter,
    playPauseCenter,
    nextCenter,
    volumeY,
    volLowIconX,
    volHighIconX,
    volTrack: { x: trackLeft, y: volumeY - Math.round(trackH / 2), w: trackW, h: trackH },
    volKnobX,
    volKnobR,
  };
}
