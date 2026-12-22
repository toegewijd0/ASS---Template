import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_CONFIG } from '../types/equalizer.ts';
import { computeShortsCardLayout, DEFAULT_SHORTS_TEMPLATE } from '../types/template.ts';
import {
  computeVideoCropRect,
  parseGeneralDataJson,
  resolveFaceTargetAtTime,
} from './faceFraming.ts';
import {
  generateColabCell,
  generateColabNotebook,
  generateFlaskApp,
} from './pythonGenerator.ts';

test('computeShortsCardLayout keeps card, video slot, and controls strictly inside 1080x1920', () => {
  const layout = computeShortsCardLayout(DEFAULT_SHORTS_TEMPLATE);
  assert.ok(layout.card.x >= 0);
  assert.ok(layout.card.y >= 0);
  assert.ok(layout.card.x + layout.card.w <= DEFAULT_SHORTS_TEMPLATE.width);
  assert.ok(layout.card.y + layout.card.h <= DEFAULT_SHORTS_TEMPLATE.height);

  assert.ok(layout.video.x > layout.card.x);
  assert.ok(layout.video.y > layout.card.y);
  assert.ok(layout.video.x + layout.video.w < layout.controls.x);
  assert.ok(layout.controls.x + layout.controls.w < layout.card.x + layout.card.w);

  assert.ok(layout.volKnobX >= layout.volTrack.x);
  assert.ok(layout.volKnobX <= layout.volTrack.x + layout.volTrack.w);
});

test('parseGeneralDataJson parses multi-scene speaker face tracks and switches across scene cuts', () => {
  const sample = {
    width: 1920,
    height: 1080,
    scenes: [
      {
        start: 0,
        end: 3.5,
        faces: [
          { bbox: [100, 100, 120, 120], score: 0.6 },
          { bbox: [1100, 140, 260, 260], is_speaker: true, score: 0.95 },
        ],
      },
      {
        start: 3.5,
        end: 8.0,
        speaker_box: { x: 240, y: 120, w: 220, h: 220 },
      },
    ],
  };
  const parsed = parseGeneralDataJson(sample, 'general_data.json');
  assert.equal(parsed.sceneCount, 2);
  assert.equal(parsed.targets.length, 2);
  assert.equal(parsed.warning, undefined);

  const s0 = resolveFaceTargetAtTime(parsed, 1.2);
  const s1 = resolveFaceTargetAtTime(parsed, 4.5);
  assert.ok(s0 && s0.cx > 0.55); // right-side active speaker in scene 0
  assert.ok(s1 && s1.cx < 0.3); // left-side speaker in scene 1
});

test('computeVideoCropRect stays clamped for both auto-face and manual pan/zoom', () => {
  const manualCrop = computeVideoCropRect({
    srcW: 1920,
    srcH: 1080,
    dstW: 420,
    dstH: 452,
    zoom: 1.5,
    offsetXPercent: 100,
    offsetYPercent: -100,
  });
  assert.ok(manualCrop.sx >= 0 && manualCrop.sx + manualCrop.sw <= 1920.01);
  assert.ok(manualCrop.sy >= 0 && manualCrop.sy + manualCrop.sh <= 1080.01);
  assert.equal(Math.round(manualCrop.sy), 0);

  const faceCrop = computeVideoCropRect({
    srcW: 1920,
    srcH: 1080,
    dstW: 420,
    dstH: 452,
    zoom: 1.0,
    offsetXPercent: 0,
    offsetYPercent: 0,
    autoFaceTarget: { startTime: 0, endTime: 5, cx: 0.78, cy: 0.35, sceneIndex: 0 },
  });
  assert.ok(faceCrop.sx > 700);
  assert.ok(faceCrop.sx + faceCrop.sw <= 1920.01);
});

test('generateColabCell embeds synced EQ, theme_preset selector, auto-face & manual #@param controls', () => {
  const customEq = { ...DEFAULT_CONFIG, bandCount: 44, style: 'diamonds' as const, primaryColor: '#DCE8F7' };
  const customTpl = {
    ...DEFAULT_SHORTS_TEMPLATE,
    deviceLabel: 'Studio "Pro"',
    handleText: 'MYCHANNEL',
    cardOpacity: 0.46,
    videoFrameMode: 'auto-face' as const,
    videoZoom: 1.25,
    videoOffsetX: 16,
  };
  const code = generateColabCell(customEq, customTpl);
  assert.match(code, /theme_preset = "custom" #@param \["custom", "horizon-pearl"/);
  assert.match(code, /eq_style = "diamonds" #@param/);
  assert.match(code, /band_count = 44 #@param/);
  assert.match(code, /general_data_json_path = "" #@param/);
  assert.match(code, /video_frame_mode = "auto-face" #@param \["manual", "auto-face"\]/);
  assert.match(code, /video_zoom = 1\.25 #@param/);
  assert.match(code, /video_offset_x_pct = 16 #@param/);
  assert.match(code, /device_label = "Studio \\"Pro\\"" #@param/);
  assert.match(code, /handle_text = "MYCHANNEL" #@param/);
});

test('generateColabNotebook produces valid nbformat 4 JSON', () => {
  const raw = generateColabNotebook(DEFAULT_CONFIG, DEFAULT_SHORTS_TEMPLATE);
  const parsed = JSON.parse(raw) as { nbformat: number; cells: Array<{ cell_type: string; source: string[] }> };
  assert.equal(parsed.nbformat, 4);
  assert.ok(parsed.cells.length >= 2);
  assert.equal(parsed.cells[1].cell_type, 'code');
  assert.ok(parsed.cells[1].source.join('').includes('theme_preset'));
});

test('generated Colab cell and Flask app pass python3 -m py_compile', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ass-eq-pycheck-'));
  try {
    const colabPath = path.join(tmpDir, 'colab_cell.py');
    const flaskPath = path.join(tmpDir, 'ass_eq_flask.py');
    fs.writeFileSync(
      colabPath,
      generateColabCell(
        { ...DEFAULT_CONFIG, styleName: 'My_EQ"1' },
        { ...DEFAULT_SHORTS_TEMPLATE, deviceLabel: 'AirPods "Max"', handleText: 'TEST_HANDLE', videoFrameMode: 'auto-face' },
      ),
      'utf8',
    );
    fs.writeFileSync(flaskPath, generateFlaskApp(DEFAULT_CONFIG, DEFAULT_SHORTS_TEMPLATE), 'utf8');

    execFileSync('python3', ['-m', 'py_compile', colabPath, flaskPath], { stdio: 'pipe' });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
