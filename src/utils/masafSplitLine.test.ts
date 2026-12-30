import assert from 'node:assert/strict';
import test from 'node:test';
import {
  changeLineTimeAfterSplit,
  clampSplitWordsCount,
  splitCueByWordsMasaf,
  splitSrtByWordsMasaf,
  utf8CharLength,
} from './masafSplitLine';

test('changeLineTimeAfterSplit matches MasafAutomation.lua formula exactly', () => {
  // Original: "one two three four five six" (27 chars), 0..2700ms
  // line1:    "one two three four" (18 chars)
  // l = 2700 / 27 = 100 ms/char -> line1.end = 1800, line2.start = 1800
  const text = 'one two three four five six';
  const line1Text = 'one two three four';
  const res = changeLineTimeAfterSplit(text, 0, 2700, line1Text);
  assert.equal(res.line1EndMs, 1800);
  assert.equal(res.line2StartMs, 1800);
});

test('splitCueByWordsMasaf splits a 9-word cue into 4 + 4 + 1 with contiguous exact timing', () => {
  const input = {
    startMs: 1000,
    endMs: 10000,
    text: 'one two three four five six seven eight nine',
  };
  const { cues, wasSplit } = splitCueByWordsMasaf(input, 4);
  assert.equal(wasSplit, true);
  assert.equal(cues.length, 3);
  assert.equal(cues[0].text, 'one two three four');
  assert.equal(cues[1].text, 'five six seven eight');
  assert.equal(cues[2].text, 'nine');

  // Verify exact continuity and boundary preservation
  assert.equal(cues[0].startMs, 1000);
  assert.equal(cues[0].endMs, cues[1].startMs);
  assert.equal(cues[1].endMs, cues[2].startMs);
  assert.equal(cues[2].endMs, 10000);

  // Verify exact first split matches MasafAutomation formula:
  // "one two three four five six seven eight nine" -> 44 chars, dur=9000ms
  // "one two three four" -> 18 chars -> round(1000 + 18 * 9000 / 44) = 4682
  assert.equal(cues[0].endMs, Math.round(1000 + (18 * 9000) / 44));
});

test('splitSrtByWordsMasaf leaves short cues untouched (preserving line breaks) and renumbers', () => {
  const srt = `1
00:00:00,500 --> 00:00:02,000
Hello world
friend

2
00:00:02,500 --> 00:00:07,500
This sentence definitely has more than four words total

3
00:00:08,000 --> 00:00:09,500
Short end`;

  const result = splitSrtByWordsMasaf(srt, 4);
  assert.equal(result.originalCueCount, 3);
  assert.equal(result.splitCueCount, 1);
  assert.equal(result.unchangedCueCount, 2);
  assert.equal(result.outputCueCount, 5);

  // Short multi-line cue stays intact with real newline
  assert.equal(result.cues[0].text, 'Hello world\nfriend');
  assert.equal(result.cues[0].startMs, 500);
  assert.equal(result.cues[0].endMs, 2000);

  // Long cue split into 4 + 4 + 1
  assert.equal(result.cues[1].text, 'This sentence definitely has');
  assert.equal(result.cues[2].text, 'more than four words');
  assert.equal(result.cues[3].text, 'total');
  assert.equal(result.cues[1].startMs, 2500);
  assert.equal(result.cues[1].endMs, result.cues[2].startMs);
  assert.equal(result.cues[2].endMs, result.cues[3].startMs);
  assert.equal(result.cues[3].endMs, 7500);

  // Last cue untouched
  assert.equal(result.cues[4].text, 'Short end');
  assert.equal(result.cues[4].startMs, 8000);
  assert.equal(result.cues[4].endMs, 9500);

  // Re-numbered SRT blocks 1..5
  assert.match(result.srtText, /^1\n00:00:00,500 --> 00:00:02,000\nHello world\nfriend/);
  assert.match(result.srtText, /\n\n5\n00:00:08,000 --> 00:00:09,500\nShort end$/);
});

test('splitSrtByWordsMasaf handles RTL Persian text and emoji using UTF-8 codepoint lengths', () => {
  assert.equal(utf8CharLength('یک 😀 دو'), 7);
  const srt = `1
00:00:00,000 --> 00:00:04,000
یک دو سه چهار پنج شش 😀 هفت`;
  const result = splitSrtByWordsMasaf(srt, 4);
  assert.equal(result.outputCueCount, 2);
  assert.equal(result.cues[0].text, 'یک دو سه چهار');
  assert.equal(result.cues[1].text, 'پنج شش 😀 هفت');
  const fullLen = utf8CharLength('یک دو سه چهار پنج شش 😀 هفت');
  const part1Len = utf8CharLength('یک دو سه چهار');
  assert.equal(result.cues[0].endMs, Math.round((part1Len * 4000) / fullLen));
  assert.equal(result.cues[1].startMs, result.cues[0].endMs);
});

test('splitSrtByWordsMasaf handles empty SRT and clamps word limit', () => {
  const empty = splitSrtByWordsMasaf('   ', 4);
  assert.equal(empty.outputCueCount, 0);
  assert.equal(empty.srtText, '');
  assert.equal(clampSplitWordsCount(0), 1);
  assert.equal(clampSplitWordsCount(999), 20);
  assert.equal(clampSplitWordsCount(Number.NaN), 4);
});
