import { Download, Link2, Pause, Play, RotateCcw, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AudioDataSummary } from '../types/equalizer';
import { DriveBrowserPanel } from './DriveBrowserPanel';

export interface ExtractedAudioInfo {
  savedName: string;
  savedPath: string;
  command: string;
  codec: string;
}

interface WaveformTimelineProps {
  audioSummary: AudioDataSummary;
  waveform: number[];
  currentTime: number;
  trimStart: number;
  trimEnd: number;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onTrimChange: (start: number, end: number) => void;
  onUploadFile: (file: File) => void;
  onImportUrl: (url: string) => void;
  onUseDemo: () => void;
  isDecoding: boolean;
  statusMessage: string | null;
  errorMessage: string | null;
  extractedAudioInfo?: ExtractedAudioInfo | null;
}

function fmtShortTime(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

export function WaveformTimeline({
  audioSummary,
  waveform,
  currentTime,
  trimStart,
  trimEnd,
  isPlaying,
  onTogglePlay,
  onSeek,
  onTrimChange,
  onUploadFile,
  onImportUrl,
  onUseDemo,
  isDecoding,
  statusMessage,
  errorMessage,
  extractedAudioInfo,
}: WaveformTimelineProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [showUrlDrawer, setShowUrlDrawer] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'drive' | 'url'>('drive');
  const [urlInput, setUrlInput] = useState('');
  const [ffmpegMissing, setFfmpegMissing] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/capabilities')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && data.ffmpegCopy === false) {
          setFfmpegMissing(
            data.ffmpegError || 'FFmpeg not detected on PATH. Install FFmpeg to extract audio from videos.',
          );
        }
      })
      .catch(() => undefined);
  }, []);

  const duration = Math.max(0.1, audioSummary.duration);
  const playPct = Math.max(0, Math.min(100, (currentTime / duration) * 100));
  const startPct = Math.max(0, Math.min(100, (trimStart / duration) * 100));
  const endPct = Math.max(startPct, Math.min(100, (trimEnd / duration) * 100));

  const handleScrubClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    onSeek(ratio * duration);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 1 : 0.25;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      onSeek(Math.min(duration, currentTime + step));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onSeek(Math.max(0, currentTime - step));
    }
  };

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    onImportUrl(trimmed);
  };

  return (
    <section
      aria-label="Audio timeline and controls"
      className="rounded-lg border border-[#262A30] bg-[#181B1F] p-4"
    >
      {/* Top transport row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onTogglePlay}
            disabled={isDecoding}
            aria-label={isPlaying ? 'Pause audio preview' : 'Play audio preview'}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#E86A33] text-[#111315] transition-colors hover:bg-[#F07A46] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E86A33]"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4 translate-x-[1px] fill-current" aria-hidden="true" />
            )}
          </button>

          <div className="min-w-0 flex-1">
            <div className="font-mono text-sm font-medium text-[#E6E9ED] tabular-nums">
              {fmtShortTime(currentTime)}{' '}
              <span className="text-[#6E7681]">/ {fmtShortTime(audioSummary.duration)}</span>
            </div>
            <div className="truncate text-xs text-[#8B939E]">
              {audioSummary.name} · {Math.round(audioSummary.sampleRate / 1000)} kHz
              {audioSummary.extractedCodec ? ` · ${audioSummary.extractedCodec} (ffmpeg -c:a copy)` : ''}
              {audioSummary.isDemo ? ' · Demo' : ''}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,video/*,.mp4,.mkv,.mov,.webm,.avi,.flv,.wmv,.m4v,.ts,.mts,.m2ts,.mpg,.mpeg,.3gp,.ogv,.aac,.m4a,.mp3,.wav,.flac,.ogg,.opus"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onUploadFile(file);
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isDecoding}
            className="inline-flex h-9 items-center gap-2 whitespace-nowrap shrink-0 rounded-md border border-[#323842] bg-[#1F2329] px-3 text-xs font-medium text-[#E6E9ED] transition-colors hover:border-[#464E5B] hover:bg-[#262B33] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E86A33]"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isDecoding ? 'Processing…' : 'Upload File / Video'}</span>
          </button>
          <button
            type="button"
            aria-expanded={showUrlDrawer}
            onClick={() => setShowUrlDrawer((prev) => !prev)}
            className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E86A33] ${
              showUrlDrawer
                ? 'border-[#E86A33] bg-[#E86A33]/15 text-[#F6B86B]'
                : 'border-[#323842] bg-[#1F2329] text-[#E6E9ED] hover:border-[#464E5B] hover:bg-[#262B33]'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>From URL / Drive</span>
          </button>
          {!audioSummary.isDemo && (
            <button
              type="button"
              onClick={onUseDemo}
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#323842] bg-transparent px-3 text-xs font-medium text-[#AEB6C2] transition-colors hover:bg-[#1F2329] hover:text-[#E6E9ED] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E86A33]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Demo</span>
            </button>
          )}
        </div>
      </div>

      {/* Expandable Google Drive / Direct URL import drawer */}
      {showUrlDrawer && (
        <div className="mt-3 rounded-md border border-[#2B3038] bg-[#121417] p-3">
          <div className="mb-3 flex items-center gap-1 rounded-md bg-[#181B1F] p-0.5 w-fit border border-[#262A30]">
            <button
              type="button"
              onClick={() => setDrawerTab('drive')}
              className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                drawerTab === 'drive'
                  ? 'bg-[#262B33] text-[#E6E9ED]'
                  : 'text-[#8B939E] hover:text-[#CBD2DC]'
              }`}
            >
              Google Drive
            </button>
            <button
              type="button"
              onClick={() => setDrawerTab('url')}
              className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                drawerTab === 'url'
                  ? 'bg-[#262B33] text-[#E6E9ED]'
                  : 'text-[#8B939E] hover:text-[#CBD2DC]'
              }`}
            >
              Direct URL
            </button>
          </div>

          {drawerTab === 'drive' ? (
            <DriveBrowserPanel onSelectFile={onUploadFile} disabled={isDecoding} />
          ) : (
            <form onSubmit={handleUrlSubmit}>
              <label htmlFor="remote-media-url" className="block text-xs font-medium text-[#CBD2DC]">
                Direct audio/video URL or public Google Drive share link
              </label>
              <div className="mt-2 flex flex-wrap gap-2">
                <input
                  id="remote-media-url"
                  type="url"
                  required
                  placeholder="https://example.com/song.mp4 or https://drive.google.com/file/d/..."
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  className="h-9 min-w-[220px] flex-1 rounded-md border border-[#2F353F] bg-[#111315] px-3 font-mono text-xs text-[#E6E9ED] placeholder:text-[#5B636E] focus:border-[#E86A33] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isDecoding || !urlInput.trim()}
                  className="h-9 whitespace-nowrap shrink-0 rounded-md bg-[#E86A33] px-3.5 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46] disabled:opacity-50"
                >
                  {isDecoding ? 'Extracting…' : 'Import & Extract'}
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-[#8B939E]">
                Videos are stream-copied with <span className="font-mono text-[#CBD2DC]">ffmpeg -vn -c:a copy</span>{' '}
                (zero quality loss). YouTube downloads require running <span className="font-mono">yt-dlp</span> locally.
              </p>
            </form>
          )}
        </div>
      )}

      {ffmpegMissing && (
        <div
          role="alert"
          className="mt-3 rounded-md border border-[#6E532C] bg-[#261E14] px-3 py-2 text-xs text-[#F6C885]"
        >
          <strong>PC FFmpeg notice:</strong> {ffmpegMissing} (Windows PowerShell:{' '}
          <span className="font-mono">winget install Gyan.FFmpeg</span>, then restart the app.)
        </div>
      )}

      {statusMessage && !errorMessage && (
        <div className="mt-3 rounded-md border border-[#2E4D3B] bg-[#14231A] px-3 py-2 text-xs text-[#9CE3B8]">
          {statusMessage}
        </div>
      )}

      {extractedAudioInfo && !errorMessage && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#2B3748] bg-[#12171E] px-3 py-2 text-[11px]">
          <div className="min-w-0 space-y-0.5">
            <div className="font-semibold text-[#CBD5E1]">
              Auto-selected extracted audio:{' '}
              <span className="font-mono text-[#9CE3B8]">{extractedAudioInfo.savedPath}</span>
            </div>
            <div className="truncate font-mono text-[10px] text-[#8B939E]" title={extractedAudioInfo.command}>
              $ {extractedAudioInfo.command}
            </div>
          </div>
          <a
            href={`/api/temp-audio/${encodeURIComponent(extractedAudioInfo.savedName)}`}
            download={extractedAudioInfo.savedName}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-[#3B4A5E] bg-[#1A222C] px-2.5 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#24303E]"
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            <span>Save audio</span>
          </a>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="mt-3 rounded-md border border-[#6E2D2C] bg-[#2B1718] px-3 py-2 text-xs text-[#F4A6A3]"
        >
          {errorMessage}
        </div>
      )}

      {/* Waveform scrubber */}
      <div
        role="slider"
        tabIndex={0}
        aria-label="Audio playback timeline"
        aria-valuemin={0}
        aria-valuemax={Number(duration.toFixed(2))}
        aria-valuenow={Number(currentTime.toFixed(2))}
        onClick={handleScrubClick}
        onKeyDown={handleKeyDown}
        className="relative mt-4 h-16 w-full cursor-pointer overflow-hidden rounded-md border border-[#262A30] bg-[#111315] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E86A33]"
      >
        <svg
          viewBox={`0 0 ${Math.max(1, waveform.length * 4)} 64`}
          preserveAspectRatio="none"
          aria-hidden="true"
          className="block h-full w-full"
        >
          {waveform.map((amp, idx) => {
            const pct = (idx / Math.max(1, waveform.length)) * 100;
            const active = pct >= startPct && pct <= endPct;
            const played = pct <= playPct;
            const h = Math.max(4, amp * 52);
            const y = (64 - h) / 2;
            const fill = active ? (played ? '#E86A33' : '#657080') : '#2C323B';
            return <rect key={idx} x={idx * 4 + 0.6} y={y} width={2.6} height={h} rx={0.8} fill={fill} />;
          })}
        </svg>

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 bg-black/55"
          style={{ width: `${startPct}%` }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 bg-black/55"
          style={{ width: `${Math.max(0, 100 - endPct)}%` }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 border-x border-[#E86A33]/75 bg-[#E86A33]/5"
          style={{ left: `${startPct}%`, width: `${Math.max(0.5, endPct - startPct)}%` }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 w-[2px] bg-[#E6E9ED]"
          style={{ left: `${playPct}%` }}
        />
      </div>

      {/* Trim range numeric controls */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-[#9AA2AE]">
            <span>Export start (s)</span>
            <input
              type="number"
              min={0}
              max={Math.max(0, trimEnd - 0.1)}
              step={0.1}
              value={Number(trimStart.toFixed(2))}
              onChange={(e) => {
                const v = Math.max(0, Math.min(Number(e.target.value) || 0, trimEnd - 0.1));
                onTrimChange(v, trimEnd);
              }}
              className="w-20 rounded border border-[#2F353F] bg-[#111315] px-2 py-1 font-mono text-xs text-[#E6E9ED] tabular-nums focus:border-[#E86A33] focus:outline-none"
            />
          </label>

          <label className="flex items-center gap-2 text-[#9AA2AE]">
            <span>Export end (s)</span>
            <input
              type="number"
              min={Math.min(duration, trimStart + 0.1)}
              max={duration}
              step={0.1}
              value={Number(trimEnd.toFixed(2))}
              onChange={(e) => {
                const v = Math.min(duration, Math.max(trimStart + 0.1, Number(e.target.value) || duration));
                onTrimChange(trimStart, v);
              }}
              className="w-20 rounded border border-[#2F353F] bg-[#111315] px-2 py-1 font-mono text-xs text-[#E6E9ED] tabular-nums focus:border-[#E86A33] focus:outline-none"
            />
          </label>
        </div>

        <span className="font-mono text-[#8B939E] tabular-nums">
          Clip length {(trimEnd - trimStart).toFixed(2)}s
        </span>
      </div>
    </section>
  );
}
