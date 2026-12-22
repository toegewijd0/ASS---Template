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

test('generateColabRenderEngine emits valid Python 3 with ASS---Template URL, style_cache, and 5.0x zoom slider', () => {
  assert.equal(GITHUB_REPO_URL, 'https://github.com/toegewijd0/ASS---Template');
  const cell = generateColabRenderEngine(
    DEFAULT_CONFIG,
    { ...DEFAULT_SHORTS_TEMPLATE, bgMode: 'motion', motionBgStyle: 'aurora-silk', videoZoom: 5.0 },
    { mainFilename: 'speaker.mp4', mainIsVideo: true, durationSec: 15 },
  );
  assert.ok(cell.includes('https://github.com/toegewijd0/ASS---Template'));
  assert.match(cell, /#@param \{type:"slider", min:1\.0, max:5\.0, step:0\.05\}/);
  assert.match(cell, /style_preset = "veryslow"/);
  assert.match(cell, /style_crf = 30/);
  assert.match(cell, /main_preset = "veryslow"/);
  assert.match(cell, /main_crf = 30/);
  assert.match(cell, /clone_github_repo/);
  assert.match(cell, /temp_audio/);
  assert.match(cell, /style_cache/);
  for (const preset of MOTION_BG_PRESETS) {
    assert.ok(cell.includes(preset.id), `missing motion style in Colab: ${preset.id}`);
  }
  const tmpFile = path.join(os.tmpdir(), `shorts_colab_engine_${Date.now()}.py`);
  fs.writeFileSync(tmpFile, cell, 'utf8');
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

