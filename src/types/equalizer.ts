export type EqualizerStyle =
  | 'horizon'
  | 'mirror'
  | 'bars'
  | 'peaks'
  | 'waveform'
  | 'radial'
  | 'diamonds'
  | 'arc'
  | 'simple-lines'
  | 'segmented-led'
  | 'dual-wave'
  | 'dot-matrix'
  | 'pulse-ring';

export type ExportMode = 'compact' | 'per-bar';

export type AlignPreset = 'bottom' | 'center' | 'top';

export interface EqualizerConfig {
  activeThemeId: string;
  style: EqualizerStyle;
  playResX: number;
  playResY: number;
  fps: number;
  bandCount: number;
  barWidth: number;
  barGap: number;
  maxHeight: number;
  minHeight: number;
  cornerRadius: number;
  radialInnerRadius: number;
  showHorizonLine: boolean;
  posX: number;
  posY: number;
  primaryColor: string;
  secondaryColor: string;
  useSecondaryColor: boolean;
  opacity: number; // 0..100
  borderWidth: number;
  borderColor: string;
  blur: number;
  layer: number;
  styleName: string;
  // Audio response
  sensitivity: number; // 0.3..3.0
  minFreq: number; // Hz
  maxFreq: number; // Hz
  attack: number; // 0.1..1.0
  release: number; // 0.05..0.95
  noiseGate: number; // 0..0.35
  // Timeline & export
  trimStart: number; // seconds in source audio
  trimEnd: number; // seconds in source audio
  timeOffset: number; // seconds shifted in output .ass timestamps
  exportMode: ExportMode;
  mergeIdentical: boolean;
  quantizeStep: number; // integer coordinate quantization (1 = exact pixel, 2 = smaller file)
  showSampleSubtitle: boolean;
  showSafeGuides: boolean;
}

export interface ThemePreset {
  id: string;
  name: string;
  category: string;
  description: string;
  swatchPrimary: string;
  swatchSecondary: string;
  patch: Partial<EqualizerConfig>;
}

export interface SpectrumFrame {
  time: number; // relative seconds from 0 inside source audio
  values: number[]; // normalized 0..1 per band
  peaks: number[]; // normalized 0..1 peak-hold per band
}

export interface AudioDataSummary {
  name: string;
  sampleRate: number;
  duration: number;
  channels: number;
  isDemo: boolean;
  extractedCodec?: string;
  sourceMethod?: 'demo' | 'local' | 'ffmpeg-copy' | 'url';
}

export interface GeneratedAssResult {
  fullAss: string;
  dialogueLines: string;
  styleLine: string;
  lineCount: number;
  frameCount: number;
  mergedCount: number;
  byteSize: number;
  startAssTime: string;
  endAssTime: string;
  sampleDialogueLine: string;
}

export const RESOLUTION_PRESETS = [
  { label: '1920 × 1080 (FHD)', width: 1920, height: 1080 },
  { label: '1280 × 720 (HD)', width: 1280, height: 720 },
  { label: '1080 × 1920 (Vertical)', width: 1080, height: 1920 },
  { label: '3840 × 2160 (4K)', width: 3840, height: 2160 },
] as const;

export const FPS_PRESETS = [
  { label: '23.976 fps (Film)', value: 23.976 },
  { label: '24 fps (Cinema)', value: 24 },
  { label: '25 fps (PAL)', value: 25 },
  { label: '29.97 fps (NTSC)', value: 29.97 },
  { label: '30 fps (Web)', value: 30 },
  { label: '50 fps', value: 50 },
  { label: '60 fps', value: 60 },
] as const;

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'horizon-pearl',
    name: 'Horizon Pearl',
    category: 'Reference',
    description: 'Slim white dot-to-capsule ticks above a tapered glowing line',
    swatchPrimary: '#FFFFFF',
    swatchSecondary: '#EDE6D8',
    patch: {
      style: 'horizon',
      bandCount: 52,
      barWidth: 8,
      barGap: 14,
      maxHeight: 84,
      minHeight: 8,
      cornerRadius: 4,
      showHorizonLine: true,
      primaryColor: '#FFFFFF',
      secondaryColor: '#EDE6D8',
      useSecondaryColor: true,
      opacity: 96,
      borderWidth: 0,
      blur: 0.8,
      posX: 960,
      posY: 810,
      sensitivity: 1.25,
    },
  },
  {
    id: 'silverish-blue',
    name: 'Silverish Blue',
    category: 'Cool Frost',
    description: 'Brushed ice-silver mirror bars with steel-blue peak accents',
    swatchPrimary: '#DCE8F7',
    swatchSecondary: '#7EA9DA',
    patch: {
      style: 'mirror',
      bandCount: 40,
      barWidth: 14,
      barGap: 10,
      maxHeight: 220,
      minHeight: 6,
      cornerRadius: 3,
      showHorizonLine: true,
      primaryColor: '#DCE8F7',
      secondaryColor: '#7EA9DA',
      useSecondaryColor: true,
      opacity: 94,
      borderWidth: 0,
      blur: 1.2,
      posX: 960,
      posY: 775,
      sensitivity: 1.3,
    },
  },
  {
    id: 'modern-studio',
    name: 'Modern Studio',
    category: 'Modern',
    description: 'Crisp broadcast signal-orange mirror bars with zero rounding',
    swatchPrimary: '#E86A33',
    swatchSecondary: '#F6B86B',
    patch: {
      style: 'mirror',
      bandCount: 36,
      barWidth: 20,
      barGap: 10,
      maxHeight: 250,
      minHeight: 6,
      cornerRadius: 0,
      showHorizonLine: false,
      primaryColor: '#E86A33',
      secondaryColor: '#F6B86B',
      useSecondaryColor: true,
      opacity: 95,
      borderWidth: 0,
      blur: 0.4,
      posX: 960,
      posY: 785,
      sensitivity: 1.25,
    },
  },
  {
    id: 'editorial-fashion',
    name: 'Editorial Fashion',
    category: 'Fashion',
    description: 'Champagne gold vertical diamonds gliding on an ivory axis',
    swatchPrimary: '#E8C99B',
    swatchSecondary: '#F6F1E7',
    patch: {
      style: 'diamonds',
      bandCount: 32,
      barWidth: 16,
      barGap: 16,
      maxHeight: 190,
      minHeight: 10,
      cornerRadius: 0,
      showHorizonLine: true,
      primaryColor: '#E8C99B',
      secondaryColor: '#F6F1E7',
      useSecondaryColor: true,
      opacity: 95,
      borderWidth: 0,
      blur: 0.6,
      posX: 960,
      posY: 775,
      sensitivity: 1.35,
    },
  },
  {
    id: 'botanical-nature',
    name: 'Botanical Nature',
    category: 'Nature',
    description: 'Sage moss rolling waveform crowned with sunlit dew ribbon',
    swatchPrimary: '#7FB295',
    swatchSecondary: '#DCEAD7',
    patch: {
      style: 'waveform',
      bandCount: 44,
      barWidth: 16,
      barGap: 8,
      maxHeight: 210,
      minHeight: 8,
      cornerRadius: 0,
      showHorizonLine: false,
      primaryColor: '#7FB295',
      secondaryColor: '#DCEAD7',
      useSecondaryColor: true,
      opacity: 88,
      borderWidth: 0,
      blur: 1.0,
      posX: 960,
      posY: 790,
      sensitivity: 1.25,
    },
  },
  {
    id: 'mystical-violet',
    name: 'Mystical Violet',
    category: 'Mystical',
    description: 'Soft lavender radial ring with starlight halo peaks',
    swatchPrimary: '#B8A0F5',
    swatchSecondary: '#EFEAFF',
    patch: {
      style: 'radial',
      bandCount: 40,
      barWidth: 12,
      barGap: 8,
      maxHeight: 220,
      minHeight: 8,
      cornerRadius: 0,
      radialInnerRadius: 155,
      showHorizonLine: false,
      primaryColor: '#B8A0F5',
      secondaryColor: '#EFEAFF',
      useSecondaryColor: true,
      opacity: 94,
      borderWidth: 0,
      blur: 1.8,
      posX: 960,
      posY: 490,
      sensitivity: 1.3,
    },
  },
  {
    id: 'celestial-arc',
    name: 'Celestial Arc',
    category: 'Mystical',
    description: 'Floating silver-cyan arc sweeping cleanly beneath the center',
    swatchPrimary: '#A5CBE3',
    swatchSecondary: '#F0F6FA',
    patch: {
      style: 'arc',
      bandCount: 44,
      barWidth: 10,
      barGap: 8,
      maxHeight: 160,
      minHeight: 8,
      cornerRadius: 0,
      radialInnerRadius: 340,
      showHorizonLine: false,
      primaryColor: '#A5CBE3',
      secondaryColor: '#F0F6FA',
      useSecondaryColor: true,
      opacity: 95,
      borderWidth: 0,
      blur: 1.2,
      posX: 960,
      posY: 700,
      sensitivity: 1.35,
    },
  },
  {
    id: 'minimal-mono',
    name: 'Minimal Mono',
    category: 'Minimal',
    description: 'Stark alabaster bars with crisp graphite peak markers',
    swatchPrimary: '#F1F3F5',
    swatchSecondary: '#868E96',
    patch: {
      style: 'peaks',
      bandCount: 38,
      barWidth: 14,
      barGap: 10,
      maxHeight: 185,
      minHeight: 6,
      cornerRadius: 0,
      showHorizonLine: true,
      primaryColor: '#F1F3F5',
      secondaryColor: '#868E96',
      useSecondaryColor: true,
      opacity: 96,
      borderWidth: 0,
      blur: 0,
      posX: 960,
      posY: 790,
      sensitivity: 1.25,
    },
  },
  {
    id: 'crimson-noir',
    name: 'Crimson Noir',
    category: 'Cinema',
    description: 'Velvet ruby bars over a warm blush tapered horizon line',
    swatchPrimary: '#D94B57',
    swatchSecondary: '#F6B8BE',
    patch: {
      style: 'horizon',
      bandCount: 46,
      barWidth: 10,
      barGap: 12,
      maxHeight: 120,
      minHeight: 10,
      cornerRadius: 5,
      showHorizonLine: true,
      primaryColor: '#D94B57',
      secondaryColor: '#F6B8BE',
      useSecondaryColor: true,
      opacity: 95,
      borderWidth: 0,
      blur: 1.0,
      posX: 960,
      posY: 810,
      sensitivity: 1.3,
    },
  },
  {
    id: 'ae-simple-lines-vertical',
    name: 'AE Simple Lines (9:16)',
    category: 'After Effects',
    description: 'Cloned from Simple Lines Horizontal Audio Visualizer (1080x1920) with mirrored hairlines',
    swatchPrimary: '#FFFFFF',
    swatchSecondary: '#38BDF8',
    patch: {
      style: 'simple-lines',
      bandCount: 56,
      barWidth: 3,
      barGap: 9,
      maxHeight: 165,
      minHeight: 4,
      cornerRadius: 0,
      showHorizonLine: true,
      primaryColor: '#FFFFFF',
      secondaryColor: '#38BDF8',
      useSecondaryColor: true,
      opacity: 96,
      borderWidth: 0,
      blur: 0.9,
      posX: 540,
      posY: 1380,
      sensitivity: 1.35,
    },
  },
  {
    id: 'ae-simple-lines-horizontal',
    name: 'AE Simple Lines (16:9)',
    category: 'After Effects',
    description: 'Cloned from Simple Lines Horizontal Audio Visualizer (1920x1080) with clean progress line',
    swatchPrimary: '#F8FAFC',
    swatchSecondary: '#F5BD0E',
    patch: {
      style: 'simple-lines',
      bandCount: 64,
      barWidth: 3,
      barGap: 11,
      maxHeight: 190,
      minHeight: 4,
      cornerRadius: 0,
      showHorizonLine: true,
      primaryColor: '#F8FAFC',
      secondaryColor: '#F5BD0E',
      useSecondaryColor: true,
      opacity: 96,
      borderWidth: 0,
      blur: 0.8,
      posX: 960,
      posY: 640,
      sensitivity: 1.3,
    },
  },
  {
    id: 'broadcast-led',
    name: 'Broadcast LED',
    category: 'Broadcast',
    description: 'Crisp stacked LED meter blocks with floating peak markers for news and talk shows',
    swatchPrimary: '#2DD4BF',
    swatchSecondary: '#FACC15',
    patch: {
      style: 'segmented-led',
      bandCount: 34,
      barWidth: 16,
      barGap: 8,
      maxHeight: 195,
      minHeight: 10,
      cornerRadius: 2,
      showHorizonLine: true,
      primaryColor: '#2DD4BF',
      secondaryColor: '#FACC15',
      useSecondaryColor: true,
      opacity: 96,
      borderWidth: 0,
      blur: 0.6,
      posX: 540,
      posY: 1480,
      sensitivity: 1.3,
    },
  },
  {
    id: 'velvet-dual-wave',
    name: 'Velvet Dual Wave',
    category: 'Cinema',
    description: 'Mirrored upper and lower ribbon waveform anchored by a crisp glowing center spine',
    swatchPrimary: '#F472B6',
    swatchSecondary: '#FDE68A',
    patch: {
      style: 'dual-wave',
      bandCount: 54,
      barWidth: 10,
      barGap: 6,
      maxHeight: 170,
      minHeight: 6,
      cornerRadius: 0,
      showHorizonLine: true,
      primaryColor: '#F472B6',
      secondaryColor: '#FDE68A',
      useSecondaryColor: true,
      opacity: 92,
      borderWidth: 0,
      blur: 1.1,
      posX: 540,
      posY: 1490,
      sensitivity: 1.32,
    },
  },
  {
    id: 'obsidian-dot-matrix',
    name: 'Obsidian Dot Matrix',
    category: 'Minimal',
    description: 'Precision columns of floating micro-dots with crisp top peak dots',
    swatchPrimary: '#E2E8F0',
    swatchSecondary: '#E86A33',
    patch: {
      style: 'dot-matrix',
      bandCount: 38,
      barWidth: 10,
      barGap: 10,
      maxHeight: 165,
      minHeight: 8,
      cornerRadius: 2,
      showHorizonLine: false,
      primaryColor: '#E2E8F0',
      secondaryColor: '#E86A33',
      useSecondaryColor: true,
      opacity: 95,
      borderWidth: 0,
      blur: 0.5,
      posX: 540,
      posY: 1490,
      sensitivity: 1.28,
    },
  },
  {
    id: 'echo-pulse-ring',
    name: 'Echo Pulse Ring',
    category: 'Mystical',
    description: 'Minimal concentric bass ring with delicate inner and outer radial ticks',
    swatchPrimary: '#60A5FA',
    swatchSecondary: '#E0F2FE',
    patch: {
      style: 'pulse-ring',
      bandCount: 44,
      barWidth: 6,
      barGap: 6,
      maxHeight: 150,
      minHeight: 6,
      cornerRadius: 2,
      radialInnerRadius: 118,
      showHorizonLine: false,
      primaryColor: '#60A5FA',
      secondaryColor: '#E0F2FE',
      useSecondaryColor: true,
      opacity: 94,
      borderWidth: 0,
      blur: 1.2,
      posX: 540,
      posY: 960,
      sensitivity: 1.35,
    },
  },
];

export const DEFAULT_CONFIG: EqualizerConfig = {
  activeThemeId: 'horizon-pearl',
  style: 'horizon',
  playResX: 1920,
  playResY: 1080,
  fps: 30,
  bandCount: 52,
  barWidth: 8,
  barGap: 14,
  maxHeight: 84,
  minHeight: 8,
  cornerRadius: 4,
  radialInnerRadius: 150,
  showHorizonLine: true,
  posX: 960,
  posY: 810,
  primaryColor: '#FFFFFF',
  secondaryColor: '#EDE6D8',
  useSecondaryColor: true,
  opacity: 96,
  borderWidth: 0,
  borderColor: '#000000',
  blur: 0.8,
  layer: 0,
  styleName: 'AudioEQ',
  sensitivity: 1.25,
  minFreq: 45,
  maxFreq: 10000,
  attack: 0.78,
  release: 0.34,
  noiseGate: 0.04,
  trimStart: 0,
  trimEnd: 8,
  timeOffset: 0,
  exportMode: 'compact',
  mergeIdentical: true,
  quantizeStep: 2,
  showSampleSubtitle: true,
  showSafeGuides: false,
};
