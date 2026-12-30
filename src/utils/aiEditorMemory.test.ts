import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addFeedbackEntry,
  buildMemoryPromptContext,
  computeMemorySummary,
  DEFAULT_AI_EDITOR_MEMORY,
  normalizeAiEditorSuggestions,
  removeFeedbackEntry,
  sanitizeMemoryStore,
} from './aiEditorMemory';

test('addFeedbackEntry and computeMemorySummary learn preferred tags and speeds', () => {
  let store = DEFAULT_AI_EDITOR_MEMORY;
  store = addFeedbackEntry(store, {
    suggestion: {
      id: 's1',
      timeSec: 2.5,
      category: 'transition',
      title: 'Add Bokeh transition',
      action: 'Place #Bokeh at the topic shift',
      reason: 'Softens cut',
      priority: 'high',
      transitionTag: '#Bokeh',
    },
    rating: 'good',
    applied: true,
    note: 'Loved the smooth glow',
  });
  store = addFeedbackEntry(store, {
    suggestion: {
      id: 's2',
      timeSec: 5.0,
      category: 'zoom',
      title: 'Punch zoom on speaker',
      action: 'Zoom to 1.35x',
      reason: 'Emphasize punchline',
      priority: 'medium',
      zoomTarget: 1.35,
      zoomSpeed: 'snappy',
    },
    rating: 'good',
  });
  store = addFeedbackEntry(store, {
    suggestion: {
      id: 's3',
      timeSec: 7.0,
      category: 'audio',
      title: 'Boost BGM drastically',
      action: 'Raise BGM to 90%',
      reason: 'Energy',
      priority: 'low',
    },
    rating: 'bad',
    note: 'Covers speech',
  });

  const summary = computeMemorySummary(store);
  assert.equal(summary.total, 3);
  assert.equal(summary.goodCount, 2);
  assert.equal(summary.badCount, 1);
  assert.equal(summary.appliedCount, 1);
  assert.equal(summary.approvalRate, 67);
  assert.deepEqual(summary.preferredTags, ['#Bokeh']);
  assert.deepEqual(summary.preferredZoomSpeeds, ['snappy']);

  const promptCtx = buildMemoryPromptContext(store);
  assert.match(promptCtx, /#Bokeh/);
  assert.match(promptCtx, /snappy/);
  assert.match(promptCtx, /Covers speech/);

  const removed = removeFeedbackEntry(store, store.entries[0].id);
  assert.equal(removed.entries.length, 2);
});

test('normalizeAiEditorSuggestions clamps timestamps, zoom, and normalizes tags', () => {
  const res = normalizeAiEditorSuggestions(
    JSON.stringify({
      editor_summary: 'Tighten pacing and add one #Bokeh reveal.',
      suggestions: [
        {
          time_sec: 99,
          category: 'zoom',
          title: 'Close-up push',
          action: 'Push toward face at 1.4x',
          reason: 'Emotional climax',
          priority: 'high',
          zoom_target: 1.4,
          zoom_speed: 'medium',
        },
        {
          time_sec: 3.2,
          category: 'transition',
          title: 'Soft bokeh cut',
          action: 'Insert #Bokeh transition',
          reason: 'Topic shift',
          priority: 'medium',
          transition_tag: 'bokeh',
        },
      ],
    }),
    ['#Bokeh'],
    12,
  );
  assert.equal(res.suggestions.length, 2);
  assert.equal(res.suggestions[0].timeSec, 3.2);
  assert.equal(res.suggestions[0].transitionTag, '#Bokeh');
  assert.equal(res.suggestions[1].timeSec, 12);
  assert.equal(res.suggestions[1].zoomTarget, 1.4);
  assert.equal(sanitizeMemoryStore({ entries: 'bad' }).entries.length, 0);
});
