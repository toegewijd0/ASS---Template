import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyRtlCorrectionToAssDocument,
  isRtlText,
  PDF_CHAR,
  RLE_CHAR,
  rtlCorrectTextIfAllowed,
} from './assRtlCorrection';
import { buildSubtitleAssFromSrt, parseAssStyleTemplate, slugifyStyleId } from './subtitles';

test('isRtlText detects Persian and Arabic characters accurately', () => {
  assert.equal(isRtlText('سلام دنیا'), true);
  assert.equal(isRtlText('مرحبا'), true);
  assert.equal(isRtlText('Hello world 123'), false);
});

test('rtlCorrectTextIfAllowed wraps weak chars between digits, anchors trailing punct, preserves ASS tags & \\N', () => {
  const input = '{\\an2}سلام   ،  سال 1404/05/12\\Nشماره 1-2-3 !';
  const out = rtlCorrectTextIfAllowed(input);

  // Override tag block must be completely untouched
  assert.ok(out.startsWith('{\\an2}' + RLE_CHAR), `Expected untouched tag + leading RLE: ${JSON.stringify(out)}`);
  // Duplicate space before comma removed & single space after comma
  assert.ok(out.includes('سلام، سال'), `Expected normalized comma spacing: ${JSON.stringify(out)}`);
  // Weak chars between digits wrapped with RLE ... PDF (both slashes and dashes)
  assert.ok(
    out.includes(`1404${RLE_CHAR}/${PDF_CHAR}05${RLE_CHAR}/${PDF_CHAR}12`),
    `Expected wrapped date slashes: ${JSON.stringify(out)}`,
  );
  assert.ok(
    out.includes(`1${RLE_CHAR}-${PDF_CHAR}2${RLE_CHAR}-${PDF_CHAR}3`),
    `Expected wrapped chained dashes: ${JSON.stringify(out)}`,
  );
  // Hard line break preserved with RLE immediately after it
  assert.ok(out.includes(`\\N${RLE_CHAR}شماره`), `Expected RLE after \\N: ${JSON.stringify(out)}`);
});

test('rtlCorrectTextIfAllowed anchors trailing punctuation with PDF + RLE and respects \\dcrtl / drawings', () => {
  const trailing = rtlCorrectTextIfAllowed('خدا هست.');
  assert.equal(trailing, `${RLE_CHAR}خدا هست${PDF_CHAR}${RLE_CHAR}.`);

  const skippedDcrtl = '{\\dcrtl}سلام!';
  assert.equal(rtlCorrectTextIfAllowed(skippedDcrtl), skippedDcrtl);

  const skippedDrawing = '{\\p1}m 0 0 l 10 10 سلام';
  assert.equal(rtlCorrectTextIfAllowed(skippedDrawing), skippedDrawing);
});

test('applyRtlCorrectionToAssDocument corrects only eligible empty-effect Dialogue events', () => {
  const doc = [
    '[Script Info]',
    'Title: Test',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Comment: 0,0:00:00.00,0:00:01.00,Sub,,0,0,0,,سلام.',
    'Dialogue: 0,0:00:00.00,0:00:02.00,Sub,,0,0,0,karaoke,سلام.',
    'Dialogue: 0,0:00:00.00,0:00:02.00,Sub,,0,0,0,,سلام!',
  ].join('\n');

  const res = applyRtlCorrectionToAssDocument(doc);
  assert.equal(res.correctedLines, 1);
  assert.ok(res.ass.includes('Comment: 0,0:00:00.00,0:00:01.00,Sub,,0,0,0,,سلام.'));
  assert.ok(res.ass.includes('Dialogue: 0,0:00:00.00,0:00:02.00,Sub,,0,0,0,karaoke,سلام.'));
  assert.ok(res.ass.includes(`Dialogue: 0,0:00:00.00,0:00:02.00,Sub,,0,0,0,,${RLE_CHAR}سلام${PDF_CHAR}${RLE_CHAR}!`));
});

test('slugifyStyleId produces stable style_<slug> IDs matching root bank & Colab sync', () => {
  assert.equal(slugifyStyleId('WRAP Persian Gold'), 'style_wrap_persian_gold');
  const parsed = parseAssStyleTemplate(
    [
      '[Script Info]',
      'Title: My Custom Style',
      'PlayResX: 1080',
      'PlayResY: 1920',
      '[V4+ Styles]',
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
      'Style: Sub,Arial,60,&H00FFFFFF,&H0000FFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2,2,2,20,20,20,1',
    ].join('\n'),
    'fallback.ass',
  );
  assert.equal(parsed.id, 'style_my_custom_style');
});

test('buildSubtitleAssFromSrt runs RTL correction BEFORE karaoke FX template evaluation', () => {
  const karaokeTemplate = [
    '[Script Info]',
    'Title: RTL Karaoke Test',
    'ScriptType: v4.00+',
    'PlayResX: 1080',
    'PlayResY: 1920',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,Arial,60,&H00FFFFFF,&H0000FFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,2,2,2,20,20,20,1',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Comment: 0,0:00:00.00,0:00:05.00,Default,,0,0,0,template line,{\\fad(100,100)}',
  ].join('\n');

  const tpl = parseAssStyleTemplate(karaokeTemplate, 'rtl_karaoke.ass');
  const srt = '1\n00:00:00,000 --> 00:00:02,000\nسلام دنیا.';

  const withoutRtl = buildSubtitleAssFromSrt({
    srtText: srt,
    styleTemplate: tpl,
    playResX: 1080,
    playResY: 1920,
    rtlCorrectionAllLines: false,
  });
  assert.equal(withoutRtl.rtlCorrectedCount, 0);
  assert.ok(!withoutRtl.fullAss.includes(RLE_CHAR));

  const withRtl = buildSubtitleAssFromSrt({
    srtText: srt,
    styleTemplate: tpl,
    playResX: 1080,
    playResY: 1920,
    rtlCorrectionAllLines: true,
  });
  assert.equal(withRtl.usedKaraokeEngine, true);
  assert.equal(withRtl.rtlCorrectedCount, 1);
  assert.ok(withRtl.fullAss.includes(`${RLE_CHAR}سلام دنیا${PDF_CHAR}${RLE_CHAR}.`));
  assert.ok(withRtl.fullAss.includes('{\\fad(100,100)}'));
});
