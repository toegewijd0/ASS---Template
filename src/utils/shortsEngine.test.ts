import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_CONFIG } from '../types/equalizer';
import { DEFAULT_SHORTS_TEMPLATE } from '../types/template';
import { computeVideoCropRect } from './faceFraming';
import { MOTION_BG_PRESETS } from './motionBackgrounds';
import {
  buildStyleCacheFilename,
  GITHUB_REPO_URL,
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
  assert.match(cell, /\[CACHE HIT SRT\]/);
  assert.match(cell, /\[CACHE HIT SUB\.ASS\]/);
  assert.match(cell, /\[SKIP EQ GEN\]/);
  assert.match(cell, /\[SKIP SRT GEN\]/);
  assert.match(cell, /\[FONTS WARNING\]/);
  assert.match(cell, /PROTECTED_CACHE_DIRS = \("style_cache", "fonts"\)/);
  assert.match(cell, /def _merge_dir_add_only\(/);
  assert.match(cell, /def _sync_repo_non_destructive\(/);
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

