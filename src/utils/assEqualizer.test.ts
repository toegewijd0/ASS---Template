import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fft,
  analyzeSpectrumFrames,
  extractWaveformPeaks,
  generateDemoAudio,
  buildBandEdges,
} from './dsp';
import {
  formatAssTime,
  hexToAssColor,
  hexToAssStyleColor,
  opacityToAssAlphaByte,
  buildFrameDrawings,
  generateAssDocument,
} from './assGenerator';
import { DEFAULT_CONFIG } from '../types/equalizer';

test('fft computes exact impulse spectrum', () => {
  const real = new Float64Array([1, 0, 0, 0, 0, 0, 0, 0]);
  const imag = new Float64Array(8);
  fft(real, imag);
  for (let i = 0; i < 8; i++) {
    assert.ok(Math.abs(real[i] - 1) < 1e-9);
    assert.ok(Math.abs(imag[i]) < 1e-9);
  }
});

test('buildBandEdges stays strictly ordered inside Nyquist bins', () => {
  const edges = buildBandEdges(24, 44100, 2048, 40, 16000);
  assert.equal(edges.length, 24);
  for (const [start, end] of edges) {
    assert.ok(start >= 1);
    assert.ok(end > start);
    assert.ok(end <= 1024);
  }
});

test('generateDemoAudio returns deterministic finite mono PCM', () => {
  const a = generateDemoAudio(22050, 2);
  const b = generateDemoAudio(22050, 2);
  assert.equal(a.samples.length, 44100);
  assert.equal(a.samples[500], b.samples[500]);
  let maxAbs = 0;
  for (let i = 0; i < a.samples.length; i++) {
    const abs = Math.abs(a.samples[i]);
    if (abs > maxAbs) maxAbs = abs;
  }
  assert.ok(maxAbs > 0.3 && maxAbs <= 1.0);
});

test('analyzeSpectrumFrames produces normalized frame data at requested FPS', () => {
  const demo = generateDemoAudio(22050, 2);
  const frames = analyzeSpectrumFrames(demo.samples, demo.sampleRate, {
    ...DEFAULT_CONFIG,
    fps: 25,
    bandCount: 16,
    trimStart: 0,
    trimEnd: 2,
  });
  assert.equal(frames.length, 50);
  assert.equal(frames[0].values.length, 16);
  for (const frame of frames) {
    for (const v of frame.values) {
      assert.ok(v >= 0 && v <= 1);
    }
  }
});

test('extractWaveformPeaks normalizes output between 0 and 1', () => {
  const samples = new Float32Array([0, 0.25, -0.5, 0.1, 0, -0.25]);
  const peaks = extractWaveformPeaks(samples, 3);
  assert.equal(peaks.length, 3);
  assert.equal(peaks[1], 1);
  assert.ok(peaks[0] > 0 && peaks[0] < 1);
});

test('formatAssTime formats centiseconds accurately', () => {
  assert.equal(formatAssTime(0), '0:00:00.00');
  assert.equal(formatAssTime(65.432), '0:01:05.43');
  assert.equal(formatAssTime(3723.99), '1:02:03.99');
  assert.equal(formatAssTime(-4), '0:00:00.00');
});

test('hexToAssColor converts RGB hex to Aegisub BGR format', () => {
  assert.equal(hexToAssColor('#E86A33'), '&H336AE8&');
  assert.equal(hexToAssColor('#f0c'), '&HCC00FF&');
  assert.equal(hexToAssStyleColor('#E86A33', 100), '&H00336AE8');
  assert.equal(opacityToAssAlphaByte(100), '00');
  assert.equal(opacityToAssAlphaByte(0), 'FF');
});

test('buildFrameDrawings produces valid \\p1 drawing commands for every style', () => {
  const sampleFrame = {
    time: 0,
    values: [0.2, 0.6, 0.9, 0.4],
    peaks: [0.4, 0.8, 1.0, 0.5],
  };
  for (const style of [
    'horizon',
    'bars',
    'mirror',
    'peaks',
    'waveform',
    'radial',
    'diamonds',
    'arc',
  ] as const) {
    const drawing = buildFrameDrawings(sampleFrame, { ...DEFAULT_CONFIG, style, bandCount: 4 });
    assert.ok(drawing.primary.startsWith('m '), `style ${style} should start with m`);
    assert.ok(drawing.primary.includes(' l '), `style ${style} should include l command`);
    if (style === 'horizon') {
      assert.ok(drawing.secondary.includes(' b '), 'horizon style should draw tapered bezier line');
    }
  }
});

test('generateAssDocument merges identical silent frames and applies time offset', () => {
  const silentFrame = { time: 0, values: [0, 0, 0, 0], peaks: [0, 0, 0, 0] };
  const frames = [
    { ...silentFrame, time: 0 },
    { ...silentFrame, time: 1 / 30 },
    { ...silentFrame, time: 2 / 30 },
    { time: 3 / 30, values: [0.9, 0.8, 0.7, 0.6], peaks: [0.9, 0.8, 0.7, 0.6] },
  ];
  const res = generateAssDocument(frames, {
    ...DEFAULT_CONFIG,
    bandCount: 4,
    timeOffset: 10,
    mergeIdentical: true,
    useSecondaryColor: false,
    showHorizonLine: false,
    exportMode: 'compact',
  });
  assert.equal(res.mergedCount, 2);
  assert.equal(res.lineCount, 2);
  assert.ok(res.dialogueLines.includes('0:00:10.00,0:00:10.10'));
  assert.ok(res.fullAss.includes('[Script Info]'));
  assert.ok(res.fullAss.includes('[V4+ Styles]'));
  assert.ok(res.fullAss.includes('PlayResX: 1920'));
  assert.ok(res.dialogueLines.includes('\\p1'));
  assert.ok(res.dialogueLines.includes('\\p0'));

  const withHorizon = generateAssDocument(frames, {
    ...DEFAULT_CONFIG,
    style: 'horizon',
    showHorizonLine: true,
    mergeIdentical: true,
  });
  assert.equal(withHorizon.lineCount, 4);
  assert.ok(withHorizon.dialogueLines.includes('eq-peak'));
});

test('generateAssDocument per-bar mode emits one Dialogue line per band per frame', () => {
  const frames = [
    { time: 0, values: [0.2, 0.4, 0.6], peaks: [0.2, 0.4, 0.6] },
    { time: 1 / 30, values: [0.3, 0.5, 0.7], peaks: [0.3, 0.5, 0.7] },
  ];
  const res = generateAssDocument(frames, {
    ...DEFAULT_CONFIG,
    bandCount: 3,
    exportMode: 'per-bar',
  });
  assert.equal(res.lineCount, 6);
  assert.ok(res.dialogueLines.includes('eq-b1'));
  assert.ok(res.dialogueLines.includes('eq-b3'));
});
