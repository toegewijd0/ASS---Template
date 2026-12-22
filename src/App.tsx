import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AssOutputView } from './components/AssOutputView';
import { ColabPcView } from './components/ColabPcView';
import { EqualizerCanvas } from './components/EqualizerCanvas';
import { GuideView } from './components/GuideView';
import { type ActiveTab, Header } from './components/Header';
import { InspectorPanel } from './components/InspectorPanel';
import { ShortsTemplateView } from './components/ShortsTemplateView';
import { ThemeGallery } from './components/ThemeGallery';
import { UpdatesView } from './components/UpdatesView';
import { WaveformTimeline } from './components/WaveformTimeline';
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
  const [activeTab, setActiveTab] = useState<ActiveTab>('generator');
  const [config, setConfig] = useState<EqualizerConfig>(DEFAULT_CONFIG);
  const [template, setTemplate] = useState<ShortsTemplateConfig>(DEFAULT_SHORTS_TEMPLATE);
  const [youtubeTemplate, setYoutubeTemplate] = useState<ShortsTemplateConfig>(DEFAULT_YOUTUBE_TEMPLATE);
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
      const defaultEnd = Math.min(decoded.duration, 20);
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

  const requestServerAudioExtract = useCallback(async (file: File, previewWav: boolean) => {
    const form = new FormData();
    form.append('media', file);
    const resp = await fetch(`/api/extract-audio${previewWav ? '?previewWav=1' : ''}`, {
      method: 'POST',
      body: form,
    });
    if (!resp.ok) {
      const payload = await resp.json().catch(() => ({ error: 'FFmpeg extraction failed.' }));
      throw new Error(payload.error || 'FFmpeg extraction failed.');
    }
    const codec = resp.headers.get('X-Extracted-Codec') || 'audio';
    const method = resp.headers.get('X-FFmpeg-Method') || 'ffmpeg -vn -c:a copy';
    const savedName = resp.headers.get('X-Saved-Audio-Name') || '';
    const savedPath = resp.headers.get('X-Saved-Audio-Path') || '';
    const command = resp.headers.get('X-FFmpeg-Command') || '';
    const buf = await resp.arrayBuffer();
    return { buf, codec, method, savedName, savedPath, command };
  }, []);

  const handleUploadFile = useCallback(
    async (file: File) => {
      stopAudioPlayback();
      setIsDecoding(true);
      setErrorMessage(null);
      setStatusMessage(null);
      setExtractedAudioInfo(null);

      try {
        if (isLikelyVideoFile(file)) {
          // 1. Extract audio losslessly using server-side FFmpeg (-vn -c:a copy) into ./temp_audio/
          setStatusMessage(`Extracting audio from "${file.name}" into temp_audio/ via ffmpeg -vn -c:a copy…`);
          const first = await requestServerAudioExtract(file, false);
          if (first.savedName && first.savedPath) {
            setExtractedAudioInfo({
              savedName: first.savedName,
              savedPath: first.savedPath,
              command: first.command || `ffmpeg -y -i "${file.name}" -vn -map 0:a:0 -c:a copy "${first.savedPath}"`,
              codec: first.codec,
            });
          }
          let decodedMeta: { duration: number; defaultEnd: number };
          let usedMethod = first.method;
          try {
            decodedMeta = await decodeArrayBufferToPcm(first.buf, {
              name: first.savedName || file.name,
              extractedCodec: first.codec,
              sourceMethod: 'ffmpeg-copy',
            });
          } catch {
            // Browser cannot natively decode codecs like AC3/EAC3/DTS/MKA — retry with temp WAV decode after -c:a copy
            setStatusMessage(
              `Browser cannot decode "${first.codec}" directly — decoding temp WAV from FFmpeg copy…`,
            );
            const fallback = await requestServerAudioExtract(file, true);
            usedMethod = fallback.method;
            decodedMeta = await decodeArrayBufferToPcm(fallback.buf, {
              name: first.savedName || file.name,
              extractedCodec: fallback.codec,
              sourceMethod: 'ffmpeg-copy',
            });
          }
          const rangeNote =
            decodedMeta.duration > 20
              ? ` Export range set to 0–${decodedMeta.defaultEnd}s of ${decodedMeta.duration.toFixed(1)}s.`
              : '';
          const pathNote = first.savedPath ? ` Saved & auto-selected: ${first.savedPath}.` : '';
          setStatusMessage(
            `Extracted "${first.codec}" from "${file.name}" via ${usedMethod}.${pathNote}${rangeNote}`,
          );
          return;
        }

        // Standard audio file: decode directly in browser first, fall back to FFmpeg if browser rejects it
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
          setStatusMessage(`Browser could not decode "${file.name}" — trying FFmpeg extraction…`);
          const extracted = await requestServerAudioExtract(file, true);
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
    (targetTemplate: ShortsTemplateConfig = activeTemplate) => {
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
      return generateAssDocument(frames, shortsEqConfig, pcm.summary.name);
    },
    [frames, config, activeTemplate, pcm.summary.name],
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

  return (
    <div className="min-h-screen bg-[#111315] text-[#E6E9ED]">
      <Header
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onDownload={handleDownloadAss}
        disableDownload={isDecoding || assResult.lineCount === 0}
      />

      <main>
        {activeTab === 'generator' && (
          <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <h1 className="text-lg font-semibold tracking-tight text-[#E6E9ED]">
                  Audio Equalizer to Aegisub (.ass)
                </h1>
                <p className="mt-0.5 text-xs text-[#8B939E]">
                  Pick a theme, drop any audio or video (auto-extracted with{' '}
                  <span className="font-mono text-[#CBD2DC]">ffmpeg -c:a copy</span>), and copy
                  paste-ready <span className="font-mono text-[#CBD2DC]">Dialogue:</span> lines.
                </p>
              </div>
              <div
                data-testid="ass-summary-meta"
                className="font-mono text-xs text-[#8B939E] tabular-nums"
              >
                {config.playResX}×{config.playResY} · {config.fps} fps ·{' '}
                <span className="text-[#E6E9ED]">{assResult.lineCount.toLocaleString()} lines</span>{' '}
                · {formatBytes(assResult.byteSize)}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_336px] lg:items-start">
              {/* Left primary viewport: canvas + transport + themes */}
              <div className="min-w-0 space-y-4">
                <EqualizerCanvas config={config} frame={activeFrame} />

                <WaveformTimeline
                  audioSummary={pcm.summary}
                  waveform={pcm.waveform}
                  currentTime={currentTime}
                  trimStart={config.trimStart}
                  trimEnd={config.trimEnd}
                  isPlaying={isPlaying}
                  onTogglePlay={handleTogglePlay}
                  onSeek={handleSeek}
                  onTrimChange={(start, end) =>
                    handleConfigChange({ trimStart: start, trimEnd: end })
                  }
                  onUploadFile={handleUploadFile}
                  onImportUrl={handleImportUrl}
                  onUseDemo={handleUseDemo}
                  isDecoding={isDecoding}
                  statusMessage={statusMessage}
                  errorMessage={errorMessage}
                  extractedAudioInfo={extractedAudioInfo}
                />

                <ThemeGallery
                  activeThemeId={config.activeThemeId}
                  onSelectTheme={handleSelectTheme}
                />

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#262A30] bg-[#181B1F] px-4 py-3">
                  <div className="min-w-0 text-xs text-[#9AA2AE]">
                    Ready to paste into <span className="font-mono text-[#E6E9ED]">[Events]</span>{' '}
                    of your main <span className="font-mono text-[#E6E9ED]">.ass</span> file on{' '}
                    <span className="font-mono text-[#E6E9ED]">Layer {config.layer}</span>.
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('output')}
                    className="whitespace-nowrap shrink-0 text-xs font-semibold text-[#E86A33] transition-colors hover:text-[#F6B86B]"
                  >
                    Inspect &amp; copy .ass lines →
                  </button>
                </div>
              </div>

              <InspectorPanel config={config} onChange={handleConfigChange} />
            </div>
          </div>
        )}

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
            getShortsEqAssText={() => buildShortsEqAss(template).fullAss}
            onOpenColabTab={() => setActiveTab('colab')}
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
            getShortsEqAssText={() => buildShortsEqAss(youtubeTemplate).fullAss}
            onOpenColabTab={() => setActiveTab('colab')}
          />
        )}

        {activeTab === 'output' && (
          <AssOutputView
            config={config}
            result={assResult}
            onDownload={handleDownloadAss}
          />
        )}

        {activeTab === 'colab' && (
          <ColabPcView eqConfig={config} template={activeTemplate} />
        )}

        {activeTab === 'guide' && <GuideView />}

        {activeTab === 'updates' && <UpdatesView />}
      </main>
    </div>
  );
}
