import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SHORTS_TEMPLATE } from '../types/template';
import {
  addCustomPreset,
  buildSectionResetPatch,
  deleteCustomPreset,
  exportStylePresetsJson,
  getEffectiveDefaultForStyle,
  importStylePresetsJson,
  resetDefaultPreset,
  SIDEBAR_SECTION_KEYS,
  updateCustomPreset,
  upsertDefaultPreset,
} from './stylePresets';

test('upsertDefaultPreset and resetDefaultPreset manage editable per-style defaults', () => {
  const styleId = 'modern-glass-card';
  const modified = { ...DEFAULT_SHORTS_TEMPLATE, videoStyleId: styleId, cardOpacity: 0.77, handleText: 'CUSTOM' };
  const store = upsertDefaultPreset({}, styleId, modified);

  const eff = getEffectiveDefaultForStyle(store, styleId);
  assert.equal(eff.cardOpacity, 0.77);
  assert.equal(eff.handleText, 'CUSTOM');

  const cardPatch = buildSectionResetPatch('card', store, styleId, eff.width, eff.height);
  assert.equal(cardPatch.cardOpacity, 0.77);
  assert.equal('handleText' in cardPatch, false);

  const reverted = resetDefaultPreset(store, styleId);
  const effReverted = getEffectiveDefaultForStyle(reverted, styleId);
  assert.equal(effReverted.cardOpacity, DEFAULT_SHORTS_TEMPLATE.cardOpacity);
});

test('custom presets add, update, delete, and round-trip via JSON', () => {
  const styleId = 'vhs-grunge';
  const v1 = { ...DEFAULT_SHORTS_TEMPLATE, videoStyleId: styleId, videoZoom: 2.5 };
  const { store: s1, preset } = addCustomPreset({}, styleId, 'Punchy Zoom', v1, 1000);
  assert.equal(s1[styleId].customPresets.length, 1);
  assert.equal(s1[styleId].customPresets[0].name, 'Punchy Zoom');
  assert.equal(s1[styleId].customPresets[0].values.videoZoom, 2.5);

  const v2 = { ...v1, videoZoom: 3.1 };
  const s2 = updateCustomPreset(s1, styleId, preset.id, v2, 'Extra Punchy', 2000);
  assert.equal(s2[styleId].customPresets[0].name, 'Extra Punchy');
  assert.equal(s2[styleId].customPresets[0].values.videoZoom, 3.1);

  const json = exportStylePresetsJson(s2);
  const reimported = importStylePresetsJson(json, {});
  assert.equal(reimported[styleId].customPresets.length, 1);
  assert.equal(reimported[styleId].customPresets[0].name, 'Extra Punchy');
  assert.equal(reimported[styleId].customPresets[0].values.videoZoom, 3.1);

  const s3 = deleteCustomPreset(reimported, styleId, preset.id);
  assert.equal(s3[styleId].customPresets.length, 0);
});

test('every sidebar section reset patch includes only its own keys', () => {
  for (const [sectionId, keys] of Object.entries(SIDEBAR_SECTION_KEYS)) {
    const patch = buildSectionResetPatch(
      sectionId as keyof typeof SIDEBAR_SECTION_KEYS,
      {},
      DEFAULT_SHORTS_TEMPLATE.videoStyleId,
      DEFAULT_SHORTS_TEMPLATE.width,
      DEFAULT_SHORTS_TEMPLATE.height,
    );
    assert.deepEqual(Object.keys(patch).sort(), [...keys].sort());
  }
});
