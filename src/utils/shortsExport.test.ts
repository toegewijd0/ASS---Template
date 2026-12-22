import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_CONFIG } from '../types/equalizer';
import { DEFAULT_SHORTS_TEMPLATE } from '../types/template';
import {
  buildShortsSpec,
  generateShortsAiPrompt,
  generateShortsFfmpegCommand,
  generateShortsPythonScript,
} from './shortsExport';

test('buildShortsSpec includes exact canvas, glass card, main video slot, and layer order', () => {
  const spec = buildShortsSpec(DEFAULT_CONFIG, DEFAULT_SHORTS_TEMPLATE, {
    bgFilename: 'beach.mp4',
    bgIsVideo: true,
    mainFilename: 'speaker.mp4',
    mainIsVideo: true,
    durationSec: 18.5,
  });

  assert.equal(spec.canvas.width, 1080);
  assert.equal(spec.canvas.height, 1920);
  assert.equal(spec.canvas.durationSec, 18.5);
  assert.equal(spec.files.background, 'beach.mp4');
  assert.equal(spec.files.backgroundType, 'video');
  assert.equal(spec.files.mainVideo, 'speaker.mp4');
  assert.ok(spec.glassCard.w > 0 && spec.glassCard.h > 0);
  assert.ok(spec.mainVideoFrame.w > 0 && spec.mainVideoFrame.h > 0);
  assert.ok(spec.layersOrderBottomToTop.length >= 4);
});

test('generateShortsFfmpegCommand emits filter_complex for both Windows and Bash', () => {
  const winCmd = generateShortsFfmpegCommand(
    DEFAULT_CONFIG,
    { ...DEFAULT_SHORTS_TEMPLATE, videoFrameMode: 'manual', videoZoom: 1.25, videoOffsetX: -20 },
    {
      bgFilename: 'bg.jpg',
      bgIsVideo: false,
      mainFilename: 'talk.mp4',
      mainIsVideo: true,
      durationSec: 12,
    },
    'windows',
  );
  assert.match(winCmd, /ffmpeg -y \^/);
  assert.match(winCmd, /-filter_complex/);
  assert.match(winCmd, /overlay=/);
  assert.match(winCmd, /talk\.mp4/);
  assert.match(winCmd, /bg\.jpg/);
  assert.match(winCmd, /1\.25/);

  const bashCmd = generateShortsFfmpegCommand(
    DEFAULT_CONFIG,
    { ...DEFAULT_SHORTS_TEMPLATE, videoFrameMode: 'auto-face' },
    {
      bgFilename: 'bg.mp4',
      bgIsVideo: true,
      mainFilename: 'talk.mp4',
      mainIsVideo: true,
      durationSec: 10,
      faceTargets: [
        { startTime: 0, endTime: 5, cx: 0.35, cy: 0.4, sceneIndex: 0 },
        { startTime: 5, endTime: 10, cx: 0.72, cy: 0.38, sceneIndex: 1 },
      ],
    },
    'bash',
  );
  assert.match(bashCmd, /-stream_loop -1/);
  assert.match(bashCmd, /trim=start=0\.00:end=5\.00/);
  assert.match(bashCmd, /concat=n=2:v=1:a=0/);
});

test('generateShortsPythonScript produces syntactically valid Python 3', () => {
  const script = generateShortsPythonScript(DEFAULT_CONFIG, DEFAULT_SHORTS_TEMPLATE, {
    bgFilename: 'bg.jpg',
    mainFilename: 'clip.mp4',
    mainIsVideo: true,
    durationSec: 9.5,
  });
  const tmpFile = path.join(os.tmpdir(), `shorts_render_test_${Date.now()}.py`);
  fs.writeFileSync(tmpFile, script, 'utf8');
  try {
    execFileSync('python3', ['-m', 'py_compile', tmpFile], { stdio: 'pipe' });
  } finally {
    fs.unlinkSync(tmpFile);
  }
});

test('generateShortsAiPrompt contains JSON spec and exact filenames', () => {
  const prompt = generateShortsAiPrompt(DEFAULT_CONFIG, DEFAULT_SHORTS_TEMPLATE, {
    bgFilename: 'sunset.png',
    mainFilename: 'podcast.mp4',
    mainIsVideo: true,
  });
  assert.match(prompt, /sunset\.png/);
  assert.match(prompt, /podcast\.mp4/);
  assert.match(prompt, /```json/);
  assert.match(prompt, /ass-eq-studio-shorts-spec\/v1/);
});
