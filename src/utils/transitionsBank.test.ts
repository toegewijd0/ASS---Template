import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BOKEH_1_DRIVE_URL,
  BOKEH_2_DRIVE_URL,
  BOKEH_PREVIEW_URL,
  createTransitionMarker,
  DEFAULT_BOKEH_TRANSITION,
  extractGoogleDriveFileId,
  mergeTransitionsBanks,
  normalizeTransitionTag,
  resolveTransitionByTag,
  sortTransitionMarkers,
} from './transitionsBank';

test('DEFAULT_BOKEH_TRANSITION uses exact provided Drive URLs and #Bokeh tag', () => {
  assert.equal(DEFAULT_BOKEH_TRANSITION.tag, '#Bokeh');
  assert.equal(DEFAULT_BOKEH_TRANSITION.assets.length, 2);
  assert.equal(DEFAULT_BOKEH_TRANSITION.assets[0].url, BOKEH_1_DRIVE_URL);
  assert.equal(DEFAULT_BOKEH_TRANSITION.assets[0].driveFileId, '1ZL1XauMD-jI0qcvoxF1J4b_-Ta2Pk7Qv');
  assert.equal(DEFAULT_BOKEH_TRANSITION.assets[1].url, BOKEH_2_DRIVE_URL);
  assert.equal(DEFAULT_BOKEH_TRANSITION.assets[1].driveFileId, '1q0rDGYVYAavaI--fp0-aCzWttUh_EI5k');
  assert.equal(DEFAULT_BOKEH_TRANSITION.assets[0].blendMode, 'screen');
  assert.equal(DEFAULT_BOKEH_TRANSITION.assets[1].fadeInFrames, 15);
  assert.equal(DEFAULT_BOKEH_TRANSITION.params?.brightnessPeak, 100);
  assert.equal(DEFAULT_BOKEH_TRANSITION.params?.blurPeak, 50);
  assert.equal(DEFAULT_BOKEH_TRANSITION.params?.contrast, 50);
  assert.equal(DEFAULT_BOKEH_TRANSITION.previewUrl, BOKEH_PREVIEW_URL);
  assert.equal(DEFAULT_BOKEH_TRANSITION.previewType, 'video');
});

test('normalizeTransitionTag and resolveTransitionByTag match case-insensitively', () => {
  assert.equal(normalizeTransitionTag('bokeh'), '#bokeh');
  assert.equal(normalizeTransitionTag('##Soft Flash!'), '#SoftFlash');
  assert.equal(extractGoogleDriveFileId('https://drive.google.com/open?id=1ZL1XauMD-jI0qcvoxF1J4b_-Ta2Pk7Qv'), '1ZL1XauMD-jI0qcvoxF1J4b_-Ta2Pk7Qv');
  const found = resolveTransitionByTag([DEFAULT_BOKEH_TRANSITION], 'bokeh');
  assert.equal(found?.id, 'builtin-bokeh-03');
  assert.equal(found?.tag, '#Bokeh');
});

test('mergeTransitionsBanks preserves built-in #Bokeh + Glitch + Strobe packs, aiDescription, and adds custom presets', () => {
  const merged = mergeTransitionsBanks([
    {
      id: 'custom-whip',
      name: 'Whip Pan',
      tag: 'WhipPan',
      effectKind: 'transition',
      kind: 'custom',
      description: 'Fast lateral whip',
      durationSec: 0.45,
      cutOffsetSec: 0.22,
      assets: [],
    },
    {
      id: 'custom-leak',
      name: 'Amber Light Leak',
      tag: '#LightLeak',
      effectKind: 'overlay',
      kind: 'overlay-footage',
      description: 'Soft warm leak',
      aiDescription: '[OVERLAY] warm amber flare screen blend',
      durationSec: 4.0,
      cutOffsetSec: 0,
      assets: [],
    },
    // Built-in metadata cannot be overwritten, but hidden aiDescription IS preserved
    {
      id: 'builtin-bokeh-03',
      name: 'Corrupted',
      tag: '#Bad',
      kind: 'custom',
      aiDescription: '[TRANSITION] bokeh flash screen 1080p',
      assets: [],
    },
    {
      id: 'builtin-glitch-01',
      name: 'Glitch 01',
      tag: '#Glitch01',
      kind: 'glitch-procedural',
      previewUrl: 'https://example.com/glitch01.mp4',
      assets: [],
    },
  ]);
  assert.equal(merged.length, 28); // 1 Bokeh + 10 Glitch + 15 Strobe + 2 custom
  assert.equal(merged[0].tag, '#Bokeh');
  assert.equal(merged[0].previewUrl, BOKEH_PREVIEW_URL);
  assert.equal(merged[0].aiDescription, '[TRANSITION] bokeh flash screen 1080p');
  assert.ok(merged.some((t) => t.tag === '#Glitch01' && t.previewUrl === 'https://example.com/glitch01.mp4' && t.previewType === 'video'));
  assert.ok(merged.some((t) => t.tag === '#Glitch10'));
  assert.ok(merged.some((t) => t.tag === '#Strobe01'));
  assert.ok(merged.some((t) => t.tag === '#Strobe15'));
  assert.ok(merged.some((t) => t.tag === '#WhipPan'));
  assert.ok(merged.some((t) => t.tag === '#LightLeak' && t.effectKind === 'overlay'));
});

test('createTransitionMarker resolves canonical tag and sortTransitionMarkers orders chronologically', () => {
  const m1 = createTransitionMarker(4.25, 'bokeh', [DEFAULT_BOKEH_TRANSITION]);
  const m2 = createTransitionMarker(1.5, '#Bokeh', [DEFAULT_BOKEH_TRANSITION]);
  assert.equal(m1.tag, '#Bokeh');
  assert.equal(m1.transitionId, 'builtin-bokeh-03');
  const sorted = sortTransitionMarkers([m1, m2]);
  assert.equal(sorted[0].timeSec, 1.5);
  assert.equal(sorted[1].timeSec, 4.25);
});
