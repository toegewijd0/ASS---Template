import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildFfmpegAutomationVolumeExpr,
  clampDuckLevel,
  clampSmartMusicMode,
  normalizeMusicDynamicsPlan,
} from './musicDynamics.ts';

describe('musicDynamics helpers', () => {
  it('clamps smart music modes with python fallback', () => {
    assert.equal(clampSmartMusicMode('static'), 'static');
    assert.equal(clampSmartMusicMode('python'), 'python');
    assert.equal(clampSmartMusicMode('gemini'), 'gemini');
    assert.equal(clampSmartMusicMode('both'), 'both');
    assert.equal(clampSmartMusicMode('unknown'), 'python');
    assert.equal(clampSmartMusicMode(null), 'python');
  });

  it('clamps duck level into [0.05, 0.95]', () => {
    assert.equal(clampDuckLevel(undefined), 0.3);
    assert.equal(clampDuckLevel('nan'), 0.3);
    assert.equal(clampDuckLevel(0.01), 0.05);
    assert.equal(clampDuckLevel(1.5), 0.95);
    assert.equal(clampDuckLevel(0.426), 0.43);
  });

  it('normalizes Gemini music dynamics JSON, sorts, clamps, and de-overlaps segments', () => {
    const raw =
      '```json\n' +
      JSON.stringify({
        strategy_summary: 'Gentle duck during verse, lift at pause.',
        segments: [
          { start_sec: 5.0, end_sec: 12.0, gain: 2.8, mood_cue: 'swell', reason: 'Pause lift' },
          { start_sec: 0.0, end_sec: 6.5, gain: 0.01, mood_cue: 'duck', reason: 'Speech entry' },
          { start_sec: 25.0, end_sec: 30.0, gain: 0.8, mood_cue: 'drop', reason: 'Past clip end' },
        ],
      }) +
      '\n```';
    const plan = normalizeMusicDynamicsPlan(raw, 15);
    assert.equal(plan.strategySummary, 'Gentle duck during verse, lift at pause.');
    assert.equal(plan.segments.length, 2);
    assert.equal(plan.segments[0].start_sec, 0);
    assert.equal(plan.segments[0].end_sec, 5);
    assert.equal(plan.segments[0].gain, 0.08);
    assert.equal(plan.segments[1].start_sec, 5);
    assert.equal(plan.segments[1].end_sec, 12);
    assert.equal(plan.segments[1].gain, 1.5);
  });

  it('throws readable error for malformed or empty JSON', () => {
    assert.throws(() => normalizeMusicDynamicsPlan(''), /empty JSON/);
    assert.throws(() => normalizeMusicDynamicsPlan('{bad'), /malformed JSON/);
  });

  it('builds deterministic piecewise-linear FFmpeg volume expressions', () => {
    assert.equal(buildFfmpegAutomationVolumeExpr([], 0.25), '0.5000');
    const expr = buildFfmpegAutomationVolumeExpr(
      [
        { start_sec: 0, end_sec: 4, gain: 0.5, mood_cue: 'duck', reason: '' },
        { start_sec: 4, end_sec: 10, gain: 1.0, mood_cue: 'lift', reason: '' },
      ],
      0.25,
      0.6,
    );
    assert.ok(expr.includes('between(t,0.000,4.000)'));
    assert.ok(expr.includes('between(t,4.000,10.000)'));
    assert.ok(expr.includes('if(lt(t,4.600)'));
    assert.ok(expr.includes('0.2500'));
    assert.ok(expr.includes('0.5000'));
  });
});
