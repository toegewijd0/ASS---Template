import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildChannelAssDocument,
  buildDefaultChannelPreset,
  extractChannelPresetMetrics,
  parseChannelAssPreset,
} from './channelAss.ts';
import { mergeAssDocuments } from './subtitles.ts';

test('buildDefaultChannelPreset includes @far right above the main handle', () => {
  const preset = buildDefaultChannelPreset(1080, 1920);
  assert.equal(preset.lines.length, 2);
  const top = preset.lines.find((l) => l.role === 'top');
  const main = preset.lines.find((l) => l.role === 'main');
  assert.ok(top);
  assert.ok(main);
  assert.equal(top.text, '@far');
  assert.equal(main.dy, 0);
  assert.ok(top.dy < 0, 'top line should sit above main line');
});

test('parseChannelAssPreset learns styles, fonts, and exact relative (dx, dy) offsets from a pasted .ass script', () => {
  const rawAss = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: TagTop,Vazirmatn,30,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,1,0,1,1,1,5,10,10,10,1
Style: TagMain,IRANSansX,46,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,2,0,1,2,1,5,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 5,0:00:00.00,0:00:10.00,TagTop,,0,0,0,,{\\an5\\pos(520,1580)}@far
Dialogue: 6,0:00:00.00,0:00:10.00,TagMain,,0,0,0,,{\\an5\\pos(540,1648)}Masaf Fars
`;
  const preset = parseChannelAssPreset(rawAss, 'Heyat Stacked');
  assert.equal(preset.name, 'Heyat Stacked');
  assert.equal(preset.defaultFont, 'IRANSansX');
  assert.equal(preset.anchorX, 540);
  assert.equal(preset.anchorY, 1648);
  assert.equal(preset.lines.length, 2);
  assert.equal(preset.lines[0].dx, -20);
  assert.equal(preset.lines[0].dy, -68);
  assert.equal(preset.lines[1].dx, 0);
  assert.equal(preset.lines[1].dy, 0);
});

test('buildChannelAssDocument rigidly relocates all lines together when Group X/Y change', () => {
  const preset = buildDefaultChannelPreset(1080, 1920);
  const gap = Math.abs(preset.lines[0].dy);
  const doc = buildChannelAssDocument({
    preset,
    width: 1080,
    height: 1920,
    durationSec: 45,
    showHandle: true,
    groupX: 300,
    groupY: 1200,
    topLineText: '@far',
    mainLineText: 'Masaf Fars',
    fontOverride: 'Vazirmatn',
  });
  assert.match(doc, /\\pos\(300,1144\)\}?\s*@far|pos\(300,\d+\)\}@far/);
  const posMatches = [...doc.matchAll(/\\pos\((\d+),(\d+)\)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.equal(posMatches.length, 2);
  assert.equal(posMatches[0][0], 300);
  assert.equal(posMatches[1][0], 300);
  assert.equal(posMatches[1][1] - posMatches[0][1], gap, 'relative vertical offset must remain exact');
  assert.match(doc, /Vazirmatn/);
});

test('mergeAssDocuments combines eq.ass + channel.ass + subtitle.ass cleanly', () => {
  const eqAss = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
[V4+ Styles]
Style: EQBar,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
[Events]
Dialogue: 0,0:00:00.00,0:00:01.00,EQBar,,0,0,0,,{\\an7\\p1}m 0 0 l 10 0 10 10 0 10
`;
  const chAss = buildChannelAssDocument({
    width: 1080,
    height: 1920,
    durationSec: 10,
    showHandle: true,
    groupX: 540,
    groupY: 1660,
  });
  const subAss = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
[V4+ Styles]
Style: Default,Vazirmatn,48,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,2,1,2,20,20,80,1
[Events]
Dialogue: 10,0:00:00.00,0:00:03.00,Default,,0,0,0,,Hello World
`;
  const merged = mergeAssDocuments({
    eqAss,
    channelAss: chAss,
    subtitleAss: subAss,
    playResX: 1080,
    playResY: 1920,
  });
  assert.match(merged, /Style: EQBar,/);
  assert.match(merged, /Style: ChannelTop,/);
  assert.match(merged, /Style: Channel,/);
  assert.match(merged, /Style: Default,/);
  assert.match(merged, /@far/);
  assert.match(merged, /Masaf Fars/);
  assert.match(merged, /Hello World/);
});

test('preservePresetStyles keeps uploaded custom style lines verbatim instead of overwriting with defaults', () => {
  const rawAss = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: CustomTop,Vazirmatn,28,&H0088EEFF,&H000000FF,&H00112233,&H80000000,-1,0,0,0,100,100,3.5,0,1,2,1,5,10,10,10,1
Style: CustomMain,IRANSansX,50,&H00FFE0AA,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,1.5,0,1,3,2,5,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 5,0:00:00.00,0:00:10.00,CustomTop,,0,0,0,,{\\an5\\pos(540,1590)}@custom
Dialogue: 6,0:00:00.00,0:00:10.00,CustomMain,,0,0,0,,{\\an5\\pos(540,1660)}My Channel
`;
  const preset = parseChannelAssPreset(rawAss, 'Uploaded Preset');
  const metrics = extractChannelPresetMetrics(preset);
  assert.equal(metrics.font, 'IRANSansX');
  assert.equal(metrics.size, 50);
  assert.equal(metrics.color, '#aae0ff');
  assert.equal(metrics.spacing, 1.5);

  const doc = buildChannelAssDocument({
    preset,
    width: 1080,
    height: 1920,
    durationSec: 20,
    showHandle: true,
    fontOverride: 'Georgia',
    mainSizeOverride: 32,
    colorOverride: '#ffffff',
    spacingOverride: 4,
    preservePresetStyles: true,
  });
  assert.match(doc, /Style: CustomTop,Vazirmatn,28,&H0088EEFF,/);
  assert.match(doc, /Style: CustomMain,IRANSansX,50,&H00FFE0AA,/);
  assert.doesNotMatch(doc, /Georgia/);
});

