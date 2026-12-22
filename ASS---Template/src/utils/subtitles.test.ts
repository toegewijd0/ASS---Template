import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CONFIG } from '../types/equalizer';
import { generateAssDocument } from './assGenerator';
import {
  buildSubtitleAssFromSrt,
  BUILT_IN_SUBTITLE_STYLES,
  mergeAssDocuments,
  parseAssStyleTemplate,
  parseSrtText,
} from './subtitles';

test('generateAssDocument locks LayoutResX/Y and uses positive \\an7\\pos(0,0) coordinates', () => {
  const frames = [
    { time: 0, values: new Array(24).fill(0.5), peaks: new Array(24).fill(0.7) },
  ];
  const res = generateAssDocument(frames, {
    ...DEFAULT_CONFIG,
    playResX: 1080,
    playResY: 1920,
    posX: 540,
    posY: 1384,
    barWidth: 6,
    barGap: 10,
  });
  assert.match(res.fullAss, /PlayResX: 1080/);
  assert.match(res.fullAss, /PlayResY: 1920/);
  assert.match(res.fullAss, /LayoutResX: 1080/);
  assert.match(res.fullAss, /LayoutResY: 1920/);
  assert.match(res.sampleDialogueLine, /\\an7\\pos\(0,0\)/);
  assert.ok(!res.sampleDialogueLine.includes('\\an5\\pos('));
  // Every drawing coordinate inside \p1 must be positive (no negative left/top shifts)
  const pathMatch = res.sampleDialogueLine.match(/\\p1\}([^\{]+)\{\\p0\}/);
  assert.ok(pathMatch, 'expected \\p1 drawing path');
  const coords = pathMatch[1].match(/-?\d+/g)!.map(Number);
  assert.ok(coords.every((n) => n >= 0), `found negative drawing coord: ${coords.filter((n) => n < 0).slice(0, 5)}`);
});

test('parseSrtText parses multi-line cues and handles inline HTML tags via buildSubtitleAssFromSrt', () => {
  const srt = `1
00:00:00,500 --> 00:00:03,200
Hello <i>world</i>
Second line

2
00:00:04,000 --> 00:00:06,500
<b>Bold</b> caption`;
  const cues = parseSrtText(srt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].startSec, 0.5);
  assert.equal(cues[1].endSec, 6.5);

  const built = buildSubtitleAssFromSrt({
    srtText: srt,
    styleTemplate: BUILT_IN_SUBTITLE_STYLES[0],
    playResX: 1080,
    playResY: 1920,
    layer: 10,
  });
  assert.equal(built.cueCount, 2);
  assert.match(built.fullAss, /LayoutResX: 1080/);
  assert.match(built.fullAss, /LayoutResY: 1920/);
  assert.match(built.fullAss, /\{\\i1\}world\{\\i0\}\\NSecond line/);
  assert.match(built.fullAss, /\{\\b1\}Bold\{\\b0\} caption/);
});

test('parseAssStyleTemplate extracts custom Style line from uploaded .ass file', () => {
  const sample = `[Script Info]
ScriptType: v4.00+
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour
Style: MyGoldStyle,Georgia,58,&H00CDE3ED,&H0000FFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,2,60,60,340,1
[Events]
Dialogue: 0,0:00:00.00,0:00:02.00,MyGoldStyle,,0,0,0,,Test`;
  const parsed = parseAssStyleTemplate(sample, 'my_gold.ass');
  assert.equal(parsed.styleName, 'MyGoldStyle');
  assert.equal(parsed.styleLines.length, 1);
  assert.equal(parsed.isBuiltIn, false);
});

test('mergeAssDocuments combines EQ styles + subtitle styles and events under one resolution header', () => {
  const eqRes = generateAssDocument(
    [{ time: 0, values: new Array(16).fill(0.4), peaks: new Array(16).fill(0.6) }],
    { ...DEFAULT_CONFIG, playResX: 1080, playResY: 1920, posX: 540, posY: 1384 },
  );
  const subRes = buildSubtitleAssFromSrt({
    srtText: '1\n00:00:00,000 --> 00:00:02,000\nCombined test line',
    styleTemplate: BUILT_IN_SUBTITLE_STYLES[1],
    playResX: 1080,
    playResY: 1920,
    layer: 12,
  });
  const merged = mergeAssDocuments({
    eqAss: eqRes.fullAss,
    subtitleAss: subRes.fullAss,
    playResX: 1080,
    playResY: 1920,
  });
  assert.match(merged, /PlayResX: 1080/);
  assert.match(merged, /LayoutResY: 1920/);
  assert.match(merged, /Style: AudioEQ,/);
  assert.match(merged, /Style: EditorialGold,/);
  assert.match(merged, /eq-main/);
  assert.match(merged, /Combined test line/);
});
