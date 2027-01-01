export const AI_CARD_KINDS = [
  'theme',
  'theme_module',
  'transition',
  'overlay',
  'sfx',
  'music',
  'audio_preset',
  'broll',
] as const;
export type AiCardKind = (typeof AI_CARD_KINDS)[number];

export const AI_CARD_MOODS = [
  'calm',
  'dramatic',
  'tense',
  'urgent',
  'hopeful',
  'nostalgic',
  'serious',
  'energetic',
  'neutral',
  'reflective',
] as const;
export type AiCardMood = (typeof AI_CARD_MOODS)[number];

export const AI_CARD_ROLES = [
  'shell',
  'hook',
  'cut',
  'emphasis',
  'quote',
  'bridge',
  'flashback',
  'texture',
  'bed',
  'accent',
  'outro',
  'broll',
] as const;
export type AiCardRole = (typeof AI_CARD_ROLES)[number];

export const AI_CARD_LAYERS = [
  'base',
  'frame',
  'color',
  'texture',
  'transition',
  'overlay',
  'caption',
  'intro',
  'outro',
  'audio',
] as const;
export type AiCardLayer = (typeof AI_CARD_LAYERS)[number];

export const EDL_ZOOM_SPEEDS = ['slow', 'medium', 'snappy', 'instant'] as const;
export type EdlZoomSpeed = (typeof EDL_ZOOM_SPEEDS)[number];

export interface AiCardPacingRules {
  cut_every_sec?: [number, number];
  max_transitions_per_min?: number;
  min_transition_gap_sec?: number;
  zoom_on?: string[];
}

export interface AiMusicMeta {
  title?: string;
  album?: string;
  genre?: string;
  instrumental?: boolean;
  bpm?: number;
  stereo?: string;
  dynamics?: string;
  voice_clearance_hz?: string;
  energy_bands_hz?: string[];
  exclusions?: string[];
  sections?: string;
}

export interface AiCatalogCard {
  id: string;
  name: string;
  kind: AiCardKind;
  tag?: string;
  mood: AiCardMood[];
  energy: 1 | 2 | 3 | 4 | 5;
  role: AiCardRole[];
  layer: AiCardLayer;
  dur_sec?: number;
  when: string;
  avoid?: string;
  pairs_with?: string[];
  conflicts_with?: string[];
  parent_theme?: string;
  local_media?: string[];
  drive_ids?: string[];
  pacing?: AiCardPacingRules;
  music_meta?: AiMusicMeta;
}

export interface AiCatalogFile {
  schema_version: '1.0';
  updated_at: string;
  note: string;
  cards: AiCatalogCard[];
}

export interface EdlThemeScene {
  id: string;
  startSec: number;
  endSec: number;
  themeId: string;
  genre?: string;
  reason: string;
}

export interface EdlModuleLayer {
  id: string;
  cardId: string;
  startSec: number;
  endSec: number;
  intensity: number;
  reason: string;
}

export interface EdlZoomKeyframe {
  id: string;
  startSec: number;
  endSec: number;
  targetZoom: number;
  speed: EdlZoomSpeed;
  reason: string;
}

export interface EdlTransitionCue {
  id: string;
  timeSec: number;
  cardId?: string;
  tag: string;
  durationSec: number;
  sfxCardId?: string;
  reason: string;
}

export interface EdlCutSegment {
  id: string;
  startSec: number;
  endSec: number;
  action: 'keep' | 'trim' | 'speed';
  speedFactor?: number;
  reason: string;
}

export interface EdlAudioChange {
  id: string;
  timeSec: number;
  endSec?: number;
  presetOrCardId: string;
  action: 'set_preset' | 'duck_deep' | 'swell' | 'sfx_hit';
  level?: number;
  reason: string;
}

export interface EdlPreflightReport {
  primaryThemeId: string;
  themeScenes: number;
  moduleLayers: number;
  zooms: number;
  transitions: number;
  cuts: number;
  audioChanges: number;
  warnings: string[];
}

export interface DirectorEdlPlan {
  version: '1.0';
  createdAt: string;
  mode: 'text' | 'vision';
  primaryThemeId: string;
  dominantGenre?: string;
  directorNotes: string;
  selectedPaletteIds: string[];
  themeScenes: EdlThemeScene[];
  moduleLayers: EdlModuleLayer[];
  zooms: EdlZoomKeyframe[];
  transitions: EdlTransitionCue[];
  cuts: EdlCutSegment[];
  audioChanges: EdlAudioChange[];
  preflight: EdlPreflightReport;
}

export interface DirectorStep1Selection {
  primary_theme_id: string;
  dominant_genre?: string;
  secondary_genres?: string[];
  use_scene_theme_switches: boolean;
  secondary_theme_ids: string[];
  selected_module_ids: string[];
  selected_transition_ids: string[];
  selected_audio_ids: string[];
  rationale: string;
}

export interface DirectorUsageReport {
  mode: 'text' | 'vision';
  step1Model: string;
  step2Model: string;
  step1EstTokens: number;
  step2EstTokens: number;
  totalEstTokens: number;
  catalogCardsTotal: number;
  catalogCardsShortlisted: number;
  srtCuesTotal: number;
  srtCuesSent: number;
  imageAttached: boolean;
}
