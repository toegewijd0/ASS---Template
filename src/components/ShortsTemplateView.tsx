import {
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Film,
  Image as ImageIcon,
  Loader2,
  Pause,
  Play,
  ScanFace,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AudioDataSummary, EqualizerConfig, SpectrumFrame } from '../types/equalizer';
import { computeShortsCardLayout, type ShortsTemplateConfig } from '../types/template';
import { parseGeneralDataJson, type ParsedFaceTrack } from '../utils/faceFraming';
import {
  generateShortsAiPrompt,
  generateShortsFfmpegCommand,
  generateShortsPythonScript,
  type ShortsExportMeta,
} from '../utils/shortsExport';
import {
  type MediaDimensions,
  type MediaSourceHandle,
  ShortsTemplateCanvas,
  type ShortsTemplateCanvasHandle,
} from './ShortsTemplateCanvas';
import { ShortsTemplateInspector } from './ShortsTemplateInspector';

interface ShortsTemplateViewProps {
  template: ShortsTemplateConfig;
  eqConfig: EqualizerConfig;
  activeFrame: SpectrumFrame | null;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  isDecoding: boolean;
  audioSummary: AudioDataSummary;
  statusMessage: string | null;
  errorMessage: string | null;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onTemplateChange: (patch: Partial<ShortsTemplateConfig>) => void;
  onResetTemplate: () => void;
  onExtractAudioFromVideo: (file: File) => void;
  onDownloadShortsEqAss: () => void;
  getShortsEqAssText: () => string;
  onOpenColabTab: () => void;
}

type ExportScriptTab = 'ffmpeg' | 'python' | 'prompt';

function formatShortDur(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

function downloadTextFile(content: string, filename: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function ShortsTemplateView({
  template,
  eqConfig,
  activeFrame,
  currentTime,
  duration,
  isPlaying,
  isDecoding,
  audioSummary,
  statusMessage,
  errorMessage,
  onTogglePlay,
  onSeek,
  onTemplateChange,
  onResetTemplate,
  onExtractAudioFromVideo,
  onDownloadShortsEqAss,
  getShortsEqAssText,
  onOpenColabTab,
}: ShortsTemplateViewProps) {
  const canvasRef = useRef<ShortsTemplateCanvasHandle | null>(null);
  const bgInputRef = useRef<HTMLInputElement | null>(null);
  const mainInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const [bgMedia, setBgMedia] = useState<MediaSourceHandle | null>(null);
  const [mainMedia, setMainMedia] = useState<MediaSourceHandle | null>(null);
  const [bgMeta, setBgMeta] = useState<MediaDimensions | null>(null);
  const [mainMeta, setMainMeta] = useState<MediaDimensions | null>(null);
  const [slotNotice, setSlotNotice] = useState<{ bg?: string; main?: string }>({});

  const [faceTrack, setFaceTrack] = useState<ParsedFaceTrack | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [syncVideoAudio, setSyncVideoAudio] = useState(true);

  // Preview PNG Modal state
  const [previewModal, setPreviewModal] = useState<{
    mode: 'preview' | 'overlay';
    dataUrl: string;
  } | null>(null);

  // Script & AI Spec exporter state
  const [scriptTab, setScriptTab] = useState<ExportScriptTab>('ffmpeg');
  const [shellMode, setShellMode] = useState<'windows' | 'bash'>('windows');
  const [includeAssInRender, setIncludeAssInRender] = useState(true);
  const [renderDuration, setRenderDuration] = useState(12);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [exportToast, setExportToast] = useState<string | null>(null);

  // Local FFmpeg MP4 render state
  const [isRenderingMp4, setIsRenderingMp4] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [renderedVideo, setRenderedVideo] = useState<{ url: string; sizeBytes: number; assApplied: boolean } | null>(null);

  useEffect(() => {
    return () => {
      if (bgMedia) {
        URL.revokeObjectURL(bgMedia.url);
        if (bgMedia.fallbackImageUrl) URL.revokeObjectURL(bgMedia.fallbackImageUrl);
      }
    };
  }, [bgMedia]);

  useEffect(() => {
    return () => {
      if (mainMedia) {
        URL.revokeObjectURL(mainMedia.url);
        if (mainMedia.fallbackImageUrl) URL.revokeObjectURL(mainMedia.fallbackImageUrl);
      }
    };
  }, [mainMedia]);

  useEffect(() => {
    return () => {
      if (renderedVideo) URL.revokeObjectURL(renderedVideo.url);
    };
  }, [renderedVideo]);

  const showToast = useCallback((msg: string) => {
    setExportToast(msg);
    window.setTimeout(() => setExportToast((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  const requestFallbackFrame = useCallback(async (slot: 'bg' | 'main', file: File, timeSec: number) => {
    try {
      const form = new FormData();
      form.append('media', file);
      form.append('timeSec', String(Math.max(0, timeSec)));
      const resp = await fetch('/api/preview-frame', { method: 'POST', body: form });
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({ error: 'Preview frame extraction failed.' }));
        setSlotNotice((prev) => ({
          ...prev,
          [slot]: errData.error || 'Could not preview video frame.',
        }));
        return;
      }
      const w = Number(resp.headers.get('X-Video-Width') || 0);
      const h = Number(resp.headers.get('X-Video-Height') || 0);
      const dur = Number(resp.headers.get('X-Video-Duration') || 0);
      const blob = await resp.blob();
      const frameUrl = URL.createObjectURL(blob);
      const meta: MediaDimensions = { width: w || 1280, height: h || 720, duration: dur || undefined };

      if (slot === 'bg') {
        setBgMedia((prev) => (prev && prev.file === file ? { ...prev, fallbackImageUrl: frameUrl } : prev));
        setBgMeta(meta);
      } else {
        setMainMedia((prev) => (prev && prev.file === file ? { ...prev, fallbackImageUrl: frameUrl } : prev));
        setMainMeta(meta);
        if (dur > 0) setRenderDuration(Math.min(60, Math.max(1, Math.round(dur))));
      }
      setSlotNotice((prev) => ({
        ...prev,
        [slot]: 'Showing FFmpeg-extracted preview frame (browser cannot play this video codec directly).',
      }));
    } catch {
      setSlotNotice((prev) => ({
        ...prev,
        [slot]: 'Could not decode video preview frame on this machine.',
      }));
    }
  }, []);

  const handleSelectMedia = (slot: 'bg' | 'main', file: File | undefined) => {
    if (!file) return;
    const isVideo =
      file.type.startsWith('video/') ||
      /\.(mp4|mov|webm|mkv|m4v|avi|flv|wmv|ts|mts|m2ts|mpg|mpeg|3gp|ogv)$/i.test(file.name);
    const url = URL.createObjectURL(file);
    const handle: MediaSourceHandle = {
      type: isVideo ? 'video' : 'image',
      url,
      name: file.name,
      file,
    };

    setSlotNotice((prev) => ({ ...prev, [slot]: undefined }));
    if (slot === 'bg') {
      setBgMeta(null);
      setBgMedia(handle);
    } else {
      setMainMeta(null);
      setMainMedia(handle);
      if (isVideo && syncVideoAudio) {
        onExtractAudioFromVideo(file);
      }
    }
  };

  const handleMediaMeta = useCallback((slot: 'bg' | 'main', meta: MediaDimensions) => {
    if (slot === 'bg') {
      setBgMeta(meta);
    } else {
      setMainMeta(meta);
      if (meta.duration && Number.isFinite(meta.duration) && meta.duration > 0) {
        setRenderDuration((prev) => (prev === 12 ? Math.min(60, Math.max(1, Math.round(meta.duration!))) : prev));
      }
    }
  }, []);

  const handleMediaError = useCallback(
    (slot: 'bg' | 'main', errMsg: string) => {
      const target = slot === 'bg' ? bgMedia : mainMedia;
      setSlotNotice((prev) => ({ ...prev, [slot]: errMsg }));
      if (target?.type === 'video' && target.file && !target.fallbackImageUrl) {
        void requestFallbackFrame(slot, target.file, currentTime);
      }
    },
    [bgMedia, mainMedia, currentTime, requestFallbackFrame],
  );

  const handleUploadFaceJson = async (file: File | undefined) => {
    if (!file) return;
    setJsonError(null);
    try {
      const text = await file.text();
      const parsed = parseGeneralDataJson(text, file.name);
      setFaceTrack(parsed);
      onTemplateChange({ videoFrameMode: 'auto-face' });
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'Invalid JSON file.');
    }
  };

  const handleOpenPreviewModal = (mode: 'preview' | 'overlay' = 'preview') => {
    const dataUrl = canvasRef.current?.renderPngDataUrl(mode);
    if (!dataUrl) {
      showToast('Could not render preview image. Try again after media loads.');
      return;
    }
    setPreviewModal({ mode, dataUrl });
  };

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    }
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
  };

  const handleRenderMp4 = async () => {
    setIsRenderingMp4(true);
    setRenderError(null);
    try {
      const overlayBlob = await canvasRef.current?.renderPngBlob('overlay');
      if (!overlayBlob) {
        throw new Error('Could not generate the transparent overlay PNG.');
      }

      const layout = computeShortsCardLayout(template);
      const form = new FormData();
      form.append('overlay', overlayBlob, 'shorts_card_overlay_transparent.png');
      if (bgMedia?.file) {
        form.append('bg', bgMedia.file, bgMedia.name);
      }
      if (mainMedia?.file) {
        form.append('main', mainMedia.file, mainMedia.name);
      }
      if (template.showEqualizer && includeAssInRender) {
        form.append('assText', getShortsEqAssText());
      }
      form.append(
        'meta',
        JSON.stringify({
          width: template.width,
          height: template.height,
          fps: template.fps,
          durationSec: renderDuration,
          bgFit: template.bgFit,
          bgBlur: template.bgBlur,
          bgDim: template.bgDim,
          bgIsVideo: bgMedia?.type === 'video',
          card: layout.card,
          cardBlur: template.cardBlur,
          video: layout.video,
          videoFit: template.videoFit,
          mainIsVideo: mainMedia?.type === 'video',
          videoFrameMode: template.videoFrameMode,
          videoZoom: template.videoZoom,
          videoOffsetX: template.videoOffsetX,
          videoOffsetY: template.videoOffsetY,
          faceHeadroomBias: template.faceHeadroomBias,
          faceTargets: faceTrack?.targets ?? [],
          includeAss: template.showEqualizer && includeAssInRender,
        }),
      );

      const resp = await fetch('/api/render-shorts', { method: 'POST', body: form });
      if (!resp.ok) {
        const errPayload = await resp.json().catch(() => ({ error: 'FFmpeg MP4 render failed.' }));
        throw new Error(errPayload.error || 'FFmpeg MP4 render failed.');
      }
      const assApplied = resp.headers.get('X-Ass-Applied') === '1';
      const mp4Blob = await resp.blob();
      const url = URL.createObjectURL(mp4Blob);
      setRenderedVideo({ url, sizeBytes: mp4Blob.size, assApplied });
      showToast('MP4 render finished! Play or download it below.');
    } catch (err) {
      setRenderError(err instanceof Error ? err.message : 'MP4 rendering failed.');
    } finally {
      setIsRenderingMp4(false);
    }
  };

  const effectiveDuration = Math.max(
    0.5,
    mainMeta?.duration || duration || 12,
  );
  const progressRatio = effectiveDuration > 0 ? Math.max(0, Math.min(1, currentTime / effectiveDuration)) : 0;
  const layout = computeShortsCardLayout(template);

  const exportMeta = useMemo<ShortsExportMeta>(
    () => ({
      bgFilename: bgMedia?.name,
      bgIsVideo: bgMedia?.type === 'video',
      mainFilename: mainMedia?.name,
      mainIsVideo: mainMedia?.type === 'video',
      audioFilename: audioSummary.name,
      durationSec: renderDuration,
      faceJsonFilename: faceTrack?.sourceName,
      faceTargets: faceTrack?.targets ?? [],
      includeAssInRender,
      overlayFilename: 'shorts_card_overlay_transparent.png',
      assFilename: `${audioSummary.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'shorts'}_${template.width}x${template.height}_equalizer.ass`,
      outputFilename: 'shorts_final_render.mp4',
    }),
    [bgMedia, mainMedia, audioSummary.name, renderDuration, faceTrack, includeAssInRender, template.width, template.height],
  );

  const ffmpegCmd = useMemo(
    () => generateShortsFfmpegCommand(eqConfig, template, exportMeta, shellMode),
    [eqConfig, template, exportMeta, shellMode],
  );
  const pythonScript = useMemo(
    () => generateShortsPythonScript(eqConfig, template, exportMeta),
    [eqConfig, template, exportMeta],
  );
  const aiPromptText = useMemo(
    () => generateShortsAiPrompt(eqConfig, template, exportMeta),
    [eqConfig, template, exportMeta],
  );

  const activeScriptText =
    scriptTab === 'ffmpeg' ? ffmpegCmd : scriptTab === 'python' ? pythonScript : aiPromptText;

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-[#E6E9ED]">
            Phase 2: Shorts Glass Card Template
          </h1>
          <p className="mt-0.5 text-xs text-[#8B939E]">
            Upload your background and speaker video to preview live, inspect a rendered{' '}
            <span className="font-mono text-[#CBD2DC]">Preview PNG</span>, render MP4 locally with{' '}
            <span className="font-mono text-[#CBD2DC]">FFmpeg</span>, or copy the exact command / Python script / AI spec.
          </p>
        </div>
        <div className="font-mono text-xs text-[#8B939E] tabular-nums">
          {template.width}×{template.height} · Video slot{' '}
          <span className="text-[#E6E9ED]">
            {layout.video.w}×{layout.video.h}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_336px] lg:items-start">
        <div className="min-w-0 space-y-4">
          <ShortsTemplateCanvas
            ref={canvasRef}
            template={template}
            eqConfig={eqConfig}
            frame={activeFrame}
            progressRatio={progressRatio}
            bgMedia={bgMedia}
            mainMedia={mainMedia}
            faceTrack={faceTrack}
            isPlaying={isPlaying}
            currentTime={currentTime}
            onMediaMeta={handleMediaMeta}
            onMediaError={handleMediaError}
          />

          {/* Media slots & transport bar */}
          <div className="rounded-lg border border-[#262A30] bg-[#181B1F] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onTogglePlay}
                  className="inline-flex h-9 items-center gap-2 rounded-md bg-[#E86A33] px-3.5 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46]"
                >
                  {isPlaying ? (
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{isPlaying ? 'Pause preview' : 'Play synced preview'}</span>
                </button>
                <span className="font-mono text-xs text-[#8B939E] tabular-nums">
                  {formatShortDur(currentTime)} / {formatShortDur(effectiveDuration)}
                </span>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#9AA2AE]">
                <input
                  type="checkbox"
                  checked={syncVideoAudio}
                  onChange={(e) => setSyncVideoAudio(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#E86A33]"
                />
                <span>Extract audio into EQ when main video uploads</span>
              </label>
            </div>

            {/* Scrubber slider */}
            <div className="flex items-center gap-3">
              <label htmlFor="shorts-scrub" className="sr-only">
                Preview timeline position
              </label>
              <input
                id="shorts-scrub"
                type="range"
                min={0}
                max={Number(effectiveDuration.toFixed(2))}
                step={0.05}
                value={Math.min(effectiveDuration, currentTime)}
                onChange={(e) => onSeek(Number(e.target.value))}
                className="studio-slider"
              />
            </div>

            {/* Audio extraction / decode banners visible directly on Shorts tab */}
            {isDecoding && (
              <div className="flex items-center gap-2 rounded-md border border-[#3B4252] bg-[#14171D] px-3 py-2 text-xs text-[#CBD2DC]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E86A33]" aria-hidden="true" />
                <span>{statusMessage || 'Extracting audio with FFmpeg…'}</span>
              </div>
            )}
            {!isDecoding && statusMessage && !errorMessage && (
              <div className="rounded-md border border-[#2E4D3B] bg-[#14231A] px-3 py-2 text-xs text-[#9CE3B8]">
                {statusMessage}
              </div>
            )}
            {errorMessage && (
              <div
                role="alert"
                className="rounded-md border border-[#6E2D2C] bg-[#2B1718] px-3 py-2 text-xs text-[#F4A6A3]"
              >
                {errorMessage}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {/* Background slot */}
              <div className="space-y-1.5 rounded-md border border-[#2E343D] bg-[#111315] px-3 py-2">
                <input
                  ref={bgInputRef}
                  type="file"
                  accept="image/*,video/*,.mkv,.avi,.mov,.flv,.wmv"
                  className="hidden"
                  onChange={(e) => {
                    handleSelectMedia('bg', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-2.5">
                    {bgMedia?.type === 'image' ? (
                      <img
                        src={bgMedia.url}
                        alt=""
                        className="h-9 w-9 shrink-0 rounded border border-[#2E343D] object-cover"
                      />
                    ) : bgMedia?.fallbackImageUrl ? (
                      <img
                        src={bgMedia.fallbackImageUrl}
                        alt=""
                        className="h-9 w-9 shrink-0 rounded border border-[#2E343D] object-cover"
                      />
                    ) : (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-[#2E343D] bg-[#181B1F]">
                        <ImageIcon className="h-4 w-4 text-[#8B939E]" aria-hidden="true" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#E6E9ED]">
                        Background image / video
                      </div>
                      <div className="truncate text-[11px] text-[#8B939E]">
                        {bgMedia ? (
                          <>
                            {bgMedia.name}
                            {bgMeta ? ` · ${bgMeta.width}×${bgMeta.height}${bgMeta.duration ? ` · ${formatShortDur(bgMeta.duration)}` : ''}` : ''}
                          </>
                        ) : (
                          'Default atmospheric backdrop'
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => bgInputRef.current?.click()}
                      className="h-7 rounded border border-[#323842] bg-[#1A1E24] px-2.5 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#242A32]"
                    >
                      {bgMedia ? 'Replace' : 'Choose'}
                    </button>
                    {bgMedia && (
                      <button
                        type="button"
                        aria-label="Clear background media"
                        onClick={() => {
                          setBgMedia(null);
                          setBgMeta(null);
                          setSlotNotice((p) => ({ ...p, bg: undefined }));
                        }}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#323842] bg-[#1A1E24] text-[#9AA2AE] hover:text-[#E58A87]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
                {slotNotice.bg && (
                  <div className="text-[10px] text-[#F6B86B]">{slotNotice.bg}</div>
                )}
              </div>

              {/* Main video slot */}
              <div className="space-y-1.5 rounded-md border border-[#2E343D] bg-[#111315] px-3 py-2">
                <input
                  ref={mainInputRef}
                  type="file"
                  accept="video/*,image/*,.mkv,.avi,.mov,.flv,.wmv"
                  className="hidden"
                  onChange={(e) => {
                    handleSelectMedia('main', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-2.5">
                    {mainMedia?.type === 'image' ? (
                      <img
                        src={mainMedia.url}
                        alt=""
                        className="h-9 w-9 shrink-0 rounded border border-[#2E343D] object-cover"
                      />
                    ) : mainMedia?.fallbackImageUrl ? (
                      <img
                        src={mainMedia.fallbackImageUrl}
                        alt=""
                        className="h-9 w-9 shrink-0 rounded border border-[#2E343D] object-cover"
                      />
                    ) : (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-[#2E343D] bg-[#181B1F]">
                        <Film className="h-4 w-4 text-[#8B939E]" aria-hidden="true" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#E6E9ED]">
                        Main frame video / image
                      </div>
                      <div className="truncate text-[11px] text-[#8B939E]">
                        {mainMedia ? (
                          <>
                            {mainMedia.name}
                            {mainMeta ? ` · ${mainMeta.width}×${mainMeta.height}${mainMeta.duration ? ` · ${formatShortDur(mainMeta.duration)}` : ''}` : ''}
                          </>
                        ) : (
                          'Empty rectangle placeholder'
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => mainInputRef.current?.click()}
                      className="h-7 rounded border border-[#323842] bg-[#1A1E24] px-2.5 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#242A32]"
                    >
                      {mainMedia ? 'Replace' : 'Choose'}
                    </button>
                    {mainMedia && (
                      <button
                        type="button"
                        aria-label="Clear main frame media"
                        onClick={() => {
                          setMainMedia(null);
                          setMainMeta(null);
                          setSlotNotice((p) => ({ ...p, main: undefined }));
                        }}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#323842] bg-[#1A1E24] text-[#9AA2AE] hover:text-[#E58A87]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
                {slotNotice.main && (
                  <div className="text-[10px] text-[#F6B86B]">{slotNotice.main}</div>
                )}
              </div>
            </div>

            {/* Optional Auto Face-in-Frame JSON tracker input */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#2E343D] bg-[#111315] px-3 py-2">
              <input
                ref={jsonInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  void handleUploadFaceJson(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <div className="min-w-0 flex items-center gap-2">
                <ScanFace className="h-4 w-4 shrink-0 text-[#E86A33]" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-[#E6E9ED]">
                    Auto face-tracking data (<span className="font-mono">general_data.json</span>)
                  </div>
                  <div className="truncate text-[11px] text-[#8B939E]">
                    {jsonError ? (
                      <span className="text-[#E58A87]">{jsonError}</span>
                    ) : faceTrack ? (
                      `${faceTrack.sourceName} · ${faceTrack.sceneCount} scenes parsed`
                    ) : (
                      'Optional — auto-reframes speaker across scene cuts'
                    )}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => jsonInputRef.current?.click()}
                  className="h-7 rounded border border-[#323842] bg-[#1A1E24] px-2.5 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#242A32]"
                >
                  {faceTrack ? 'Replace JSON' : 'Load JSON'}
                </button>
                {faceTrack && (
                  <button
                    type="button"
                    aria-label="Clear face tracking JSON"
                    onClick={() => {
                      setFaceTrack(null);
                      onTemplateChange({ videoFrameMode: 'manual' });
                    }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#323842] bg-[#1A1E24] text-[#9AA2AE] hover:text-[#E58A87]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Primary Actions & Render MP4 bar */}
          <div className="rounded-lg border border-[#262A30] bg-[#181B1F] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenPreviewModal('preview')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#E86A33] px-3 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46]"
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Preview PNG</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    canvasRef.current?.exportPng('overlay');
                    showToast('Downloaded shorts_card_overlay_transparent.png');
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#323842] bg-[#111315] px-3 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Overlay PNG (cutout)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDownloadShortsEqAss();
                    showToast('Downloaded 1080×1920 Shorts equalizer .ass');
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E86A33]/60 bg-[#E86A33]/12 px-3 text-xs font-medium text-[#F6B86B] transition-colors hover:bg-[#E86A33]/20"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Shorts EQ .ass</span>
                </button>
              </div>
              <button
                type="button"
                onClick={onOpenColabTab}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E86A33] transition-colors hover:text-[#F6B86B]"
              >
                <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Colab #@param →</span>
              </button>
            </div>

            {/* Real Local FFmpeg MP4 Render Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#262A30] pt-3">
              <div className="flex flex-wrap items-center gap-3 text-xs text-[#9AA2AE]">
                <label className="flex items-center gap-1.5">
                  <span>Duration (s)</span>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    step={1}
                    value={renderDuration}
                    onChange={(e) => setRenderDuration(Math.max(1, Math.min(90, Number(e.target.value) || 8)))}
                    className="h-7 w-16 rounded border border-[#2F353F] bg-[#111315] px-2 font-mono text-xs text-[#E6E9ED] tabular-nums focus:border-[#E86A33] focus:outline-none"
                  />
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={includeAssInRender}
                    onChange={(e) => setIncludeAssInRender(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#E86A33]"
                  />
                  <span>Burn in EQ .ass</span>
                </label>
              </div>

              <button
                type="button"
                onClick={() => void handleRenderMp4()}
                disabled={isRenderingMp4}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#4E9A6F] bg-[#162C20] px-3.5 text-xs font-semibold text-[#9CE3B8] transition-colors hover:bg-[#1E3B2B] disabled:opacity-50"
              >
                {isRenderingMp4 ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{isRenderingMp4 ? 'Rendering MP4 with FFmpeg…' : 'Render MP4 (FFmpeg)'}</span>
              </button>
            </div>

            {exportToast && (
              <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-3 py-1.5 text-xs text-[#9CE3B8]">
                {exportToast}
              </div>
            )}

            {renderError && (
              <div role="alert" className="rounded border border-[#6E2D2C] bg-[#2B1718] px-3 py-2 text-xs text-[#F4A6A3]">
                {renderError}
              </div>
            )}

            {renderedVideo && (
              <div className="rounded-md border border-[#2E4D3B] bg-[#111315] p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#9CE3B8]">
                    Rendered MP4 ready · {(renderedVideo.sizeBytes / (1024 * 1024)).toFixed(2)} MB
                    {renderedVideo.assApplied ? ' (with EQ .ass burned in)' : ''}
                  </span>
                  <a
                    href={renderedVideo.url}
                    download="shorts_rendered.mp4"
                    className="inline-flex h-7 items-center gap-1.5 rounded bg-[#E86A33] px-3 text-[11px] font-semibold text-[#111315] hover:bg-[#F07A46]"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    <span>Download MP4</span>
                  </a>
                </div>
                <video
                  src={renderedVideo.url}
                  controls
                  playsInline
                  className="mx-auto max-h-[360px] rounded border border-[#2E343D] bg-black"
                />
              </div>
            )}
          </div>

          {/* Export Script & Exact Spec Blueprint Panel */}
          <section className="overflow-hidden rounded-lg border border-[#262A30] bg-[#181B1F]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262A30] px-4 py-3">
              <div>
                <h2 className="text-xs font-semibold text-[#E6E9ED]">
                  Generated Render Command, Python Script &amp; Exact AI Prompt
                </h2>
                <p className="mt-0.5 text-[11px] text-[#8B939E]">
                  Auto-updated with your exact card coordinates, crop settings, filenames, blur, and overlays.
                </p>
              </div>
              <div
                role="tablist"
                aria-label="Export script format"
                className="inline-flex rounded-md border border-[#2E343D] bg-[#111315] p-0.5"
              >
                {([
                  { id: 'ffmpeg', label: 'FFmpeg Command' },
                  { id: 'python', label: 'Python Script' },
                  { id: 'prompt', label: 'AI Prompt & Spec' },
                ] as const).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={scriptTab === tab.id}
                    onClick={() => setScriptTab(tab.id)}
                    className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      scriptTab === tab.id
                        ? 'bg-[#E86A33] text-[#111315]'
                        : 'text-[#9AA2AE] hover:text-[#E6E9ED]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262A30] bg-[#14171B] px-4 py-2">
              <div className="flex items-center gap-2 text-[11px]">
                {scriptTab === 'ffmpeg' && (
                  <div className="inline-flex rounded border border-[#2E343D] bg-[#111315] p-0.5">
                    {([
                      { id: 'windows', label: 'Windows CMD' },
                      { id: 'bash', label: 'macOS / Linux' },
                    ] as const).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setShellMode(opt.id)}
                        className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                          shellMode === opt.id
                            ? 'bg-[#262B33] text-[#E6E9ED]'
                            : 'text-[#8B939E] hover:text-[#CBD2DC]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
                <span className="text-[#8B939E]">
                  {scriptTab === 'ffmpeg' && 'Download "Overlay PNG (cutout)" first, then run in your media folder.'}
                  {scriptTab === 'python' && 'Standalone PC script — calls FFmpeg using your exact coordinates.'}
                  {scriptTab === 'prompt' && 'Paste straight into any AI assistant to generate custom scripts.'}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyText(scriptTab, activeScriptText)}
                  className="inline-flex h-7 items-center gap-1 rounded border border-[#323842] bg-[#111315] px-2.5 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#22262C]"
                >
                  {copiedKey === scriptTab ? (
                    <Check className="h-3 w-3 text-[#5FD18B]" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>{copiedKey === scriptTab ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (scriptTab === 'ffmpeg') {
                      downloadTextFile(
                        activeScriptText,
                        shellMode === 'windows' ? 'render_shorts.bat' : 'render_shorts.sh',
                      );
                    } else if (scriptTab === 'python') {
                      downloadTextFile(activeScriptText, 'render_shorts.py');
                    } else {
                      downloadTextFile(activeScriptText, 'shorts_exact_spec_prompt.md');
                    }
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded border border-[#323842] bg-[#111315] px-2.5 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#22262C]"
                >
                  <Download className="h-3 w-3" aria-hidden="true" />
                  <span>Save</span>
                </button>
              </div>
            </div>

            <pre className="studio-scroll max-h-[340px] overflow-auto bg-[#111315] p-4 font-mono text-[11px] leading-relaxed text-[#C9D1DC]">
              {activeScriptText}
            </pre>
          </section>
        </div>

        <ShortsTemplateInspector
          template={template}
          faceTrack={faceTrack}
          onChange={onTemplateChange}
          onReset={onResetTemplate}
          onUploadFaceJson={() => jsonInputRef.current?.click()}
        />
      </div>

      {/* Rendered Preview PNG Modal */}
      {previewModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Rendered PNG preview"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setPreviewModal(null)}
        >
          <div
            className="flex max-h-[92vh] w-full max-w-[720px] flex-col overflow-hidden rounded-xl border border-[#2E343D] bg-[#181B1F] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262A30] px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-[#E6E9ED]">
                  Rendered {template.width}×{template.height} PNG Preview
                </h2>
                <p className="text-[11px] text-[#8B939E]">
                  {bgMedia ? bgMedia.name : 'Default backdrop'} · {mainMedia ? mainMedia.name : 'Placeholder frame'} ·{' '}
                  {formatShortDur(currentTime)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded border border-[#2E343D] bg-[#111315] p-0.5">
                  {([
                    { id: 'preview', label: 'Composed' },
                    { id: 'overlay', label: 'Cutout Overlay' },
                  ] as const).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleOpenPreviewModal(m.id)}
                      className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                        previewModal.mode === m.id
                          ? 'bg-[#E86A33] text-[#111315]'
                          : 'text-[#9AA2AE] hover:text-[#E6E9ED]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  aria-label="Close PNG preview"
                  onClick={() => setPreviewModal(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#323842] bg-[#111315] text-[#9AA2AE] hover:text-[#E6E9ED]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="checker-stage flex flex-1 items-center justify-center overflow-auto p-4">
              <img
                src={previewModal.dataUrl}
                alt={`Rendered Shorts ${previewModal.mode} PNG`}
                className="max-h-[65vh] w-auto rounded border border-[#2E343D] shadow-xl"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#262A30] px-4 py-3">
              <span className="text-[11px] text-[#8B939E]">
                {previewModal.mode === 'overlay'
                  ? 'Transparent cutout PNG ready for FFmpeg, Premiere Pro, or CapCut.'
                  : 'Full composite frame snapshot matching current canvas time.'}
              </span>
              <a
                href={previewModal.dataUrl}
                download={
                  previewModal.mode === 'overlay'
                    ? 'shorts_card_overlay_transparent.png'
                    : 'shorts_template_preview.png'
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#E86A33] px-3.5 text-xs font-semibold text-[#111315] hover:bg-[#F07A46]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  Download {previewModal.mode === 'overlay' ? 'Overlay PNG' : 'Preview PNG'}
                </span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
