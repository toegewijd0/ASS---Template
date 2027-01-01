export interface VideoStylePaletteItem {
  id: string;
  trigger?: string;
  description?: string;
  render_type?: string;
  layer?: string;
  parameters?: Record<string, unknown>;
  motion?: string;
  timing?: string;
  ai_application_prompt?: string;
}

export interface VideoStyleBlueprint {
  id: string;
  name: string;
  blueprint_name: string;
  subtitle?: string;
  isBuiltIn?: boolean;
  rendererKind: 'glass-card' | 'vhs-grunge' | 'vhs2' | 'blueprint' | 'tafsir-cinema';
  sourceType?: 'builtin' | 'json' | 'zip';
  zipAssets?: string[];
  pacing_rules?: {
    target_avg_cut_interval_sec?: number;
    j_cut_lead_sec?: number;
    remove_pauses_longer_than_sec?: number;
    camera_motion?: string;
    [key: string]: unknown;
  };
  topic_grouping_rules?: {
    max_segment_sec?: number;
    break_on?: string[];
    [key: string]: unknown;
  };
  motion_and_vfx_palette: VideoStylePaletteItem[];
  transition_palette?: Array<Record<string, unknown>>;
  analysis_notes?: string;
}

export const MUSIC_PLAYER_EQ_STYLE: VideoStyleBlueprint = {
  id: 'music_player_eq_card',
  name: 'Music Player + EQ Card',
  blueprint_name: 'music_player_eq_card',
  subtitle: 'Frosted-glass player card, AirPlay icons, live EQ bars & handle',
  isBuiltIn: true,
  rendererKind: 'glass-card',
  sourceType: 'builtin',
  pacing_rules: {
    target_avg_cut_interval_sec: 0,
    camera_motion: 'locked_card_with_live_eq',
  },
  motion_and_vfx_palette: [
    {
      id: 'frosted_glass_card',
      layer: 'background_overlay',
      description: 'Rounded translucent Now-Playing card with background blur and rim border.',
    },
    {
      id: 'live_audio_equalizer',
      layer: 'overlay',
      description: 'Real-time FFT equalizer rendered directly into Aegisub .ass coordinates.',
    },
  ],
  analysis_notes: 'Default ASS EQ Studio layout for Shorts (9:16) and widescreen YouTube (16:9).',
};

export const VHS_RED_GRUNGE_STYLE: VideoStyleBlueprint = {
  id: 'vhs_red_grunge_locked_off_talkhead',
  name: 'VHS Red Grunge Talkhead',
  blueprint_name: 'vhs_red_grunge_locked_off_talkhead',
  subtitle: 'Film-strip mask, 14 sprocket holes, red-sepia crush grade, CRT scanlines, waveform cold open & 3-tier outro',
  isBuiltIn: true,
  rendererKind: 'vhs-grunge',
  sourceType: 'builtin',
  pacing_rules: {
    target_avg_cut_interval_sec: 13.6,
    j_cut_lead_sec: 0.3,
    remove_pauses_longer_than_sec: 0.8,
    camera_motion: 'locked_off_static_tripod',
  },
  topic_grouping_rules: {
    max_segment_sec: 45,
    break_on: ['major_topic_shift', 'question_or_objection', 'new_scripture_or_quote'],
  },
  motion_and_vfx_palette: [
    {
      id: 'film_strip_frame_mask',
      layer: 'foreground_mask',
      render_type: 'static_overlay',
      description: 'Dark 35mm film-strip borders top & bottom with 14 rounded 4:3 sprocket holes per row and rounded footage window.',
      parameters: {
        border_height_ratio: 0.12,
        sprocket_holes_per_row: 14,
        sprocket_shape: 'rounded_rect_4x3',
        border_color: '#1a0d0a',
        footage_window_corner_radius_px: 6,
      },
      motion: 'static',
      ai_application_prompt:
        'Apply a persistent dark #1a0d0a film-strip frame covering 12% of top and bottom height with 14 evenly spaced rounded 4:3 sprocket cutouts per row and 6px rounded corners on the active footage window.',
    },
    {
      id: 'red_sepia_crush_grade',
      layer: 'color_grade',
      render_type: 'ffmpeg_filter',
      description: 'High-contrast crushed dark-red sepia grade with oval vignette and subtle analog grain.',
      parameters: {
        tint_shadows: '#3a1410',
        tint_highlights: '#c98a7a',
        eq_contrast: 1.25,
        eq_saturation: 0.75,
        eq_gamma: 0.9,
        vignette_angle: 'PI/4.5',
        grain_intensity: 0.12,
        black_crush_level: 18,
      },
      ai_application_prompt:
        'Grade footage with crushed shadows (#3a1410), muted warm rose-sepia highlights (#c98a7a), contrast=1.25, saturation=0.75, gamma=0.9, oval vignette (PI/4.5), and film grain strength 0.12.',
    },
    {
      id: 'crt_scanline_overlay',
      layer: 'texture_overlay',
      render_type: 'static_overlay',
      description: 'Horizontal CRT scanlines multiplied over the frame at low opacity.',
      parameters: {
        line_period_px: 3.5,
        line_opacity: 0.18,
        blend_mode: 'multiply',
      },
      motion: 'static',
      ai_application_prompt:
        'Composite horizontal CRT scanlines spaced every 3.5px at 0.18 opacity using multiply blend mode.',
    },
    {
      id: 'glitch_displacement_accent',
      trigger: 'pre_shift_or_pre_outro',
      layer: 'transition_vfx',
      render_type: 'transient_effect',
      description: 'Short horizontal RGB-split slice tear accent right before topic shifts or outro.',
      parameters: {
        bands: 3,
        max_horizontal_offset_px: 80,
        chromatic_split_px: 4,
        frames: 4,
        duration_sec: 0.16,
      },
      timing: '0.16s burst (4 frames) before topic shifts and before outro card.',
      ai_application_prompt:
        'Trigger a 4-frame (0.16s) VHS glitch tear splitting 3 horizontal bands up to ±80px with ±4px red/cyan chromatic aberration.',
    },
    {
      id: 'audio_waveform_cold_open',
      trigger: 'intro_0.0_to_0.9s',
      layer: 'intro_card',
      render_type: 'procedural_intro',
      description: 'CRT-warped muted rose audio waveform pulse over dark #120806 background for the opening 0.9s.',
      parameters: {
        duration_sec: 0.9,
        waveform_color: '#d8b0a0',
        background: '#120806',
        distortion: 'crt_warp_scanline',
      },
      timing: '0.0s – 0.9s',
      ai_application_prompt:
        'Open the video with a 0.9s dark #120806 CRT-warped scanline card showing an audio-reactive #d8b0a0 waveform centered horizontally.',
    },
    {
      id: 'sentence_subtitles_highlight_bar',
      layer: 'captions',
      render_type: 'subtitle_overlay',
      description: 'Bold condensed sans captions inside a solid dark-red highlight bar (#5a0f0f), max 2 lines, instant swap.',
      parameters: {
        font_family: 'bold_condensed_sans',
        font_size_ratio_of_width: 0.055,
        text_color: '#f5f5f5',
        highlight_box_color: '#5a0f0f',
        max_lines: 2,
        transition: 'instant_swap',
        position: 'bottom_center_inside_film_window',
      },
      ai_application_prompt:
        'Render bold condensed sans-serif captions sized at 5.5% of frame width in #f5f5f5 over a tight #5a0f0f highlight bar, max 2 lines, bottom-center inside the film window above the watermark.',
    },
    {
      id: 'outro_title_card',
      trigger: 'final_2.8s',
      layer: 'outro_card',
      render_type: 'static_title_card',
      description: '3-tier static typography outro card on #0d0908 after a 0.4s dark beat.',
      parameters: {
        duration_sec: 2.8,
        dark_lead_sec: 0.4,
        background: '#0d0908',
        tier1_color: '#ffffff',
        tier2_highlight_color: '#e8c33a',
        tier2_base_color: '#ffffff',
        tier3_color: '#ffffff',
      },
      timing: 'Final 2.8s (0.4s blank #0d0908 lead-in, then static 3-tier typography).',
      ai_application_prompt:
        'Cut to #0d0908 for 0.4s, then hold a static 3-tier title card for 2.4s: tier 1 white speaker/channel, tier 2 bold white with yellow #e8c33a keyword highlight, tier 3 white subtitle/date.',
    },
  ],
  transition_palette: [
    { type: 'hard_cut_with_j_cut', lead_sec: 0.3 },
    { type: 'glitch_tear_accent', duration_sec: 0.16, before: 'outro_title_card' },
  ],
  analysis_notes:
    'Built for locked-off documentary/talkhead clips with analog VHS red-sepia texture, strong highlight-bar captions, and crisp outro framing.',
};

export const VHS2_FILM_STRIP_STYLE: VideoStyleBlueprint = {
  id: 'vhs2_film_strip_talkhead',
  name: 'VHS2',
  blueprint_name: 'vhs2_film_strip_talkhead',
  subtitle: 'Reverse-engineered 35mm translucent sprocket frame, dusty rose-sepia grade, 22px CRT scanlines, audio-reactive glitch intro & scene cuts, red-smear dissolve & serrated 3-tier outro',
  isBuiltIn: true,
  rendererKind: 'vhs2',
  sourceType: 'builtin',
  pacing_rules: {
    target_avg_cut_interval_sec: 12.0,
    j_cut_lead_sec: 0.25,
    camera_motion: 'locked_off_static_tripod',
  },
  motion_and_vfx_palette: [
    {
      id: 'film_strip_frame_mask',
      layer: 'foreground_mask',
      render_type: 'static_overlay',
      description: '8-column 35mm film-strip bars with translucent blurred video bleed-through sprocket holes and soft rounded inner window corners.',
      parameters: {
        border_height_ratio: 0.145,
        border_bottom_ratio: 0.11,
        window_x_ratio: 0.028,
        sprocket_holes_per_row: 8,
        sprocket_bleed_alpha: 0.78,
        border_color: '#1c0d0b',
        frame_bar_color: '#030101',
        footage_window_corner_radius_px: 26,
      },
      motion: 'static',
    },
    {
      id: 'red_sepia_crush_grade',
      layer: 'color_grade',
      render_type: 'ffmpeg_filter',
      description: 'Measured dusty crimson-sepia matrix that neutralizes greens/blues into warm terracotta highlights (#a05041), chocolate mids (#402221), and deep burgundy shadows (#231516).',
      parameters: {
        color_matrix: 'rr=0.82:rg=0.32:rb=0.14:gr=0.22:gg=0.38:gb=0.10:br=0.18:bg=0.18:bb=0.30',
        tint_shadows: '#231516',
        tint_highlights: '#a05041',
        eq_contrast: 1.22,
        eq_saturation: 0.88,
        eq_gamma: 0.92,
        eq_brightness: -0.04,
        vignette_angle: 'PI/4.2',
        grain_intensity: 0.08,
      },
    },
    {
      id: 'crt_scanline_overlay',
      layer: 'texture_overlay',
      render_type: 'procedural_png',
      description: 'Visible sinusoidal horizontal analog CRT scanline bands (period ~22px @ 1920h, plus fine secondary raster) inside the footage window only.',
      parameters: {
        line_period_ratio: 0.0117,
        line_opacity: 0.30,
        blend_mode: 'multiply',
      },
    },
    {
      id: 'audio_waveform_cold_open',
      trigger: 'intro_0.0_to_0.55s',
      layer: 'intro_card',
      render_type: 'dynamic_audio_glitch',
      description: 'Dark fade-in (0.00-0.18s) followed by dynamic audio-reactive vertical column displacement glitch driven by the main video waveform envelope (0.18-0.55s).',
      parameters: {
        fade_in_sec: 0.18,
        duration_sec: 0.55,
        background: '#080303',
        waveform_color: '#d29a8a',
      },
      timing: '0.0s - 0.55s (dynamic per video audio)',
    },
    {
      id: 'pre_outro_crt_smear',
      trigger: 'pre_outro_0.7s',
      layer: 'transition_vfx',
      render_type: 'transient_effect',
      description: 'Horizontal dark red-crimson CRT tracking blur smear dissolving speaker frame into black before the outro card.',
      parameters: {
        duration_sec: 0.70,
        blur_sigma: 35,
      },
      timing: '0.70s immediately before outro card',
    },
    {
      id: 'outro_title_card',
      trigger: 'final_2.9s',
      layer: 'outro_card',
      render_type: 'static_title_card',
      description: 'Deep black outro card with serrated vertical film teeth on left/right edges, warm dim espresso top/bottom bands, and glowing 3-tier white/gold typography.',
      parameters: {
        duration_sec: 2.9,
        dark_lead_sec: 0.25,
        background: '#060303',
        rail_color: '#1e0e0b',
        tier1_color: '#f4e5e5',
        tier2_highlight_color: '#e5b935',
        tier2_base_color: '#f4e5e5',
        tier3_color: '#f4e5e5',
      },
      timing: 'Final 2.9s',
    },
  ],
  transition_palette: [
    { type: 'audio_vertical_glitch_reveal', duration_sec: 0.55, at: 'intro' },
    { type: 'audio_vertical_glitch_cut', duration_sec: 0.45, at: 'scene_change' },
    { type: 'horizontal_red_crt_smear', duration_sec: 0.70, before: 'outro_title_card' },
  ],
  analysis_notes:
    'Reverse-engineered directly from Source-VHS (720x1280). Scales dynamically to any main video resolution, duration, and audio waveform, with even-aligned video window dimensions, optional .ass subtitles, and audio-reactive glitch transitions at intro and scene changes.',
};

export const TAFSIR_CINEMA_STYLE: VideoStyleBlueprint = {
  id: 'tafsir_cinema_duality',
  name: 'Tafsir Cinema',
  blueprint_name: 'tafsir_cinema_duality',
  subtitle:
    'Topic-agnostic 2.17:1 duality cinema engine: warm amber & silver B&W polarity, 14° slanted split-screen echoes, face-aware gold callouts (auto RTL/LTR), ramped blur dissolves & Gemini Helium Python engine',
  isBuiltIn: true,
  rendererKind: 'tafsir-cinema',
  sourceType: 'builtin',
  pacing_rules: {
    target_avg_cut_interval_sec: 17.1,
    j_cut_lead_sec: 0.2,
    remove_pauses_longer_than_sec: 1.4,
    camera_motion: 'locked_framing_with_face_tracked_duality_splits_and_ramped_blur_dissolves',
  },
  topic_grouping_rules: {
    max_segment_sec: 35,
    break_on: [
      'key_quote_stat_or_citation',
      'thesis_or_contrast_shift',
      'emotional_reflection_pause',
      'major_topic_shift',
    ],
  },
  motion_and_vfx_palette: [
    {
      id: 'cinema_scope_letterbox',
      layer: 'foreground_mask',
      render_type: 'static_overlay',
      description: 'Symmetric pure #000000 2.17:1 Univisium cinema matte bars top and bottom (~9.3% each on 16:9).',
      parameters: {
        bar_ratio_16x9: 0.093,
        bar_ratio_9x16: 0.055,
        bar_color: '#000000',
        active_aspect: '2.17:1',
      },
      motion: 'static',
    },
    {
      id: 'warm_amber_umber_grade',
      layer: 'color_grade',
      render_type: 'ffmpeg_filter',
      description: 'Deep burnt-umber shadows (#2E201F) with natural warm golden-ivory skin highlights and subtle oval vignette.',
      parameters: {
        tint_shadows: '#2E201F',
        tint_highlights: '#E8CFA8',
        eq_contrast: 1.12,
        eq_saturation: 0.96,
        eq_gamma: 0.96,
        vignette_angle: 'PI/4.6',
        grain_intensity: 0.04,
      },
    },
    {
      id: 'monochrome_contemplative_grade',
      trigger: 'ai_selected_reflective_beats',
      layer: 'color_grade',
      render_type: 'transient_grade',
      description: 'True silver-gelatin monochrome (|R-B|=0) with crisp editorial contrast during dramatic, solemn, or pivotal moments.',
      parameters: {
        eq_contrast: 1.22,
        eq_brightness: -0.02,
        eq_gamma: 0.95,
        max_runtime_share: 0.30,
      },
    },
    {
      id: 'slanted_duality_split_screen',
      trigger: 'intro_hook_and_climax_echo',
      layer: 'composite',
      render_type: 'diagonal_mask_composite',
      description: '14° slanted diagonal split (/) pairing warm color footage against a face-tracked zoomed monochrome B&W echo with dark feathered seam. Flips polarity on the climax.',
      parameters: {
        angle_deg: 14.0,
        seam_width_px: 10,
        seam_shadow_alpha: 0.85,
        echo_zoom: 1.28,
        intro_polarity: 'color_left_bw_right',
        climax_polarity: 'bw_left_color_right',
      },
    },
    {
      id: 'face_aware_gold_callouts',
      trigger: 'ai_extracted_key_ideas_or_citations',
      layer: 'captions',
      render_type: 'ass_dynamic_callout',
      description: 'Two-tier warm gold (#F1C553 / #FDCD7B) headline with muted cream (#EFE2C6) kicker generated dynamically from each video transcript, auto-detecting RTL/LTR and placed opposite the speaker face.',
      parameters: {
        headline_color: '#F1C553',
        headline_glow_color: '#FDCD7B',
        kicker_color: '#EFE2C6',
        shadow_color: '#140C04',
        fade_in_ms: 350,
        fade_out_ms: 300,
        max_headline_words: 5,
        auto_opposite_face: true,
        auto_text_direction: true,
      },
    },
    {
      id: 'whip_focus_blur_dissolve',
      trigger: 'cut_or_grade_polarity_shift',
      layer: 'transition_vfx',
      render_type: 'transient_effect',
      description: 'Ramped Gaussian rack-focus blur dissolve peaking at sigma=24 across 0.55s at speech pauses and color/B&W transitions.',
      parameters: {
        duration_sec: 0.55,
        blur_sigma: 24,
      },
    },
    {
      id: 'lecture_credit_card',
      trigger: 'final_credit_card',
      layer: 'outro_card',
      render_type: 'static_title_card',
      description: 'Pure #000000 closing card with centered crisp 3-tier white credits (speaker/creator, topic, date) derived from user inputs or inferred from the video transcript.',
      parameters: {
        duration_sec: 2.8,
        background: '#000000',
        text_color: '#FFFFFF',
      },
    },
    {
      id: 'custom_brand_bumper',
      trigger: 'optional_user_brand_outro',
      layer: 'outro_bumper',
      render_type: 'optional_logo_card',
      description: 'Optional user-branded closing bumper (disabled by default). Accepts custom PNG logo, background hex, and accent color so no source-channel branding leaks.',
      parameters: {
        enabled_by_default: false,
        duration_sec: 2.4,
        background: '#16202A',
        emblem_color: '#F1C553',
      },
    },
  ],
  transition_palette: [
    { type: 'slanted_split_reveal', angle_deg: 14.0, at: 'intro_and_climax' },
    { type: 'ramped_gaussian_blur_dissolve', duration_sec: 0.55, sigma: 24, at: 'speech_pause_or_grade_shift' },
    { type: 'hard_cut_in_pause', lead_sec: 0.2 },
  ],
  analysis_notes:
    'Learned cinematic grammar (2.17:1 scope framing, warm/B&W polarity, face-tracked slanted duality splits, opposite-face gold callouts, ramped blur dissolves, 3-tier credit card, -14 LUFS mastering) with zero hardcoded video text or source branding. Adapts dynamically to any topic and language via Gemini Helium (tafsir_cinema_engine.py).',
};

export function isVhsRendererKind(kind: VideoStyleBlueprint['rendererKind'] | string | undefined): boolean {
  return kind === 'vhs-grunge' || kind === 'vhs2';
}

export const BUILT_IN_VIDEO_STYLES: VideoStyleBlueprint[] = [
  MUSIC_PLAYER_EQ_STYLE,
  VHS_RED_GRUNGE_STYLE,
  VHS2_FILM_STRIP_STYLE,
  TAFSIR_CINEMA_STYLE,
];

/** Extracts typed parameters object for a palette item id if present */
export function getPaletteParams(
  blueprint: VideoStyleBlueprint | null | undefined,
  itemId: string,
): Record<string, unknown> | null {
  if (!blueprint?.motion_and_vfx_palette) return null;
  const item = blueprint.motion_and_vfx_palette.find((p) => p.id === itemId);
  return item?.parameters && typeof item.parameters === 'object' ? item.parameters : null;
}

export function hexToRgbTuple(hex: string, fallback: [number, number, number]): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return fallback;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

/**
 * Validates and normalizes a pasted/uploaded JSON style blueprint snippet into a VideoStyleBlueprint.
 */
export function parseVideoStyleBlueprintJson(
  rawText: string,
  fallbackName = 'Custom Video Style',
): VideoStyleBlueprint {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('Paste a JSON style blueprint snippet first.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    throw new Error(
      `Invalid JSON: ${err instanceof Error ? err.message : 'Check quotes, commas, and braces.'}`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Style blueprint JSON must be an object ({ ... }).');
  }
  const obj = parsed as Record<string, unknown>;
  const rawBlueprintName = String(obj.blueprint_name || obj.id || obj.name || '').trim();
  const slug =
    rawBlueprintName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || `style_${Date.now()}`;
  const displayName =
    String(obj.name || '').trim() ||
    rawBlueprintName
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, (ch) => ch.toUpperCase()) ||
    fallbackName;

  const paletteRaw = Array.isArray(obj.motion_and_vfx_palette)
    ? obj.motion_and_vfx_palette
    : Array.isArray(obj.effects)
      ? obj.effects
      : [];

  const palette: VideoStylePaletteItem[] = paletteRaw
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .map((entry, idx) => ({
      ...entry,
      id: String(entry.id || `fx_${idx + 1}`),
      description: typeof entry.description === 'string' ? entry.description : undefined,
      parameters:
        entry.parameters && typeof entry.parameters === 'object' && !Array.isArray(entry.parameters)
          ? (entry.parameters as Record<string, unknown>)
          : undefined,
    }));

  const hasVhsCore = palette.some(
    (p) =>
      p.id === 'film_strip_frame_mask' ||
      p.id === 'red_sepia_crush_grade' ||
      p.id === 'crt_scanline_overlay',
  );
  const isGlassCard = palette.some((p) => p.id === 'frosted_glass_card');

  const uniqueId = `${slug}_${Date.now().toString(36).slice(-4)}`;
  return {
    id: uniqueId,
    name: displayName,
    blueprint_name: rawBlueprintName || slug,
    subtitle:
      typeof obj.subtitle === 'string'
        ? obj.subtitle
        : palette.length > 0
          ? palette
              .slice(0, 4)
              .map((p) => p.id.replace(/_/g, ' '))
              .join(' · ')
          : 'Custom JSON video style blueprint',
    isBuiltIn: false,
    rendererKind: isGlassCard ? 'glass-card' : hasVhsCore ? 'vhs-grunge' : 'blueprint',
    sourceType: 'json',
    pacing_rules:
      obj.pacing_rules && typeof obj.pacing_rules === 'object'
        ? (obj.pacing_rules as VideoStyleBlueprint['pacing_rules'])
        : undefined,
    topic_grouping_rules:
      obj.topic_grouping_rules && typeof obj.topic_grouping_rules === 'object'
        ? (obj.topic_grouping_rules as VideoStyleBlueprint['topic_grouping_rules'])
        : undefined,
    motion_and_vfx_palette: palette,
    transition_palette: Array.isArray(obj.transition_palette)
      ? (obj.transition_palette as Array<Record<string, unknown>>)
      : undefined,
    analysis_notes: typeof obj.analysis_notes === 'string' ? obj.analysis_notes : undefined,
  };
}

export interface BlueprintOverlayConfig {
  hasTornBand: boolean;
  bandTopRatio: number;
  bandBottomRatio: number;
  bandCenterRatio: number;
  bandHeightRatio: number;
  bandColor: string;
  bandOpacity: number;
  bandShadowColor: string;
  bandJitterRatio: number;
  hasTypewriterCaptions: boolean;
  captionColor: string;
  captionCenterYRatio: number;
  captionFontRatio: number;
  captionRevealSec: number;
  captionFadeOutSec: number;
  captionMaxChars: number;
  captionRtl: boolean;
  hasIntroBanner: boolean;
  introBannerDurSec: number;
  introBannerColor: string;
  introBannerTopRatio: number;
  introBannerBottomRatio: number;
  introBannerTextColor: string;
  introBannerTextHeightRatio: number;
  hasCoolGrade: boolean;
  gradeShadowsHex: string;
  gradeHighlightsHex: string;
  gradeSaturation: number;
  gradeGamma: number;
  gradeContrast: number;
  gradeGrainIntensity: number;
  gradeFilters: string[];
  hasSlowPushIn: boolean;
  pushInScaleStart: number;
  pushInScaleEnd: number;
  pushInDurationSec: number;
  hasWatermarkPair: boolean;
  watermarkOpacity: number;
  watermarkTextHeightRatio: number;
  watermarkYRatio: number;
  watermarkLeftRange: [number, number];
  watermarkRightRange: [number, number];
}

function findPaletteByMatch(
  blueprint: VideoStyleBlueprint | null | undefined,
  exactIds: string[],
  keywords: string[],
): Record<string, unknown> | null {
  const palette = blueprint?.motion_and_vfx_palette;
  if (!palette?.length) return null;
  for (const id of exactIds) {
    const exact = palette.find((p) => p.id === id);
    if (exact?.parameters && typeof exact.parameters === 'object') return exact.parameters;
  }
  const fuzzy = palette.find((p) => {
    const hay = `${p.id} ${p.layer || ''}`.toLowerCase();
    return keywords.every((kw) => hay.includes(kw));
  });
  return fuzzy?.parameters && typeof fuzzy.parameters === 'object' ? fuzzy.parameters : null;
}

function numParam(obj: Record<string, unknown> | null, key: string, fallback: number, min?: number, max?: number): number {
  const raw = obj?.[key];
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : fallback;
  let v = Number.isFinite(n) ? n : fallback;
  if (min !== undefined) v = Math.max(min, v);
  if (max !== undefined) v = Math.min(max, v);
  return v;
}

function strParam(obj: Record<string, unknown> | null, key: string, fallback: string): string {
  const raw = obj?.[key];
  return typeof raw === 'string' && raw.trim() ? raw.trim() : fallback;
}

function rangeParam(
  obj: Record<string, unknown> | null,
  key: string,
  fallback: [number, number],
): [number, number] {
  const raw = obj?.[key];
  if (Array.isArray(raw) && raw.length >= 2) {
    const a = Number(raw[0]);
    const b = Number(raw[1]);
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) {
      return [Math.max(0, Math.min(1, a)), Math.max(0, Math.min(1, b))];
    }
  }
  return fallback;
}

/**
 * Extracts structured visual rules from any custom JSON `rendererKind: 'blueprint'` style
 * (e.g. `rtl_talkshow_torn_teal_band_typewriter`) so preview, overlay export, and FFmpeg/Colab
 * renders honor the pasted blueprint instead of falling back to the Music Player glass card.
 */
export function extractBlueprintOverlayConfig(
  blueprint: VideoStyleBlueprint | null | undefined,
): BlueprintOverlayConfig {
  const band = findPaletteByMatch(
    blueprint,
    ['torn_teal_band_subtitles', 'caption_band', 'torn_band_subtitles'],
    ['band', 'subtitle'],
  ) || findPaletteByMatch(blueprint, [], ['torn', 'band']);

  const caps = findPaletteByMatch(
    blueprint,
    ['typewriter_captions_white_heavy', 'typewriter_captions'],
    ['caption'],
  );

  const intro = findPaletteByMatch(
    blueprint,
    ['intro_title_card_torn_yellow_banner', 'intro_title_banner'],
    ['intro', 'banner'],
  );

  const grade = findPaletteByMatch(
    blueprint,
    ['cool_broadcast_grade', 'broadcast_grade', 'color_grade'],
    ['grade'],
  );

  const pushIn = findPaletteByMatch(
    blueprint,
    ['slow_push_in_within_takes', 'slow_push_in'],
    ['push_in'],
  );

  const wm = findPaletteByMatch(
    blueprint,
    ['channel_watermark_pair', 'watermark_pair'],
    ['watermark'],
  );

  const bandTopRatio = numParam(band, 'band_top_ratio', 0.606, 0.05, 0.9);
  const bandBottomRatio = numParam(band, 'band_bottom_ratio', 0.702, bandTopRatio + 0.02, 0.98);
  const bandHeightRatio = numParam(band, 'band_height_ratio', bandBottomRatio - bandTopRatio, 0.03, 0.4);
  const bandCenterRatio = numParam(band, 'band_center_ratio', (bandTopRatio + bandBottomRatio) / 2, 0.08, 0.95);

  const gradeShadowsHex = strParam(grade, 'tint_shadows', '#202A3A');
  const gradeHighlightsHex = strParam(grade, 'tint_highlights', '#B8C4D8');
  const gradeSaturation = numParam(grade, 'eq_saturation', 1.0, 0.2, 2.0);
  const gradeGamma = numParam(grade, 'eq_gamma', 1.0, 0.5, 1.8);
  const gradeContrast = numParam(grade, 'eq_contrast', 1.0, 0.6, 1.8);
  const gradeGrainIntensity = numParam(grade, 'grain_intensity', 0.0, 0.0, 0.6);

  const gradeFilters: string[] = [];
  if (grade) {
    const eqParts: string[] = [];
    if (Math.abs(gradeContrast - 1.0) > 0.01) eqParts.push(`contrast=${gradeContrast.toFixed(2)}`);
    if (Math.abs(gradeSaturation - 1.0) > 0.01) eqParts.push(`saturation=${gradeSaturation.toFixed(2)}`);
    if (Math.abs(gradeGamma - 1.0) > 0.01) eqParts.push(`gamma=${gradeGamma.toFixed(2)}`);
    if (eqParts.length) gradeFilters.push(`eq=${eqParts.join(':')}`);
    const sh = hexToRgbTuple(gradeShadowsHex, [32, 42, 58]);
    const hi = hexToRgbTuple(gradeHighlightsHex, [184, 196, 216]);
    const rs = (((sh[0] - 40) / 255) * 0.28).toFixed(3);
    const gs = (((sh[1] - 40) / 255) * 0.28).toFixed(3);
    const bs = (((sh[2] - 40) / 255) * 0.34).toFixed(3);
    const rh = (((hi[0] - 196) / 255) * 0.28).toFixed(3);
    const gh = (((hi[1] - 196) / 255) * 0.28).toFixed(3);
    const bh = (((hi[2] - 196) / 255) * 0.34).toFixed(3);
    gradeFilters.push(`colorbalance=rs=${rs}:gs=${gs}:bs=${bs}:rh=${rh}:gh=${gh}:bh=${bh}`);
    if (gradeGrainIntensity > 0.005) {
      gradeFilters.push(`noise=alls=${Math.min(4, Math.max(1, Math.round(gradeGrainIntensity * 90)))}:allf=t`);
    }
  }

  const motionStr = strParam(caps, 'motion', '').toLowerCase();

  return {
    hasTornBand: Boolean(band),
    bandTopRatio,
    bandBottomRatio,
    bandCenterRatio,
    bandHeightRatio,
    bandColor: strParam(band, 'fill_color', '#0F5069'),
    bandOpacity: numParam(band, 'opacity', 0.75, 0.1, 1.0),
    bandShadowColor: strParam(band, 'backing_shadow_color', '#0A1208'),
    bandJitterRatio: numParam(band, 'edge_jitter_ratio_of_band_height', 0.03, 0.005, 0.12),
    hasTypewriterCaptions: Boolean(caps),
    captionColor: strParam(caps, 'text_color', '#FFFFFF'),
    captionCenterYRatio: numParam(caps, 'vertical_center_ratio', bandCenterRatio, 0.1, 0.95),
    captionFontRatio: numParam(caps, 'font_height_ratio', 0.034, 0.015, 0.09),
    captionRevealSec: numParam(caps, 'reveal_sec', 0.33, 0.0, 1.5),
    captionFadeOutSec: numParam(caps, 'fade_out_sec', 0.2, 0.0, 1.0),
    captionMaxChars: Math.round(numParam(caps, 'max_chars_per_line', 42, 12, 80)),
    captionRtl: motionStr.includes('rtl') || motionStr.includes('right_to_left'),
    hasIntroBanner: Boolean(intro),
    introBannerDurSec: numParam(intro, 'duration_sec', 0.37, 0.1, 3.0),
    introBannerColor: strParam(intro, 'banner_color', '#F5BD0E'),
    introBannerTopRatio: numParam(intro, 'banner_top_ratio', 0.023, 0.0, 0.5),
    introBannerBottomRatio: numParam(intro, 'banner_bottom_ratio', 0.125, 0.05, 0.6),
    introBannerTextColor: strParam(intro, 'text_color', '#101316'),
    introBannerTextHeightRatio: numParam(intro, 'text_height_ratio', 0.07, 0.02, 0.15),
    hasCoolGrade: Boolean(grade),
    gradeShadowsHex,
    gradeHighlightsHex,
    gradeSaturation,
    gradeGamma,
    gradeContrast,
    gradeGrainIntensity,
    gradeFilters,
    hasSlowPushIn: Boolean(pushIn),
    pushInScaleStart: numParam(pushIn, 'scale_start', 1.0, 1.0, 1.25),
    pushInScaleEnd: numParam(pushIn, 'scale_end', 1.08, 1.0, 1.35),
    pushInDurationSec: numParam(pushIn, 'duration_sec', 4.0, 0.8, 30.0),
    hasWatermarkPair: Boolean(wm),
    watermarkOpacity: numParam(wm, 'opacity', 0.55, 0.1, 1.0),
    watermarkTextHeightRatio: numParam(wm, 'text_height_ratio', 0.019, 0.01, 0.05),
    watermarkYRatio: numParam(wm, 'y_ratio', 0.953, 0.5, 0.99),
    watermarkLeftRange: rangeParam(wm, 'left_mark_x_ratio', [0.24, 0.69]),
    watermarkRightRange: rangeParam(wm, 'right_mark_x_ratio', [0.76, 0.99]),
  };
}

/**
 * Translates a VHS Red Grunge, VHS2, or custom JSON blueprint into
 * real FFmpeg filter expressions for PC/Colab video rendering.
 */
export function buildBlueprintFfmpegFilters(
  blueprint: VideoStyleBlueprint | null | undefined,
  width: number,
  height: number,
): {
  gradeFilters: string[];
  scanlineFilter: string | null;
  filmBorderHeightPx: number;
  filmBorderBottomPx: number;
  filmBorderColor: string;
  sprocketCount: number;
  filmWinRadiusPx: number;
  filmWinX: number;
  filmWinY: number;
  filmWinW: number;
  filmWinH: number;
  grainIntensity: number;
  vignetteExpr: string | null;
} {
  if (blueprint?.rendererKind === 'tafsir-cinema') {
    const isPortrait = height > width;
    const barRatio = isPortrait ? 0.055 : 0.093;
    const barH = Math.round(height * barRatio);
    const evenW = Math.max(2, width - (width % 2));
    const winH = Math.max(2, height - barH * 2);
    const evenWinH = Math.max(2, winH - (winH % 2));
    return {
      gradeFilters: [
        'eq=contrast=1.12:saturation=0.96:gamma=0.96',
        'colorbalance=rs=0.04:gs=-0.01:bs=-0.05:rm=0.05:gm=0.01:bm=-0.04:rh=0.06:gh=0.02:bh=-0.03',
        'vignette=angle=PI/4.6:eval=init',
        'noise=alls=4:allf=t',
      ],
      scanlineFilter: null,
      filmBorderHeightPx: barH,
      filmBorderBottomPx: barH,
      filmBorderColor: '#000000',
      sprocketCount: 0,
      filmWinRadiusPx: 0,
      filmWinX: 0,
      filmWinY: barH,
      filmWinW: evenW,
      filmWinH: evenWinH,
      grainIntensity: 0.04,
      vignetteExpr: 'PI/4.6',
    };
  }
  if (blueprint?.rendererKind === 'blueprint') {
    const bp = extractBlueprintOverlayConfig(blueprint);
    const evenW = Math.max(2, width - (width % 2));
    const evenH = Math.max(2, height - (height % 2));
    return {
      gradeFilters: bp.gradeFilters,
      scanlineFilter: null,
      filmBorderHeightPx: 0,
      filmBorderBottomPx: 0,
      filmBorderColor: '#0f1620',
      sprocketCount: 0,
      filmWinRadiusPx: 0,
      filmWinX: 0,
      filmWinY: 0,
      filmWinW: evenW,
      filmWinH: evenH,
      grainIntensity: bp.gradeGrainIntensity,
      vignetteExpr: null,
    };
  }
  const isVhs2 = blueprint?.rendererKind === 'vhs2';
  const grade = getPaletteParams(blueprint, 'red_sepia_crush_grade');
  const scan = getPaletteParams(blueprint, 'crt_scanline_overlay');
  const strip = getPaletteParams(blueprint, 'film_strip_frame_mask');

  const gradeFilters: string[] = [];
  let vignetteExpr: string | null = null;
  let grainIntensity = 0;

  if (grade) {
    const contrast = Number(grade.eq_contrast ?? (isVhs2 ? 1.22 : 1.25));
    const saturation = Number(grade.eq_saturation ?? (isVhs2 ? 0.88 : 0.75));
    const gamma = Number(grade.eq_gamma ?? (isVhs2 ? 0.92 : 0.9));
    const blackCrush = Number(grade.black_crush_level ?? 18);
    const sh = hexToRgbTuple(String(grade.tint_shadows ?? (isVhs2 ? '#231516' : '#3a1410')), [58, 20, 16]);
    const hi = hexToRgbTuple(String(grade.tint_highlights ?? (isVhs2 ? '#a05041' : '#c98a7a')), [201, 138, 122]);
    grainIntensity = Math.max(0, Math.min(0.6, Number(grade.grain_intensity ?? (isVhs2 ? 0.08 : 0.12))));

    if (isVhs2) {
      const mx = String(
        grade.color_matrix ?? 'rr=0.82:rg=0.32:rb=0.14:gr=0.22:gg=0.38:gb=0.10:br=0.18:bg=0.18:bb=0.30',
      );
      const bright = Number(grade.eq_brightness ?? -0.04);
      gradeFilters.push(`colorchannelmixer=${mx}`);
      gradeFilters.push(
        `eq=contrast=${contrast.toFixed(2)}:saturation=${saturation.toFixed(2)}:gamma=${gamma.toFixed(2)}:brightness=${bright.toFixed(3)}`,
      );
      gradeFilters.push('colorbalance=rs=0.06:gs=-0.04:bs=-0.03:rm=0.10:gm=-0.02:bm=-0.03:rh=0.12:gh=-0.02:bh=-0.05');
    } else {
      gradeFilters.push(
        `eq=contrast=${contrast.toFixed(2)}:saturation=${saturation.toFixed(2)}:gamma=${gamma.toFixed(2)}:brightness=${(-blackCrush / 255 * 0.25).toFixed(3)}`,
      );
      const rs = ((sh[0] - 32) / 255 * 0.55).toFixed(3);
      const gs = ((sh[1] - 32) / 255 * 0.55).toFixed(3);
      const bs = ((sh[2] - 32) / 255 * 0.55).toFixed(3);
      const rh = ((hi[0] - 180) / 255 * 0.45).toFixed(3);
      const gh = ((hi[1] - 180) / 255 * 0.45).toFixed(3);
      const bh = ((hi[2] - 180) / 255 * 0.45).toFixed(3);
      gradeFilters.push(`colorbalance=rs=${rs}:gs=${gs}:bs=${bs}:rh=${rh}:gh=${gh}:bh=${bh}`);
    }

    const vigRaw = String(grade.vignette_angle ?? (isVhs2 ? 'PI/4.2' : 'PI/4.5')).trim();
    if (vigRaw) {
      vignetteExpr = vigRaw;
      gradeFilters.push(`vignette=angle=${vigRaw}:eval=init`);
    }
    if (grainIntensity > 0) {
      const alls = Math.max(2, Math.round(grainIntensity * 110));
      gradeFilters.push(`noise=alls=${alls}:allf=t+u`);
    }
  }

  let scanlineFilter: string | null = null;
  if (scan && !isVhs2) {
    const period = Math.max(2, Math.round(Number(scan.line_period_px ?? 3.5)));
    const opacity = Math.max(0.02, Math.min(0.6, Number(scan.line_opacity ?? 0.18)));
    scanlineFilter = `drawgrid=w=${width}:h=${period}:t=1:c=black@${opacity.toFixed(2)}`;
  }

  const borderRatio = strip ? Math.max(0.05, Math.min(0.24, Number(strip.border_height_ratio ?? (isVhs2 ? 0.145 : 0.12)))) : isVhs2 ? 0.145 : 0.12;
  const botRatio = isVhs2 ? Math.max(0.05, Math.min(0.24, Number(strip?.border_bottom_ratio ?? 0.11))) : borderRatio;
  const filmBorderHeightPx = Math.round(height * borderRatio);
  const filmBorderBottomPx = Math.round(height * botRatio);
  const filmBorderColor = strip ? String(strip.border_color ?? (isVhs2 ? '#1c0d0b' : '#1a0d0a')) : isVhs2 ? '#1c0d0b' : '#1a0d0a';
  const sprocketCount = strip ? Math.max(4, Math.min(28, Number(strip.sprocket_holes_per_row ?? (isVhs2 ? 8 : 14)))) : isVhs2 ? 8 : 14;
  const filmWinRadiusPx = strip
    ? Math.max(0, Math.round(Number(strip.footage_window_corner_radius_px ?? (isVhs2 ? Math.round(width * 0.024) : 6))))
    : isVhs2
      ? Math.round(width * 0.024)
      : 6;
  const filmWinX = Math.round(width * (isVhs2 ? Number(strip?.window_x_ratio ?? 0.028) : 0.025));
  const filmWinY = isVhs2 ? filmBorderHeightPx : filmBorderHeightPx + Math.round(height * 0.01);
  const rawFilmWinW = Math.max(2, width - filmWinX * 2);
  const rawFilmWinH = isVhs2
    ? Math.max(2, height - filmBorderHeightPx - filmBorderBottomPx)
    : Math.max(2, height - (filmBorderHeightPx + Math.round(height * 0.01)) * 2);
  // Option A: guarantee even dimensions at the source for libx264 yuv420p compatibility (e.g. 1020x1431 -> 1020x1430)
  const filmWinW = Math.max(2, rawFilmWinW - (rawFilmWinW % 2));
  const filmWinH = Math.max(2, rawFilmWinH - (rawFilmWinH % 2));

  return {
    gradeFilters,
    scanlineFilter,
    filmBorderHeightPx,
    filmBorderBottomPx,
    filmBorderColor,
    sprocketCount,
    filmWinRadiusPx,
    filmWinX,
    filmWinY,
    filmWinW,
    filmWinH,
    grainIntensity,
    vignetteExpr,
  };
}
