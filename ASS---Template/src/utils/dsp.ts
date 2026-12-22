import type { EqualizerConfig, SpectrumFrame } from '../types/equalizer';

/**
 * Pure radix-2 Cooley-Tukey FFT (in-place).
 * real and imag must have power-of-two length N.
 */
export function fft(real: Float64Array, imag: Float64Array): void {
  const n = real.length;
  if (n <= 1) return;

  // Bit-reversal permutation
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wStepR = Math.cos(angle);
    const wStepI = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wR = 1;
      let wI = 0;
      for (let k = 0; k < halfLen; k++) {
        const even = i + k;
        const odd = even + halfLen;

        const tR = wR * real[odd] - wI * imag[odd];
        const tI = wR * imag[odd] + wI * real[odd];

        real[odd] = real[even] - tR;
        imag[odd] = imag[even] - tI;
        real[even] += tR;
        imag[even] += tI;

        const nextWR = wR * wStepR - wI * wStepI;
        wI = wR * wStepI + wI * wStepR;
        wR = nextWR;
      }
    }
  }
}

/**
 * Generates a Hann window table of length `size`.
 */
export function createHannWindow(size: number): Float64Array {
  const win = new Float64Array(size);
  if (size <= 1) {
    win.fill(1);
    return win;
  }
  const factor = (2 * Math.PI) / (size - 1);
  for (let i = 0; i < size; i++) {
    win[i] = 0.5 * (1 - Math.cos(factor * i));
  }
  return win;
}

/**
 * Computes logarithmic frequency bin edges mapped to FFT indices.
 */
export function buildBandEdges(
  bandCount: number,
  sampleRate: number,
  fftSize: number,
  minFreq: number,
  maxFreq: number,
): Array<[number, number]> {
  const nyquist = sampleRate / 2;
  const fMin = Math.max(20, Math.min(minFreq, nyquist - 10));
  const fMax = Math.max(fMin + 20, Math.min(maxFreq, nyquist));
  const halfBins = fftSize / 2;
  const logRatio = fMax / fMin;
  const edges: Array<[number, number]> = [];

  for (let b = 0; b < bandCount; b++) {
    const startFreq = fMin * Math.pow(logRatio, b / bandCount);
    const endFreq = fMin * Math.pow(logRatio, (b + 1) / bandCount);
    let startBin = Math.floor((startFreq / nyquist) * halfBins);
    let endBin = Math.ceil((endFreq / nyquist) * halfBins);
    startBin = Math.max(1, Math.min(halfBins - 1, startBin));
    endBin = Math.max(startBin + 1, Math.min(halfBins, endBin));
    edges.push([startBin, endBin]);
  }
  return edges;
}

/**
 * Analyzes mono PCM samples into frame-by-frame normalized spectrum frames
 * aligned to the requested video FPS and trim range.
 */
export function analyzeSpectrumFrames(
  samples: Float32Array,
  sampleRate: number,
  config: Pick<
    EqualizerConfig,
    | 'fps'
    | 'bandCount'
    | 'minFreq'
    | 'maxFreq'
    | 'sensitivity'
    | 'attack'
    | 'release'
    | 'noiseGate'
    | 'trimStart'
    | 'trimEnd'
  >,
  fftSize = 2048,
): SpectrumFrame[] {
  const duration = samples.length / sampleRate;
  const startSec = Math.max(0, Math.min(config.trimStart, Math.max(0, duration - 0.05)));
  const endSec = Math.max(startSec + 0.05, Math.min(config.trimEnd, duration));
  const fps = Math.max(1, Math.min(120, config.fps));
  const bandCount = Math.max(4, Math.min(128, Math.round(config.bandCount)));
  const stepSec = 1 / fps;
  const frameCount = Math.max(1, Math.floor((endSec - startSec) / stepSec));

  const window = createHannWindow(fftSize);
  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);
  const bandEdges = buildBandEdges(bandCount, sampleRate, fftSize, config.minFreq, config.maxFreq);

  const prevValues = new Float64Array(bandCount);
  const peaks = new Float64Array(bandCount);
  const frames: SpectrumFrame[] = [];
  const halfFft = fftSize >> 1;

  for (let f = 0; f < frameCount; f++) {
    const t = startSec + f * stepSec;
    const centerSample = Math.floor(t * sampleRate);
    const offset = centerSample - halfFft;

    for (let i = 0; i < fftSize; i++) {
      const idx = offset + i;
      real[i] = idx >= 0 && idx < samples.length ? samples[idx] * window[i] : 0;
      imag[i] = 0;
    }

    fft(real, imag);

    const frameValues = new Array<number>(bandCount);
    const framePeaks = new Array<number>(bandCount);

    for (let b = 0; b < bandCount; b++) {
      const [binStart, binEnd] = bandEdges[b];
      let sum = 0;
      let maxBin = 0;
      let count = 0;
      for (let k = binStart; k < binEnd; k++) {
        const mag = Math.hypot(real[k], imag[k]) / (fftSize * 0.25);
        sum += mag;
        if (mag > maxBin) maxBin = mag;
        count++;
      }
      // Blend RMS/average and peak magnitude for lively yet smooth visuals
      const avg = count > 0 ? sum / count : 0;
      const raw = avg * 0.55 + maxBin * 0.45;

      // Perceptual tilt compensation (+treble) so upper mids & highs move expressively
      const normB = b / Math.max(1, bandCount - 1);
      const tilt = 1 + Math.pow(normB, 1.1) * 4.6;
      // Convert to perceptual curve
      const dbLike = Math.log10(1 + raw * tilt * 13) / Math.log10(14);
      let target = Math.max(0, dbLike * config.sensitivity);

      if (target < config.noiseGate) {
        target = 0;
      } else if (config.noiseGate > 0) {
        target = (target - config.noiseGate) / Math.max(0.01, 1 - config.noiseGate);
      }
      target = Math.max(0, Math.min(1, target));

      const prev = prevValues[b];
      const coeff = target > prev ? config.attack : config.release;
      const smoothed = prev + (target - prev) * Math.max(0.05, Math.min(1, coeff));
      prevValues[b] = smoothed;
      frameValues[b] = smoothed;

      // Peak hold with gentle gravity decay
      if (smoothed >= peaks[b]) {
        peaks[b] = smoothed;
      } else {
        peaks[b] = Math.max(smoothed, peaks[b] - 0.024 * (30 / fps));
      }
      framePeaks[b] = peaks[b];
    }

    frames.push({
      time: t,
      values: frameValues,
      peaks: framePeaks,
    });
  }

  return frames;
}

/**
 * Downsamples mono PCM samples into bucketed peak amplitudes (0..1) for the timeline scrubber waveform.
 */
export function extractWaveformPeaks(samples: Float32Array, buckets = 180): number[] {
  if (samples.length === 0 || buckets <= 0) return [];
  const step = samples.length / buckets;
  const result = new Array<number>(buckets);
  let maxOverall = 0.0001;

  for (let i = 0; i < buckets; i++) {
    const start = Math.floor(i * step);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * step)));
    let maxVal = 0;
    for (let j = start; j < end; j++) {
      const abs = Math.abs(samples[j]);
      if (abs > maxVal) maxVal = abs;
    }
    result[i] = maxVal;
    if (maxVal > maxOverall) maxOverall = maxVal;
  }

  return result.map((v) => Math.min(1, v / maxOverall));
}

/**
 * Deterministic musical synth beat (120 BPM, 8 seconds) so users can preview,
 * play back, tweak EQ settings, and copy real .ass output immediately.
 */
export function generateDemoAudio(
  sampleRate = 44100,
  durationSec = 8,
): { samples: Float32Array; sampleRate: number; duration: number } {
  const length = Math.floor(sampleRate * durationSec);
  const samples = new Float32Array(length);
  const bpm = 120;
  const beatDur = 60 / bpm; // 0.5s
  const chordRoots = [110, 87.31, 130.81, 98.0]; // Am - F - C - G

  // Simple deterministic LCG PRNG for crisp hi-hat/snare noise
  let seed = 13379;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const beatIndex = Math.floor(t / beatDur);
    const beatPhase = t - beatIndex * beatDur;
    const barIndex = Math.floor(beatIndex / 4) % chordRoots.length;
    const root = chordRoots[barIndex];

    // Punchy kick on every beat
    const kickEnv = Math.exp(-beatPhase * 11);
    const kickFreq = 52 + 125 * Math.exp(-beatPhase * 28);
    const kick = Math.sin(2 * Math.PI * kickFreq * beatPhase) * kickEnv * 0.62;

    // Snare on beats 1 and 3 (0-indexed)
    let snare = 0;
    if (beatIndex % 2 === 1) {
      const snareEnv = Math.exp(-beatPhase * 18);
      snare = (nextRand() * 0.35 + Math.sin(2 * Math.PI * 185 * beatPhase) * 0.15) * snareEnv;
    }

    // Crisp offbeat 8th-note hi-hat + subtle shimmer
    const eighthPhase = t % (beatDur / 2);
    const isOffbeat = Math.floor(t / (beatDur / 2)) % 2 === 1;
    const hatEnv = Math.exp(-eighthPhase * (isOffbeat ? 22 : 42));
    const hatNoise = nextRand();
    const hat = hatNoise * hatEnv * (isOffbeat ? 0.24 : 0.11);

    // Warm saw-like bass groove (fundamental + harmonics)
    const bassGate = Math.exp(-beatPhase * 3.2);
    const bass =
      (Math.sin(2 * Math.PI * root * t) * 0.24 +
        Math.sin(2 * Math.PI * root * 2 * t) * 0.12 +
        Math.sin(2 * Math.PI * root * 3 * t) * 0.07) *
      (0.35 + 0.65 * bassGate);

    // Bright arpeggio synth spanning mids through upper presence (1-6 kHz)
    const step16 = Math.floor(t / (beatDur / 4));
    const arpPhase = t % (beatDur / 4);
    const arpRatios = [2, 3, 4, 5, 6, 4, 8, 5];
    const arpFreq = Math.min(6500, root * arpRatios[step16 % arpRatios.length] * 3);
    const arpEnv = Math.exp(-arpPhase * 9.5);
    const arp =
      (Math.sin(2 * Math.PI * arpFreq * t) * 0.15 +
        Math.sin(2 * Math.PI * Math.min(11000, arpFreq * 2) * t) * 0.09) *
      arpEnv;

    // Subtle harmonic pad sweep
    const pad =
      Math.sin(2 * Math.PI * root * 2 * t) * 0.06 +
      Math.sin(2 * Math.PI * root * 3 * t) * 0.05 +
      Math.sin(2 * Math.PI * root * 4 * t) * 0.03;

    // Fade in/out softly at edges
    const edgeFade =
      t < 0.03 ? t / 0.03 : t > durationSec - 0.15 ? Math.max(0, (durationSec - t) / 0.15) : 1;

    samples[i] = Math.max(-1, Math.min(1, (kick + snare + hat + bass + arp + pad) * edgeFade));
  }

  return { samples, sampleRate, duration: durationSec };
}

/**
 * Downmixes multi-channel AudioBuffer PCM channels into one mono Float32Array.
 */
export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0];
  const len = channels[0].length;
  const mono = new Float32Array(len);
  const inv = 1 / channels.length;
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    for (let i = 0; i < len; i++) {
      mono[i] += ch[i] * inv;
    }
  }
  return mono;
}
