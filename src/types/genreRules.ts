export interface GenrePacingProfile {
  shot_sec: [number, number];
  max_transitions_per_min: number;
  pause_trim_sec?: [number, number];
}

export interface GenreRuleProfile {
  id: string;
  name: string;
  default_for: string;
  switch_signals: string[];
  pacing: GenrePacingProfile;
  musts: string[];
  must_nots: string[];
  preferred_fx?: string[];
  updated_at?: string;
}

export interface GenreRulesFile {
  schema_version: '1.0';
  updated_at: string;
  switching_policy: string;
  genres: GenreRuleProfile[];
}

export interface GenreFeedbackPatch {
  genre_id: string;
  add_musts?: string[];
  add_must_nots?: string[];
  add_switch_signals?: string[];
  remove_musts?: string[];
  remove_must_nots?: string[];
}
