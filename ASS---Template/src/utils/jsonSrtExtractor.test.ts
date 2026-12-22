import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cuesToSrtText,
  extractSrtFromJsonText,
  formatSrtTimestamp,
} from './jsonSrtExtractor.ts';

describe('jsonSrtExtractor', () => {
  it('formats SRT timestamps with comma milliseconds', () => {
    assert.equal(formatSrtTimestamp(0), '00:00:00,000');
    assert.equal(formatSrtTimestamp(65.432), '00:01:05,432');
    assert.equal(formatSrtTimestamp(3723.5), '01:02:03,500');
  });

  it('extracts embedded raw SRT string field', () => {
    const sample = JSON.stringify({
      project: 'demo',
      srt: '1\n00:00:00,200 --> 00:00:02,400\nHello world\n\n2\n00:00:02,600 --> 00:00:04,900\nSecond line',
    });
    const res = extractSrtFromJsonText(sample);
    assert.equal(res.format, 'raw-srt');
    assert.equal(res.sourceField, 'srt');
    assert.equal(res.cueCount, 2);
    assert.match(res.srtText, /Hello world/);
    assert.match(res.srtText, /00:00:02,600 --> 00:00:04,900/);
  });

  it('extracts Whisper segments[] with numeric seconds', () => {
    const whisper = JSON.stringify({
      text: 'Welcome back everyone.',
      language: 'en',
      segments: [
        { id: 0, start: 0.0, end: 2.35, text: ' Welcome back ' },
        { id: 1, start: 2.4, end: 5.1, text: 'everyone.' },
      ],
    });
    const res = extractSrtFromJsonText(whisper);
    assert.equal(res.format, 'segments');
    assert.equal(res.sourceField, 'segments');
    assert.equal(res.cueCount, 2);
    assert.match(res.srtText, /1\n00:00:00,000 --> 00:00:02,350\nWelcome back/);
    assert.match(res.srtText, /2\n00:00:02,400 --> 00:00:05,100\neveryone\./);
  });

  it('extracts nested subtitles under result.cues with string timestamps', () => {
    const nested = JSON.stringify({
      meta: { fps: 50 },
      result: {
        cues: [
          { from: '00:01:02.100', to: '00:01:04.800', caption: 'Line one' },
          { from: '01:05.000', to: '01:08.250', caption: 'Line two' },
        ],
      },
    });
    const res = extractSrtFromJsonText(nested);
    assert.equal(res.format, 'segments');
    assert.equal(res.sourceField, 'result.cues');
    assert.equal(res.cueCount, 2);
    assert.match(res.srtText, /00:01:02,100 --> 00:01:04,800/);
    assert.match(res.srtText, /00:01:05,000 --> 00:01:08,250/);
  });

  it('groups word-level timestamps into readable cues', () => {
    const wordJson = JSON.stringify({
      words: [
        { word: 'This', start: 0.1, end: 0.3 },
        { word: 'is', start: 0.32, end: 0.45 },
        { word: 'great.', start: 0.5, end: 0.9 },
        { word: 'Next', start: 2.0, end: 2.3 },
        { word: 'line', start: 2.35, end: 2.6 },
      ],
    });
    const res = extractSrtFromJsonText(wordJson);
    assert.equal(res.format, 'words');
    assert.equal(res.sourceField, 'words');
    assert.equal(res.cueCount, 2);
    assert.match(res.srtText, /This is great\./);
    assert.match(res.srtText, /Next line/);
  });

  it('throws a helpful error for scene-only general_data.json without subtitles', () => {
    const faceOnly = JSON.stringify({
      video: { width: 1920, height: 1080, fps: 50 },
      scenes: [{ start: 0, end: 22.28, x: 960, y: 400 }],
    });
    assert.throws(() => extractSrtFromJsonText(faceOnly), /No SRT subtitles found/);
  });

  it('throws a helpful error on invalid JSON', () => {
    assert.throws(() => extractSrtFromJsonText('{not json'), /Invalid JSON syntax/);
  });

  it('builds valid SRT from cuesToSrtText', () => {
    const srt = cuesToSrtText([{ startSec: 1, endSec: 3.5, text: 'Test cue' }]);
    assert.equal(srt, '1\n00:00:01,000 --> 00:00:03,500\nTest cue');
  });
});
