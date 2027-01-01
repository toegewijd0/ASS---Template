import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compileCompactCatalogPrompt,
  estimateTokens,
  evaluateEdlZoomAtTime,
  validateAiCard,
  validateAiCardsBatch,
  validateAndNormalizeEdl,
} from './aiCatalog.ts';
import type { AiCatalogCard } from '../types/aiCatalog.ts';

const SAMPLE_CARDS: AiCatalogCard[] = [
  {
    id: 'music_player_eq_card',
    name: 'Music Player + EQ Card',
    kind: 'theme',
    mood: ['calm', 'reflective'],
    energy: 2,
    role: ['shell'],
    layer: 'base',
    when: 'Clean podcast/talkhead shorts with live EQ card.',
    conflicts_with: ['vhs2_film_strip_talkhead'],
    pacing: { cut_every_sec: [6, 12], max_transitions_per_min: 2, min_transition_gap_sec: 12 },
  },
  {
    id: 'vhs2_film_strip_talkhead',
    name: 'VHS2',
    kind: 'theme',
    mood: ['dramatic', 'nostalgic'],
    energy: 3,
    role: ['shell', 'flashback'],
    layer: 'base',
    when: 'Retro 35mm documentary or dramatic talkhead.',
    pacing: { cut_every_sec: [5, 10], max_transitions_per_min: 3, min_transition_gap_sec: 8 },
  },
  {
    id: 'builtin-glitch-01',
    name: 'Glitch Transition 01',
    kind: 'transition',
    tag: '#Glitch01',
    mood: ['tense', 'urgent'],
    energy: 4,
    role: ['cut', 'emphasis'],
    layer: 'transition',
    dur_sec: 0.75,
    when: 'Sharp topic shift or shocking claim.',
    local_media: ['ai_library/media/transitions/glitch_01.mp4'],
  },
];

test('validateAiCard accepts valid strict card and rejects bad enums', () => {
  const ok = validateAiCard(SAMPLE_CARDS[2]);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.card.tag, '#Glitch01');
    assert.deepEqual(ok.card.local_media, ['ai_library/media/transitions/glitch_01.mp4']);
  }

  const bad = validateAiCard({
    id: 'bad card!',
    name: '',
    kind: 'magic_vibe',
    mood: ['super_epic'],
    energy: 9,
    role: [],
    layer: 'sky',
    when: '',
  });
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.ok(bad.errors.length >= 6);
  }
});

test('validateAiCardsBatch handles code-fenced JSON arrays and {cards} wrappers', () => {
  const fenced = '```json\n' + JSON.stringify({ cards: SAMPLE_CARDS }) + '\n```';
  const res = validateAiCardsBatch(fenced);
  assert.equal(res.ok, true);
  assert.equal(res.cards.length, 3);
});

test('compileCompactCatalogPrompt stays compact (low token footprint)', () => {
  const prompt = compileCompactCatalogPrompt(SAMPLE_CARDS);
  assert.ok(prompt.includes('vhs2_film_strip_talkhead|theme'));
  assert.ok(prompt.includes('#Glitch01'));
  const tokens = estimateTokens(prompt);
  assert.ok(tokens < 220, `Expected compact prompt < 220 tokens, got ${tokens}`);
});

test('validateAndNormalizeEdl preserves intentional multi-theme switches and computes preflight', () => {
  const edl = validateAndNormalizeEdl(
    {
      primary_theme_id: 'music_player_eq_card',
      director_notes: 'Starts clean then deliberately shifts to VHS2 for flashback quote.',
      theme_scenes: [
        { start_sec: 0, end_sec: 20, theme_id: 'music_player_eq_card', reason: 'Main talk' },
        { start_sec: 20, end_sec: 35, theme_id: 'vhs2_film_strip_talkhead', reason: 'Historical flashback' },
        { start_sec: 99, end_sec: 120, theme_id: 'nonexistent_theme', reason: 'Should be skipped' },
      ],
      zooms: [{ start_sec: 5, end_sec: 9, target_zoom: 1.22, speed: 'snappy', reason: 'Key number' }],
      transitions: [{ time_sec: 20, card_id: 'builtin-glitch-01', reason: 'Enter flashback' }],
      cuts: [{ start_sec: 12, end_sec: 14, action: 'trim', reason: 'Dead pause' }],
    },
    { durationSec: 60, mode: 'text', catalogCards: SAMPLE_CARDS },
  );

  assert.equal(edl.primaryThemeId, 'music_player_eq_card');
  assert.equal(edl.preflight.themeScenes, 2); // Intentional theme switch preserved!
  assert.equal(edl.preflight.zooms, 1);
  assert.equal(edl.preflight.transitions, 1);
  assert.equal(edl.preflight.cuts, 1);
  assert.equal(edl.transitions[0].tag, '#Glitch01');
  assert.ok(edl.preflight.warnings.some((w) => w.includes('nonexistent_theme')));
  assert.ok(edl.preflight.warnings.some((w) => w.includes('2 themes')));
});

test('evaluateEdlZoomAtTime smoothly ramps up and returns to baseZoom', () => {
  const zooms = [{ id: 'z1', startSec: 10, endSec: 14, targetZoom: 1.2, speed: 'medium' as const, reason: 'hit' }];
  assert.equal(evaluateEdlZoomAtTime(zooms, 5, 1.0), 1.0);
  const mid = evaluateEdlZoomAtTime(zooms, 12, 1.0);
  assert.equal(mid, 1.2);
  const ramp = evaluateEdlZoomAtTime(zooms, 10.2, 1.0);
  assert.ok(ramp > 1.0 && ramp < 1.2);
  assert.equal(evaluateEdlZoomAtTime(zooms, 15, 1.0), 1.0);
});
