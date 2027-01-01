/**
 * EnginePY Plan Contract (Phase 1)
 * --------------------------------
 * Decouples semantic directing (Gemini Helium) from millisecond grounding,
 * acoustic profiling, face-collision avoidance, and constraint solving (Python).
 *
 * Every visual slot is EMPTY by default (pure style archetype) and gets populated
 * dynamically per video from that video's own transcript and audio signals.
 */

export type EnginePyArchetypeId =
  | 'concept_callout_slot'
  | 'duality_split_slot'
  | 'monochrome_beat_slot'
  | 'whip_focus_slot'
  | 'credit_card_slot'
  | 'brand_bumper_slot';

export interface EnginePyHybridScores {
  /** 0..100 overall dramatic intensity for tuning zoom/blur/glow weight */
  intensity: number;
  /** 0..100 emotional solemnity / seriousness (drives B&W suitability) */
  gravity: number;
  /** 0..100 rhetorical contrast / tension (drives duality split suitability) */
  contrast: number;
}

export interface EnginePyBeatProposal {
  id: string;
  archetype: EnginePyArchetypeId;
  cue_start_id: number;
  cue_end_id: number;
  confidence: number;
  reason: string;
  scores: EnginePyHybridScores;
  /** Filled dynamically per video — never hardcoded reference quotes */
  split_mode?: 'color_left_bw_right' | 'bw_left_color_right';
  kicker?: string;
  headline?: string;
  citation?: string;
  title?: string;
  subtitle?: string;
  date_line?: string;
}

export interface EnginePyResolvedCallout {
  id: string;
  archetype: 'concept_callout_slot';
  start: number;
  end: number;
  cue_start_id: number;
  cue_end_id: number;
  snapped_by: 'transcription_json' | 'srt_cue' | 'manual';
  kicker: string;
  headline: string;
  citation: string;
  side: 'left' | 'right';
  face_cx: number;
  direction: 'rtl' | 'ltr';
  confidence: number;
  scores: EnginePyHybridScores;
  reason: string;
}

export interface EnginePyResolvedSplit {
  id: string;
  archetype: 'duality_split_slot';
  start: number;
  end: number;
  mode: 'color_left_bw_right' | 'bw_left_color_right';
  echo_zoom: number;
  focus_face_cx: number;
  snapped_by: 'pause' | 'scene_cut' | 'transcription_json' | 'srt_cue';
  confidence: number;
  scores: EnginePyHybridScores;
  reason: string;
}

export interface EnginePyResolvedMono {
  id: string;
  archetype: 'monochrome_beat_slot';
  start: number;
  end: number;
  snapped_by: 'pause' | 'scene_cut' | 'transcription_json' | 'srt_cue';
  confidence: number;
  scores: EnginePyHybridScores;
  reason: string;
}

export interface EnginePyResolvedDissolve {
  at: number;
  dur: number;
  sigma: number;
  snapped_by: 'pause' | 'scene_cut' | 'boundary';
  trigger: string;
}

export interface EnginePyCreditCard {
  archetype: 'credit_card_slot';
  enabled: boolean;
  duration: number;
  title: string;
  subtitle: string;
  date_line: string;
  direction: 'rtl' | 'ltr';
}

export interface EnginePyBrandBumper {
  archetype: 'brand_bumper_slot';
  enabled: boolean;
  duration: number;
  bg_hex: string;
  accent_hex: string;
  logo_path: string;
}

export interface EnginePyConstraintAudit {
  bw_share_pct: number;
  dropped_overlaps: number;
  dropped_cooldowns: number;
  dropped_short: number;
  dropped_bw_cap: number;
  snapped_to_words: number;
  snapped_to_pauses: number;
  snapped_to_cuts: number;
  notes: string[];
}

export interface EnginePyPlan {
  schema_version: 'enginepy.v1';
  generator: string;
  model: string;
  mode: 'helium' | 'heuristic_no_ai';
  media: {
    width: number;
    height: number;
    fps: number;
    duration: number;
    has_audio: boolean;
    silence_count: number;
    scene_cut_count: number;
    cue_count: number;
    word_count: number;
  };
  profile: {
    language: string;
    direction: 'rtl' | 'ltr';
    topic_domain: string;
    emotional_arc: string;
  };
  archetypes: Record<EnginePyArchetypeId, { empty_slot: true; style_locked: true }>;
  timeline: {
    split_screen_segments: EnginePyResolvedSplit[];
    bw_segments: EnginePyResolvedMono[];
    gold_callouts: EnginePyResolvedCallout[];
    blur_dissolves: EnginePyResolvedDissolve[];
    credit_card: EnginePyCreditCard;
    brand_bumper: EnginePyBrandBumper;
  };
  rejected_proposals: Array<{ id: string; archetype: string; reason: string }>;
  audit: EnginePyConstraintAudit;
}

export function validateEnginePyPlan(raw: unknown): {
  ok: boolean;
  errors: string[];
  plan?: EnginePyPlan;
} {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['EnginePY plan must be a JSON object.'] };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schema_version !== 'enginepy.v1') {
    errors.push(`Expected schema_version "enginepy.v1", got ${JSON.stringify(obj.schema_version)}.`);
  }
  const tl = obj.timeline as Record<string, unknown> | undefined;
  if (!tl || typeof tl !== 'object') {
    errors.push('Missing timeline object.');
  } else {
    for (const key of ['split_screen_segments', 'bw_segments', 'gold_callouts', 'blur_dissolves']) {
      if (!Array.isArray(tl[key])) {
        errors.push(`timeline.${key} must be an array.`);
      }
    }
    if (!tl.credit_card || typeof tl.credit_card !== 'object') {
      errors.push('Missing timeline.credit_card object.');
    }
  }
  const media = obj.media as Record<string, unknown> | undefined;
  if (!media || typeof media !== 'object' || typeof media.duration !== 'number' || media.duration <= 0) {
    errors.push('media.duration must be a positive number.');
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, errors: [], plan: obj as unknown as EnginePyPlan };
}
