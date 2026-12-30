import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SurgeryView } from './components/SurgeryView';
import { ColabPcView } from './components/ColabPcView';
import { GuideView } from './components/GuideView';
import { type ActiveTab, Header } from './components/Header';
import {
  type AppliedBgMusicSelection,
  type AppliedBgSelection,
  BgFootageModal,
} from './components/BgFootageModal';
import { ShortsTemplateView } from './components/ShortsTemplateView';
import { EffectsView } from './components/EffectsView';
import { UpdatesView } from './components/UpdatesView';
import type { SavedTransitionPreset } from './types/transitions';
import { BUILT_IN_TRANSITIONS, mergeTransitionsBanks } from './utils/transitionsBank';
import {
  type AudioDataSummary,
  DEFAULT_CONFIG,
  type EqualizerConfig,
  type SpectrumFrame,
  type ThemePreset,
} from './types/equalizer';
import {
  DEFAULT_SHORTS_TEMPLATE,
  DEFAULT_YOUTUBE_TEMPLATE,
  type ShortsTemplateConfig,
} from './types/template';
import { formatBytes, generateAssDocument } from './utils/assGenerator';
import {
  analyzeSpectrumFrames,
  extractWaveformPeaks,
  generateDemoAudio,
  mixToMono,
} from './utils/dsp';

interface LoadedPcm {
  samples: Float32Array;
  sampleRate: number;
  duration: number;
  channels: Float32Array[];
  summary: AudioDataSummary;
  waveform: number[];
}

function createDemoPcm(): LoadedPcm {
  const demo = generateDemoAudio(44100, 8);
  return {
    samples: demo.samples,
    sampleRate: demo.sampleRate,
    duration: demo.duration,
    channels: [demo.samples],
    summary: {
      name: 'Synth beat demo (120 BPM)',
      sampleRate: demo.sampleRate,
      duration: demo.duration,
      channels: 1,
      isDemo: true,
      sourceMethod: 'demo',
    },
    waveform: extractWaveformPeaks(demo.samples, 160),
  };
}

function isLikelyVideoFile(file: File): boolean {
  if (file.type.startsWith('video/')) return true;
  return /\.(mp4|mkv|mov|webm|avi|flv|wmv|m4v|ts|mts|m2ts|mpg|mpeg|3gp|ogv|vob|asf)$/i.test(file.name);
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('template');
  const [bgFootageOpen, setBgFootageOpen] = useState(false);
  const [pendingBgSelection, setPendingBgSelection] = useState<AppliedBgSelection | null>(null);
  const [pendingBgMusicSelection, setPendingBgMusicSelection] = useState<AppliedBgMusicSelection | null>(null);
  const [config, setConfig] = useState<EqualizerConfig>(DEFAULT_CONFIG);
  const [template, setTemplate] = useState<ShortsTemplateConfig>(DEFAULT_SHORTS_TEMPLATE);
  const [youtubeTemplate, setYoutubeTemplate] = useState<ShortsTemplateConfig>(DEFAULT_YOUTUBE_TEMPLATE);
  const [transitionsBank, setTransitionsBank] = useState<SavedTransitionPreset[]>(() => {
    try {
      const raw = window.localStorage.getItem('ass_eq_transitions_bank_v1');
      return raw ? mergeTransitionsBanks(JSON.parse(raw)) : BUILT_IN_TRANSITIONS;
    } catch {
      return BUILT_IN_TRANSITIONS;
    }
  });
  useEffect(() => {
    let active = true;
    fetch('/api/transitions')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { transitions?: SavedTransitionPreset[] } | null) => {
        if (!active || !Array.isArray(data?.transitions)) return;
        const merged = mergeTransitionsBanks(data.transitions);
        setTransitionsBank(merged);
        try {
          window.localStorage.setItem('ass_eq_transitions_bank_v1', JSON.stringify(merged));
        } catch {
          // ignore quota errors
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const persistTransitionsBank = useCallback((next: SavedTransitionPreset[]) => {
    setTransitionsBank(next);
    try {
      window.localStorage.setItem('ass_eq_transitions_bank_v1', JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
    void fetch('/api/transitions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transitions: next }),
    }).catch(() => undefined);
  }, []);
  const [pcm, setPcm] = useState<LoadedPcm>(() => createDemoPcm());
  const [isDecoding, setIsDecoding] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [extractedAudioInfo, setExtractedAudioInfo] = useState<{
    savedName: string;
    savedPath: string;
    command: string;
    codec: string;
  } | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(1.54);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const playStartCtxTimeRef = useRef<number>(0);
  const playStartOffsetRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);

  const stopAudioPlayback = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.stop();
        sourceNodeRef.current.disconnect();
      } catch {
        // Node already stopped
      }
      sourceNodeRef.current = null;
    }
    setIsPlaying(false);
  }, []);

  useEffect(() => {
    return () => {
      stopAudioPlayback();
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => undefined);
      }
    };
  }, [stopAudioPlayback]);

  const decodeArrayBufferToPcm = useCallback(
    async (
      buffer: ArrayBuffer,
      meta: Pick<AudioDataSummary, 'name' | 'extractedCodec' | 'sourceMethod'>,
    ) => {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = audioCtxRef.current ?? new Ctx();
      audioCtxRef.current = ctx;
      const decoded = await ctx.decodeAudioData(buffer.slice(0));
      const channels: Float32Array[] = [];
      for (let i = 0; i < decoded.numberOfChannels; i++) {
        channels.push(new Float32Array(decoded.getChannelData(i)));
      }
      const mono = mixToMono(channels);
      const defaultEnd = decoded.duration;
      setPcm({
        samples: mono,
        sampleRate: decoded.sampleRate,
        duration: decoded.duration,
        channels,
        summary: {
          name: meta.name,
          sampleRate: decoded.sampleRate,
          duration: decoded.duration,
          channels: decoded.numberOfChannels,
          isDemo: false,
          extractedCodec: meta.extractedCodec,
          sourceMethod: meta.sourceMethod,
        },
        waveform: extractWaveformPeaks(mono, 160),
      });
      setConfig((prev) => ({
        ...prev,
        trimStart: 0,
        trimEnd: Number(defaultEnd.toFixed(2)),
      }));
      setCurrentTime(Math.min(0.5, defaultEnd / 2));
      return { duration: decoded.duration, defaultEnd };
    },
    [],
  );

  const frames = useMemo<SpectrumFrame[]>(() => {
    return analyzeSpectrumFrames(pcm.samples, pcm.sampleRate, {
      fps: config.fps,
      bandCount: config.bandCount,
      minFreq: config.minFreq,
      maxFreq: config.maxFreq,
      sensitivity: config.sensitivity,
      attack: config.attack,
      release: config.release,
      noiseGate: config.noiseGate,
      trimStart: config.trimStart,
      trimEnd: config.trimEnd,
    });
  }, [
    pcm.samples,
    pcm.sampleRate,
    config.fps,
    config.bandCount,
    config.minFreq,
    config.maxFreq,
    config.sensitivity,
    config.attack,
    config.release,
    config.noiseGate,
    config.trimStart,
    config.trimEnd,
  ]);

  const assResult = useMemo(() => {
    return generateAssDocument(frames, config, pcm.summary.name);
  }, [frames, config, pcm.summary.name]);

  const activeFrame = useMemo<SpectrumFrame | null>(() => {
    if (frames.length === 0) return null;
    const rel = currentTime - frames[0].time;
    const idx = Math.round(rel * config.fps);
    const clamped = Math.max(0, Math.min(frames.length - 1, idx));
    return frames[clamped];
  }, [frames, currentTime, config.fps]);

  const startPlaybackFrom = useCallback(
    async (startSec: number) => {
      stopAudioPlayback();
      const clampedStart = Math.max(0, Math.min(pcm.duration - 0.02, startSec));
      try {
        if (!audioCtxRef.current) {
          const Ctx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          audioCtxRef.current = new Ctx();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }

        const buffer = ctx.createBuffer(
          Math.max(1, pcm.channels.length),
          pcm.samples.length,
          pcm.sampleRate,
        );
        pcm.channels.forEach((ch, idx) => {
          buffer.copyToChannel(ch as Float32Array<ArrayBuffer>, idx);
        });

        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);
        sourceNodeRef.current = src;
        playStartCtxTimeRef.current = ctx.currentTime;
        playStartOffsetRef.current = clampedStart;
        src.start(0, clampedStart);
        setIsPlaying(true);

        const tick = () => {
          const elapsed = ctx.currentTime - playStartCtxTimeRef.current;
          const nextTime = playStartOffsetRef.current + elapsed;
          if (nextTime >= pcm.duration) {
            setCurrentTime(pcm.duration);
            stopAudioPlayback();
            return;
          }
          setCurrentTime(nextTime);
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);

        src.onended = () => {
          if (sourceNodeRef.current === src) {
            stopAudioPlayback();
          }
        };
      } catch {
        const startPerf = performance.now();
        playStartOffsetRef.current = clampedStart;
        setIsPlaying(true);
        const tick = () => {
          const elapsed = (performance.now() - startPerf) / 1000;
          const nextTime = playStartOffsetRef.current + elapsed;
          if (nextTime >= pcm.duration) {
            setCurrentTime(config.trimStart);
            stopAudioPlayback();
            return;
          }
          setCurrentTime(nextTime);
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }
    },
    [pcm, stopAudioPlayback, config.trimStart],
  );

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      stopAudioPlayback();
    } else {
      const startAt = currentTime >= pcm.duration - 0.05 ? config.trimStart : currentTime;
      void startPlaybackFrom(startAt);
    }
  }, [isPlaying, stopAudioPlayback, currentTime, pcm.duration, config.trimStart, startPlaybackFrom]);

  const handleSeek = useCallback(
    (timeSec: number) => {
      const clamped = Math.max(0, Math.min(pcm.duration, timeSec));
      setCurrentTime(clamped);
      if (isPlaying) {
        void startPlaybackFrom(clamped);
      }
    },
    [pcm.duration, isPlaying, startPlaybackFrom],
  );

  const handleConfigChange = useCallback((patch: Partial<EqualizerConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSelectTheme = useCallback((theme: ThemePreset) => {
    setConfig((prev) => {
      const scaleX = prev.playResX / 1920;
      const scaleY = prev.playResY / 1080;
      const nextPosX =
        theme.patch.posX !== undefined ? Math.round(theme.patch.posX * scaleX) : prev.posX;
      const nextPosY =
        theme.patch.posY !== undefined ? Math.round(theme.patch.posY * scaleY) : prev.posY;
      return {
        ...prev,
        ...theme.patch,
        posX: nextPosX,
        posY: nextPosY,
        activeThemeId: theme.id,
      };
    });
  }, []);

  const requestServerAudioExtract = useCallback(
    async (
      file: File | null,
      savedPathOverride?: string,
      filenameOverride?: string,
      onProgress?: (pct: number, loadedMb: string, totalMb: string) => void,
    ) => {
      if (!file && (savedPathOverride || filenameOverride)) {
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 45000);
        try {
          const resp = await fetch('/api/extract-audio', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              savedPath: savedPathOverride || undefined,
              filename: filenameOverride || undefined,
            }),
            signal: ctrl.signal,
          });
          if (!resp.ok) {
            const payload = await resp.json().catch(() => ({ error: `FFmpeg extraction failed (HTTP ${resp.status}).` }));
            throw new Error(payload.error || `FFmpeg extraction failed (HTTP ${resp.status}).`);
          }
          const codec = resp.headers.get('X-Extracted-Codec') || 'audio';
          const method = resp.headers.get('X-FFmpeg-Method') || 'ffmpeg -vn -c:a copy';
          const savedName = resp.headers.get('X-Saved-Audio-Name') || '';
          const savedPath = resp.headers.get('X-Saved-Audio-Path') || '';
          const command = resp.headers.get('X-FFmpeg-Command') || '';
          const elapsedMs = Number(resp.headers.get('X-Extract-Elapsed-Ms') || 0) || 0;
          const buf = await resp.arrayBuffer();
          return { buf, codec, method, savedName, savedPath, command, elapsedMs };
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            throw new Error('FFmpeg audio extraction timed out after 45s. Retry or check the file format.');
          }
          throw err;
        } finally {
          window.clearTimeout(timer);
        }
      }

      if (!file) {
        throw new Error('No media source provided for audio extraction.');
      }

      return new Promise<{
        buf: ArrayBuffer;
        codec: string;
        method: string;
        savedName: string;
        savedPath: string;
        command: string;
        elapsedMs: number;
      }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/extract-audio');
        xhr.responseType = 'arraybuffer';
        xhr.timeout = 180000;
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            const pct = Math.min(100, Math.round((ev.loaded / ev.total) * 100));
            onProgress?.(pct, (ev.loaded / 1048576).toFixed(1), (ev.total / 1048576).toFixed(1));
          }
        };
        xhr.onload = () => {
          if (xhr.status < 200 || xhr.status >= 300) {
            let msg = `FFmpeg extraction failed (HTTP ${xhr.status}).`;
            try {
              const txt = new TextDecoder().decode(xhr.response as ArrayBuffer);
              const parsed = JSON.parse(txt) as { error?: string };
              if (parsed.error) msg = parsed.error;
            } catch {
              // ignore non-json error body
            }
            reject(new Error(msg));
            return;
          }
          resolve({
            buf: xhr.response as ArrayBuffer,
            codec: xhr.getResponseHeader('X-Extracted-Codec') || 'audio',
            method: xhr.getResponseHeader('X-FFmpeg-Method') || 'ffmpeg -vn -c:a copy',
            savedName: xhr.getResponseHeader('X-Saved-Audio-Name') || '',
            savedPath: xhr.getResponseHeader('X-Saved-Audio-Path') || '',
            command: xhr.getResponseHeader('X-FFmpeg-Command') || '',
            elapsedMs: Number(xhr.getResponseHeader('X-Extract-Elapsed-Ms') || 0) || 0,
          });
        };
        xhr.onerror = () => reject(new Error('Network error during audio extraction upload. Try again or pick a smaller clip.'));
        xhr.ontimeout = () => reject(new Error('Audio extraction upload timed out after 3 minutes.'));
        const form = new FormData();
        form.append('media', file);
        xhr.send(form);
      });
    },
    [],
  );

  const handleUploadFile = useCallback(
    async (file: File, preSavedPath?: string) => {
      stopAudioPlayback();
      setIsDecoding(true);
      setErrorMessage(null);
      setStatusMessage(null);
      setExtractedAudioInfo(null);

      try {
        if (isLikelyVideoFile(file)) {
          // Extract audio strictly via FFmpeg stream copy (-vn -c:a copy) with zero re-encoding.
          // When preSavedPath is provided (already uploaded once by the stage), send only a tiny JSON request (~<1s).
          const startedAt = Date.now();
          let first;
          if (preSavedPath) {
            setStatusMessage(`Running ffmpeg -vn -c:a copy on "${file.name}" (server copy)…`);
            first = await requestServerAudioExtract(null, preSavedPath, file.name);
          } else {
            setStatusMessage(`Uploading "${file.name}" for ffmpeg -vn -c:a copy (0%)…`);
            first = await requestServerAudioExtract(file, undefined, undefined, (pct, loaded, total) => {
              setStatusMessage(
                pct < 100
                  ? `Uploading "${file.name}" for audio extract: ${pct}% (${loaded}/${total} MB)…`
                  : `Upload done — running ffmpeg -vn -c:a copy on "${file.name}"…`,
              );
            });
          }
          const secLabel = `${((first.elapsedMs || Date.now() - startedAt) / 1000).toFixed(2)}s`;
          if (first.savedName && first.savedPath) {
            setExtractedAudioInfo({
              savedName: first.savedName,
              savedPath: first.savedPath,
              command: first.command || `ffmpeg -y -i "${file.name}" -vn -map 0:a:0 -c:a copy "${first.savedPath}"`,
              codec: first.codec,
            });
          }
          try {
            const decodedMeta = await decodeArrayBufferToPcm(first.buf, {
              name: first.savedName || file.name,
              extractedCodec: first.codec,
              sourceMethod: 'ffmpeg-copy',
            });
            const rangeNote =
              decodedMeta.duration > 20
                ? ` Export range set to 0–${decodedMeta.defaultEnd}s of ${decodedMeta.duration.toFixed(1)}s.`
                : '';
            const pathNote = first.savedPath ? ` Saved: ${first.savedPath}.` : '';
            setStatusMessage(
              `Extracted "${first.codec}" from "${file.name}" via ${first.method} in ${secLabel}.${pathNote}${rangeNote}`,
            );
          } catch {
            // Keep the pure stream-copied file in temp_audio/ without re-encoding.
            const pathNote = first.savedPath ? ` Saved to ${first.savedPath}.` : '';
            setStatusMessage(
              `Extracted "${first.codec}" via ${first.method} in ${secLabel} (no re-encoding).${pathNote} Browser cannot preview "${first.codec}" natively.`,
            );
          }
          return;
        }

        // Standard audio file: decode directly in browser first, fall back to FFmpeg -c:a copy if browser rejects it
        const arrayBuf = await file.arrayBuffer();
        try {
          const decodedMeta = await decodeArrayBufferToPcm(arrayBuf, {
            name: file.name,
            sourceMethod: 'local',
          });
          const rangeNote =
            decodedMeta.duration > 20
              ? ` Export range set to 0–${decodedMeta.defaultEnd}s of ${decodedMeta.duration.toFixed(1)}s (adjust Export end below if needed).`
              : '';
          setStatusMessage(`Loaded "${file.name}" (${decodedMeta.duration.toFixed(1)}s).${rangeNote}`);
        } catch {
          setStatusMessage(`Browser could not decode "${file.name}" — trying ffmpeg -c:a copy…`);
          const extracted = await requestServerAudioExtract(file);
          if (extracted.savedName && extracted.savedPath) {
            setExtractedAudioInfo({
              savedName: extracted.savedName,
              savedPath: extracted.savedPath,
              command: extracted.command,
              codec: extracted.codec,
            });
          }
          try {
            const decodedMeta = await decodeArrayBufferToPcm(extracted.buf, {
              name: file.name,
              extractedCodec: extracted.codec,
              sourceMethod: 'ffmpeg-copy',
            });
            const rangeNote =
              decodedMeta.duration > 20
                ? ` Export range set to 0–${decodedMeta.defaultEnd}s of ${decodedMeta.duration.toFixed(1)}s.`
                : '';
            setStatusMessage(
              `Extracted "${extracted.codec}" from "${file.name}" via ${extracted.method}.${rangeNote}`,
            );
          } catch {
            const pathNote = extracted.savedPath ? ` Saved to ${extracted.savedPath}.` : '';
            setStatusMessage(
              `Extracted "${extracted.codec}" via ${extracted.method} (no re-encoding).${pathNote} Browser cannot preview "${extracted.codec}" natively.`,
            );
          }
        }
      } catch (err) {
        setStatusMessage(null);
        setErrorMessage(
          err instanceof Error
            ? err.message
            : `Could not decode "${file.name}". Please choose a valid audio or video file.`,
        );
      } finally {
        setIsDecoding(false);
      }
    },
    [stopAudioPlayback, decodeArrayBufferToPcm, requestServerAudioExtract],
  );

  const handleImportUrl = useCallback(
    async (rawUrl: string) => {
      stopAudioPlayback();
      setIsDecoding(true);
      setErrorMessage(null);
      setStatusMessage('Fetching media URL and extracting audio with ffmpeg -c:a copy…');

      try {
        const resp = await fetch('/api/fetch-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: rawUrl }),
        });
        if (!resp.ok) {
          const payload = await resp.json().catch(() => ({ error: 'URL import failed.' }));
          throw new Error(payload.error || 'URL import failed.');
        }
        const codec = resp.headers.get('X-Extracted-Codec') || 'audio';
        const buf = await resp.arrayBuffer();
        let displayName = 'Imported audio';
        try {
          const u = new URL(rawUrl);
          displayName = decodeURIComponent(u.pathname.split('/').pop() || u.hostname);
        } catch {
          displayName = rawUrl;
        }
        const decodedMeta = await decodeArrayBufferToPcm(buf, {
          name: displayName,
          extractedCodec: codec,
          sourceMethod: 'url',
        });
        const rangeNote =
          decodedMeta.duration > 20
            ? ` Export range set to 0–${decodedMeta.defaultEnd}s of ${decodedMeta.duration.toFixed(1)}s.`
            : '';
        setStatusMessage(`Imported "${displayName}" (${codec} via ffmpeg -vn -c:a copy).${rangeNote}`);
      } catch (err) {
        setStatusMessage(null);
        setErrorMessage(err instanceof Error ? err.message : 'Failed to import URL.');
      } finally {
        setIsDecoding(false);
      }
    },
    [stopAudioPlayback, decodeArrayBufferToPcm],
  );

  const handleUseDemo = useCallback(() => {
    stopAudioPlayback();
    setErrorMessage(null);
    setStatusMessage(null);
    setExtractedAudioInfo(null);
    const demo = createDemoPcm();
    setPcm(demo);
    setConfig((prev) => ({
      ...prev,
      trimStart: 0,
      trimEnd: demo.duration,
    }));
    setCurrentTime(1.54);
  }, [stopAudioPlayback]);

  const handleDownloadAss = useCallback(() => {
    const freshAss = generateAssDocument(frames, config, pcm.summary.name);
    const blob = new Blob([freshAss.fullAss], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const baseName = pcm.summary.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName || 'audio'}_equalizer.ass`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }, [frames, config, pcm.summary.name]);

  const activeTemplate = activeTab === 'youtube' ? youtubeTemplate : template;

  const buildShortsEqAss = useCallback(
    (targetTemplate: ShortsTemplateConfig = activeTemplate, durationSec?: number) => {
      const sc = targetTemplate.eqScale;
      const shortsEqConfig: EqualizerConfig = {
        ...config,
        playResX: targetTemplate.width,
        playResY: targetTemplate.height,
        posX: Math.round(targetTemplate.width / 2 + (targetTemplate.eqXOffset ?? 0)),
        posY: Math.round(targetTemplate.eqY),
        barWidth: Math.max(2, Math.round(config.barWidth * sc)),
        barGap: Math.max(0, Math.round(config.barGap * sc)),
        maxHeight: Math.max(12, Math.round(config.maxHeight * sc)),
        minHeight: Math.max(2, Math.round(config.minHeight * sc)),
        cornerRadius: Math.max(0, Math.round(config.cornerRadius * sc)),
        borderWidth: Number((config.borderWidth * sc).toFixed(2)),
        blur: Number((config.blur * sc).toFixed(2)),
        radialInnerRadius: Math.max(40, Math.round(config.radialInnerRadius * sc)),
      };
      // Channel handle now ships as its own standalone channel.ass file and is merged
      // into merged_eq_and_subs.ass — keeping eq.ass strictly pure equalizer events.
      return generateAssDocument(frames, shortsEqConfig, pcm.summary.name);
    },
    [frames, config, activeTemplate, pcm.summary.name, pcm.duration],
  );

  const handleDownloadShortsEqAss = useCallback(
    (targetTemplate: ShortsTemplateConfig = activeTemplate) => {
      const freshAss = buildShortsEqAss(targetTemplate);
      const blob = new Blob([freshAss.fullAss], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const baseName = pcm.summary.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName || 'template'}_${targetTemplate.width}x${targetTemplate.height}_equalizer.ass`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    },
    [buildShortsEqAss, pcm.summary.name, activeTemplate],
  );

  const getShortsEqAssText = useCallback(
    (durationSec?: number) => buildShortsEqAss(template, durationSec).fullAss,
    [buildShortsEqAss, template],
  );
  const getYoutubeEqAssText = useCallback(
    (durationSec?: number) => buildShortsEqAss(youtubeTemplate, durationSec).fullAss,
    [buildShortsEqAss, youtubeTemplate],
  );

  return (
    <div className="min-h-screen bg-[#111315] text-[#E6E9ED]">
      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onOpenBgFootageModal={() => setBgFootageOpen(true)}
        onDownload={handleDownloadAss}
        disableDownload={isDecoding || assResult.lineCount === 0}
      />

      <main>
        {activeTab === 'template' && (
          <ShortsTemplateView
            studioMode="shorts"
            template={template}
            eqConfig={config}
            activeFrame={activeFrame}
            currentTime={currentTime}
            duration={pcm.duration}
            isPlaying={isPlaying}
            isDecoding={isDecoding}
            audioSummary={pcm.summary}
            statusMessage={statusMessage}
            errorMessage={errorMessage}
            onTogglePlay={handleTogglePlay}
            onSeek={handleSeek}
            onTemplateChange={(patch) => setTemplate((prev) => ({ ...prev, ...patch }))}
            onResetTemplate={() => setTemplate(DEFAULT_SHORTS_TEMPLATE)}
            onExtractAudioFromVideo={handleUploadFile}
            onDownloadShortsEqAss={() => handleDownloadShortsEqAss(template)}
            getShortsEqAssText={getShortsEqAssText}
            onOpenColabTab={() => setActiveTab('colab')}
            externalBgSelection={pendingBgSelection}
            onConsumeExternalBg={() => setPendingBgSelection(null)}
            externalBgMusicSelection={pendingBgMusicSelection}
            onConsumeExternalBgMusic={() => setPendingBgMusicSelection(null)}
            transitionsBank={transitionsBank}
          />
        )}

        {activeTab === 'youtube' && (
          <ShortsTemplateView
            studioMode="youtube"
            template={youtubeTemplate}
            eqConfig={config}
            activeFrame={activeFrame}
            currentTime={currentTime}
            duration={pcm.duration}
            isPlaying={isPlaying}
            isDecoding={isDecoding}
            audioSummary={pcm.summary}
            statusMessage={statusMessage}
            errorMessage={errorMessage}
            onTogglePlay={handleTogglePlay}
            onSeek={handleSeek}
            onTemplateChange={(patch) => setYoutubeTemplate((prev) => ({ ...prev, ...patch }))}
            onResetTemplate={() => setYoutubeTemplate(DEFAULT_YOUTUBE_TEMPLATE)}
            onExtractAudioFromVideo={handleUploadFile}
            onDownloadShortsEqAss={() => handleDownloadShortsEqAss(youtubeTemplate)}
            getShortsEqAssText={getYoutubeEqAssText}
            onOpenColabTab={() => setActiveTab('colab')}
            externalBgSelection={pendingBgSelection}
            onConsumeExternalBg={() => setPendingBgSelection(null)}
            externalBgMusicSelection={pendingBgMusicSelection}
            onConsumeExternalBgMusic={() => setPendingBgMusicSelection(null)}
            transitionsBank={transitionsBank}
          />
        )}

        {activeTab === 'surgery' && <SurgeryView />}

        {activeTab === 'colab' && (
          <ColabPcView eqConfig={config} template={activeTemplate} />
        )}

        {activeTab === 'guide' && <GuideView />}

        {activeTab === 'updates' && <UpdatesView />}

        {activeTab === 'effects' && (
          <EffectsView
            effects={transitionsBank}
            onAddEffect={(preset) => persistTransitionsBank([...transitionsBank, preset])}
            onUpdateEffect={(id, patch) =>
              persistTransitionsBank(
                transitionsBank.map((t) => (t.id === id ? { ...t, ...patch } : t)),
              )
            }
            onDeleteEffect={(id) =>
              persistTransitionsBank(transitionsBank.filter((t) => t.id !== id || t.builtIn))
            }
          />
        )}
      </main>

      <BgFootageModal
        open={bgFootageOpen}
        onClose={() => setBgFootageOpen(false)}
        onUseBackground={(item) => {
          setPendingBgSelection(item);
          if (activeTab !== 'template' && activeTab !== 'youtube') {
            setActiveTab('template');
          }
        }}
        onUseBgMusic={(item) => {
          setPendingBgMusicSelection(item);
          if (activeTab !== 'template' && activeTab !== 'youtube') {
            setActiveTab('template');
          }
        }}
      />
    </div>
  );
}
