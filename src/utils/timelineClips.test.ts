import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeTimelineRanges,
  createTimelineClip,
  findActiveClipAtTime,
  formatTimelineTimecode,
  removeTimelineClip,
  reorderTimelineClip,
} from './timelineClips.ts';

describe('timelineClips helpers', () => {
  it('computes contiguous multi-clip timeline ranges and total duration', () => {
    const c1 = createTimelineClip(0, { id: 'a', durationSec: 8 });
    const c2 = createTimelineClip(1, { id: 'b', durationSec: 12.5 });
    const c3 = createTimelineClip(2, { id: 'c', durationSec: 4.5 });
    const { ranges, totalDurationSec } = computeTimelineRanges([c1, c2, c3]);
    assert.equal(ranges.length, 3);
    assert.equal(totalDurationSec, 25);
    assert.deepEqual(
      ranges.map((r) => [r.clip.id, r.startSec, r.endSec]),
      [
        ['a', 0, 8],
        ['b', 8, 20.5],
        ['c', 20.5, 25],
      ],
    );
  });

  it('finds the active clip and computes local/trim-adjusted mediaTimeSec', () => {
    const c1 = createTimelineClip(0, { id: 'a', durationSec: 10, trimStartSec: 0 });
    const c2 = createTimelineClip(1, { id: 'b', durationSec: 6, trimStartSec: 2.5 });
    const { ranges } = computeTimelineRanges([c1, c2]);

    const p1 = findActiveClipAtTime(ranges, 3.2);
    assert.equal(p1?.clip.id, 'a');
    assert.equal(p1?.localTimeSec, 3.2);
    assert.equal(p1?.mediaTimeSec, 3.2);

    const p2 = findActiveClipAtTime(ranges, 12);
    assert.equal(p2?.clip.id, 'b');
    assert.equal(p2?.localTimeSec, 2);
    assert.equal(p2?.mediaTimeSec, 4.5);

    const pEnd = findActiveClipAtTime(ranges, 99);
    assert.equal(pEnd?.clip.id, 'b');
    assert.equal(pEnd?.localTimeSec, 6);
  });

  it('reorders clips and prevents removing the final remaining clip', () => {
    const c1 = createTimelineClip(0, { id: 'a' });
    const c2 = createTimelineClip(1, { id: 'b' });
    const c3 = createTimelineClip(2, { id: 'c' });

    const moved = reorderTimelineClip([c1, c2, c3], 0, 2);
    assert.deepEqual(moved.map((c) => c.id), ['b', 'c', 'a']);

    const afterRemove = removeTimelineClip([c1, c2], 'b');
    assert.deepEqual(afterRemove.map((c) => c.id), ['a']);

    const kept = removeTimelineClip(afterRemove, 'a');
    assert.deepEqual(kept.map((c) => c.id), ['a']);
  });

  it('formats timecodes cleanly', () => {
    assert.equal(formatTimelineTimecode(0), '00:00.0');
    assert.equal(formatTimelineTimecode(65.34), '01:05.3');
  });
});
