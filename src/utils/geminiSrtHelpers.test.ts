import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clampMaxWordsPerLine, normalizeGeminiSegmentsToSrt } from './geminiSrtHelpers.ts';

describe('clampMaxWordsPerLine', () => {
  it('clamps values to [1, 12] and falls back to 4 for invalid input', () => {
    assert.equal(clampMaxWordsPerLine(undefined), 4);
    assert.equal(clampMaxWordsPerLine('abc'), 4);
    assert.equal(clampMaxWordsPerLine(0), 1);
    assert.equal(clampMaxWordsPerLine(25), 12);
    assert.equal(clampMaxWordsPerLine(3.6), 4);
    assert.equal(clampMaxWordsPerLine(2), 2);
  });
});

describe('normalizeGeminiSegmentsToSrt', () => {
  it('converts Gemini JSON array into formatted SRT cues', () => {
    const raw = JSON.stringify([
      { start_sec: 0.2, end_sec: 2.5, text: 'Salam everyone.' },
      { start_sec: 2.8, end_sec: 5.9, text: 'Welcome back to the channel.' },
    ]);
    const res = normalizeGeminiSegmentsToSrt(raw, 10);
    assert.equal(res.cueCount, 2);
    assert.match(res.srtText, /1\n00:00:00,200 --> 00:00:02,500\nSalam everyone\./);
    assert.match(res.srtText, /2\n00:00:02,800 --> 00:00:05,900\nWelcome back to the channel\./);
  });

  it('handles fenced code blocks and trims overlapping timestamps', () => {
    const raw = '```json\n[{"start_sec":1.0,"end_sec":4.0,"text":"First"},{"start_sec":3.2,"end_sec":6.0,"text":"Second"}]\n```';
    const res = normalizeGeminiSegmentsToSrt(raw, 8);
    assert.equal(res.cueCount, 2);
    assert.ok(res.cues[0].endSec <= res.cues[1].startSec);
  });

  it('returns empty result for silence / empty array', () => {
    const res = normalizeGeminiSegmentsToSrt('[]', 5);
    assert.equal(res.cueCount, 0);
    assert.equal(res.srtText, '');
  });

  it('clamps end timestamps to clip duration and drops out-of-range cues', () => {
    const raw = JSON.stringify([
      { start_sec: 4.0, end_sec: 12.0, text: 'Near end' },
      { start_sec: 15.0, end_sec: 18.0, text: 'Beyond end' },
    ]);
    const res = normalizeGeminiSegmentsToSrt(raw, 8.5);
    assert.equal(res.cueCount, 1);
    assert.equal(res.cues[0].endSec, 8.5);
  });

  it('splits overlong cues proportionally to obey maxWordsPerLine with sooner endSec', () => {
    const raw = JSON.stringify([
      { start_sec: 1.0, end_sec: 5.0, text: 'One two three four five six seven eight' },
    ]);
    const res = normalizeGeminiSegmentsToSrt(raw, 10, 4);
    assert.equal(res.cueCount, 2);
    assert.equal(res.cues[0].text, 'One two three four');
    assert.equal(res.cues[1].text, 'five six seven eight');
    assert.equal(res.cues[0].startSec, 1);
    assert.ok(res.cues[0].endSec < 5, 'first split cue must end sooner than the original cue');
    assert.ok(res.cues[0].endSec <= res.cues[1].startSec, 'split cues must not overlap');
    assert.equal(res.cues[1].endSec, 5);
    for (const cue of res.cues) {
      assert.ok(cue.text.split(/\s+/).length <= 4);
    }
  });

  it('throws readable error on invalid JSON', () => {
    assert.throws(() => normalizeGeminiSegmentsToSrt('not-json'), /malformed JSON/);
  });
});
