import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OUTPUT_DIR,
  TEMP_AUDIO_ROOT,
  generateProjectTempId,
  isValidProjectTempId,
  getProjectTempRelDir,
  getProjectAssetRelPath,
  normalizeOutputDir,
  resolveEffectiveDurationSec,
  extractParentFolderName,
  deriveProjectIdFromMainVideo,
  pickAutoJsonCandidate,
} from './projectStore';
import {
  computeExactEvenCropRect,
  evaluateManualKeyframesAtTime,
} from './faceFraming';
import {
  buildChannelHandleAssLines,
  injectChannelHandleIntoAss,
  mergeAssDocuments,
} from './assGenerator';

test('generateProjectTempId creates valid unique filesystem-safe IDs', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const id = generateProjectTempId();
    assert.match(id, /^proj_[a-z0-9]{8}$/);
    assert.equal(isValidProjectTempId(id), true);
    seen.add(id);
  }
  assert.equal(seen.size, 20);
  assert.equal(isValidProjectTempId('../escape'), false);
  assert.equal(isValidProjectTempId('proj_!@#'), false);
  assert.equal(isValidProjectTempId(''), false);
});

test('getProjectTempRelDir and getProjectAssetRelPath sanitize paths', () => {
  assert.equal(getProjectTempRelDir('proj_abcd1234'), `${TEMP_AUDIO_ROOT}/proj_abcd1234`);
  assert.equal(getProjectTempRelDir('../bad'), TEMP_AUDIO_ROOT);
  assert.equal(
    getProjectAssetRelPath('proj_abcd1234', 'C:\\foo\\bar\\EQ.ass'),
    `${TEMP_AUDIO_ROOT}/proj_abcd1234/EQ.ass`,
  );
  assert.equal(normalizeOutputDir(''), DEFAULT_OUTPUT_DIR);
  assert.equal(normalizeOutputDir('   '), DEFAULT_OUTPUT_DIR);
  assert.equal(normalizeOutputDir('renders/final'), 'renders/final');
});

test('deriveProjectIdFromMainVideo uses parent folder name and pickAutoJsonCandidate picks randomly when multiple', () => {
  assert.equal(
    extractParentFolderName('/content/drive/MyDrive/ai_video_pipeline/Heyat/07_isfahan_benediction_mother_of_moses_promise/7merged.mp4'),
    '07_isfahan_benediction_mother_of_moses_promise',
  );
  assert.equal(
    extractParentFolderName('F:\\Lectures\\2026_ep_04\\main.mp4'),
    '2026_ep_04',
  );
  assert.equal(extractParentFolderName('7merged.mp4'), null);
  assert.equal(deriveProjectIdFromMainVideo('/drive/my_folder/clip.mp4'), 'my_folder');
  assert.equal(deriveProjectIdFromMainVideo('bare_video.mp4'), 'bare_video');
  assert.equal(isValidProjectTempId('07_isfahan_benediction_mother_of_moses_promise'), true);
  assert.equal(isValidProjectTempId('folder.v2-beta'), true);
  assert.equal(isValidProjectTempId('../escape'), false);

  assert.equal(pickAutoJsonCandidate(['notes.txt', 'video.mp4']), null);
  assert.equal(pickAutoJsonCandidate(['notes.txt', '7.json']), '7.json');
  assert.equal(pickAutoJsonCandidate(['a.json', 'b.json', 'c.json'], () => 0.0), 'a.json');
  assert.equal(pickAutoJsonCandidate(['a.json', 'b.json', 'c.json'], () => 0.75), 'c.json');
});

test('resolveEffectiveDurationSec matches main video when user duration is blank', () => {
  assert.equal(resolveEffectiveDurationSec('', 88.36), 88.36);
  assert.equal(resolveEffectiveDurationSec(null, 42.1), 42.1);
  assert.equal(resolveEffectiveDurationSec(0, 30), 30);
  assert.equal(resolveEffectiveDurationSec('  ', 0, 15), 15);
  assert.equal(resolveEffectiveDurationSec('12.5', 88.36), 12.5);
  assert.equal(resolveEffectiveDurationSec(25, 88.36), 25);
});

test('computeExactEvenCropRect preserves aspect ratio and even dimensions', () => {
  const crop = computeExactEvenCropRect({
    srcW: 1920,
    srcH: 1080,
    dstW: 460,
    dstH: 452,
    zoom: 1.0,
    cx: 0.5,
    cy: 0.5,
  });
  assert.equal(crop.sw % 2, 0);
  assert.equal(crop.sh % 2, 0);
  assert.equal(crop.sx % 2, 0);
  assert.equal(crop.sy % 2, 0);
  assert.ok(crop.sx >= 0 && crop.sx + crop.sw <= 1920);
  assert.ok(crop.sy >= 0 && crop.sy + crop.sh <= 1080);
  const cropRatio = crop.sw / crop.sh;
  const dstRatio = 460 / 452;
  assert.ok(Math.abs(cropRatio - dstRatio) < 0.01, `ratio drift: ${cropRatio} vs ${dstRatio}`);

  const zoomed = computeExactEvenCropRect({
    srcW: 1920,
    srcH: 1080,
    dstW: 460,
    dstH: 452,
    zoom: 2.0,
    cx: 0.99,
    cy: 0.01,
    headroomBias: 0.38,
  });
  assert.ok(zoomed.sw < crop.sw);
  assert.ok(zoomed.sh < crop.sh);
  assert.ok(zoomed.sx + zoomed.sw <= 1920);
  assert.ok(zoomed.sy >= 0);
});

test('evaluateManualKeyframesAtTime supports hold, linear, and ease', () => {
  assert.equal(evaluateManualKeyframesAtTime([], 1), null);
  const kfs = [
    { timeSec: 0, cx: 0.2, cy: 0.3, zoom: 1.0, headroom: 0.38, interpolation: 'linear' as const },
    { timeSec: 10, cx: 0.8, cy: 0.5, zoom: 2.0, headroom: 0.38, interpolation: 'hold' as const },
    { timeSec: 20, cx: 0.4, cy: 0.4, zoom: 1.2, headroom: 0.38, interpolation: 'ease' as const },
  ];
  const atMid = evaluateManualKeyframesAtTime(kfs, 5)!;
  assert.ok(Math.abs(atMid.cx - 0.5) < 0.001);
  assert.ok(Math.abs(atMid.zoom - 1.5) < 0.001);

  const held = evaluateManualKeyframesAtTime(kfs, 15)!;
  assert.equal(held.cx, 0.8);
  assert.equal(held.zoom, 2.0);

  const pastEnd = evaluateManualKeyframesAtTime(kfs, 25)!;
  assert.equal(pastEnd.cx, 0.4);
});

test('buildChannelHandleAssLines matches exact user default style and dialogue', () => {
  const lines = buildChannelHandleAssLines({
    enabled: true,
    text: 'Masaf Fars',
    fontName: 'CordiaUPC',
    fontSize: 98,
    x: 540,
    y: 1696,
    colorHex: '#FFFFFF',
    opacity: 1,
    spacing: 0,
    outline: 2,
    shadow: 2,
    durationSec: 90,
  });
  assert.ok(lines);
  assert.equal(
    lines.styleLine,
    'Style: Channel,CordiaUPC,98,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1',
  );
  assert.equal(
    lines.dialogueLine,
    'Dialogue: 0,0:00:00.00,0:01:30.00,Channel,,0,0,0,,{\\pos(540,1696)}Masaf Fars',
  );

  assert.equal(
    buildChannelHandleAssLines({ enabled: false, text: 'Masaf Fars', durationSec: 90 }),
    null,
  );
});

test('injectChannelHandleIntoAss replaces existing Channel line and mergeAssDocuments combines docs', () => {
  const baseEq = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: AudioEQ,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,1,0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:00.10,AudioEQ,,0,0,0,eq-main,{\\an7\\pos(0,0)\\p1}m 0 0 l 10 0 10 10 0 10{\\p0}
`;
  const withChannel = injectChannelHandleIntoAss(baseEq, {
    enabled: true,
    text: 'Masaf Fars',
    fontName: 'CordiaUPC',
    fontSize: 98,
    x: 540,
    y: 1696,
    durationSec: 60,
  });
  assert.match(withChannel, /^Style: Channel,CordiaUPC,98,/m);
  assert.match(withChannel, /Dialogue: 0,0:00:00\.00,0:01:00\.00,Channel,,0,0,0,,\{\\pos\(540,1696\)\}Masaf Fars/);

  // Re-injecting replaces rather than duplicating
  const reinjected = injectChannelHandleIntoAss(withChannel, {
    enabled: true,
    text: 'New Channel',
    fontName: 'CordiaUPC',
    fontSize: 98,
    x: 540,
    y: 1696,
    durationSec: 30,
  });
  assert.equal((reinjected.match(/^Style: Channel,/gm) || []).length, 1);
  assert.equal((reinjected.match(/,Channel,,0,0,0,,/gm) || []).length, 1);
  // Re-injecting with enabled=false converts the line to Comment: instead of deleting it
  const commented = injectChannelHandleIntoAss(reinjected, {
    enabled: false,
    text: 'New Channel',
    fontName: 'CordiaUPC',
    fontSize: 98,
    x: 540,
    y: 1696,
    durationSec: 30,
  });
  assert.equal((commented.match(/^Dialogue:.*Channel,/gm) || []).length, 0);
  assert.match(commented, /Comment: 0,0:00:00\.00,0:00:30\.00,Channel,,0,0,0,,\{\\pos\(540,1696\)\}New Channel/);
  assert.equal((commented.match(/^Style: Channel,/gm) || []).length, 1);

  assert.match(reinjected, /New Channel/);

  const subDoc = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,64,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,20,20,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 1,0:00:00.00,0:00:02.00,Default,,0,0,0,,Hello World
`;
  const merged = mergeAssDocuments(withChannel, subDoc, 1080, 1920);
  assert.match(merged, /^PlayResX: 1080$/m);
  assert.match(merged, /^PlayResY: 1920$/m);
  assert.match(merged, /^Style: AudioEQ,/m);
  assert.match(merged, /^Style: Channel,/m);
  assert.match(merged, /^Style: Default,/m);
  assert.match(merged, /eq-main/);
  assert.match(merged, /Masaf Fars/);
  assert.match(merged, /Hello World/);
});
