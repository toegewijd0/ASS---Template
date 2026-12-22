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
  rendererKind: 'glass-card' | 'vhs-grunge' | 'blueprint';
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

export const BUILT_IN_VIDEO_STYLES: VideoStyleBlueprint[] = [
  MUSIC_PLAYER_EQ_STYLE,
  VHS_RED_GRUNGE_STYLE,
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

/**
 * Translates a VHS Red Grunge (or custom blueprint with matching palette keys) into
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
  filmBorderColor: string;
  sprocketCount: number;
  grainIntensity: number;
  vignetteExpr: string | null;
} {
  const grade = getPaletteParams(blueprint, 'red_sepia_crush_grade');
  const scan = getPaletteParams(blueprint, 'crt_scanline_overlay');
  const strip = getPaletteParams(blueprint, 'film_strip_frame_mask');

  const gradeFilters: string[] = [];
  let vignetteExpr: string | null = null;
  let grainIntensity = 0;

  if (grade) {
    const contrast = Number(grade.eq_contrast ?? 1.25);
    const saturation = Number(grade.eq_saturation ?? 0.75);
    const gamma = Number(grade.eq_gamma ?? 0.9);
    const blackCrush = Number(grade.black_crush_level ?? 18);
    const sh = hexToRgbTuple(String(grade.tint_shadows ?? '#3a1410'), [58, 20, 16]);
    const hi = hexToRgbTuple(String(grade.tint_highlights ?? '#c98a7a'), [201, 138, 122]);
    grainIntensity = Math.max(0, Math.min(0.6, Number(grade.grain_intensity ?? 0.12)));

    gradeFilters.push(
      `eq=contrast=${contrast.toFixed(2)}:saturation=${saturation.toFixed(2)}:gamma=${gamma.toFixed(2)}:brightness=${(-blackCrush / 255 * 0.25).toFixed(3)}`,
    );
    // Color balance pushing shadows toward tint_shadows & highlights toward tint_highlights
    const rs = ((sh[0] - 32) / 255 * 0.55).toFixed(3);
    const gs = ((sh[1] - 32) / 255 * 0.55).toFixed(3);
    const bs = ((sh[2] - 32) / 255 * 0.55).toFixed(3);
    const rh = ((hi[0] - 180) / 255 * 0.45).toFixed(3);
    const gh = ((hi[1] - 180) / 255 * 0.45).toFixed(3);
    const bh = ((hi[2] - 180) / 255 * 0.45).toFixed(3);
    gradeFilters.push(`colorbalance=rs=${rs}:gs=${gs}:bs=${bs}:rh=${rh}:gh=${gh}:bh=${bh}`);

    const vigRaw = String(grade.vignette_angle ?? 'PI/4.5').trim();
    if (vigRaw) {
      vignetteExpr = vigRaw;
      gradeFilters.push(`vignette=angle=${vigRaw}:eval=frame`);
    }
    if (grainIntensity > 0) {
      const alls = Math.max(2, Math.round(grainIntensity * 110));
      gradeFilters.push(`noise=alls=${alls}:allf=t+u`);
    }
  }

  let scanlineFilter: string | null = null;
  if (scan) {
    const period = Math.max(2, Math.round(Number(scan.line_period_px ?? 3.5)));
    const opacity = Math.max(0.02, Math.min(0.6, Number(scan.line_opacity ?? 0.18)));
    scanlineFilter = `drawgrid=w=${width}:h=${period}:t=1:c=black@${opacity.toFixed(2)}`;
  }

  const borderRatio = strip ? Math.max(0, Math.min(0.28, Number(strip.border_height_ratio ?? 0.12))) : 0;
  const filmBorderHeightPx = Math.round(height * borderRatio);
  const filmBorderColor = strip ? String(strip.border_color ?? '#1a0d0a') : '#1a0d0a';
  const sprocketCount = strip ? Math.max(4, Math.min(28, Number(strip.sprocket_holes_per_row ?? 14))) : 0;

  return {
    gradeFilters,
    scanlineFilter,
    filmBorderHeightPx,
    filmBorderColor,
    sprocketCount,
    grainIntensity,
    vignetteExpr,
  };
}
