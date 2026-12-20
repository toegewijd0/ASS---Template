import type { VideoFrameMode } from '../utils/faceFraming';

export type MediaFitMode = 'cover' | 'contain';
export type { VideoFrameMode };

export interface ShortsTemplateConfig {
  width: number;
  height: number;
  fps: number;
  // Background layer
  bgDim: number; // 0..0.85
  bgBlur: number; // 0..30 px
  bgFit: MediaFitMode;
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
  videoZoom: number; // 1.0..2.5
  videoOffsetX: number; // -100..100 %
  videoOffsetY: number; // -100..100 %
  faceHeadroomBias: number; // 0.2..0.55
  showFaceGuide: boolean;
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
  eqY: number; // center Y in canvas pixels
  eqScale: number; // 0.35..1.4
  // Reserved subtitle slot guide (for future subtitle cell)
  showSubtitleGuide: boolean;
  subtitleGuideY: number;
  // Watermark / channel handle below EQ
  showHandle: boolean;
  handleText: string;
  handleY: number;
  handleSize: number;
  handleSpacing: number; // letter-spacing px
  handleColor: string;
  handleOpacity: number; // 0.1..1
  handleFont: string;
}

export const DEFAULT_SHORTS_TEMPLATE: ShortsTemplateConfig = {
  width: 1080,
  height: 1920,
  fps: 30,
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
  eqY: 1384,
  eqScale: 0.68,
  showSubtitleGuide: false,
  subtitleGuideY: 1296,
  showHandle: true,
  handleText: 'YOURCHANNEL',
  handleY: 1474,
  handleSize: 32,
  handleSpacing: 4,
  handleColor: '#EDE3CD',
  handleOpacity: 0.78,
  handleFont: 'Georgia, serif',
};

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
  const cardW = Math.max(240, Math.min(tpl.width - 24, tpl.cardWidth));
  const cardH = Math.max(180, Math.min(tpl.height - 80, tpl.cardHeight));
  const cardX = Math.max(0, Math.min(tpl.width - cardW, Math.round(tpl.cardX - cardW / 2)));
  const cardY = Math.max(0, Math.min(tpl.height - cardH, Math.round(tpl.cardY - cardH / 2)));

  const pad = Math.max(12, Math.min(80, tpl.videoPadding));
  const innerH = Math.max(80, cardH - pad * 2);
  const availW = Math.max(160, cardW - pad * 2);
  const ratio = Math.max(0.32, Math.min(0.6, tpl.videoWidthRatio));
  const vidW = Math.round(Math.min(innerH, availW * ratio));
  const vidH = Math.round(innerH);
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
