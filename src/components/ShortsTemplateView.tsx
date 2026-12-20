import { Download, Film, Image as ImageIcon, Pause, Play, Trash2, Code2, ScanFace } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { EqualizerConfig, SpectrumFrame } from '../types/equalizer';
import { computeShortsCardLayout, type ShortsTemplateConfig } from '../types/template';
import { parseGeneralDataJson, type ParsedFaceTrack } from '../utils/faceFraming';
import {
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
  onTogglePlay: () => void;
  onTemplateChange: (patch: Partial<ShortsTemplateConfig>) => void;
  onResetTemplate: () => void;
  onExtractAudioFromVideo: (file: File) => void;
  onDownloadShortsEqAss: () => void;
  onOpenColabTab: () => void;
}

export function ShortsTemplateView({
  template,
  eqConfig,
  activeFrame,
  currentTime,
  duration,
  isPlaying,
  onTogglePlay,
  onTemplateChange,
  onResetTemplate,
  onExtractAudioFromVideo,
  onDownloadShortsEqAss,
  onOpenColabTab,
}: ShortsTemplateViewProps) {
  const canvasRef = useRef<ShortsTemplateCanvasHandle | null>(null);
  const bgInputRef = useRef<HTMLInputElement | null>(null);
  const mainInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const [bgMedia, setBgMedia] = useState<MediaSourceHandle | null>(null);
  const [mainMedia, setMainMedia] = useState<MediaSourceHandle | null>(null);
  const [faceTrack, setFaceTrack] = useState<ParsedFaceTrack | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [syncVideoAudio, setSyncVideoAudio] = useState(true);

  useEffect(() => {
    return () => {
      if (bgMedia) URL.revokeObjectURL(bgMedia.url);
    };
  }, [bgMedia]);

  useEffect(() => {
    return () => {
      if (mainMedia) URL.revokeObjectURL(mainMedia.url);
    };
  }, [mainMedia]);

  const handleSelectMedia = (
    slot: 'bg' | 'main',
    file: File | undefined,
  ) => {
    if (!file) return;
    const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|m4v)$/i.test(file.name);
    const url = URL.createObjectURL(file);
    const handle: MediaSourceHandle = {
      type: isVideo ? 'video' : 'image',
      url,
      name: file.name,
    };
    if (slot === 'bg') {
      setBgMedia(handle);
    } else {
      setMainMedia(handle);
      if (isVideo && syncVideoAudio) {
        onExtractAudioFromVideo(file);
      }
    }
  };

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

  const progressRatio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
  const layout = computeShortsCardLayout(template);

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-[#E6E9ED]">
            Phase 2: Shorts Glass Card Template
          </h1>
          <p className="mt-0.5 text-xs text-[#8B939E]">
            Vertical <span className="font-mono text-[#CBD2DC]">9:16</span> frosted player card
            paired with your active equalizer. Upload a background image or video and a foreground
            clip for the rectangle frame.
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
          />

          {/* Media slots & transport bar */}
          <div className="rounded-lg border border-[#262A30] bg-[#181B1F] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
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

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {/* Background slot */}
              <div className="flex items-center justify-between gap-2 rounded-md border border-[#2E343D] bg-[#111315] px-3 py-2">
                <input
                  ref={bgInputRef}
                  type="file"
                  accept="image/*,video/*"
                  className="hidden"
                  onChange={(e) => {
                    handleSelectMedia('bg', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <div className="min-w-0 flex items-center gap-2">
                  <ImageIcon className="h-4 w-4 shrink-0 text-[#8B939E]" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#E6E9ED]">
                      Background image / video
                    </div>
                    <div className="truncate text-[11px] text-[#8B939E]">
                      {bgMedia ? bgMedia.name : 'Default atmospheric backdrop'}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => bgInputRef.current?.click()}
                    className="h-7 rounded border border-[#323842] bg-[#1A1E24] px-2.5 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#242A32]"
                  >
                    Choose
                  </button>
                  {bgMedia && (
                    <button
                      type="button"
                      aria-label="Clear background media"
                      onClick={() => setBgMedia(null)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#323842] bg-[#1A1E24] text-[#9AA2AE] hover:text-[#E58A87]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              {/* Main video slot */}
              <div className="flex items-center justify-between gap-2 rounded-md border border-[#2E343D] bg-[#111315] px-3 py-2">
                <input
                  ref={mainInputRef}
                  type="file"
                  accept="video/*,image/*"
                  className="hidden"
                  onChange={(e) => {
                    handleSelectMedia('main', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <div className="min-w-0 flex items-center gap-2">
                  <Film className="h-4 w-4 shrink-0 text-[#8B939E]" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#E6E9ED]">
                      Main frame video / image
                    </div>
                    <div className="truncate text-[11px] text-[#8B939E]">
                      {mainMedia ? mainMedia.name : 'Empty rectangle placeholder'}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => mainInputRef.current?.click()}
                    className="h-7 rounded border border-[#323842] bg-[#1A1E24] px-2.5 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#242A32]"
                  >
                    Choose
                  </button>
                  {mainMedia && (
                    <button
                      type="button"
                      aria-label="Clear main frame media"
                      onClick={() => setMainMedia(null)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#323842] bg-[#1A1E24] text-[#9AA2AE] hover:text-[#E58A87]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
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

          {/* Template export row */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-[#262A30] bg-[#181B1F] p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => canvasRef.current?.exportPng('overlay')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#323842] bg-[#111315] px-3 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Overlay PNG (cutout)</span>
              </button>
              <button
                type="button"
                onClick={() => canvasRef.current?.exportPng('preview')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#323842] bg-[#111315] px-3 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Preview PNG</span>
              </button>
              <button
                type="button"
                onClick={onDownloadShortsEqAss}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E86A33]/60 bg-[#E86A33]/12 px-3 text-xs font-medium text-[#F6B86B] transition-colors hover:bg-[#E86A33]/20"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Shorts EQ .ass (1080×1920)</span>
              </button>
            </div>
            <button
              type="button"
              onClick={onOpenColabTab}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E86A33] transition-colors hover:text-[#F6B86B]"
            >
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open synced Colab / PC Python →</span>
            </button>
          </div>
        </div>

        <ShortsTemplateInspector
          template={template}
          faceTrack={faceTrack}
          onChange={onTemplateChange}
          onReset={onResetTemplate}
          onUploadFaceJson={() => jsonInputRef.current?.click()}
        />
      </div>
    </div>
  );
}
