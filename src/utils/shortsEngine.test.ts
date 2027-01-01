import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_CONFIG } from '../types/equalizer';
import { DEFAULT_SHORTS_TEMPLATE } from '../types/template';
import { VHS_RED_GRUNGE_STYLE, VHS2_FILM_STRIP_STYLE } from '../types/videoStyle';
import { computeVideoCropRect } from './faceFraming';
import { MOTION_BG_PRESETS } from './motionBackgrounds';
import {
  buildStyleCacheFilename,
  GITHUB_REPO_URL,
  generateColabOneGoEngine,
  generateColabRenderEngine,
  generateWindowsRenderEngine,
} from './shortsEngine';

test('buildStyleCacheFilename is deterministic and changes whenever style/encode settings change', () => {
  const baseName = buildStyleCacheFilename(DEFAULT_SHORTS_TEMPLATE, 12);
  const sameName = buildStyleCacheFilename({ ...DEFAULT_SHORTS_TEMPLATE }, 12);
  const diffColor = buildStyleCacheFilename({ ...DEFAULT_SHORTS_TEMPLATE, motionBgAccentColor: '#5EEAD4' }, 12);
  const diffCrf = buildStyleCacheFilename({ ...DEFAULT_SHORTS_TEMPLATE, styleCrf: 22 }, 12);
  const diffPreset = buildStyleCacheFilename({ ...DEFAULT_SHORTS_TEMPLATE, stylePreset: 'medium' }, 12);
  const diffDur = buildStyleCacheFilename({ ...DEFAULT_SHORTS_TEMPLATE, styleDurationSec: 8 }, 12);

  assert.equal(baseName, sameName);
  assert.match(baseName, /veryslow_crf30/);
  assert.notEqual(baseName, diffColor);
  assert.notEqual(baseName, diffCrf);
  assert.notEqual(baseName, diffPreset);
  assert.notEqual(baseName, diffDur);
});

test('MOTION_BG_PRESETS provides 10 unique procedural motion background styles', () => {
  assert.equal(MOTION_BG_PRESETS.length, 10);
  const ids = new Set(MOTION_BG_PRESETS.map((p) => p.id));
  assert.equal(ids.size, 10);
});

test('computeVideoCropRect supports 5.0x zoom without clamping to 3.0x', () => {
  const crop1x = computeVideoCropRect({
    srcW: 1920,
    srcH: 1080,
    dstW: 900,
    dstH: 900,
    zoom: 1.0,
    offsetXPercent: 0,
    offsetYPercent: 0,
  });
  const crop5x = computeVideoCropRect({
    srcW: 1920,
    srcH: 1080,
    dstW: 900,
    dstH: 900,
    zoom: 5.0,
    offsetXPercent: 0,
    offsetYPercent: 0,
  });
  assert.ok(Math.abs(crop1x.sw / crop5x.sw - 5.0) < 0.001);
  assert.ok(Math.abs(crop1x.sh / crop5x.sh - 5.0) < 0.001);
});

test('generateWindowsRenderEngine emits valid Python 3 with style_cache, veryslow/CRF 30, and merge_ass_files', () => {
  const script = generateWindowsRenderEngine(
    DEFAULT_CONFIG,
    { ...DEFAULT_SHORTS_TEMPLATE, bgMode: 'motion', motionBgStyle: 'silver-mist', videoZoom: 4.25 },
    { mainFilename: 'speaker.mp4', mainIsVideo: true, durationSec: 12, includeSubtitlesInRender: true },
  );
  assert.match(script, /temp_audio/);
  assert.match(script, /style_cache/);
  assert.match(script, /veryslow/);
  assert.match(script, /merge_ass_files/);
  assert.match(script, /-c:a/);
  assert.match(script, /4\.25/);
  for (const preset of MOTION_BG_PRESETS) {
    assert.ok(script.includes(preset.id), `missing motion style: ${preset.id}`);
  }
  const tmpFile = path.join(os.tmpdir(), `shorts_win_engine_${Date.now()}.py`);
  fs.writeFileSync(tmpFile, script, 'utf8');
  try {
    execFileSync('python3', ['-m', 'py_compile', tmpFile], { stdio: 'pipe' });
  } finally {
    fs.unlinkSync(tmpFile);
  }
});

test('generateColabRenderEngine hides removed @params, gates Framing/Audio, reorders encoding, comments handle before merge, and previews exact frame', () => {
  assert.equal(GITHUB_REPO_URL, 'https://github.com/toegewijd0/ASS---Template');
  const cell = generateColabRenderEngine(
    DEFAULT_CONFIG,
    { ...DEFAULT_SHORTS_TEMPLATE, bgMode: 'motion', motionBgStyle: 'aurora-silk', videoZoom: 5.0 },
    { mainFilename: 'speaker.mp4', mainIsVideo: true, durationSec: 42 },
  );
  // Removed #@param entries must NOT have #@param annotations, yet remain assigned in code
  const removedParams = [
    'project_temp_id',
    'clone_github_repo',
    'github_repo_url',
    'app_root_dir',
    'output_dir',
    'style_cache_dir',
    'audio_or_video_path',
    'eq_ass_path',
    'subtitle_ass_path',
    'duration_sec',
  ];
  for (const name of removedParams) {
    assert.ok(!new RegExp(`^${name}\\s*=.*#@param`, 'm').test(cell), `${name} must NOT be an #@param`);
    assert.ok(new RegExp(`^${name}\\s*=`, 'm').test(cell), `${name} must still be preserved in code`);
  }
  // Framing & Audio hidden by default
  assert.ok(!/^video_zoom\s*=.*#@param/m.test(cell));
  assert.ok(!/^bg_music_volume\s*=.*#@param/m.test(cell));
  assert.ok(/^video_zoom\s*=/m.test(cell));
  assert.ok(/^bg_music_volume\s*=/m.test(cell));

  // Encoding split: style under Background, main under Final Rendering at the end
  const bgIdx = cell.indexOf('### 2. Background Mode');
  const stylePresetIdx = cell.indexOf('style_preset = ');
  const handleIdx = cell.indexOf('show_handle = ');
  const previewIdx = cell.indexOf('preview_without_render = ');
  const finalIdx = cell.indexOf('### Final Rendering');
  const mainPresetIdx = cell.indexOf('main_preset = ');
  assert.ok(bgIdx > 0 && stylePresetIdx > bgIdx && stylePresetIdx < handleIdx);
  assert.ok(previewIdx > handleIdx && finalIdx > previewIdx && mainPresetIdx > finalIdx);
  assert.match(cell, /preview_time_sec = 0\.0 #@param \{type:"slider", min:0, max:42, step:0\.5\}/);
  assert.match(cell, /render_preview_frame\(CONFIG, float\(preview_time_sec\)/);
  assert.match(cell, /### Subs & EQ Pipeline/);
  assert.match(cell, /generate_eq_ass = .* #@param \{type:"boolean"\}/);
  assert.match(cell, /generate_srt_with_gemini = False #@param \{type:"boolean"\}/);
  assert.match(cell, /gemini_language = "auto" #@param/);
  assert.match(cell, /gemini_model = "gemini-2\.5-flash" #@param/);
  assert.match(cell, /srt_path = "" #@param \{type:"string"\}/);
  assert.match(cell, /subtitle_json_path = "" #@param \{type:"string"\}/);
  assert.match(cell, /subtitle_style_preset = "active_app_style" #@param/);
  assert.match(cell, /subtitle_style_ass_path = "" #@param \{type:"string"\}/);
  assert.match(cell, /def generate_eq_ass_from_audio\(/);
  assert.match(cell, /def normalize_eq_ass_an5_to_an7\(/);
  assert.match(cell, /def generate_srt_via_gemini\(/);
  assert.match(cell, /def extract_srt_from_json_file\(/);
  assert.match(cell, /def build_subtitle_ass_from_srt\(/);
  assert.match(cell, /def run_subs_and_eq_pipeline\(/);
  assert.match(cell, /CONFIG = run_subs_and_eq_pipeline\(CONFIG\)/);
  assert.match(cell, /apply_channel_handle_to_eq_ass/);
  assert.match(cell, /_derive_project_id_from_main_video/);
  assert.match(cell, /_find_auto_json_path/);
  assert.match(cell, /\[CACHE HIT EQ\]/);
  assert.match(cell, /\[CACHE HIT JSON\]/);
  assert.match(cell, /\[CACHE HIT SUB\.ASS\]/);
  assert.match(cell, /\[SKIP EQ GEN\]/);
  assert.match(cell, /\[SKIP SRT GEN\]/);
  assert.match(cell, /\[FONTS WARNING\]/);
  assert.match(cell, /PROTECTED_CACHE_DIRS = \("style_cache", "fonts", "styles", "video_styles", "ai_library"\)/);
  assert.match(cell, /def _merge_dir_add_only\(/);
  assert.match(cell, /def _sync_repo_non_destructive\(/);
  assert.match(cell, /def _derive_output_mp4_name\(/);
  assert.match(cell, /def _detect_memory_plan\(/);
  assert.match(cell, /RAM_USAGE_PCT = 0\.65/);
  assert.match(cell, /transcribed-/);
  assert.match(cell, /rtl_correction_all_lines = False #@param \{type:"boolean"\}/);
  assert.match(cell, /def rtl_correct_text_if_allowed\(/);
  assert.match(cell, /def run_exact_studio_subtitle_engine\(/);
  assert.match(cell, /"saved_repo_style"/);
  const eqFnStart = cell.indexOf('def generate_eq_ass_from_audio(');
  const eqFnEnd = cell.indexOf('def _cues_to_srt_text(');
  assert.ok(eqFnStart > 0 && eqFnEnd > eqFnStart);
  const eqFnBody = cell.slice(eqFnStart, eqFnEnd);
  assert.ok(eqFnBody.includes('\\\\an7\\\\pos(0,0)'), 'generate_eq_ass_from_audio must emit \\an7\\pos(0,0)');
  assert.ok(!eqFnBody.includes('\\\\an5\\\\pos('), 'generate_eq_ass_from_audio must NOT emit \\an5\\pos(');
  assert.ok(cell.includes('https://github.com/toegewijd0/ASS---Template'));
  assert.ok(cell.includes('/content/drive/MyDrive/ai/EQ_ASS'));
  assert.ok(cell.includes('/content/drive/MyDrive/ai/EQ_ASS_Output'));
  assert.match(cell, /style_preset = "veryslow"/);
  assert.match(cell, /style_crf = 30/);
  assert.match(cell, /main_preset = "veryslow"/);
  assert.match(cell, /main_crf = 30/);
  for (const preset of MOTION_BG_PRESETS) {
    assert.ok(cell.includes(preset.id), `missing motion style in Colab: ${preset.id}`);
  }

  // When toggled on, Framing & Audio #@param controls appear (including 5.0x zoom slider)
  const expanded = generateColabRenderEngine(
    DEFAULT_CONFIG,
    { ...DEFAULT_SHORTS_TEMPLATE, bgMode: 'motion', motionBgStyle: 'aurora-silk', videoZoom: 5.0 },
    {
      mainFilename: 'speaker.mp4',
      mainIsVideo: true,
      durationSec: 42,
      includeColabFramingParams: true,
      includeColabAudioParams: true,
    },
  );
  assert.match(expanded, /^video_zoom = 5\.00 #@param \{type:"slider", min:1\.0, max:5\.0, step:0\.05\}/m);
  assert.match(expanded, /^bg_music_volume = .* #@param/m);

  for (const [label, src] of [['default', cell], ['expanded', expanded]] as const) {
    const tmpFile = path.join(os.tmpdir(), `shorts_colab_${label}_${Date.now()}.py`);
    fs.writeFileSync(tmpFile, src, 'utf8');
    try {
      execFileSync('python3', ['-m', 'py_compile', tmpFile], { stdio: 'pipe' });
    } finally {
      fs.unlinkSync(tmpFile);
    }
  }
});

test('generateColabUiMotherCell emits valid Python 3 targeting Drive APP_ROOT and OUTPUT_DIR', async () => {
  const { generateColabUiMotherCell } = await import('./shortsEngine');
  const mother = generateColabUiMotherCell();
  assert.ok(mother.includes('/content/drive/MyDrive/ai/EQ_ASS'));
  assert.ok(mother.includes('/content/drive/MyDrive/ai/EQ_ASS_Output'));
  assert.match(mother, /serve_kernel_port_as_iframe/);
  assert.match(mother, /cloudflared_tunnel/);
  const tmpFile = path.join(os.tmpdir(), `shorts_colab_mother_${Date.now()}.py`);
  fs.writeFileSync(tmpFile, mother, 'utf8');
  try {
    execFileSync('python3', ['-m', 'py_compile', tmpFile], { stdio: 'pipe' });
  } finally {
    fs.unlinkSync(tmpFile);
  }
});

test('Burn EQ and Burn Subtitles toggles change generated Python CONFIG strictly', () => {
  const eqOff = generateWindowsRenderEngine(
    DEFAULT_CONFIG,
    DEFAULT_SHORTS_TEMPLATE,
    {
      appRoot: 'C:\\Tools\\ASS-Studio',
      savedMainPath: 'temp_audio/speaker.mp4',
      includeAssInRender: false,
      includeSubtitlesInRender: false,
    },
  );
  assert.match(eqOff, /"burn_eq_ass": False/);
  assert.match(eqOff, /"burn_subtitles": False/);
  assert.match(eqOff, /"ass_burn_mode": "none"/);
  assert.match(eqOff, /"eq_ass_path": ""/);
  assert.match(eqOff, /"subtitle_ass_path": ""/);
  assert.match(eqOff, /"main_video_path": "temp_audio\/speaker\.mp4"/);
  assert.match(eqOff, /"app_root": "C:\\\\Tools\\\\ASS-Studio"/);

  const bothOn = generateWindowsRenderEngine(
    DEFAULT_CONFIG,
    DEFAULT_SHORTS_TEMPLATE,
    {
      savedMainPath: 'temp_audio/speaker.mp4',
      includeAssInRender: true,
      includeSubtitlesInRender: true,
      assFilename: 'eq_test.ass',
    },
  );
  assert.match(bothOn, /"burn_eq_ass": True/);
  assert.match(bothOn, /"burn_subtitles": True/);
  assert.match(bothOn, /"ass_burn_mode": "merged"/);
  assert.match(bothOn, /"eq_ass_path": "temp_audio\/eq_test\.ass"/);
  assert.match(bothOn, /"merged_ass_path": "temp_audio\/merged_eq_and_subs\.ass"/);
});

test('generateWindowsLauncherBat references render_shorts.py and APP_ROOT cleanly', async () => {
  const { DEFAULT_WINDOWS_PY_FILENAME, generateWindowsLauncherBat } = await import('./shortsEngine');
  const bat = generateWindowsLauncherBat(DEFAULT_WINDOWS_PY_FILENAME, 'C:\\ASS---Template');
  assert.equal(DEFAULT_WINDOWS_PY_FILENAME, 'render_shorts.py');
  assert.match(bat, /set "PY_FILE=render_shorts\.py"/);
  assert.match(bat, /set "APP_ROOT=C:\\ASS---Template"/);
  assert.match(bat, /Downloads\\%PY_FILE%/);
  assert.match(bat, /pause/);
});

test('encodeAnimatedGifBytes outputs a valid looping GIF89a binary', async () => {
  const { encodeAnimatedGifBytes } = await import('./gifEncoder');
  const w = 16;
  const h = 8;
  const f1 = new Uint8ClampedArray(w * h * 4);
  const f2 = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    f1[i * 4] = 20;
    f1[i * 4 + 1] = 40;
    f1[i * 4 + 2] = 90;
    f1[i * 4 + 3] = 255;
    f2[i * 4] = 200;
    f2[i * 4 + 1] = 120;
    f2[i * 4 + 2] = 60;
    f2[i * 4 + 3] = 255;
  }
  const gif = encodeAnimatedGifBytes([f1, f2], w, h, 14);
  const header = String.fromCharCode(...gif.subarray(0, 6));
  assert.equal(header, 'GIF89a');
  assert.equal(gif[gif.length - 1], 0x3b); // GIF trailer
  assert.ok(Buffer.from(gif).includes('NETSCAPE2.0'));
});

test('parseCustomStyleInput supports raw snippet, function wrapper, and JSON preset', async () => {
  const { parseCustomStyleInput } = await import('./motionBackgrounds');
  const raw = parseCustomStyleInput('ctx.fillStyle = rgba(accent, 0.5); ctx.fillRect(0, 0, w, h);');
  assert.match(raw.jsSnippet, /ctx\.fillRect/);

  const wrapped = parseCustomStyleInput('function draw(ctx, w, h, t) { ctx.fillRect(0, 0, w, h); }');
  assert.equal(wrapped.jsSnippet, 'ctx.fillRect(0, 0, w, h);');

  const jsonPreset = parseCustomStyleInput(
    JSON.stringify({ name: 'Prism Glow', mood: 'Neon', draw: 'ctx.fillRect(0, 0, w, h);', pySnippet: 'rgb = rgb * 1.1' }),
  );
  assert.equal(jsonPreset.name, 'Prism Glow');
  assert.equal(jsonPreset.pySnippet, 'rgb = rgb * 1.1');
});

test('Python engine overrides truncated recorded_face_keyframes, crops full frame accurately, holds cut keyframes, and rescales merged ASS PlayRes', () => {
  const script = generateWindowsRenderEngine(
    DEFAULT_CONFIG,
    { ...DEFAULT_SHORTS_TEMPLATE, videoFrameMode: 'auto-face', faceTransitionMode: 'cut' },
    { mainFilename: 'speaker.mp4', mainIsVideo: true, durationSec: 88.36, includeSubtitlesInRender: true },
  );
  // Extract module defs before the __main__ / CONFIG execution guard
  const cutMarker = '\nif __name__ == "__main__":';
  const mainIdx = script.indexOf(cutMarker);
  assert.ok(mainIdx > 0, 'Expected __main__ guard in generated Windows script');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ass_eq_py_test_'));
  const modPath = path.join(tmpDir, 'engine_mod.py');
  const testPath = path.join(tmpDir, 'run_checks.py');
  const jsonPath = path.join(tmpDir, '7.json');
  const eqAssPath = path.join(tmpDir, 'eq.ass');
  const subAssPath = path.join(tmpDir, 'sub.ass');
  const mergedAssPath = path.join(tmpDir, 'merged.ass');

  fs.writeFileSync(modPath, script.slice(0, mainIdx) + '\n', 'utf8');
  fs.writeFileSync(
    jsonPath,
    JSON.stringify({
      width: 1920,
      height: 1080,
      scenes: [
        { start: 0.0, end: 22.28, bbox: { left: 300, top: 200, right: 420, bottom: 320 } },
        { start: 22.28, end: 34.24, faces: [{ bbox: [1500, 180, 1700, 380], is_speaker: true, score: 0.9 }, { bbox: [200, 200, 450, 450], is_speaker: false, score: 0.9 }] },
        { start: 34.24, end: 52.0, center_x: 0.55, center_y: 0.4, height: 0.3 },
        { start: 52.0, end: 88.36, speaker_box: [900, 200, 1100, 500] },
      ],
    }),
    'utf8',
  );
  fs.writeFileSync(
    eqAssPath,
    [
      '[Script Info]',
      'ScriptType: v4.00+',
      'PlayResX: 1080',
      'PlayResY: 1920',
      '[V4+ Styles]',
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
      'Style: AudioEQ,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1',
      'Style: Channel,Terminal Greek 737 (437G),67,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:00.00,0:01:28.36,Channel,,0,0,0,,{\\pos(540,1660)}Masaf Fars',
      'Dialogue: 0,0:00:00.00,0:00:00.05,AudioEQ,,0,0,0,,{\\an7\\pos(0,0)\\p1}m 100 100 l 110 100 110 120 100 120',
    ].join('\n'),
    'utf8',
  );
  fs.writeFileSync(
    subAssPath,
    [
      '[Script Info]',
      'ScriptType: v4.00+',
      'PlayResX: 720',
      'PlayResY: 1280',
      '[V4+ Styles]',
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
      'Style: Sub,Morabba,61,&H00FFFFFF,&H0000FFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,60,60,40,1',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 10,0:00:44.00,0:00:46.00,Sub,,0,0,0,,{\\pos(360,900)}و نسل بابرکت',
    ].join('\n'),
    'utf8',
  );
  fs.writeFileSync(
    testPath,
    `import importlib.util, json, sys, types
sys.modules.setdefault("numpy", types.ModuleType("numpy"))
pil_mod = types.ModuleType("PIL")
for _sub in ("Image", "ImageDraw", "ImageFilter", "ImageFont"):
    setattr(pil_mod, _sub, types.ModuleType(f"PIL.{_sub}"))
sys.modules.setdefault("PIL", pil_mod)
spec = importlib.util.spec_from_file_location("engine_mod", ${JSON.stringify(modPath)})
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

# 1. Truncated recorded_face_keyframes (0..1s) MUST NOT override fuller 4-scene JSON (0..88.36s)
cfg = {
    "video_frame_mode": "auto-face",
    "face_headroom_bias": 0.38,
    "recorded_face_keyframes": [{"startTime": 0.0, "endTime": 1.0, "cx": 0.529, "cy": 0.447, "adaptiveZoom": 3.5}],
}
targets = m._select_face_targets(cfg, ${JSON.stringify(jsonPath)}, 88.36, 1.0)
assert len(targets) == 4, f"Expected 4 JSON scenes, got {len(targets)}"
assert abs(targets[1]["cx"] - (1600.0 / 1920.0)) < 0.01, f"Expected is_speaker face on right, got {targets[1]['cx']}"
assert abs(targets[2]["cx"] - 0.55) < 0.001

# 2. Full-frame crop preserves off-center faces without pre-center-crop distortion
sx_l, sy_l, sw_l, sh_l = m._compute_exact_scene_crop(0.18, 0.45, 1.0, 0.38, 1920, 1080, 420, 452)
sx_r, sy_r, sw_r, sh_r = m._compute_exact_scene_crop(0.82, 0.45, 1.0, 0.38, 1920, 1080, 420, 452)
assert sx_l == 0, f"Expected left crop anchored at x=0, got {sx_l}"
assert sx_r > 800, f"Expected right crop near far right edge, got {sx_r}"
assert sw_l % 2 == 0 and sh_l % 2 == 0

# 3. Cut mode holds keyframe a (NOT b) during [t0, t1)
kfs = [{"t": 0.0, "zoom": 1.35, "cx": 0.2, "cy": 0.4, "headroom": 0.38}, {"t": 22.0, "zoom": 1.0, "cx": 0.8, "cy": 0.5, "headroom": 0.38}, {"t": 90.0, "zoom": 1.0, "cx": 0.8, "cy": 0.5, "headroom": 0.38}]
z0, cx0, _, _ = m._evaluate_keyframe_at_time(kfs, 5.0, "cut")
assert abs(z0 - 1.35) < 1e-6 and abs(cx0 - 0.2) < 1e-6, f"Cut mode jumped early: z={z0}, cx={cx0}"
z1, cx1, _, _ = m._evaluate_keyframe_at_time(kfs, 25.0, "cut")
assert abs(z1 - 1.0) < 1e-6 and abs(cx1 - 0.8) < 1e-6

# 4. merge_ass_files rescales 720x1280 Morabba style -> 1080x1920 (61 -> 92) and \\pos(360,900) -> (540,1350)
out_p = m.merge_ass_files(${JSON.stringify(eqAssPath)}, ${JSON.stringify(subAssPath)}, ${JSON.stringify(mergedAssPath)}, 1080, 1920)
merged = open(out_p, encoding="utf-8").read()
assert "Style: Sub,Morabba,92," in merged, f"Expected rescaled Fontsize 92 in:\\n{merged}"
assert "\\\\pos(540.0,1350.0)" in merged, f"Expected rescaled \\\\pos in:\\n{merged}"
assert "و نسل بابرکت" in merged
assert "Masaf Fars" in merged

# 5. apply_channel_handle_to_eq_ass defaults match exact requested style and position
ch_out_p = m.apply_channel_handle_to_eq_ass(${JSON.stringify(eqAssPath)}, ${JSON.stringify(path.join(tmpDir, 'ch_default.ass'))}, {"show_handle": True, "handle_text": "Masaf Fars", "width": 1080}, 90.0)
ch_txt = open(ch_out_p, encoding="utf-8").read()
assert "Style: Channel,Terminal Greek 737 (437G),67,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0.0,0,1,2,2,2,10,10,10,1" in ch_txt or "Style: Channel,Terminal Greek 737 (437G),67,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1" in ch_txt, f"Unexpected Channel style in:\\n{ch_txt}"
assert "Dialogue: 0,0:00:00.00,0:01:30.00,Channel,,0,0,0,,{\\\\pos(540,1660)}Masaf Fars" in ch_txt, f"Unexpected Channel dialogue in:\\n{ch_txt}"

print("ALL PYTHON ENGINE CHECKS PASSED")
`,
    'utf8',
  );
  // Regression guards: never emit parallel [main:v]trim=...concat=n= or format=rgba compositor bloat
  assert.match(script, /def _render_framed_main_video\(/);
  assert.doesNotMatch(script, /concat=n=/);
  assert.doesNotMatch(script, /format=rgba\[blackbase\]/);
  assert.doesNotMatch(script, /format=rgba\[bgv\]/);
  assert.doesNotMatch(script, /format=rgba\[bgraw\]/);
  assert.doesNotMatch(script, /format=rgba\[mainclip\]/);
  assert.match(script, /"handle_font": "Georgia"/);
  assert.match(script, /"handle_top_line": "@far"/);
  assert.match(script, /"handle_x": 540/);
  assert.match(script, /"handle_size": 32/);
  assert.match(script, /"handle_bold": True/);
  assert.match(script, /"handle_y": 1660/);
  try {
    const out = execFileSync('python3', [testPath], { encoding: 'utf8' });
    assert.match(out, /ALL PYTHON ENGINE CHECKS PASSED/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('generateColabOneGoEngine emits zero #@param, pure ASCII valid Python 3, baked bundle, Drive path, direct stock URL, and no hardcoded API keys', () => {
  const sampleFaceJson = JSON.stringify({
    engine: 'gemini-vision-ref-matched',
    source_video: 'talk.mp4',
    scenes: [{ start: 0, end: 10, cx: 0.5, cy: 0.35, face_height: 0.28 }],
  });
  const samplePngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const script = generateColabOneGoEngine(
    DEFAULT_CONFIG,
    { ...DEFAULT_SHORTS_TEMPLATE, bgMode: 'custom', videoFrameMode: 'auto-face', mainCrf: 28 },
    {
      projectId: 'talk_demo',
      mainFilename: 'talk.mp4',
      mainDriveColabPath: '/content/drive/MyDrive/Videos/talk.mp4',
      mainDriveFileId: 'drive-id-123',
      aiBgDirectUrl: 'https://cdn.coverr.co/videos/sample-clip/1080p.mp4',
      aiBgSelectedProvider: 'coverr',
      aiBgSelectedKind: 'video',
      aiBgSelectedTitle: 'Moody Rain',
      embeddedEqAssText: '[Script Info]\nPlayResX: 1080\nPlayResY: 1920\n',
      embeddedSubtitleAssText: '[Script Info]\nPlayResX: 1080\nPlayResY: 1920\n[Events]\nDialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,Salam\n',
      embeddedMergedAssText: '[Script Info]\nPlayResX: 1080\nPlayResY: 1920\n',
      embeddedFaceJsonText: sampleFaceJson,
      embeddedOverlayPngDataUrl: samplePngDataUrl,
      includeSubtitlesInRender: true,
      assBurnMode: 'merged',
      sampleFraming: { offsetX: 10, offsetY: -5, zoom: 1.4, headroomBias: 0.36 },
    },
  );

  // Zero Colab form #@param markers
  assert.doesNotMatch(script, /#@\s*param/i);
  // 100% pure ASCII
  assert.equal(/[^\x00-\x7F]/.test(script), false, 'ONE-GO script must be strictly pure ASCII');
  // Drive path, file ID, direct AI stock URL, and baked bundle present
  assert.ok(script.includes('/content/drive/MyDrive/Videos/talk.mp4'));
  assert.ok(script.includes('drive-id-123'));
  assert.ok(script.includes('https://cdn.coverr.co/videos/sample-clip/1080p.mp4'));
  assert.ok(script.includes('ONE_GO_BUNDLE_B64'));
  assert.ok(script.includes('project_manifest.json'));
  assert.ok(script.includes('shorts_card_overlay_transparent.png'));
  assert.ok(script.includes('talk.json'));
  // Never embeds API key secrets
  assert.doesNotMatch(script, /AIza[0-9A-Za-z_-]{20,}/);
  assert.doesNotMatch(script, /COVERR_API_KEY\s*=\s*["'][^"']+["']/);
  assert.doesNotMatch(script, /PIXABAY_API_KEY\s*=\s*["'][^"']+["']/);
  assert.doesNotMatch(script, /GEMINI_API_KEY\s*=\s*["'][^"']+["']/);

  // Must compile cleanly with Python 3
  const tmpFile = path.join(os.tmpdir(), `shorts_one_go_${Date.now()}.py`);
  fs.writeFileSync(tmpFile, script, 'utf8');
  try {
    execFileSync('python3', ['-m', 'py_compile', tmpFile], { stdio: 'pipe' });
  } finally {
    fs.unlinkSync(tmpFile);
  }
});

test('generateColabOneGoEngine embeds zero .ass files and sets generate_eq_ass=True when audio is not ready', () => {
  const script = generateColabOneGoEngine(
    DEFAULT_CONFIG,
    { ...DEFAULT_SHORTS_TEMPLATE, showEqualizer: true },
    {
      projectId: 'pending_audio_demo',
      mainFilename: '06_china_bus_bluetooth_noheh.mp4',
      assBurnMode: 'merged',
      embeddedEqAssText: undefined,
      embeddedSubtitleAssText: undefined,
      embeddedMergedAssText: undefined,
    },
  );

  const bundleMatch = script.match(/ONE_GO_BUNDLE_B64\s*=\s*\{([\s\S]*?)\n\}/);
  assert.ok(bundleMatch, 'ONE_GO_BUNDLE_B64 dictionary should exist');
  assert.doesNotMatch(bundleMatch[1], /\.ass"/i, 'No .ass files should be embedded when audio is not ready');
  assert.match(script, /ONE_GO_HAS_EMBEDDED_EQ\s*=\s*False/);
  assert.match(script, /ONE_GO_HAS_EMBEDDED_SUB\s*=\s*False/);
  assert.match(script, /ONE_GO_HAS_EMBEDDED_MERGED\s*=\s*False/);
  assert.match(script, /"generate_eq_ass":\s*True/);
});

test('generateColabOneGoEngine drops oversized multi-MB EQ/merged .ass blobs so pasted snippet stays lightweight', () => {
  const hugeEq = 'Dialogue: 0,0:00:00.00,0:00:00.03,Default,,0,0,0,,m 0 0 l 10 10\n'.repeat(12000); // ~750 KB
  const customDrivePath = '/content/drive/MyDrive/ai_video_pipeline/Heyat/demo/demo.mp4';
  const script = generateColabOneGoEngine(
    DEFAULT_CONFIG,
    { ...DEFAULT_SHORTS_TEMPLATE, showEqualizer: true },
    {
      projectId: 'huge_eq_demo',
      mainFilename: 'demo.mp4',
      mainDriveColabPath: customDrivePath,
      assBurnMode: 'merged',
      embeddedEqAssText: hugeEq,
      embeddedMergedAssText: hugeEq,
    },
  );

  assert.ok(script.length < 400 * 1024, `ONE-GO snippet should stay compact, got ${script.length} bytes`);
  assert.match(script, /ONE_GO_HAS_EMBEDDED_EQ\s*=\s*False/);
  assert.match(script, /ONE_GO_HAS_EMBEDDED_MERGED\s*=\s*False/);
  assert.match(script, /"generate_eq_ass":\s*True/);
  assert.ok(script.includes(customDrivePath), 'ONE-GO snippet must bake the UI Drive path');
});

test('generateColabOneGoEngine omits background download/generation code when bgMode is none', () => {
  const script = generateColabOneGoEngine(
    DEFAULT_CONFIG,
    { ...DEFAULT_SHORTS_TEMPLATE, bgMode: 'none' },
    {
      projectId: 'no_bg_demo',
      mainFilename: 'demo.mp4',
      mainDriveColabPath: '/content/drive/MyDrive/demo/demo.mp4',
      bgFilename: 'should_not_appear.mp4',
      bgDriveColabPath: '/content/drive/MyDrive/bg.mp4',
      bgDriveFileId: '1AbCdEfGhIjKlMnOp',
      aiBgDirectUrl: 'https://example.com/stock_bg.mp4',
    },
  );

  assert.match(script, /"bg_mode":\s*"none"/);
  assert.match(script, /"disable_background":\s*True/);
  assert.match(script, /resolved_bg_mode\s*=\s*"none"/);
  assert.doesNotMatch(script, /ONE_GO_AI_BG_URL/);
  assert.doesNotMatch(script, /ONE_GO_BG_DRIVE_PATH/);
  assert.doesNotMatch(script, /ai_selected_bg/);
  assert.doesNotMatch(script, /should_not_appear\.mp4/);
  assert.doesNotMatch(script, /https:\/\/example\.com\/stock_bg\.mp4/);
});

test('generateColabOneGoEngine and generateColabRenderEngine never emit /app/applet/fonts and clone fonts locally into ~/.fonts + fc-cache', () => {
  const oneGo = generateColabOneGoEngine(
    DEFAULT_CONFIG,
    { ...DEFAULT_SHORTS_TEMPLATE, showHandle: true, handleTopLine: '@far', handleText: 'Masaf Fars' },
    {
      fontsDir: '/app/applet/fonts',
      projectId: 'proj_mxzzcdc7jkdn5n',
      mainFilename: '06_china_bus_bluetooth_noheh.mp4',
      mainDriveColabPath: '/content/drive/MyDrive/ai_video_pipeline/Heyat/06_china_bus_bluetooth_noheh/06_china_bus_bluetooth_noheh.mp4',
    },
  );
  const colab = generateColabRenderEngine(
    DEFAULT_CONFIG,
    { ...DEFAULT_SHORTS_TEMPLATE, showHandle: true, handleTopLine: '@far', handleText: 'Masaf Fars' },
    {
      fontsDir: '/app/applet/fonts',
      projectId: 'proj_mxzzcdc7jkdn5n',
      mainFilename: '06_china_bus_bluetooth_noheh.mp4',
      mainDriveColabPath: '/content/drive/MyDrive/ai_video_pipeline/Heyat/06_china_bus_bluetooth_noheh/06_china_bus_bluetooth_noheh.mp4',
    },
  );

  for (const [label, script] of [
    ['ONE-GO', oneGo],
    ['Colab', colab],
  ] as const) {
    assert.ok(!script.includes('/app/applet/fonts'), `${label} must never leak /app/applet/fonts`);
    assert.match(script, /\.fonts/, `${label} must copy fonts into ~/.fonts`);
    assert.match(script, /_eq_ass_fonts/, `${label} must copy fonts into local /content/_eq_ass_fonts`);
    assert.match(script, /fc-cache/, `${label} must rebuild fontconfig cache`);
    assert.match(script, /\/content\/temp_projects\//, `${label} must process inside /content/temp_projects/`);
    assert.match(script, /build_channel_ass/, `${label} must emit standalone channel.ass builder`);
    assert.match(script, /"handle_top_line":\s*"@far"/, `${label} must include @far top line in CONFIG`);
    assert.match(script, /copytree/, `${label} must sync finished temp project back to Drive`);
  }

  assert.match(
    oneGo,
    /\/content\/temp_projects\/06_china_bus_bluetooth_noheh/,
    'ONE-GO must derive project folder from the main video folder instead of random proj_ ID',
  );
  assert.doesNotMatch(oneGo, /proj_mxzzcdc7jkdn5n/);
});

test('Colab & ONE-GO scripts emit pure-ASCII FFmpeg progress bar with ETA time remaining', () => {
  const oneGo = generateColabOneGoEngine(
    DEFAULT_CONFIG,
    DEFAULT_SHORTS_TEMPLATE,
    {
      mainFilename: 'demo.mp4',
      mainDriveColabPath: '/content/drive/MyDrive/demo/demo.mp4',
    },
  );
  assert.match(oneGo, /def _run_ffmpeg_with_progress\(/);
  assert.match(oneGo, /"-progress", "pipe:1"/);
  assert.match(oneGo, /ETA \{eta_str\}/);
  assert.match(oneGo, /_run_ffmpeg_with_progress\(ff_args, dur, label="Render"\)/);
  assert.ok(/^[\x00-\x7F]*$/.test(oneGo), 'ONE-GO script must stay pure ASCII');
});

test('VHS Red Grunge emits tall film-strip window, sprocket overlay builder, skips glass card, and guards Drive mount', () => {
  const staleCardPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const vhsTpl = {
    ...DEFAULT_SHORTS_TEMPLATE,
    width: 1080,
    height: 1920,
    videoStyleId: VHS_RED_GRUNGE_STYLE.id,
  };
  const oneGo = generateColabOneGoEngine(DEFAULT_CONFIG, vhsTpl, {
    mainFilename: 'speaker.mp4',
    mainDriveColabPath: '/content/drive/MyDrive/demo/speaker.mp4',
    videoStyle: VHS_RED_GRUNGE_STYLE,
    embeddedOverlayPngDataUrl: staleCardPng,
  });
  const colab = generateColabRenderEngine(DEFAULT_CONFIG, vhsTpl, {
    mainFilename: 'speaker.mp4',
    mainDriveColabPath: '/content/drive/MyDrive/demo/speaker.mp4',
    videoStyle: VHS_RED_GRUNGE_STYLE,
  });

  // Exact VHS film-strip window matching vhsSceneRenderer.ts (1080x1920, borderRatio=0.12)
  assert.match(oneGo, /"video_style_renderer":\s*"vhs-grunge"/);
  assert.match(oneGo, /"video_rect":\s*\[\s*27,\s*249,\s*1026,\s*1422\s*\]/);
  assert.match(oneGo, /"show_player_controls":\s*False/);
  assert.match(oneGo, /"card_blur":\s*0/);
  assert.match(oneGo, /"film_strip_sprockets":\s*14/);
  assert.match(oneGo, /"overlay_png_path":\s*"[^"]*overlay_vhs-grunge\.png"/);
  assert.ok(oneGo.includes('def build_vhs_overlay_png('));
  assert.ok(oneGo.includes('if renderer == "vhs-grunge":'));
  // Must NOT embed stale Music Player glass-card PNG into ONE-GO bundle
  assert.ok(!oneGo.includes('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwC'), 'Must never embed stale glass-card PNG in VHS ONE-GO');
  // Must NOT cover sprocket cutouts with solid drawbox bars
  assert.ok(!oneGo.includes('drawbox=x=0:y=ih-{bh}'), 'Must not paint solid drawbox over VHS sprocket cutouts');
  // Pure ASCII & Drive mount guard in both scripts
  assert.ok(/^[\x00-\x7F]*$/.test(oneGo), 'VHS ONE-GO script must stay pure ASCII');
  for (const [label, script] of [
    ['ONE-GO', oneGo],
    ['Colab', colab],
  ] as const) {
    assert.ok(
      script.includes('if os.path.ismount("/content/drive") or os.path.isdir("/content/drive/MyDrive"):'),
      `${label} must skip Drive mount when already mounted`,
    );
  }
  // Verify generated Python parses cleanly with python3 py_compile
  const tmpPy = path.join(os.tmpdir(), `vhs_one_go_${Date.now()}.py`);
  fs.writeFileSync(tmpPy, oneGo, 'utf8');
  try {
    execFileSync('python3', ['-m', 'py_compile', tmpPy], { stdio: 'pipe' });
  } finally {
    fs.rmSync(tmpPy, { force: true });
  }
});

test('VHS2 emits even video_rect, _even_dims, scene glitch transitions, enabled subtitles, direct bg music auto-download, bg_layers, and parses in Python 3', () => {
  const vhs2Tpl = {
    ...DEFAULT_SHORTS_TEMPLATE,
    width: 1080,
    height: 1920,
    videoStyleId: VHS2_FILM_STRIP_STYLE.id,
    bgLayers: [
      {
        id: 'layer_1',
        label: 'Smoke Glow',
        enabled: true,
        mode: 'motion' as const,
        motionStyle: 'amber-rays',
        opacity: 0.35,
        blendMode: 'screen' as const,
        fit: 'cover' as const,
        blur: 0,
        dim: 0,
      },
    ],
  };
  const oneGo = generateColabOneGoEngine(DEFAULT_CONFIG, vhs2Tpl, {
    mainFilename: 'speaker_clip.mp4',
    mainDriveColabPath: '/content/drive/MyDrive/demo/speaker_clip.mp4',
    videoStyle: VHS2_FILM_STRIP_STYLE,
    includeSubtitlesInRender: true,
    embeddedSubtitleAssText: '[Script Info]\nTitle: VHS2SubsEnabled\n',
    bgMusicFilename: 'bed.mp3',
    bgMusicDriveColabPath: '/content/drive/MyDrive/EQ_ASS_Music/bed.mp3',
    bgMusicDriveFileId: 'drive-music-123',
    bgMusicDirectUrl: 'https://example.com/audio/bed.mp3',
    bgMusicDirectExt: '.mp3',
    bgMusicKeyEnv: 'FREESOUND_API_KEY',
  });
  const colab = generateColabRenderEngine(DEFAULT_CONFIG, vhs2Tpl, {
    mainFilename: 'speaker_clip.mp4',
    mainDriveColabPath: '/content/drive/MyDrive/demo/speaker_clip.mp4',
    videoStyle: VHS2_FILM_STRIP_STYLE,
  });

  // Dynamic #@title contains the main video name (pure ASCII)
  assert.match(oneGo, /^#@title ASS EQ Studio - speaker_clip \(ONE-GO VHS2\)/);
  assert.match(oneGo, /"video_style_renderer":\s*"vhs2"/);
  assert.match(oneGo, /"film_strip_sprockets":\s*8/);

  // Option A + Option B even-dimension guard (fixes 1020x1431 odd height libx264 yuv420p crash)
  const rectMatch = oneGo.match(/"video_rect":\s*\[\s*\d+,\s*\d+,\s*(\d+),\s*(\d+)\s*\]/);
  assert.ok(rectMatch, 'video_rect must be emitted in VHS2 config');
  assert.equal(Number(rectMatch[1]) % 2, 0, 'video_rect width must be even');
  assert.equal(Number(rectMatch[2]) % 2, 0, 'video_rect height must be even');
  assert.ok(oneGo.includes('def _even_dims('), 'VHS2 script must include defensive _even_dims helper');

  assert.ok(oneGo.includes('colorchannelmixer='), 'VHS2 must emit colorchannelmixer dust-rose sepia grade');
  assert.ok(oneGo.includes('vignette=angle=PI/4.2:eval=init'), 'VHS2 vignette must use eval=init for speed');
  assert.ok(oneGo.includes('scale=270:480:force_original_aspect_ratio=increase'), 'VHS2 bleed blur must downscale first');
  assert.ok(!oneGo.includes('s1_smear_src'), 'VHS2 must not use full-duration split=2 smear buffer');
  assert.ok(oneGo.includes("eof_action=pass:repeatlast=0:enable='between(t,0,"), 'vhs2_intro overlay must guard EOF');
  assert.ok(oneGo.includes('def build_vhs2_overlay_png('));
  assert.ok(oneGo.includes('def build_vhs2_scanline_png('));
  assert.ok(oneGo.includes('def build_vhs2_glitch_transition_clip('), 'VHS2 must include reusable scene-cut glitch builder');
  assert.ok(oneGo.includes('def build_vhs2_intro_glitch_clip('));
  assert.ok(oneGo.includes('def build_vhs2_outro_card_png('));
  assert.ok(oneGo.includes('"vhs2_cut_glitch_sec": 0.45'), 'VHS2 config must expose scene-cut glitch duration');

  // Subtitles enabled in VHS2
  assert.ok(!oneGo.includes('want_sub = False if is_vhs2_style else'), 'VHS2 must allow subtitles in render');
  assert.ok(oneGo.includes('ONE_GO_HAS_EMBEDDED_SUB = True'), 'VHS2 must embed subtitle.ass when provided');
  assert.match(oneGo, /"burn_subtitles":\s*True/);
  assert.match(oneGo, /"include_subtitles":\s*True/);
  assert.ok(oneGo.includes('"subtitle.ass":'), 'VHS2 ONE-GO bundle must include subtitle.ass payload');

  // Direct BG music auto-download (Approach b) + Drive fallback
  assert.ok(oneGo.includes('ONE_GO_BG_MUSIC_DRIVE_PATH = "/content/drive/MyDrive/EQ_ASS_Music/bed.mp3"'));
  assert.ok(oneGo.includes('ONE_GO_BG_MUSIC_DRIVE_ID = "drive-music-123"'));
  assert.ok(oneGo.includes('ONE_GO_BG_MUSIC_URL = "https://example.com/audio/bed.mp3"'));
  assert.ok(oneGo.includes('ONE_GO_BG_MUSIC_EXT = ".mp3"'));
  assert.ok(oneGo.includes('ONE_GO_BG_MUSIC_KEY_ENV = "FREESOUND_API_KEY"'));
  assert.ok(oneGo.includes('"bg_music_path": "/content/drive/MyDrive/EQ_ASS_Music/bed.mp3"'));

  // Multi-layer background stack emitted
  assert.ok(oneGo.includes('"bg_layers":'), 'ONE-GO config must include bg_layers');
  assert.ok(oneGo.includes('"Smoke Glow"'), 'bg_layers must preserve layer labels');
  assert.ok(oneGo.includes('overlay_vhs2.png'));
  assert.ok(colab.includes('build_vhs2_overlay_png'));
  assert.ok(colab.includes('build_vhs2_glitch_transition_clip'));
  assert.ok(/^[\x00-\x7F]*$/.test(oneGo), 'VHS2 ONE-GO script must stay pure ASCII');

  const tmpPy = path.join(os.tmpdir(), `vhs2_one_go_${Date.now()}.py`);
  fs.writeFileSync(tmpPy, oneGo, 'utf8');
  try {
    execFileSync('python3', ['-m', 'py_compile', tmpPy], { stdio: 'pipe' });
    // Quick Python smoke check for _even_dims on odd 1020x1431
    execFileSync(
      'python3',
      [
        '-c',
        `ns={}; src=open(${JSON.stringify(tmpPy)}).read(); idx=src.find("def _even_dims("); end=src.find("\\n\\n", idx); exec(src[idx:end], ns); assert ns["_even_dims"](1020, 1431) == (1020, 1430)`,
      ],
      { stdio: 'pipe' },
    );
  } finally {
    fs.rmSync(tmpPy, { force: true });
  }
});

test('Update #10: VHS_glitch_transition, frame-exact scene cuts, linked glitch SFX, and smart music dynamics', () => {
  const tpl = {
    ...DEFAULT_SHORTS_TEMPLATE,
    width: 1080,
    height: 1920,
    videoStyleId: VHS2_FILM_STRIP_STYLE.id,
    videoFrameMode: 'manual' as const,
    videoFit: 'contain' as const,
    bgMusicSmartMode: 'both' as const,
    bgMusicDuckLevel: 0.25,
    vhsGlitchSfxVolume: 0.65,
  };
  const oneGo = generateColabOneGoEngine(DEFAULT_CONFIG, tpl, {
    mainFilename: 'sermon.mp4',
    mainDriveColabPath: '/content/drive/MyDrive/demo/sermon.mp4',
    videoStyle: VHS2_FILM_STRIP_STYLE,
    bgMusicFilename: 'nasheed.mp3',
    bgMusicDriveColabPath: '/content/drive/MyDrive/EQ_ASS_Music/nasheed.mp3',
    bgMusicSmartMode: 'both',
    bgMusicDuckLevel: 0.25,
    bgMusicAutomation: [
      { start_sec: 0, end_sec: 6, gain: 0.45, mood_cue: 'duck', reason: 'Opening speech' },
      { start_sec: 6, end_sec: 12, gain: 1.15, mood_cue: 'swell', reason: 'Breath pause' },
    ],
    vhsGlitchSfxVolume: 0.65,
  });

  // Canonical reusable VHS_glitch_transition & config fields
  assert.ok(oneGo.includes('def VHS_glitch_transition('), 'Must define canonical VHS_glitch_transition');
  assert.ok(oneGo.includes('def _snap_to_frame('), 'Must include exact frame snapping helper');
  assert.ok(oneGo.includes('def _synth_vhs_glitch_sfx_wav('), 'Must include linked VHS glitch SFX synthesizer');
  assert.ok(oneGo.includes('def _extract_scene_cut_times_from_json('), 'Must extract facetrack scene cuts independent of frame mode');
  assert.ok(oneGo.includes('def _build_music_automation_volume_expr('), 'Must build FFmpeg volume automation expressions');
  assert.ok(oneGo.includes('sidechaincompress='), 'Smart music python/both mode must use sidechaincompress');
  assert.ok(oneGo.includes('adelay='), 'Glitch SFX must be aligned with adelay');
  assert.match(oneGo, /"bg_music_smart_mode":\s*"both"/);
  assert.match(oneGo, /"bg_music_duck_level":\s*0\.25/);
  assert.match(oneGo, /"vhs_glitch_sfx_volume":\s*0\.65/);
  assert.ok(oneGo.includes('"mood_cue": "swell"'), 'Embedded automation curve must survive into ONE-GO manifest');

  // Verify Python compiles and runtime helpers behave properly
  const tmpPy = path.join(os.tmpdir(), `vhs2_u10_${Date.now()}.py`);
  const tmpWav = path.join(os.tmpdir(), `vhs2_u10_sfx_${Date.now()}.wav`);
  const tmpJson = path.join(os.tmpdir(), `vhs2_u10_cuts_${Date.now()}.json`);
  fs.writeFileSync(tmpPy, oneGo, 'utf8');
  fs.writeFileSync(
    tmpJson,
    JSON.stringify({
      scenes: [
        { start: 0.0, end: 4.02 },
        { start: 4.02, end: 9.51 },
        { start: 9.51, end: 15.0 },
      ],
    }),
    'utf8',
  );
  try {
    execFileSync('python3', ['-m', 'py_compile', tmpPy], { stdio: 'pipe' });
    const pyCheck = `
import ast, os, wave, json
from pathlib import Path
src = open(${JSON.stringify(tmpPy)}).read()
tree = ast.parse(src)
wanted = {"_snap_to_frame", "_synth_vhs_glitch_sfx_wav", "_extract_scene_cut_times_from_json", "_build_music_automation_volume_expr"}
ns = {"os": os, "json": json, "wave": wave, "Path": Path}
for node in tree.body:
    if isinstance(node, ast.FunctionDef) and node.name in wanted:
        exec(compile(ast.Module(body=[node], type_ignores=[]), "<test>", "exec"), ns)

# 1. Exact frame snap
frame_idx, exact_t = ns["_snap_to_frame"](4.02, 30)
assert frame_idx == round(4.02 * 30) and abs(exact_t - frame_idx / 30.0) < 1e-9

# 2. Facetrack JSON scene cuts (should skip t=0 and return exact snapped cuts)
cuts = ns["_extract_scene_cut_times_from_json"](${JSON.stringify(tmpJson)}, 15.0, fps=30)
assert len(cuts) == 2, f"expected 2 cuts, got {cuts}"
assert abs(cuts[0] - 4.0333) < 0.02 and abs(cuts[1] - 9.5) < 0.02

# 3. Music automation expression escapes commas for FFmpeg filter_complex
expr = ns["_build_music_automation_volume_expr"](
    [{"start_sec": 0, "end_sec": 4, "gain": 0.5}, {"start_sec": 4, "end_sec": 10, "gain": 1.0}],
    0.25,
)
assert "between(t\\\\," in expr and "lt(t\\\\," in expr, f"unexpected expr: {expr}"

# 4. Glitch SFX WAV synthesis (if numpy available in test env)
try:
    import numpy as np
    ns["np"] = np
    out = ns["_synth_vhs_glitch_sfx_wav"](${JSON.stringify(tmpWav)}, dur_sec=0.45, seed=7)
    assert out == ${JSON.stringify(tmpWav)} and os.path.isfile(out)
    with wave.open(out, "rb") as w:
        assert w.getframerate() == 44100 and w.getnframes() > 10000
except ImportError:
    pass
`;
    execFileSync('python3', ['-c', pyCheck], { stdio: 'pipe' });
  } finally {
    fs.rmSync(tmpPy, { force: true });
    fs.rmSync(tmpWav, { force: true });
    fs.rmSync(tmpJson, { force: true });
  }
});

test('Update #11: ONE-GO embeds channel.ass & subtitle.ass cleanly, resolves them directly in local work_dir, clears stale merged ASS, and logs [ONE-GO ASS]', () => {
  const customChAss = `[Script Info]\nPlayResX: 1080\nPlayResY: 1920\n[V4+ Styles]\nStyle: CustomMain,IRANSansX,50,&H00FFE0AA,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,1.5,0,1,3,2,5,10,10,10,1\n[Events]\nDialogue: 6,0:00:00.00,0:00:10.00,CustomMain,,0,0,0,,{\\an5\\pos(540,1660)}My Channel\n`;
  const subAss = `[Script Info]\nPlayResX: 1080\nPlayResY: 1920\n[V4+ Styles]\nStyle: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,2,1,2,20,20,80,1\n[Events]\nDialogue: 10,0:00:00.00,0:00:03.00,Default,,0,0,0,,Hello Sub\n`;

  const oneGo = generateColabOneGoEngine(DEFAULT_CONFIG, { ...DEFAULT_SHORTS_TEMPLATE, showHandle: true }, {
    mainFilename: 'clip.mp4',
    mainDriveColabPath: '/content/drive/MyDrive/demo/clip.mp4',
    videoStyle: VHS2_FILM_STRIP_STYLE,
    includeSubtitlesInRender: true,
    embeddedChannelAssText: customChAss,
    embeddedSubtitleAssText: subAss,
    assBurnMode: 'merged',
  });

  assert.ok(oneGo.includes('ONE_GO_HAS_EMBEDDED_CHANNEL = True'));
  assert.ok(oneGo.includes('ONE_GO_HAS_EMBEDDED_SUB = True'));
  assert.ok(oneGo.includes('"channel.ass":'));
  assert.ok(oneGo.includes('"subtitle.ass":'));
  assert.ok(oneGo.includes('str((work_dir_path / ONE_GO_CH_ASS_NAME).resolve())'));
  assert.ok(oneGo.includes('str((work_dir_path / ONE_GO_SUB_ASS_NAME).resolve())'));
  assert.ok(oneGo.includes('[ONE-GO ASS] Ready merged file'));
  // Ensure VHS_glitch_transition remains intact and untouched
  assert.ok(oneGo.includes('def VHS_glitch_transition('));
});

test('ONE-GO single-frame preview toggle emits preview code only when enabled and omits it completely when disabled', () => {
  const fullRender = generateColabOneGoEngine(DEFAULT_CONFIG, DEFAULT_SHORTS_TEMPLATE, {
    mainFilename: 'clip.mp4',
    mainDriveColabPath: '/content/drive/MyDrive/demo/clip.mp4',
    videoStyle: VHS2_FILM_STRIP_STYLE,
    oneGoPreviewOnly: false,
    oneGoPreviewTimeSec: 4.5,
  });
  assert.ok(fullRender.includes('final_mp4 = run_shorts_render(CONFIG)'));
  assert.ok(!fullRender.includes('one_go_frame_preview.png'));
  assert.ok(!fullRender.includes('[ONE-GO PREVIEW]'));
  assert.ok(!fullRender.includes('_preview_png = render_preview_frame('));
  assert.ok(!fullRender.includes('preview_only'));
  assert.doesNotMatch(fullRender, /#@\s*param/i);

  const previewOnly = generateColabOneGoEngine(DEFAULT_CONFIG, DEFAULT_SHORTS_TEMPLATE, {
    mainFilename: 'clip.mp4',
    mainDriveColabPath: '/content/drive/MyDrive/demo/clip.mp4',
    videoStyle: VHS2_FILM_STRIP_STYLE,
    oneGoPreviewOnly: true,
    oneGoPreviewTimeSec: 4.5,
  });
  assert.ok(previewOnly.includes('preview_only = True #@param {type:"boolean"}'));
  assert.ok(previewOnly.includes('preview_time_sec = 4.50 #@param {type:"number"}'));
  assert.ok(previewOnly.includes('if preview_only:'));
  assert.ok(previewOnly.includes('_preview_png = render_preview_frame(CONFIG, float(preview_time_sec),'));
  assert.ok(previewOnly.includes('one_go_frame_preview.png'));
  assert.ok(previewOnly.includes('[ONE-GO PREVIEW]'));
  assert.ok(previewOnly.includes('from IPython.display import display as _ipy_display, Image as _IPyImage'));
  assert.ok(previewOnly.includes('else:\n    final_mp4 = run_shorts_render(CONFIG)'));

  const tmpPy = path.join(os.tmpdir(), `one_go_preview_${Date.now()}.py`);
  fs.writeFileSync(tmpPy, previewOnly, 'utf8');
  try {
    execFileSync('python3', ['-m', 'py_compile', tmpPy], { stdio: 'pipe' });
  } finally {
    fs.rmSync(tmpPy, { force: true });
  }
});

test('transition markers emit apply_bokeh_transition_markers with exact Bokeh 1/2 Drive IDs without touching VHS_glitch_transition', () => {
  const script = generateColabOneGoEngine(DEFAULT_CONFIG, DEFAULT_SHORTS_TEMPLATE, {
    mainFilename: 'clip.mp4',
    mainDriveColabPath: '/content/drive/MyDrive/demo/clip.mp4',
    videoStyle: VHS2_FILM_STRIP_STYLE,
    transitionMarkers: [{ id: 'trm_1', timeSec: 4.2, tag: '#Bokeh', transitionId: 'builtin-bokeh-03' }],
    transitionsBank: [
      {
        id: 'builtin-bokeh-03',
        name: 'Bokeh Transition 03',
        tag: '#Bokeh',
        kind: 'bokeh-overlay',
        durationSec: 3.67,
        cutOffsetSec: 1.668,
        assets: [
          {
            id: 'bokeh-01',
            label: 'Bokeh 01 (V4)',
            url: 'https://drive.google.com/file/d/1ZL1XauMD-jI0qcvoxF1J4b_-Ta2Pk7Qv/view?usp=sharing',
            driveFileId: '1ZL1XauMD-jI0qcvoxF1J4b_-Ta2Pk7Qv',
            blendMode: 'screen',
            blendModeCode: 22,
            opacityStart: 100,
            opacityEnd: 100,
            role: 'overlay',
          },
          {
            id: 'bokeh-02',
            label: 'Bokeh 02 (V3)',
            url: 'https://drive.google.com/file/d/1q0rDGYVYAavaI--fp0-aCzWttUh_EI5k/view?usp=sharing',
            driveFileId: '1q0rDGYVYAavaI--fp0-aCzWttUh_EI5k',
            blendMode: 'screen',
            blendModeCode: 22,
            opacityStart: 0,
            opacityEnd: 100,
            fadeInFrames: 15,
            role: 'overlay',
          },
        ],
      },
    ],
  });

  assert.ok(script.includes('def apply_bokeh_transition_markers('));
  assert.ok(script.includes('final_mp4 = apply_bokeh_transition_markers(final_mp4, CONFIG)'));
  assert.ok(script.includes('1ZL1XauMD-jI0qcvoxF1J4b_-Ta2Pk7Qv'));
  assert.ok(script.includes('1q0rDGYVYAavaI--fp0-aCzWttUh_EI5k'));
  assert.ok(script.includes('#Bokeh'));
  assert.ok(script.includes('def VHS_glitch_transition('));

  const tmpPy = path.join(os.tmpdir(), `bokeh_tr_${Date.now()}.py`);
  fs.writeFileSync(tmpPy, script, 'utf8');
  try {
    execFileSync('python3', ['-m', 'py_compile', tmpPy], { stdio: 'pipe' });
  } finally {
    fs.rmSync(tmpPy, { force: true });
  }
});

test('4 new equalizer styles emit valid ASS vector drawings and are registered in THEME_PRESETS', async () => {
  const { THEME_PRESETS } = await import('../types/equalizer');
  const { buildFrameDrawings } = await import('./assGenerator');
  const expectedStyles = ['segmented-led', 'dual-wave', 'dot-matrix', 'pulse-ring'] as const;
  const sampleFrame = {
    time: 0,
    values: Array.from({ length: 16 }, (_, i) => 0.25 + 0.55 * Math.sin(i * 0.4)),
    peaks: Array.from({ length: 16 }, (_, i) => 0.45 + 0.45 * Math.sin(i * 0.4)),
  };

  for (const style of expectedStyles) {
    const preset = THEME_PRESETS.find((t) => t.patch.style === style);
    assert.ok(preset, `Missing THEME_PRESETS entry for style "${style}"`);
    const cfg = { ...DEFAULT_CONFIG, ...preset.patch, bandCount: 16 };
    const { primary, secondary } = buildFrameDrawings(sampleFrame, cfg);
    assert.ok(primary.startsWith('m '), `Expected primary ASS path for "${style}" to start with "m "`);
    assert.ok(secondary.length === 0 || secondary.startsWith('m '), `Invalid secondary ASS path for "${style}"`);
  }
});

test('One-Go Colab burnMode=none still builds EQ/subtitle/merged .ass and skips FFmpeg ass= burn', () => {
  const script = generateColabOneGoEngine(DEFAULT_CONFIG, DEFAULT_SHORTS_TEMPLATE, {
    mainFilename: 'speaker_clip.mp4',
    assBurnMode: 'none',
    includeAssInRender: false,
    includeSubtitlesInRender: false,
    embeddedSubtitleAssText: '[Script Info]\nScriptType: v4.00+\n[Events]\nDialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,Hello\n',
  });

  // Strict ASCII requirement
  assert.ok(/^[\x00-\x7F]*$/.test(script), 'One-Go script must remain 100% pure ASCII');
  assert.match(script, /"ass_burn_mode":\s*"none"/);
  assert.match(script, /"build_ass_without_burn":\s*True/);
  assert.match(script, /"generate_eq_ass":\s*True/);
  assert.match(script, /"eq_ass_path":\s*"[^"]*_equalizer\.ass"/);
  assert.match(script, /"subtitle_ass_path":\s*"[^"]*subtitle\.ass"/);
  assert.match(script, /"merged_ass_path":\s*"[^"]*merged_eq_and_subs\.ass"/);
  assert.ok(script.includes('skip_ass_burn = burn_mode_str == "none"'));
  assert.ok(script.includes('CONFIG.get("build_ass_without_burn")'));

  const tmpPy = path.join(os.tmpdir(), `onego_noburn_${Date.now()}.py`);
  fs.writeFileSync(tmpPy, script, 'utf8');
  try {
    execFileSync('python3', ['-m', 'py_compile', tmpPy], { stdio: 'pipe' });
  } finally {
    fs.rmSync(tmpPy, { force: true });
  }
});

