import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_CONFIG } from '../types/equalizer.ts';
import { computeShortsCardLayout, DEFAULT_SHORTS_TEMPLATE } from '../types/template.ts';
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

  // Left video frame stays inside card and does not overlap right controls
  assert.ok(layout.video.x > layout.card.x);
  assert.ok(layout.video.y > layout.card.y);
  assert.ok(layout.video.x + layout.video.w < layout.controls.x);
  assert.ok(layout.controls.x + layout.controls.w < layout.card.x + layout.card.w);

  // Volume knob stays inside volume track
  assert.ok(layout.volKnobX >= layout.volTrack.x);
  assert.ok(layout.volKnobX <= layout.volTrack.x + layout.volTrack.w);
});

test('generateColabCell embeds synced EQ + Shorts #@param settings safely', () => {
  const customEq = { ...DEFAULT_CONFIG, bandCount: 44, style: 'diamonds' as const, primaryColor: '#DCE8F7' };
  const customTpl = {
    ...DEFAULT_SHORTS_TEMPLATE,
    deviceLabel: 'Studio "Pro"',
    handleText: 'MYCHANNEL',
    cardOpacity: 0.46,
  };
  const code = generateColabCell(customEq, customTpl);
  assert.match(code, /eq_style = "diamonds" #@param/);
  assert.match(code, /band_count = 44 #@param/);
  assert.match(code, /primary_color = "#DCE8F7" #@param/);
  assert.match(code, /device_label = "Studio \\"Pro\\"" #@param/);
  assert.match(code, /handle_text = "MYCHANNEL" #@param/);
  assert.match(code, /card_opacity = 0\.46 #@param/);
});

test('generateColabNotebook produces valid nbformat 4 JSON', () => {
  const raw = generateColabNotebook(DEFAULT_CONFIG, DEFAULT_SHORTS_TEMPLATE);
  const parsed = JSON.parse(raw) as { nbformat: number; cells: Array<{ cell_type: string; source: string[] }> };
  assert.equal(parsed.nbformat, 4);
  assert.ok(parsed.cells.length >= 2);
  assert.equal(parsed.cells[1].cell_type, 'code');
  assert.ok(parsed.cells[1].source.join('').includes('#@param'));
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
        { ...DEFAULT_SHORTS_TEMPLATE, deviceLabel: 'AirPods "Max"', handleText: 'TEST_HANDLE' },
      ),
      'utf8',
    );
    fs.writeFileSync(flaskPath, generateFlaskApp(DEFAULT_CONFIG, DEFAULT_SHORTS_TEMPLATE), 'utf8');

    execFileSync('python3', ['-m', 'py_compile', colabPath, flaskPath], { stdio: 'pipe' });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
