import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  applyGenreFeedbackPatch,
  compileCompactGenreRulesPrompt,
  sanitizeGenreRulesFile,
  validateGenreProfile,
} from './genreRules.ts';

test('ai_library/genre_rules.json loads cleanly with valid genres and dynamic switching policy', () => {
  const filePath = path.resolve(process.cwd(), 'ai_library', 'genre_rules.json');
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const sanitized = sanitizeGenreRulesFile(raw);
  assert.equal(sanitized.schema_version, '1.0');
  assert.ok(sanitized.genres.length >= 6, 'expected at least 6 seeded genres');
  assert.ok(sanitized.switching_policy.includes('dominant_genre'));
  assert.ok(sanitized.genres.some((g) => g.id === 'serious_documentary'));
  assert.ok(sanitized.genres.some((g) => g.id === 'comedy_standup'));
});

test('validateGenreProfile rejects missing rules and invalid pacing bounds', () => {
  const bad = validateGenreProfile({
    id: 'bad',
    name: 'Bad',
    default_for: 'test',
    pacing: { shot_sec: [10, 4], max_transitions_per_min: 99 },
    musts: [],
    must_nots: [],
  });
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.ok(bad.errors.length >= 3);
  }
});

test('applyGenreFeedbackPatch appends deduplicated musts/must_nots and removes retired rules', () => {
  const filePath = path.resolve(process.cwd(), 'ai_library', 'genre_rules.json');
  const store = sanitizeGenreRulesFile(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  const res = applyGenreFeedbackPatch(store, {
    genre_id: 'comedy_standup',
    add_musts: ['Test comedy rule', 'test comedy rule'],
    add_must_nots: ['Avoid flat static frame during punchline.'],
    add_switch_signals: ['ironic smirk'],
    remove_musts: ['Return smoothly to the project\'s dominant genre once the comedic aside ends.'],
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.updated.musts.filter((m) => m.toLowerCase() === 'test comedy rule').length, 1);
    assert.ok(res.updated.must_nots.includes('Avoid flat static frame during punchline.'));
    assert.ok(res.updated.switch_signals.includes('ironic smirk'));
    assert.ok(!res.updated.musts.some((m) => m.includes('Return smoothly')));
  }
});

test('compileCompactGenreRulesPrompt emits dominant genre in full and keeps secondary genres concise', () => {
  const filePath = path.resolve(process.cwd(), 'ai_library', 'genre_rules.json');
  const store = sanitizeGenreRulesFile(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  const prompt = compileCompactGenreRulesPrompt(store, {
    dominantGenreHint: 'serious_documentary',
    maxMustsPerSecondary: 3,
  });
  assert.ok(prompt.includes('[serious_documentary]'));
  assert.ok(prompt.includes('[comedy_standup]'));
  assert.ok(prompt.includes('switch_when:'));
  assert.ok(prompt.includes('MUST:'));
  assert.ok(prompt.includes('MUST_NOT:'));
  assert.ok(prompt.includes('0.45-1.0 Mbps'));
});

test('edl_skeleton.json parses through validateAndNormalizeEdl preserving dominantGenre and scene genre', async () => {
  const { validateAndNormalizeEdl } = await import('./aiCatalog.ts');
  const skeletonPath = path.resolve(process.cwd(), 'ai_library', 'templates', 'edl_skeleton.json');
  const raw = JSON.parse(fs.readFileSync(skeletonPath, 'utf8'));
  const edl = validateAndNormalizeEdl(raw, {
    durationSec: 60,
    mode: 'text',
    catalogCards: [],
  });
  assert.equal(edl.dominantGenre, 'serious_documentary');
  assert.equal(edl.themeScenes[0]?.genre, 'serious_documentary');
  assert.equal(edl.zooms.length, 1);
  assert.equal(edl.transitions.length, 1);
});
