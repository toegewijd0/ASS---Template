import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CONFIG } from '../types/equalizer';
import {
  adaptTemplateForResolution,
  DEFAULT_SHORTS_TEMPLATE,
  DEFAULT_YOUTUBE_TEMPLATE,
} from '../types/template';
import {
  buildBlueprintFfmpegFilters,
  BUILT_IN_VIDEO_STYLES,
  parseVideoStyleBlueprintJson,
  TAFSIR_CINEMA_STYLE,
  VHS_RED_GRUNGE_STYLE,
  VHS2_FILM_STRIP_STYLE,
} from '../types/videoStyle';
import { buildShortsSpec, generateShortsFfmpegCommand } from './shortsExport';

test('BUILT_IN_VIDEO_STYLES includes Music Player + EQ Card, VHS Red Grunge, VHS2, and Tafsir Cinema (with subtitles & even dims)', () => {
  assert.equal(BUILT_IN_VIDEO_STYLES.length, 4);
  assert.equal(VHS_RED_GRUNGE_STYLE.id, 'vhs_red_grunge_locked_off_talkhead');
  assert.equal(VHS_RED_GRUNGE_STYLE.rendererKind, 'vhs-grunge');
  assert.equal(VHS2_FILM_STRIP_STYLE.id, 'vhs2_film_strip_talkhead');
  assert.equal(VHS2_FILM_STRIP_STYLE.name, 'VHS2');
  assert.equal(VHS2_FILM_STRIP_STYLE.rendererKind, 'vhs2');
  const vhs2Fx = buildBlueprintFfmpegFilters(VHS2_FILM_STRIP_STYLE, 1080, 1920);
  assert.equal(vhs2Fx.filmWinW % 2, 0, 'VHS2 filmWinW must be even');
  assert.equal(vhs2Fx.filmWinH % 2, 0, 'VHS2 filmWinH must be even (fixes 1431 odd height bug)');
  assert.equal(vhs2Fx.filmWinH, 1430);
  const ids = VHS_RED_GRUNGE_STYLE.motion_and_vfx_palette.map((p) => p.id);
  for (const required of [
    'film_strip_frame_mask',
    'red_sepia_crush_grade',
    'crt_scanline_overlay',
    'glitch_displacement_accent',
    'audio_waveform_cold_open',
    'sentence_subtitles_highlight_bar',
    'outro_title_card',
  ]) {
    assert.ok(ids.includes(required), `missing palette id ${required}`);
  }
});

test('parseVideoStyleBlueprintJson parses valid VHS JSON and rejects invalid input', () => {
  const valid = parseVideoStyleBlueprintJson(
    JSON.stringify({
      blueprint_name: 'noir_crt_test',
      motion_and_vfx_palette: [
        { id: 'crt_scanline_overlay', parameters: { line_period_px: 4, line_opacity: 0.2 } },
      ],
    }),
  );
  assert.equal(valid.blueprint_name, 'noir_crt_test');
  assert.equal(valid.rendererKind, 'vhs-grunge');
  assert.equal(valid.sourceType, 'json');
  assert.equal(valid.motion_and_vfx_palette.length, 1);

  assert.throws(() => parseVideoStyleBlueprintJson('   '), /Paste a JSON/);
  assert.throws(() => parseVideoStyleBlueprintJson('{bad json'), /Invalid JSON/);
  assert.throws(() => parseVideoStyleBlueprintJson('[]'), /must be an object/);
});

test('buildBlueprintFfmpegFilters emits red-sepia grade, vignette, grain, scanlines, and film border', () => {
  const fx = buildBlueprintFfmpegFilters(VHS_RED_GRUNGE_STYLE, 1080, 1920);
  assert.equal(fx.filmBorderHeightPx, Math.round(1920 * 0.12));
  assert.equal(fx.filmBorderColor, '#1a0d0a');
  assert.equal(fx.sprocketCount, 14);
  assert.ok(fx.gradeFilters.some((f) => f.startsWith('eq=contrast=1.25')));
  assert.ok(fx.gradeFilters.some((f) => f.startsWith('colorbalance=')));
  assert.ok(fx.gradeFilters.some((f) => f.includes('vignette=')));
  assert.ok(fx.gradeFilters.some((f) => f.startsWith('noise=')));
  assert.ok(fx.scanlineFilter && fx.scanlineFilter.includes('drawgrid='));
});

test('adaptTemplateForResolution rescales Shorts <-> YouTube 16:9 <-> Square <-> 4K and preserves eqXOffset', () => {
  const shifted = { ...DEFAULT_SHORTS_TEMPLATE, eqXOffset: 108, eqY: 1400 };
  const yt = adaptTemplateForResolution(shifted, 1920, 1080);
  assert.equal(yt.width, 1920);
  assert.equal(yt.height, 1080);
  assert.equal(yt.eqXOffset, Math.round(108 * (1920 / 1080)));
  assert.ok(yt.eqY > 0 && yt.eqY < 1080);

  const sq = adaptTemplateForResolution(DEFAULT_YOUTUBE_TEMPLATE, 1080, 1080);
  assert.equal(sq.width, 1080);
  assert.equal(sq.height, 1080);

  const uhd = adaptTemplateForResolution(DEFAULT_YOUTUBE_TEMPLATE, 3840, 2160);
  assert.equal(uhd.width, 3840);
  assert.equal(uhd.height, 2160);
  assert.ok(uhd.cardWidth > DEFAULT_YOUTUBE_TEMPLATE.cardWidth);
});

test('shortsExport honors eqXOffset, dynamic resolution, and VHS blueprint FFmpeg filters', () => {
  const tpl = { ...DEFAULT_YOUTUBE_TEMPLATE, eqXOffset: 120, eqY: 900 };
  const spec = buildShortsSpec(DEFAULT_CONFIG, tpl, { videoStyle: VHS_RED_GRUNGE_STYLE });
  assert.equal(spec.canvas.width, 1920);
  assert.equal(spec.canvas.height, 1080);
  assert.equal(spec.equalizer.centerX, Math.round(1920 / 2 + 120));
  assert.equal(spec.files.overlayPng, 'youtube_card_overlay_transparent.png');

  const cmd = generateShortsFfmpegCommand(
    DEFAULT_CONFIG,
    tpl,
    { videoStyle: VHS_RED_GRUNGE_STYLE },
    'bash',
  );
  assert.match(cmd, /eq=contrast=1\.25/);
  assert.match(cmd, /drawgrid=w=1920/);
  assert.match(cmd, /drawbox=x=0:y=0:w=iw:h=130:color=0x1a0d0a:t=fill/);
});

test('extractBlueprintOverlayConfig parses rtl_talkshow_torn_teal_band_typewriter and exports non-card config', async () => {
  const { extractBlueprintOverlayConfig } = await import('../types/videoStyle');
  const { generateColabOneGoEngine, generateWindowsRenderEngine } = await import('./shortsEngine');
  const { buildFrameDrawings } = await import('./assGenerator');
  const { THEME_PRESETS } = await import('../types/equalizer');
  const { validateAiCardsBatch } = await import('./aiCatalog');
  const fs = await import('node:fs');

  const rawJson = JSON.stringify({
    id: 'rtl_talkshow_torn_teal_band_typewriter',
    name: 'RTL Talk-Show Typewriter on Torn Teal Band',
    blueprint_name: 'rtl_talkshow_torn_teal_band_typewriter',
    rendererKind: 'blueprint',
    sourceType: 'json',
    motion_and_vfx_palette: [
      {
        id: 'torn_teal_band_subtitles',
        layer: 'caption_band',
        parameters: {
          band_top_ratio: 0.606,
          band_bottom_ratio: 0.702,
          band_center_ratio: 0.653,
          band_height_ratio: 0.094,
          fill_color: '#0F5069',
          opacity: 0.75,
          backing_shadow_color: '#0A1208',
          edge_jitter_ratio_of_band_height: 0.03,
        },
      },
      {
        id: 'typewriter_captions_white_heavy',
        parameters: {
          font_height_ratio: 0.034,
          text_color: '#FFFFFF',
          vertical_center_ratio: 0.653,
          reveal_sec: 0.33,
          fade_out_sec: 0.2,
          max_chars_per_line: 42,
          motion: 'right_to_left_typewriter_for_rtl',
        },
      },
      {
        id: 'intro_title_card_torn_yellow_banner',
        parameters: {
          duration_sec: 0.37,
          banner_color: '#F5BD0E',
          banner_top_ratio: 0.023,
          banner_bottom_ratio: 0.125,
          text_color: '#101316',
          text_height_ratio: 0.07,
        },
      },
      {
        id: 'cool_broadcast_grade',
        parameters: {
          tint_shadows: '#202A3A',
          tint_highlights: '#B8C4D8',
          eq_saturation: 1.0,
          eq_gamma: 1.0,
          grain_intensity: 0.0,
        },
      },
      {
        id: 'slow_push_in_within_takes',
        parameters: { scale_start: 1.0, scale_end: 1.08, duration_sec: 4.0 },
      },
      {
        id: 'channel_watermark_pair',
        parameters: {
          opacity: 0.55,
          text_height_ratio: 0.019,
          y_ratio: 0.953,
          left_mark_x_ratio: [0.24, 0.69],
          right_mark_x_ratio: [0.76, 0.99],
        },
      },
    ],
  });

  const parsed = parseVideoStyleBlueprintJson(rawJson);
  assert.equal(parsed.rendererKind, 'blueprint');
  const bp = extractBlueprintOverlayConfig(parsed);
  assert.equal(bp.hasTornBand, true);
  assert.equal(bp.bandColor, '#0F5069');
  assert.equal(bp.bandOpacity, 0.75);
  assert.equal(bp.hasTypewriterCaptions, true);
  assert.equal(bp.captionRtl, true);
  assert.equal(bp.hasIntroBanner, true);
  assert.equal(bp.introBannerColor, '#F5BD0E');
  assert.equal(bp.hasCoolGrade, true);
  assert.equal(bp.hasSlowPushIn, true);
  assert.equal(bp.hasWatermarkPair, true);

  const cmd = generateShortsFfmpegCommand(
    DEFAULT_CONFIG,
    DEFAULT_SHORTS_TEMPLATE,
    { videoStyle: parsed },
    'bash',
  );
  assert.match(cmd, /colorbalance=/);
  assert.match(cmd, /overlay=0:0:eof_action=repeat/);

  const winPy = generateWindowsRenderEngine(DEFAULT_CONFIG, DEFAULT_SHORTS_TEMPLATE, {
    videoStyle: parsed,
  });
  assert.match(winPy, /"video_style_renderer":\s*"blueprint"/);
  assert.match(winPy, /"show_player_controls":\s*(?:False|false)/);
  assert.match(winPy, /def build_blueprint_overlay_png/);
  assert.match(winPy, /"-frames:v",\s*str\(n_frames\)/);
  assert.match(winPy, /"-vsync",\s*"cfr"/);

  const oneGo = generateColabOneGoEngine(DEFAULT_CONFIG, DEFAULT_SHORTS_TEMPLATE, {
    videoStyle: parsed,
  });
  assert.ok(/^[\x00-\x7F]*$/.test(oneGo), 'One-Go Colab snippet must stay pure ASCII');

  // Verify AE Simple Lines presets generate valid ASS vector drawings
  const aeVert = THEME_PRESETS.find((p) => p.id === 'ae-simple-lines-vertical');
  const aeHoriz = THEME_PRESETS.find((p) => p.id === 'ae-simple-lines-horizontal');
  assert.ok(aeVert && aeHoriz, 'AE Simple Lines presets must exist');
  const eqCfg = { ...DEFAULT_CONFIG, ...aeVert!.patch };
  const drawing = buildFrameDrawings(
    { time: 0, values: new Array(eqCfg.bandCount).fill(0.5), peaks: new Array(eqCfg.bandCount).fill(0.6) },
    eqCfg,
  );
  assert.ok(drawing.primary.includes('m '), 'simple-lines primary ASS drawing must be populated');
  assert.ok(drawing.secondary.includes('m '), 'simple-lines axis line must be populated');

  // Validate full ai_library/ai_index.json including the 3 new BG music cards + 3 AE cards
  const indexRaw = JSON.parse(fs.readFileSync('ai_library/ai_index.json', 'utf8'));
  const check = validateAiCardsBatch(indexRaw);
  assert.equal(check.ok, true, `ai_index.json validation errors: ${check.errors.join('; ')}`);
  const ids = new Set(check.cards.map((c) => c.id));
  for (const id of [
    'music_option_a_after_the_siege',
    'music_option_b_before_the_siege',
    'music_before_the_final_move',
    'eq_ae_simple_lines_vertical',
    'eq_ae_simple_lines_horizontal',
    'title_ae_fast_typography_01',
  ]) {
    assert.ok(ids.has(id), `missing ai_index.json card: ${id}`);
  }
});

test('TAFSIR_CINEMA_STYLE and Gemini Helium Python engine pass geometry, pure ASCII, and syntax checks', async () => {
  const { execFileSync } = await import('node:child_process');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { generateTafsirCinemaColabCell, generateTafsirCinemaPythonEngine } = await import('./tafsirCinemaEngine');

  assert.equal(TAFSIR_CINEMA_STYLE.id, 'tafsir_cinema_duality');
  assert.equal(TAFSIR_CINEMA_STYLE.name, 'Tafsir Cinema');
  assert.equal(TAFSIR_CINEMA_STYLE.rendererKind, 'tafsir-cinema');
  assert.ok(TAFSIR_CINEMA_STYLE.motion_and_vfx_palette.length >= 6);

  const fx = buildBlueprintFfmpegFilters(TAFSIR_CINEMA_STYLE, 1920, 1080);
  assert.equal(fx.filmBorderHeightPx % 2, 0, 'Tafsir Cinema letterbox bar height must be even');
  assert.equal(fx.filmBorderHeightPx, 100);
  assert.equal(fx.filmBorderColor, '#000000');

  const pySrc = generateTafsirCinemaPythonEngine();
  assert.ok(/^[\x00-\x7F]*$/.test(pySrc), 'Generated tafsir_cinema_engine.py must be pure ASCII');
  assert.match(pySrc, /gemini-helium/);
  assert.match(pySrc, /interactions\.create/);
  assert.match(pySrc, /DEFAULT_INCLUDE_BUMPER = False/, 'Brand bumper must default OFF so source-channel logos never leak');
  assert.match(pySrc, /_build_transcript_digest/, 'Long transcripts must sample 0%-100% rather than truncating early');
  assert.match(pySrc, /_median_face_cx_in_range/, 'Split-screen echo crop must track speaker face');
  assert.match(pySrc, /_detect_font_for_text/, 'Font selection must auto-detect RTL vs LTR');
  assert.ok(!/Quran surah/i.test(pySrc), 'Prompt must not lock the engine to one religion or topic');
  assert.ok(!/Tafsir Lecture/i.test(pySrc), 'Engine must not invent a hardcoded lecture credit title');
  assert.ok(!/COLOR_TEAL_BG/i.test(pySrc), 'Engine must not bake the reference channel teal logo');
  assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(pySrc), 'Engine must never embed API keys');

  const rendererSrc = fs.readFileSync('src/utils/tafsirCinemaRenderer.ts', 'utf8');
  assert.ok(!/نحن اسماء الله|تجلی‌گاه|امام صادق|قُلِ ادْعُوا|سوره اسراء|عنوان سخنرانی/.test(rendererSrc), 'Renderer must not hardcode quotes from tafsit.mp4');

  const colabCell = generateTafsirCinemaColabCell();
  assert.ok(/^[\x00-\x7F]*$/.test(colabCell), 'Generated Tafsir Cinema Colab cell must be pure ASCII');
  assert.match(colabCell, /gemini-helium/);
  assert.match(colabCell, /INCLUDE_BRAND_BUMPER = False/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tafsir-test-'));
  try {
    const pyFile = path.join(tmpDir, 'tafsir_cinema_engine.py');
    fs.writeFileSync(pyFile, pySrc, 'utf8');
    execFileSync('python3', ['-m', 'py_compile', pyFile], { stdio: 'pipe' });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

