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
  VHS_RED_GRUNGE_STYLE,
  VHS2_FILM_STRIP_STYLE,
} from '../types/videoStyle';
import { buildShortsSpec, generateShortsFfmpegCommand } from './shortsExport';

test('BUILT_IN_VIDEO_STYLES includes Music Player + EQ Card, VHS Red Grunge, and VHS2 (with subtitles & even dims)', () => {
  assert.equal(BUILT_IN_VIDEO_STYLES.length, 3);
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
