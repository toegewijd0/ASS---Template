import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildTranscriptionJson,
  compactTranscriptionJsonForComprehension,
  generateComprehensionTrimMergeScript,
  generateSrtFromTranscriptionJson,
  parseFfmpegSilenceDetect,
  parseOneGoSnippetSummary,
} from './surgeryTranscribe';

test('parseFfmpegSilenceDetect parses start/end intervals cleanly', () => {
  const stderr = `
    [silencedetect @ 0x1] silence_start: 1.25
    [silencedetect @ 0x1] silence_end: 1.85 | silence_duration: 0.6
    [silencedetect @ 0x1] silence_start: 4.00
  `;
  const intervals = parseFfmpegSilenceDetect(stderr, 5.2);
  assert.deepEqual(intervals, [
    [1.25, 1.85],
    [4, 5.2],
  ]);
});

test('buildTranscriptionJson snaps word starts out of silence intervals and produces Colab Whisper schema', () => {
  const out = buildTranscriptionJson({
    audioPath: '/tmp/sample.m4a',
    silenceIntervals: [[0, 0.5], [1.2, 2.1]],
    rawWords: [
      { word: 'سلام', start: 0.2, end: 0.9 },
      { word: 'دوستان.', start: 1.3, end: 2.6 },
    ],
  });
  assert.equal(out.audio_path, '/tmp/sample.m4a');
  assert.equal(out.words.length, 2);
  assert.equal(out.words[0].start, 0.5);
  assert.equal(out.words[0].silence_type, 'pause');
  assert.equal(out.words[1].start, 2.1);
  assert.equal(out.words[1].has_punctuation, true);
  assert.equal(out.words[1].silence_type, 'silence');
  assert.equal(out.total_duration, 2.6);
});

test('generateSrtFromTranscriptionJson obeys maxWords/maxChars and eliminates overlaps', () => {
  const json = buildTranscriptionJson({
    audioPath: 'demo.wav',
    silenceIntervals: [],
    rawWords: [
      { word: 'This', start: 0.1, end: 0.4 },
      { word: 'is', start: 0.42, end: 0.6 },
      { word: 'a', start: 0.62, end: 0.7 },
      { word: 'test.', start: 0.72, end: 1.2 },
      { word: 'Next', start: 1.15, end: 1.5 },
      { word: 'line', start: 1.52, end: 1.9 },
    ],
  });
  const srt = generateSrtFromTranscriptionJson(json, {
    maxWordsPerLine: 4,
    maxCharsPerLine: 25,
    silenceBreakSec: 0.15,
  });
  // Exact Colab SRTGenerator breaks after "a" when lineWords.length >= 3 and applies 0.04s lead-in for 0.1s initial gap.
  assert.match(srt, /1\n00:00:00,060 --> 00:00:00,700\nThis is a/);
  assert.match(srt, /2\n00:00:00,720 --> 00:00:01,149\ntest\./);
  assert.match(srt, /3\n00:00:01,150 --> 00:00:01,900\nNext line/);

  // 4 words without a stop-word break stay grouped and resolve overlap (+0.001s)
  const fourWordJson = buildTranscriptionJson({
    audioPath: 'demo.wav',
    silenceIntervals: [],
    rawWords: [
      { word: 'One', start: 0.0, end: 0.3 },
      { word: 'two', start: 0.32, end: 0.55 },
      { word: 'three', start: 0.57, end: 0.8 },
      { word: 'four.', start: 0.82, end: 1.2 },
      { word: 'Five', start: 1.15, end: 1.5 },
    ],
  });
  const fourWordSrt = generateSrtFromTranscriptionJson(fourWordJson, {
    maxWordsPerLine: 4,
    maxCharsPerLine: 25,
    silenceBreakSec: 0.15,
  });
  assert.match(fourWordSrt, /1\n00:00:00,000 --> 00:00:01,200\nOne two three four\./);
  assert.match(fourWordSrt, /2\n00:00:01,201 --> 00:00:01,500\nFive/);

  // Script A chunks compatibility
  const srtChunks = generateSrtFromTranscriptionJson(
    {
      chunks: [
        { text: 'Hello', timestamp: [0, 0.4] },
        { text: 'world!', timestamp: [0.45, 0.9] },
      ],
    },
    { maxWordsPerLine: 4, maxCharsPerLine: 20 },
  );
  assert.match(srtChunks, /Hello world!/);
});

test('parseOneGoSnippetSummary extracts key CONFIG fields and transition tags', () => {
  const code = `
CONFIG = {
  "video_style_id": "vhs2",
  "main_crf": 24,
  "main_preset": "veryslow",
  "video_zoom": 1.35,
  "burn_subtitles": True,
  "transition_markers": [{"tag": "#Bokeh", "timeSec": 2.4}, {"tag": "#Glitch03", "timeSec": 5.0}],
}
`;
  const parsed = parseOneGoSnippetSummary(code);
  assert.equal(parsed.video_style_id, 'vhs2');
  assert.equal(parsed.main_crf, 24);
  assert.equal(parsed.video_zoom, 1.35);
  assert.equal(parsed.burn_subtitles, true);
  assert.equal(parsed.transition_marker_count, 2);
  assert.equal(parsed.transition_tags, '#Bokeh, #Glitch03');
});

test('generateComprehensionTrimMergeScript compiles in Python 3 and creates Parts subfolder for multi-segment topics', () => {
  const script = generateComprehensionTrimMergeScript({
    source_video: 'talk_1080.mp4',
    fps: 30,
    topics: [
      {
        folder_name: '01_single_point',
        title_en: 'Single point',
        thesis_one_line: 'Clear hook and payoff',
        segments: [{ seg_id: 'SEG_001', start: 0.5, end: 12.2, role: 'core', include_in_merge: true }],
      },
      {
        folder_name: '02_scattered_theme',
        title_en: 'Scattered theme',
        thesis_one_line: 'Two non-adjacent parts merged',
        segments: [
          { seg_id: 'SEG_004', start: 18.0, end: 29.5, role: 'setup', include_in_merge: true },
          { seg_id: 'SEG_012', start: 80.2, end: 96.4, role: 'payoff', include_in_merge: true },
        ],
      },
    ],
  });
  assert.ok(script.includes('TRY_STREAM_COPY_MERGE_FIRST = True'));
  assert.ok(script.includes('PRESET = "veryslow"'));
  assert.ok(script.includes('CRF = "20"'));
  assert.ok(script.includes('"-c", "copy"'));
  assert.ok(script.includes('"-c:a", "copy"'));
  assert.ok(script.includes('OUTPUT_BASE_DIR = ""'));
  assert.ok(script.includes('src.resolve().parent.parent'));
  assert.ok(script.includes('parts_dir = topic_dir / "Parts"'));
  assert.ok(script.includes('final_mp4 = topic_dir / f"{folder_name}.mp4"'));
  assert.ok(script.includes('part_file = parts_dir / f"{folder_name}_{p_idx:02d}_{seg_id}_{float(s[\'start\']):.2f}-{float(s[\'end\']):.2f}.mp4"'));
  const customScript = generateComprehensionTrimMergeScript(
    {
      source_video: 'talk_1080.mp4',
      fps: 30,
      topics: [],
    },
    { sourceDrivePath: '/content/drive/MyDrive/MotherFolder/Raw/talk_1080.mp4' },
  );
  assert.ok(customScript.includes('SOURCE_VIDEO = "/content/drive/MyDrive/MotherFolder/Raw/talk_1080.mp4"'));
  const tmpPy = path.join(os.tmpdir(), `surgery_merge_${Date.now()}.py`);
  fs.writeFileSync(tmpPy, script, 'utf8');
  try {
    execFileSync('python3', ['-m', 'py_compile', tmpPy], { stdio: 'pipe' });
  } finally {
    fs.rmSync(tmpPy, { force: true });
  }
});

test('compactTranscriptionJsonForComprehension leaves small JSON untouched', () => {
  const raw = JSON.stringify({ total_duration: 12, words: [{ word: 'hello', start: 0, end: 0.5 }] });
  const res = compactTranscriptionJsonForComprehension(raw, 1000);
  assert.equal(res.wasCompacted, false);
  assert.equal(res.stillExceedsLimit, false);
  assert.equal(res.text, raw);
});

test('compactTranscriptionJsonForComprehension collapses verbose word entries with silence_intervals into phrases', () => {
  const silenceIntervals = Array.from({ length: 40 }, (_, i) => [i * 2, i * 2 + 0.4]);
  const words = Array.from({ length: 60 }, (_, i) => ({
    word: `w${i}`,
    start: i * 0.5 + (i >= 30 ? 1 : 0),
    end: i * 0.5 + 0.4 + (i >= 30 ? 1 : 0),
    duration: 0.4,
    silence_before: i === 30 ? 0.9 : 0.1,
    silence_type: i === 30 ? 'silence' : 'none',
    has_punctuation: false,
    is_speech_start: i === 0,
    silence_intervals: silenceIntervals,
  }));
  const raw = JSON.stringify({ total_duration: 32.5, audio_path: 'talk.m4a', words });
  assert.ok(raw.length > 5000);

  const res = compactTranscriptionJsonForComprehension(raw, 2000);
  assert.equal(res.wasCompacted, true);
  assert.equal(res.stillExceedsLimit, false);
  assert.ok(res.compactedChars < res.originalChars / 4);

  const parsed = JSON.parse(res.text) as { total_duration: number; phrases: Array<{ s: number; e: number; t: string }> };
  assert.equal(parsed.total_duration, 32.5);
  assert.ok(parsed.phrases.length >= 2);
  assert.ok(parsed.phrases[0].t.includes('w0'));
  assert.ok(parsed.phrases[parsed.phrases.length - 1].t.includes('w59'));
});

test('compactTranscriptionJsonForComprehension handles invalid oversized JSON safely', () => {
  const raw = '{bad json'.padEnd(250, 'x');
  const res = compactTranscriptionJsonForComprehension(raw, 100);
  assert.equal(res.wasCompacted, false);
  assert.equal(res.stillExceedsLimit, true);
  assert.equal(res.text, raw);
});

