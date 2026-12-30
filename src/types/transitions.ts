export type EffectCategory = 'transition' | 'overlay';

export interface TransitionAsset {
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
}

export interface TransitionAdjustmentParams {
  brightnessPeak: number;
  brightnessHalfFrames: number;
  contrast: number;
  blurPeak: number;
  blurEnd: number;
  blurHalfFrames: number;
  repeatEdgePixels: boolean;
  fps: number;
}

export interface SavedTransitionPreset {
  id: string;
  name: string;
  tag: string;
  effectKind?: EffectCategory;
  kind: 'bokeh-overlay' | 'glitch-procedural' | 'strobe-procedural' | 'overlay-footage' | 'custom';
  description: string;
  /** Hidden machine-optimized description read exclusively by Gemini. */
  aiDescription?: string;
  aiDescriptionUpdatedAt?: string;
  /** Optional video or image URL rendered as a live preview inside the Effects library. */
  previewUrl?: string;
  previewType?: 'video' | 'image';
  sourceFile?: string;
  effectChain?: string[];
  durationSec: number;
  cutOffsetSec: number;
  params?: TransitionAdjustmentParams;
  assets: TransitionAsset[];
  builtIn?: boolean;
  createdAt: string;
}

export interface TimelineTransitionMarker {
  id: string;
  timeSec: number;
  tag: string;
  transitionId?: string;
  note?: string;
}

export type AiEditorCategory =
  | 'transition'
  | 'zoom'
  | 'pacing'
  | 'audio'
  | 'framing'
  | 'subtitle';

export interface AiEditorSuggestion {
  id: string;
  timeSec: number;
  endSec?: number;
  category: AiEditorCategory;
  title: string;
  action: string;
  reason: string;
  priority: 'high' | 'medium' | 'low';
  transitionTag?: string;
  zoomTarget?: number;
  zoomSpeed?: 'slow' | 'medium' | 'snappy' | 'instant';
}

export interface AiEditorFeedbackEntry {
  id: string;
  createdAt: string;
  suggestion: AiEditorSuggestion;
  rating: 'good' | 'bad';
  note?: string;
  applied: boolean;
  projectContextSummary?: string;
}

export interface AiEditorMemoryStore {
  entries: AiEditorFeedbackEntry[];
  updatedAt: string;
}
