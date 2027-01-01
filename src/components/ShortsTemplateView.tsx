import {
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  Loader2,
  Pause,
  Play,
  Plus,
  ScanFace,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AudioDataSummary, EqualizerConfig, SpectrumFrame } from '../types/equalizer';
import { computeShortsCardLayout, type ShortsTemplateConfig, X264_PRESETS, type X264Preset } from '../types/template';
import {
  BUILT_IN_VIDEO_STYLES,
  isVhsRendererKind,
  parseVideoStyleBlueprintJson,
  type VideoStyleBlueprint,
} from '../types/videoStyle';
import type { EnginePyPlan } from '../types/enginePy';
import {
  buildRecordedFaceTrackPlan,
  generateFaceTrackEngineSnippet,
  parseGeneralDataJson,
  type ParsedFaceTrack,
} from '../utils/faceFraming';
import {
  downloadDriveFileAsBlobFile,
  DriveAuthError,
  type DriveMediaFile,
  getCachedDriveToken,
  getDriveFileParentId,
  listDriveFontFiles,
  listDriveVisualMediaFiles,
  resolveDriveFileColabPath,
  signInToGoogleDrive,
  uploadAudioFileToGoogleDrive,
} from '../utils/googleDrive';
import {
  type CustomMotionBgStyle,
  loadCustomMotionStyles,
  saveCustomMotionStyles,
} from '../utils/motionBackgrounds';
import type { MusicDynamicsPlan } from '../utils/musicDynamics';
import {
  generateShortsAiPrompt,
  generateShortsFfmpegCommand,
  type AssBurnMode,
  type ShortsExportMeta,
} from '../utils/shortsExport';
import {
  buildStyleCacheFilename,
  DEFAULT_WINDOWS_BAT_FILENAME,
  DEFAULT_WINDOWS_PY_FILENAME,
  generateColabOneGoEngine,
  generateColabRenderEngine,
  generateWindowsLauncherBat,
  generateWindowsRenderEngine,
} from '../utils/shortsEngine';
import { deriveProjectIdFromMainVideo } from '../utils/projectStore';
import {
  addCustomPreset,
  buildSectionResetPatch,
  deleteCustomPreset,
  exportStylePresetsJson,
  importStylePresetsJson,
  loadStylePresetsFromStorage,
  resetDefaultPreset,
  saveStylePresetsToStorage,
  type SidebarSectionId,
  type StylePresetStore,
  updateCustomPreset,
  upsertDefaultPreset,
} from '../utils/stylePresets';
import {
  buildSubtitleAssFromSrt,
  BUILT_IN_SUBTITLE_STYLES,
  mergeAssDocuments,
  parseAssStyleTemplate,
  type SubtitleStyleTemplate,
} from '../utils/subtitles';
import {
  buildChannelAssDocument,
  buildDefaultChannelPreset,
  type ChannelAssPreset,
  extractChannelPresetMetrics,
  loadChannelPresetsFromStorage,
  saveChannelPresetsToStorage,
} from '../utils/channelAss';
import {
  computeTimelineRanges,
  createTimelineClip,
  findActiveClipAtTime,
  removeTimelineClip,
  reorderTimelineClip,
  type TimelineClip,
} from '../utils/timelineClips';
import {
  type MediaDimensions,
  type MediaSourceHandle,
  ShortsTemplateCanvas,
  type ShortsTemplateCanvasHandle,
} from './ShortsTemplateCanvas';
import {
  type BgMusicAiPlan,
  type FinalizedSubtitleInfo,
  type InstalledCustomFont,
  ShortsTemplateInspector,
} from './ShortsTemplateInspector';
import { TimelineEditor } from './TimelineEditor';
import type { AppliedBgMusicSelection, AppliedBgSelection } from './BgFootageModal';
import type {
  AiEditorMemoryStore,
  AiEditorSuggestion,
  SavedTransitionPreset,
  TimelineTransitionMarker,
} from '../types/transitions';
import {
  BUILT_IN_TRANSITIONS,
  createTransitionMarker,
  sortTransitionMarkers,
} from '../utils/transitionsBank';
import type { DirectorEdlPlan } from '../types/aiCatalog';
import {
  addFeedbackEntry,
  DEFAULT_AI_EDITOR_MEMORY,
  removeFeedbackEntry,
  sanitizeMemoryStore,
} from '../utils/aiEditorMemory';

const TRANSITION_MARKERS_STORAGE_KEY = 'ass_eq_transition_markers_v1';
const EDL_PLAN_STORAGE_KEY = 'ass_eq_director_edl_v1';
const AI_EDITOR_MEMORY_STORAGE_KEY = 'ass_eq_ai_editor_memory_v1';

interface ShortsTemplateViewProps {
  studioMode?: 'shorts' | 'youtube';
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
  onExtractAudioFromVideo: (file: File, preSavedPath?: string) => void;
  onDownloadShortsEqAss: () => void;
  getShortsEqAssText: (durationSec?: number) => string;
  onOpenColabTab: () => void;
  externalBgSelection?: AppliedBgSelection | null;
  onConsumeExternalBg?: () => void;
  externalBgMusicSelection?: AppliedBgMusicSelection | null;
  onConsumeExternalBgMusic?: () => void;
  transitionsBank?: SavedTransitionPreset[];
}

type ExportScriptTab =
  | 'windows-python'
  | 'launcher-bat'
  | 'colab-python'
  | 'colab-one-go'
  | 'face-track'
  | 'ffmpeg'
  | 'prompt';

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
  studioMode = 'shorts',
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
  externalBgSelection,
  onConsumeExternalBg,
  externalBgMusicSelection,
  onConsumeExternalBgMusic,
  transitionsBank = BUILT_IN_TRANSITIONS,
}: ShortsTemplateViewProps) {
  const isYoutubeMode = studioMode === 'youtube' || template.width > template.height;
  const formatSlug = isYoutubeMode ? 'youtube' : 'shorts';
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

  // VK.com-style lightweight timeline thumbnail strip (server-cached small JPEGs)
  const [timelineThumbs, setTimelineThumbs] = useState<Array<{ timeSec: number; url: string }>>([]);
  const [thumbsLoading, setThumbsLoading] = useState(false);
  const [thumbsError, setThumbsError] = useState<string | null>(null);

  // Timeline transition markers (e.g. #Bokeh)
  const [transitionMarkers, setTransitionMarkers] = useState<TimelineTransitionMarker[]>(() => {
    try {
      const raw = window.localStorage.getItem(TRANSITION_MARKERS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? sortTransitionMarkers(parsed) : [];
    } catch {
      return [];
    }
  });
  const [selectedTransitionMarkerId, setSelectedTransitionMarkerId] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(TRANSITION_MARKERS_STORAGE_KEY, JSON.stringify(transitionMarkers));
    } catch {
      // Ignore storage quota errors
    }
  }, [transitionMarkers]);

  // Executable AI Director EDL plan (synced into preview metadata & One-Go Colab render)
  const [edlPlan, setEdlPlan] = useState<DirectorEdlPlan | null>(() => {
    try {
      const raw = window.localStorage.getItem(EDL_PLAN_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as DirectorEdlPlan;
      return parsed && parsed.version === '1.0' ? parsed : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      if (edlPlan) window.localStorage.setItem(EDL_PLAN_STORAGE_KEY, JSON.stringify(edlPlan));
      else window.localStorage.removeItem(EDL_PLAN_STORAGE_KEY);
    } catch {
      // Ignore storage quota errors
    }
  }, [edlPlan]);

  // Ai-Editor learned feedback memory bank (universal root + localStorage fallback)
  const [aiEditorMemory, setAiEditorMemory] = useState<AiEditorMemoryStore>(() => {
    try {
      const raw = window.localStorage.getItem(AI_EDITOR_MEMORY_STORAGE_KEY);
      if (!raw) return DEFAULT_AI_EDITOR_MEMORY;
      return sanitizeMemoryStore(JSON.parse(raw));
    } catch {
      return DEFAULT_AI_EDITOR_MEMORY;
    }
  });

  useEffect(() => {
    let active = true;
    fetch('/api/ai-editor-memory')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { memory?: unknown } | null) => {
        if (!active || !data?.memory) return;
        const clean = sanitizeMemoryStore(data.memory);
        setAiEditorMemory(clean);
        try {
          window.localStorage.setItem(AI_EDITOR_MEMORY_STORAGE_KEY, JSON.stringify(clean));
        } catch {
          // ignore
        }
      })
      .catch(() => {
        // Offline/local fallback remains active
      });
    return () => {
      active = false;
    };
  }, []);

  const persistAiEditorMemory = useCallback((next: AiEditorMemoryStore) => {
    const clean = sanitizeMemoryStore(next);
    setAiEditorMemory(clean);
    try {
      window.localStorage.setItem(AI_EDITOR_MEMORY_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // ignore
    }
    fetch('/api/ai-editor-memory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memory: clean }),
    }).catch(() => {
      // Keep localStorage fallback
    });
  }, []);

  const handleAddTransitionMarker = useCallback(
    (timeSec: number, tag?: string, note?: string) => {
      const defaultTag = transitionsBank[0]?.tag || '#Bokeh';
      const marker = createTransitionMarker(timeSec, tag || defaultTag, transitionsBank, note);
      setTransitionMarkers((prev) => sortTransitionMarkers([...prev, marker]));
      setSelectedTransitionMarkerId(marker.id);
    },
    [transitionsBank],
  );

  const handleUpdateTransitionMarker = useCallback(
    (id: string, patch: Partial<TimelineTransitionMarker>) => {
      setTransitionMarkers((prev) =>
        sortTransitionMarkers(prev.map((m) => (m.id === id ? { ...m, ...patch } : m))),
      );
    },
    [],
  );

  const handleRemoveTransitionMarker = useCallback((id: string) => {
    setTransitionMarkers((prev) => prev.filter((m) => m.id !== id));
    setSelectedTransitionMarkerId((cur) => (cur === id ? null : cur));
  }, []);

  const handleRecordAiEditorFeedback = useCallback(
    (input: {
      suggestion: AiEditorSuggestion;
      rating: 'good' | 'bad';
      note?: string;
      applied?: boolean;
    }) => {
      const next = addFeedbackEntry(aiEditorMemory, {
        ...input,
        projectContextSummary: `${formatSlug} · ${mainMedia?.name || 'untitled'}`,
      });
      persistAiEditorMemory(next);
    },
    [aiEditorMemory, formatSlug, mainMedia?.name, persistAiEditorMemory],
  );

  const handleDeleteAiEditorFeedback = useCallback(
    (entryId: string) => {
      persistAiEditorMemory(removeFeedbackEntry(aiEditorMemory, entryId));
    },
    [aiEditorMemory, persistAiEditorMemory],
  );

  const handleClearAiEditorMemory = useCallback(() => {
    persistAiEditorMemory({ entries: [], updatedAt: new Date().toISOString() });
  }, [persistAiEditorMemory]);

  const loadVideoThumbnails = useCallback(async (savedPath: string) => {
    setThumbsLoading(true);
    setThumbsError(null);
    setTimelineThumbs([]);
    try {
      const resp = await fetch(`/api/video-thumbnails?path=${encodeURIComponent(savedPath)}&count=12`);
      const data = (await resp.json().catch(() => null)) as {
        thumbs?: Array<{ timeSec: number; url: string }>;
        duration?: number;
        width?: number;
        height?: number;
        error?: string;
      } | null;
      if (!resp.ok || !data) {
        setThumbsError(data?.error || 'Thumbnails unavailable.');
        return;
      }
      if (Array.isArray(data.thumbs)) {
        setTimelineThumbs(data.thumbs);
      }
      if (data.width && data.height) {
        setMainMeta((prev) => ({
          width: prev?.width || data.width!,
          height: prev?.height || data.height!,
          duration: prev?.duration || data.duration || undefined,
        }));
      }
    } catch {
      setThumbsError('Could not load timeline thumbnails.');
    } finally {
      setThumbsLoading(false);
    }
  }, []);

  const applyServerStreamedMedia = useCallback(
    (
      slot: 'bg' | 'main',
      info: {
        savedPath: string;
        filename: string;
        mime: string;
        width?: number;
        height?: number;
        duration?: number;
        sizeBytes?: number;
      },
      sourceLabel: string,
    ) => {
      const isVideo =
        info.mime.startsWith('video/') ||
        /\.(mp4|mov|webm|mkv|m4v|avi|flv|wmv|ts|mts|m2ts|mpg|mpeg|3gp|ogv)$/i.test(info.filename);
      const streamUrl = `/api/media-stream?path=${encodeURIComponent(info.savedPath)}`;
      const handle: MediaSourceHandle = {
        type: isVideo ? 'video' : 'image',
        url: streamUrl,
        name: info.filename,
        streamPath: info.savedPath,
      };
      const sizeMb = info.sizeBytes ? ` · ${(info.sizeBytes / (1024 * 1024)).toFixed(1)} MB on server` : '';
      setSavedMediaPaths((prev) => ({ ...prev, [slot]: info.savedPath }));
      setSlotNotice((prev) => ({
        ...prev,
        [slot]: `Streaming from ${sourceLabel} in small chunks${sizeMb} (not downloaded to browser).`,
      }));
      const dims: MediaDimensions | null =
        info.width && info.height
          ? { width: info.width, height: info.height, duration: info.duration || undefined }
          : null;
      if (slot === 'bg') {
        setSelectedAiBgInfo(null);
        setBgMeta(dims);
        setBgMedia(handle);
        onTemplateChange({ bgMode: 'custom' });
      } else {
        setMainMeta(dims);
        setMainMedia(handle);
        setMainUploadPct(null);
        setMainUploadText(null);
        if (dims?.duration && Number.isFinite(dims.duration) && dims.duration > 0) {
          setRenderDuration((prev) => (prev === 12 ? Math.min(60, Math.max(1, Math.round(dims.duration!))) : prev));
        }
        if (facePollTimerRef.current !== null) {
          window.clearTimeout(facePollTimerRef.current);
          facePollTimerRef.current = null;
        }
        setFaceJobPercent(null);
        setFaceJobLogs([]);
        setFaceJsonError(null);
        setFaceJsonStatus(null);
        if (isVideo) {
          void loadVideoThumbnails(info.savedPath);
          if (syncVideoAudio) {
            // Trigger server-side ffmpeg -vn -c:a copy with zero browser video upload/download
            onExtractAudioFromVideo(new File([], info.filename, { type: info.mime || 'video/mp4' }), info.savedPath);
          }
        } else {
          setTimelineThumbs([]);
          setThumbsError(null);
        }
      }
    },
    [loadVideoThumbnails, onExtractAudioFromVideo, onTemplateChange, syncVideoAudio],
  );

  // Preview PNG Modal state
  const [previewModal, setPreviewModal] = useState<{
    mode: 'preview' | 'overlay';
    dataUrl: string;
  } | null>(null);

  // Script & Render Code Zone state
  const [zoneGeneratedAt, setZoneGeneratedAt] = useState<string | null>(null);
  const [savedTempPaths, setSavedTempPaths] = useState<string[]>([]);
  const [zoneOpen, setZoneOpen] = useState(false);
  const [scriptTab, setScriptTab] = useState<ExportScriptTab>('windows-python');
  const [shellMode, setShellMode] = useState<'windows' | 'bash'>('windows');
  // Which .ass file gets burned in: merged (EQ + subtitles, default), EQ only, subs only, none.
  const [burnMode, setBurnMode] = useState<AssBurnMode>('merged');
  const includeAssInRender = burnMode === 'merged' || burnMode === 'eq';
  const burnSubtitlesSelected = burnMode === 'merged' || burnMode === 'subs';
  const [showColabFraming, setShowColabFraming] = useState(false);
  const [showColabAudio, setShowColabAudio] = useState(false);
  const [renderDuration, setRenderDuration] = useState(12);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [exportToast, setExportToast] = useState<string | null>(null);
  const codeZoneRef = useRef<HTMLDivElement | null>(null);

  // Explicit EQ .ass, subtitle.ass, and merged.ass generation (Subs & EQ tab buttons)
  const [isGeneratingEqAss, setIsGeneratingEqAss] = useState(false);
  const [eqAssStatus, setEqAssStatus] = useState<string | null>(null);
  const [eqAssSavedPath, setEqAssSavedPath] = useState<string | null>(null);
  const [isGeneratingSubtitleAss, setIsGeneratingSubtitleAss] = useState(false);
  const [subtitleAssStatus, setSubtitleAssStatus] = useState<string | null>(null);
  const [subtitleAssSavedPath, setSubtitleAssSavedPath] = useState<string | null>(null);
  const [isGeneratingMergedAss, setIsGeneratingMergedAss] = useState(false);
  const [mergedAssStatus, setMergedAssStatus] = useState<string | null>(null);
  const [mergedAssSavedPath, setMergedAssSavedPath] = useState<string | null>(null);

  // Per-style presets (editable Default preset + custom saved JSON presets)
  // Synced to ./styles/theme_presets.json on disk so presets travel with the core app repo.
  const [stylePresets, setStylePresets] = useState<StylePresetStore>(() =>
    loadStylePresetsFromStorage(),
  );
  const stylePresetsLoadedRef = useRef(false);
  useEffect(() => {
    let active = true;
    fetch('/api/theme-presets')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { styles?: StylePresetStore } | null) => {
        if (!active) return;
        const serverStore = data?.styles && typeof data.styles === 'object' ? data.styles : {};
        const localStore = loadStylePresetsFromStorage();
        const merged: StylePresetStore = { ...serverStore };
        for (const [styleId, localBucket] of Object.entries(localStore)) {
          const srvBucket = merged[styleId] ?? { customPresets: [] };
          const seenIds = new Set((srvBucket.customPresets ?? []).map((p) => p.id));
          const missing = (localBucket.customPresets ?? []).filter((p) => !seenIds.has(p.id));
          merged[styleId] = {
            defaultPreset: srvBucket.defaultPreset ?? localBucket.defaultPreset,
            customPresets: [...(srvBucket.customPresets ?? []), ...missing],
          };
        }
        stylePresetsLoadedRef.current = true;
        setStylePresets(merged);
        saveStylePresetsToStorage(merged);
      })
      .catch(() => {
        stylePresetsLoadedRef.current = true;
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    saveStylePresetsToStorage(stylePresets);
    if (!stylePresetsLoadedRef.current) return;
    const timer = window.setTimeout(() => {
      void fetch('/api/theme-presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ styles: stylePresets }),
      }).catch(() => undefined);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [stylePresets]);

  // Server app root, fonts dir & media saved inside temp_audio/ for zero-config PC Python runs
  const [appRoot, setAppRoot] = useState<string>('');
  const [fontsDir, setFontsDir] = useState<string>('');
  const [savedMediaPaths, setSavedMediaPaths] = useState<{ bg?: string; main?: string }>({});
  const [enginePyPlan, setEnginePyPlan] = useState<EnginePyPlan | null>(null);
  const [enginePyIncludeBumper, setEnginePyIncludeBumper] = useState(false);
  const lastEnginePyProjectRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    fetch('/api/capabilities')
      .then((r) => (r.ok ? r.json() : null))
      .then((cap: { appRoot?: string; fontsDir?: string } | null) => {
        if (!active) return;
        if (cap?.appRoot) setAppRoot(cap.appRoot);
        if (cap?.fontsDir) setFontsDir(cap.fontsDir);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Custom pasted motion background styles (persisted in localStorage)
  const [customMotionStyles, setCustomMotionStyles] = useState<CustomMotionBgStyle[]>(() =>
    typeof window !== 'undefined' ? loadCustomMotionStyles() : [],
  );

  useEffect(() => {
    saveCustomMotionStyles(customMotionStyles);
  }, [customMotionStyles]);

  // Saved .ass subtitle styles + SRT input + explicit finalize status
  const [customSubtitleStyles, setCustomSubtitleStyles] = useState<SubtitleStyleTemplate[]>(() => {
    try {
      const raw = window.localStorage.getItem('ass_eq_subtitle_styles_v1');
      return raw ? (JSON.parse(raw) as SubtitleStyleTemplate[]) : [];
    } catch {
      return [];
    }
  });
  const subtitleStyles = useMemo(
    () => [...BUILT_IN_SUBTITLE_STYLES, ...customSubtitleStyles],
    [customSubtitleStyles],
  );
  const [activeSubtitleStyleId, setActiveSubtitleStyleId] = useState<string>(
    BUILT_IN_SUBTITLE_STYLES[0].id,
  );
  const [includeSubtitles, setIncludeSubtitles] = useState(false);
  const [previewMergedAss, setPreviewMergedAss] = useState(false);
  const [customChannelPresets, setCustomChannelPresets] = useState<ChannelAssPreset[]>(() =>
    typeof window !== 'undefined' ? loadChannelPresetsFromStorage() : [],
  );
  const defaultChannelPreset = useMemo(
    () => buildDefaultChannelPreset(template.width, template.height),
    [template.width, template.height],
  );
  const channelPresets = useMemo(
    () => [defaultChannelPreset, ...customChannelPresets],
    [defaultChannelPreset, customChannelPresets],
  );
  const activeChannelPreset = useMemo(
    () =>
      channelPresets.find((p) => p.id === template.channelPresetId) ?? defaultChannelPreset,
    [channelPresets, template.channelPresetId, defaultChannelPreset],
  );

  useEffect(() => {
    let active = true;
    fetch('/api/channel-presets')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { presets?: ChannelAssPreset[] } | null) => {
        if (!active || !Array.isArray(data?.presets)) return;
        const byId = new Map<string, ChannelAssPreset>();
        for (const p of loadChannelPresetsFromStorage()) byId.set(p.id, p);
        for (const p of data.presets) byId.set(p.id, p);
        const merged = Array.from(byId.values()).filter((p) => !p.isBuiltIn);
        setCustomChannelPresets(merged);
        saveChannelPresetsToStorage(merged);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const [rtlCorrectionAllLines, setRtlCorrectionAllLines] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('ass_eq_rtl_correction_v1') === '1';
    } catch {
      return false;
    }
  });
  const [srtText, setSrtText] = useState('');
  const [srtError, setSrtError] = useState<string | null>(null);
  const [finalizedSubInfo, setFinalizedSubInfo] = useState<FinalizedSubtitleInfo | null>(null);
  const [finalizedAssText, setFinalizedAssText] = useState<string | null>(null);
  const [isFinalizingSubtitle, setIsFinalizingSubtitle] = useState(false);
  const [isGeneratingGeminiSrt, setIsGeneratingGeminiSrt] = useState(false);
  const [geminiSrtStatus, setGeminiSrtStatus] = useState<string | null>(null);
  const [geminiSrtError, setGeminiSrtError] = useState<string | null>(null);
  // Update #5: Snapped speaker reference thumbnail preview
  const [speakerRefThumbUrl, setSpeakerRefThumbUrl] = useState<string | null>(null);
  // Update #6: Drive Colab paths, selected AI background URL, Face-Track JSON builder, XY/Zoom sample & ONE-GO overlay snapshot
  const [drivePaths, setDrivePaths] = useState<{ main?: string; mainId?: string; bg?: string; bgId?: string }>({});
  const [selectedAiBgInfo, setSelectedAiBgInfo] = useState<{
    url: string;
    provider: string;
    kind: 'video' | 'image';
    title: string;
  } | null>(null);
  const [rawFaceJsonText, setRawFaceJsonText] = useState<string | null>(null);
  const [isCreatingFaceJson, setIsCreatingFaceJson] = useState(false);
  const [faceJsonStatus, setFaceJsonStatus] = useState<string | null>(null);
  const [faceJsonError, setFaceJsonError] = useState<string | null>(null);
  const [faceJsonSavedPath, setFaceJsonSavedPath] = useState<string | null>(null);
  const [faceJobPercent, setFaceJobPercent] = useState<number | null>(null);
  const [faceJobLogs, setFaceJobLogs] = useState<string[]>([]);
  const facePollTimerRef = useRef<number | null>(null);
  const [mainUploadPct, setMainUploadPct] = useState<number | null>(null);
  const [mainUploadText, setMainUploadText] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (facePollTimerRef.current !== null) {
        window.clearTimeout(facePollTimerRef.current);
        facePollTimerRef.current = null;
      }
    };
  }, []);
  const [sampleFraming, setSampleFraming] = useState<{
    offsetX: number;
    offsetY: number;
    zoom: number;
    headroomBias: number;
  } | null>(null);
  const [oneGoOverlayDataUrl, setOneGoOverlayDataUrl] = useState<string | null>(null);
  const [oneGoPreviewOnly, setOneGoPreviewOnly] = useState(false);
  const [oneGoPreviewTimeSec, setOneGoPreviewTimeSec] = useState(2);
  useEffect(() => {
    // Prevent a cached overlay PNG from a previous theme (e.g. Music Player glass card)
    // from leaking into ONE-GO bundles after switching themes (e.g. VHS Red Grunge).
    setOneGoOverlayDataUrl(null);
  }, [template.videoStyleId]);

  // Whole-video style blueprints (built-in + localStorage + ./video_styles/)
  const [customVideoStyles, setCustomVideoStyles] = useState<VideoStyleBlueprint[]>(() => {
    try {
      const raw = window.localStorage.getItem('ass_eq_video_styles_v1');
      return raw ? (JSON.parse(raw) as VideoStyleBlueprint[]) : [];
    } catch {
      return [];
    }
  });
  const videoStyles = useMemo(
    () => [...BUILT_IN_VIDEO_STYLES, ...customVideoStyles],
    [customVideoStyles],
  );
  const activeVideoStyle = useMemo(
    () => videoStyles.find((s) => s.id === template.videoStyleId) ?? BUILT_IN_VIDEO_STYLES[0],
    [videoStyles, template.videoStyleId],
  );
  const [isBusyVideoStyle, setIsBusyVideoStyle] = useState(false);
  const [videoStyleError, setVideoStyleError] = useState<string | null>(null);
  const [videoStyleStatus, setVideoStyleStatus] = useState<string | null>(null);

  // Fonts folder state (./fonts/) + browser FontFace loading for accurate live preview
  const [customFonts, setCustomFonts] = useState<InstalledCustomFont[]>([]);
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const [subtitleFontRevision, setSubtitleFontRevision] = useState(0);
  const [isBusyFont, setIsBusyFont] = useState(false);
  const [fontError, setFontError] = useState<string | null>(null);
  const [fontStatus, setFontStatus] = useState<string | null>(null);
  const [driveFontModal, setDriveFontModal] = useState<{
    token: string;
    files: DriveMediaFile[];
    loading: boolean;
    error: string | null;
  } | null>(null);
  const [mediaUrlModal, setMediaUrlModal] = useState<{
    slot: 'bg' | 'main';
    url: string;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const [driveMediaModal, setDriveMediaModal] = useState<{
    slot: 'bg' | 'main';
    token: string;
    files: DriveMediaFile[];
    search: string;
    loading: boolean;
    downloadingId: string | null;
    error: string | null;
  } | null>(null);
  const loadedFontKeysRef = useRef<Set<string>>(new Set());

  // Run Video Rendering button state
  const showToast = useCallback((msg: string) => {
    setExportToast(msg);
    window.setTimeout(() => setExportToast((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  const handleApplyEdlPlan = useCallback(
    (plan: DirectorEdlPlan) => {
      setEdlPlan(plan);
      if (plan.transitions.length > 0) {
        setTransitionMarkers((prev) => {
          const next = [...prev];
          for (const tr of plan.transitions) {
            if (next.some((m) => Math.abs(m.timeSec - tr.timeSec) < 0.2)) continue;
            next.push(createTransitionMarker(tr.timeSec, tr.tag, transitionsBank, tr.reason));
          }
          return sortTransitionMarkers(next);
        });
      }
      const patch: Partial<ShortsTemplateConfig> = {};
      if (plan.primaryThemeId && videoStyles.some((s) => s.id === plan.primaryThemeId)) {
        patch.videoStyleId = plan.primaryThemeId;
      }
      const presetHit = plan.audioChanges.find((a) => a.action === 'set_preset');
      if (presetHit) {
        const pid = presetHit.presetOrCardId.toLowerCase();
        if (pid.includes('warm')) patch.bgMusicSmartMode = 'warm_mix';
        else if (pid.includes('duck') || pid.includes('python')) patch.bgMusicSmartMode = 'python';
      }
      if (Object.keys(patch).length > 0) {
        onTemplateChange(patch);
      }
      showToast(
        `EDL applied: ${plan.preflight.transitions} transition(s), ${plan.preflight.zooms} zoom(s), ${plan.preflight.themeScenes} scene(s). Regenerate One-Go cell to render.`,
      );
    },
    [onTemplateChange, showToast, transitionsBank, videoStyles],
  );

  const [isLaunchingRender, setIsLaunchingRender] = useState(false);
  const [launchNotice, setLaunchNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // ── Temp project folders & live multi-project state ──────────────────────────
  interface ProjectSnapshot {
    template: ShortsTemplateConfig;
    savedMediaPaths: { bg?: string; main?: string };
    bgName?: string;
    mainName?: string;
    srtText: string;
    activeSubtitleStyleId: string;
    finalizedSubInfo: FinalizedSubtitleInfo | null;
    includeSubtitles: boolean;
    burnMode: AssBurnMode;
    faceTrack: ParsedFaceTrack | null;
    bgMusicName?: string;
    bgMusicSavedPath?: string;
    bgMusicDriveColabPath?: string;
    bgMusicDriveFileId?: string;
    bgMusicDirectUrl?: string;
    bgMusicDirectExt?: string;
    bgMusicKeyEnv?: string;
    bgMusicTitle?: string;
    mainDriveColabPath?: string;
    bgDriveColabPath?: string;
  }
  interface StudioProject {
    id: string;
    name: string;
    createdAt: number;
    updatedAt: number;
    snapshot: ProjectSnapshot;
  }
  const PROJECTS_LS_KEY = 'ass_eq_projects_v1';
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  // In-session File handles per project (blob URLs can survive switches within the session)
  const projectMediaRef = useRef<
    Map<string, { bgMedia?: MediaSourceHandle | null; mainMedia?: MediaSourceHandle | null; bgMusicFile?: File | null }>
  >(new Map());
  const [isCreatingProject, setIsCreatingProject] = useState(false);

  const readProjectsStore = useCallback((): { activeId: string | null; projects: StudioProject[] } => {
    try {
      const raw = window.localStorage.getItem(PROJECTS_LS_KEY);
      if (!raw) return { activeId: null, projects: [] };
      const parsed = JSON.parse(raw) as { activeId: string | null; projects: StudioProject[] };
      return { activeId: parsed.activeId ?? null, projects: Array.isArray(parsed.projects) ? parsed.projects : [] };
    } catch {
      return { activeId: null, projects: [] };
    }
  }, []);

  const writeProjectsStore = useCallback((store: { activeId: string | null; projects: StudioProject[] }) => {
    try {
      window.localStorage.setItem(PROJECTS_LS_KEY, JSON.stringify(store));
    } catch {
      // ignore storage quota failures
    }
  }, []);

  // Background music bed (Audio sub-tab)
  const [bgMusic, setBgMusic] = useState<{
    name: string;
    savedPath?: string;
    file?: File;
    driveColabPath?: string;
    driveFileId?: string;
    directUrl?: string;
    directExt?: string;
    keyEnv?: string;
    title?: string;
  } | null>(null);
  const [bgMusicPlan, setBgMusicPlan] = useState<BgMusicAiPlan | null>(null);
  const [bgMusicPlanPath, setBgMusicPlanPath] = useState<string | null>(null);
  const [isAnalyzingBgMusic, setIsAnalyzingBgMusic] = useState(false);
  const [bgMusicPlanError, setBgMusicPlanError] = useState<string | null>(null);
  const [bgMusicDynamicsPlan, setBgMusicDynamicsPlan] = useState<MusicDynamicsPlan | null>(null);
  const [bgMusicDynamicsPath, setBgMusicDynamicsPath] = useState<string | null>(null);
  const [isGeneratingMusicDynamics, setIsGeneratingMusicDynamics] = useState(false);
  const [bgMusicDynamicsError, setBgMusicDynamicsError] = useState<string | null>(null);
  const [isUploadingBgMusicToDrive, setIsUploadingBgMusicToDrive] = useState(false);
  const [bgMusicDriveStatus, setBgMusicDriveStatus] = useState<string | null>(null);
  const [bgMusicDriveError, setBgMusicDriveError] = useState<string | null>(null);
  const bgAudioRef = useRef<HTMLAudioElement | null>(null);
  const [bgMusicMuted, setBgMusicMuted] = useState(false);
  const [bgMusicObjectUrl, setBgMusicObjectUrl] = useState<string | null>(null);

  // Premiere Pro-style multi-clip sequence timeline (Clip 1 stays synced with primary main/bg inputs)
  const [extraClips, setExtraClips] = useState<TimelineClip[]>([]);
  const [primaryClipId] = useState('clip_primary_0');
  const [primaryClipLabel, setPrimaryClipLabel] = useState('Clip 1');
  const [primaryClipTrimStart, setPrimaryClipTrimStart] = useState(0);
  const [primaryClipNote, setPrimaryClipNote] = useState('');
  const [primaryClipOrder, setPrimaryClipOrder] = useState<string[]>([ 'clip_primary_0' ]);
  const [selectedTimelineClipId, setSelectedTimelineClipId] = useState('clip_primary_0');
  const [sequenceOffsetSec, setSequenceOffsetSec] = useState<number | null>(null);

  useEffect(() => {
    if (!bgMusic?.file) {
      setBgMusicObjectUrl(null);
      return;
    }
    const url = URL.createObjectURL(bgMusic.file);
    setBgMusicObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [bgMusic?.file]);

  const bgMusicPreviewUrl = useMemo(() => {
    if (bgMusicObjectUrl) return bgMusicObjectUrl;
    if (bgMusic?.savedPath) {
      return `/api/media-stream?path=${encodeURIComponent(bgMusic.savedPath)}`;
    }
    if (bgMusic?.directUrl && /^https?:\/\//i.test(bgMusic.directUrl)) {
      return bgMusic.directUrl;
    }
    return null;
  }, [bgMusicObjectUrl, bgMusic?.savedPath, bgMusic?.directUrl]);

  const buildSnapshot = useCallback(
    (): ProjectSnapshot => ({
      template,
      savedMediaPaths,
      bgName: bgMedia?.name,
      mainName: mainMedia?.name,
      srtText,
      activeSubtitleStyleId,
      finalizedSubInfo,
      includeSubtitles,
      burnMode,
      faceTrack,
      bgMusicName: bgMusic?.name,
      bgMusicSavedPath: bgMusic?.savedPath,
      bgMusicDriveColabPath: bgMusic?.driveColabPath,
      bgMusicDriveFileId: bgMusic?.driveFileId,
      bgMusicDirectUrl: bgMusic?.directUrl,
      bgMusicDirectExt: bgMusic?.directExt,
      bgMusicKeyEnv: bgMusic?.keyEnv,
      bgMusicTitle: bgMusic?.title,
      mainDriveColabPath: drivePaths.main,
      bgDriveColabPath: drivePaths.bg,
    }),
    [template, savedMediaPaths, bgMedia, mainMedia, srtText, activeSubtitleStyleId, finalizedSubInfo, includeSubtitles, burnMode, faceTrack, bgMusic, drivePaths.main, drivePaths.bg],
  );

  const applySnapshot = useCallback(
    (snap: ProjectSnapshot | undefined) => {
      if (!snap) return;
      onTemplateChange(snap.template);
      setSavedMediaPaths(snap.savedMediaPaths ?? {});
      setSrtText(snap.srtText ?? '');
      setActiveSubtitleStyleId(snap.activeSubtitleStyleId || BUILT_IN_SUBTITLE_STYLES[0].id);
      setFinalizedSubInfo(snap.finalizedSubInfo ?? null);
      setFinalizedAssText(snap.finalizedSubInfo ? 'restored' : null);
      setIncludeSubtitles(Boolean(snap.includeSubtitles));
      setBurnMode(snap.burnMode ?? 'merged');
      setFaceTrack(snap.faceTrack ?? null);
      setBgMusic(
        snap.bgMusicName
          ? {
              name: snap.bgMusicName,
              savedPath: snap.bgMusicSavedPath,
              file: undefined,
              driveColabPath: snap.bgMusicDriveColabPath,
              driveFileId: snap.bgMusicDriveFileId,
              directUrl: snap.bgMusicDirectUrl,
              directExt: snap.bgMusicDirectExt,
              keyEnv: snap.bgMusicKeyEnv,
              title: snap.bgMusicTitle,
            }
          : null,
      );
      if (snap.mainDriveColabPath || snap.bgDriveColabPath) {
        setDrivePaths((prev) => ({
          ...prev,
          main: snap.mainDriveColabPath ?? prev.main,
          bg: snap.bgDriveColabPath ?? prev.bg,
        }));
      }
    },
    [onTemplateChange],
  );

  // Restore persisted projects (kept live with all adjustments) on mount
  useEffect(() => {
    const store = readProjectsStore();
    if (store.projects.length > 0) {
      setProjects(store.projects);
      const active = store.activeId && store.projects.some((pr) => pr.id === store.activeId)
        ? store.activeId
        : store.projects[0].id;
      setActiveProjectId(active);
    }
  }, [readProjectsStore]);

  // Persist the ACTIVE project snapshot whenever anything project-scoped changes
  useEffect(() => {
    if (!activeProjectId) return;
    setProjects((prev) => {
      const exists = prev.some((pr) => pr.id === activeProjectId);
      if (!exists) return prev;
      const next = prev.map((pr) =>
        pr.id === activeProjectId ? { ...pr, updatedAt: Date.now(), snapshot: buildSnapshot() } : pr,
      );
      writeProjectsStore({ activeId: activeProjectId, projects: next });
      return next;
    });
  }, [activeProjectId, buildSnapshot, writeProjectsStore]);

  /** Creates a temp project folder (named after the main video's folder when provided) on the server and registers it as active. */
  const createProject = useCallback(
    async (opts?: { activate?: boolean; name?: string; id?: string }): Promise<string | null> => {
      setIsCreatingProject(true);
      try {
        const resp = await fetch('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(opts?.id ? { id: opts.id } : {}),
        });
        const payload = (await resp.json().catch(() => ({}))) as { id?: string; error?: string };
        if (!resp.ok || !payload.id) {
          showToast(payload.error || 'Could not create temp project folder.');
          return null;
        }
        const newProject: StudioProject = {
          id: payload.id,
          name: opts?.name || `Project ${new Date().toLocaleString()}`,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          snapshot: buildSnapshot(),
        };
        setProjects((prev) => {
          const next = [newProject, ...prev];
          writeProjectsStore({ activeId: opts?.activate === false ? activeProjectId : payload.id!, projects: next });
          return next;
        });
        if (opts?.activate !== false) setActiveProjectId(payload.id);
        return payload.id;
      } finally {
        setIsCreatingProject(false);
      }
    },
    [buildSnapshot, activeProjectId, writeProjectsStore, showToast],
  );

  /** Switches to another project; the current one keeps every adjustment (snapshot persisted). */
  const switchProject = useCallback(
    (id: string) => {
      if (id === activeProjectId) return;
      // Persist current state into the store first
      const store = readProjectsStore();
      const currentSnap = buildSnapshot();
      const updated = store.projects.map((pr) =>
        pr.id === activeProjectId ? { ...pr, updatedAt: Date.now(), snapshot: currentSnap } : pr,
      );
      // Remember in-session media handles so switching back keeps them live
      projectMediaRef.current.set(activeProjectId || '_none', {
        bgMedia,
        mainMedia,
        bgMusicFile: bgMusic?.file ?? null,
      });
      const target = updated.find((pr) => pr.id === id);
      if (!target) return;
      writeProjectsStore({ activeId: id, projects: updated });
      setActiveProjectId(id);
      applySnapshot(target.snapshot);
      const media = projectMediaRef.current.get(id);
      setBgMedia(media?.bgMedia ?? null);
      setMainMedia(media?.mainMedia ?? null);
      setBgMeta(null);
      setMainMeta(null);
      setSavedMediaPaths(target.snapshot.savedMediaPaths ?? {});
      setBgMusic(
        target.snapshot.bgMusicName
          ? {
              name: target.snapshot.bgMusicName,
              savedPath: target.snapshot.bgMusicSavedPath,
              file: media?.bgMusicFile ?? undefined,
            }
          : null,
      );
      showToast(`Switched to "${target.name}" — all its adjustments are restored.`);
    },
    [activeProjectId, bgMedia, mainMedia, bgMusic, buildSnapshot, readProjectsStore, writeProjectsStore, applySnapshot, showToast],
  );

  /** Clears ALL temp project folders (with a yes/no request) and resets the registry. */
  const clearAllProjects = useCallback(async () => {
    const ok = window.confirm(
      'Clear ALL temp projects?\n\nThis permanently deletes every temp_projects/<id>/ folder on disk (generated .ass files, saved media copies) and resets the project list. Your source videos are NOT touched.',
    );
    if (!ok) return;
    try {
      const resp = await fetch('/api/projects/clear', { method: 'POST' });
      const payload = (await resp.json().catch(() => ({}))) as { cleared?: number; error?: string };
      if (!resp.ok) throw new Error(payload.error || 'Could not clear projects.');
      writeProjectsStore({ activeId: null, projects: [] });
      setProjects([]);
      setActiveProjectId(null);
      setSavedTempPaths([]);
      showToast(`Cleared ${payload.cleared ?? 0} temp project folder(s).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not clear projects.');
    }
  }, [writeProjectsStore, showToast]);

  const registerFontFaces = useCallback((fonts: InstalledCustomFont[]) => {
    if (typeof FontFace === 'undefined' || !document.fonts) return;
    for (const f of fonts) {
      const key = `${f.family}::${f.url}`;
      if (loadedFontKeysRef.current.has(key)) continue;
      loadedFontKeysRef.current.add(key);
      const face = new FontFace(f.family, `url("${f.url}")`);
      face
        .load()
        .then((loaded) => {
          document.fonts.add(loaded);
          setSubtitleFontRevision((v) => v + 1);
        })
        .catch(() => {
          loadedFontKeysRef.current.delete(key);
        });
    }
  }, []);

  const applyFontsPayload = useCallback(
    (payload: { fontsDir?: string; customFonts?: InstalledCustomFont[]; systemFonts?: string[] } | null) => {
      if (!payload) return;
      if (payload.fontsDir) setFontsDir(payload.fontsDir);
      if (Array.isArray(payload.customFonts)) {
        setCustomFonts(payload.customFonts);
        registerFontFaces(payload.customFonts);
      }
      if (Array.isArray(payload.systemFonts)) {
        setSystemFonts(payload.systemFonts);
      }
    },
    [registerFontFaces],
  );

  useEffect(() => {
    let active = true;
    fetch('/api/fonts')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active) applyFontsPayload(data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [applyFontsPayload]);

  // Sync saved uploaded .ass styles with permanent root style bank (./styles/)
  useEffect(() => {
    let active = true;
    fetch('/api/subtitle-styles')
      .then((r) => (r.ok ? r.json() : null))
      .then(async (data: { styles?: SubtitleStyleTemplate[] } | null) => {
        if (!active) return;
        const serverStyles = Array.isArray(data?.styles) ? data.styles : [];
        // Read any legacy localStorage-only styles and migrate them permanently into ./styles/
        let localStyles: SubtitleStyleTemplate[] = [];
        try {
          const raw = window.localStorage.getItem('ass_eq_subtitle_styles_v1');
          localStyles = raw ? (JSON.parse(raw) as SubtitleStyleTemplate[]) : [];
        } catch {
          localStyles = [];
        }
        const serverIds = new Set(serverStyles.map((s) => s.id));
        const serverKeys = new Set(
          serverStyles.map((s) => `${s.name.trim().toLowerCase()}::${s.styleName.trim().toLowerCase()}`),
        );
        const missingLocal = localStyles.filter(
          (s) =>
            s &&
            typeof s.id === 'string' &&
            typeof s.styleName === 'string' &&
            !serverIds.has(s.id) &&
            !serverKeys.has(`${String(s.name || '').trim().toLowerCase()}::${s.styleName.trim().toLowerCase()}`),
        );
        let merged = serverStyles;
        if (missingLocal.length > 0) {
          for (const legacy of missingLocal) {
            try {
              const resp = await fetch('/api/subtitle-styles', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ style: legacy }),
              });
              if (resp.ok) {
                const payload = (await resp.json()) as { styles?: SubtitleStyleTemplate[] };
                if (Array.isArray(payload.styles)) merged = payload.styles;
              }
            } catch {
              // keep in local state if server temporarily unreachable
            }
          }
        }
        if (!active) return;
        const byId = new Map<string, SubtitleStyleTemplate>();
        for (const s of merged) byId.set(s.id, { ...s, isBuiltIn: false });
        for (const s of missingLocal) {
          const key = `${String(s.name || '').trim().toLowerCase()}::${s.styleName.trim().toLowerCase()}`;
          const exists = Array.from(byId.values()).some(
            (x) => x.id === s.id || `${x.name.trim().toLowerCase()}::${x.styleName.trim().toLowerCase()}` === key,
          );
          if (!exists) byId.set(s.id, { ...s, isBuiltIn: false });
        }
        setCustomSubtitleStyles(Array.from(byId.values()));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem('ass_eq_subtitle_styles_v1', JSON.stringify(customSubtitleStyles));
    } catch {
      // ignore storage quota failures
    }
  }, [customSubtitleStyles]);

  useEffect(() => {
    try {
      window.localStorage.setItem('ass_eq_rtl_correction_v1', rtlCorrectionAllLines ? '1' : '0');
    } catch {
      // ignore storage quota failures
    }
  }, [rtlCorrectionAllLines]);

  // Sync saved whole-video style blueprints from disk (./video_styles/)
  useEffect(() => {
    let active = true;
    fetch('/api/video-styles')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { styles?: VideoStyleBlueprint[] } | null) => {
        if (!active || !Array.isArray(data?.styles) || data.styles.length === 0) return;
        setCustomVideoStyles((prev) => {
          const map = new Map<string, VideoStyleBlueprint>();
          for (const s of prev) map.set(s.id, s);
          for (const s of data.styles!) map.set(s.id, s);
          return Array.from(map.values());
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem('ass_eq_video_styles_v1', JSON.stringify(customVideoStyles));
    } catch {
      // ignore storage quota failures
    }
  }, [customVideoStyles]);

  const computeMissingFonts = useCallback(
    (required: string[], installedCustom: InstalledCustomFont[], installedSys: string[]): string[] => {
      if (!required || required.length === 0) return [];
      const available = new Set<string>();
      for (const f of installedCustom) {
        available.add(f.family.trim().toLowerCase());
        const stem = f.filename.replace(/\.[^.]+$/, '').trim().toLowerCase();
        if (stem) available.add(stem);
      }
      for (const sf of installedSys) {
        available.add(sf.trim().toLowerCase());
      }
      const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
      const availNorm = Array.from(available).map(normalize);

      const missing: string[] = [];
      for (const req of required) {
        const clean = req.trim();
        if (!clean) continue;
        const rn = normalize(clean);
        const found = availNorm.some(
          (a) => a === rn || (a.length >= 4 && rn.length >= 4 && (a.startsWith(rn) || rn.startsWith(a))),
        );
        if (!found && !missing.some((m) => normalize(m) === rn)) {
          missing.push(clean);
        }
      }
      return missing;
    },
    [],
  );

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

  const saveMediaFileToTemp = useCallback(
    async (
      slot: 'bg' | 'main',
      file: File,
      projectId?: string | null,
      onProgress?: (pct: number, loadedBytes: number, totalBytes: number) => void,
    ): Promise<string | null> => {
      return await new Promise<string | null>((resolve) => {
        try {
          const form = new FormData();
          form.append('media', file, file.name);
          if (projectId) form.append('projectId', projectId);
          const xhr = new XMLHttpRequest();
          xhr.open('POST', '/api/save-temp-media', true);
          xhr.timeout = 240000;
          xhr.upload.onprogress = (evt) => {
            if (!onProgress) return;
            const total = evt.lengthComputable && evt.total > 0 ? evt.total : file.size || 1;
            const pct = Math.min(100, Math.round((evt.loaded / total) * 100));
            onProgress(pct, evt.loaded, total);
          };
          xhr.onload = () => {
            if (xhr.status < 200 || xhr.status >= 300) {
              resolve(null);
              return;
            }
            try {
              const data = JSON.parse(xhr.responseText || '{}') as { savedPath?: string };
              if (data.savedPath) {
                setSavedMediaPaths((prev) => ({ ...prev, [slot]: data.savedPath }));
                resolve(data.savedPath);
              } else {
                resolve(null);
              }
            } catch {
              resolve(null);
            }
          };
          xhr.onerror = () => resolve(null);
          xhr.ontimeout = () => resolve(null);
          xhr.send(form);
        } catch {
          resolve(null);
        }
      });
    },
    [],
  );

  const handleSelectMedia = (
    slot: 'bg' | 'main',
    file: File | undefined,
    opts?: { preSavedPath?: string },
  ) => {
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

    setSlotNotice((prev) => ({
      ...prev,
      [slot]: opts?.preSavedPath ? `Saved for Python render: ${opts.preSavedPath}` : undefined,
    }));
    setSavedMediaPaths((prev) => ({ ...prev, [slot]: opts?.preSavedPath }));
    if (slot === 'bg') {
      setBgMeta(null);
      setBgMedia(handle);
      onTemplateChange({ bgMode: 'custom' });
    } else {
      setMainMeta(null);
      setMainMedia(handle);
      setMainUploadPct(null);
      setMainUploadText(null);
      // Reset stale face-track job output when switching videos
      if (facePollTimerRef.current !== null) {
        window.clearTimeout(facePollTimerRef.current);
        facePollTimerRef.current = null;
      }
      setFaceJobPercent(null);
      setFaceJobLogs([]);
      setFaceJsonError(null);
      setFaceJsonStatus(null);
    }

    if (opts?.preSavedPath) {
      if (slot === 'main' && isVideo && syncVideoAudio) {
        onExtractAudioFromVideo(file, opts.preSavedPath);
      }
      return;
    }

    // Upload ONCE to temp project folder (avoid parallel double-upload stalling the proxy),
    // then trigger fast server-side ffmpeg -vn -c:a copy on the saved path.
    const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const folderId =
      slot === 'main' ? deriveProjectIdFromMainVideo(relPath || opts?.preSavedPath, file.name) : undefined;
    const ensureProject =
      slot === 'main' && !activeProjectId
        ? createProject({ name: folderId || file.name.replace(/\.[^.]+$/, ''), id: folderId })
        : Promise.resolve<string | null>(activeProjectId);

    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    if (slot === 'main') {
      setMainUploadPct(0);
      setMainUploadText(`Uploading "${file.name}" once (${sizeMb} MB)…`);
      setSlotNotice((prev) => ({ ...prev, main: `Uploading once (${sizeMb} MB) for audio & render…` }));
    }

    void ensureProject
      .then((pid) =>
        saveMediaFileToTemp(
          slot,
          file,
          pid ?? undefined,
          slot === 'main'
            ? (pct, loadedBytes, totalBytes) => {
                const lMb = (loadedBytes / (1024 * 1024)).toFixed(1);
                const tMb = (totalBytes / (1024 * 1024)).toFixed(1);
                setMainUploadPct(pct);
                setMainUploadText(
                  pct < 100
                    ? `Uploading "${file.name}": ${pct}% (${lMb} / ${tMb} MB)`
                    : `Saving "${file.name}" on server…`,
                );
              }
            : undefined,
        ),
      )
      .then((savedPath) => {
        if (slot === 'main') {
          setMainUploadPct(null);
          setMainUploadText(null);
        }
        if (savedPath) {
          setSlotNotice((prev) => ({
            ...prev,
            [slot]: `Saved for Python render: ${savedPath}`,
          }));
          if (slot === 'main' && isVideo) {
            void loadVideoThumbnails(savedPath);
          }
        } else if (slot === 'main') {
          setSlotNotice((prev) => ({
            ...prev,
            main: 'Server upload did not complete — retrying audio extraction directly.',
          }));
        }
        if (slot === 'main' && isVideo && syncVideoAudio) {
          onExtractAudioFromVideo(file, savedPath ?? undefined);
        }
      });
  };

  const handleFetchMediaFromUrl = async () => {
    if (!mediaUrlModal) return;
    const targetUrl = mediaUrlModal.url.trim();
    const slot = mediaUrlModal.slot;
    if (!targetUrl) {
      setMediaUrlModal((prev) => (prev ? { ...prev, error: 'Paste a direct video/image URL or Google Drive share link.' } : null));
      return;
    }
    setMediaUrlModal((prev) => (prev ? { ...prev, loading: true, error: null } : null));
    try {
      const resp = await fetch('/api/fetch-media-url?metaOnly=1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: targetUrl,
          slot,
          projectId: activeProjectId ?? undefined,
        }),
      });
      const payload = (await resp.json().catch(() => null)) as {
        ok?: boolean;
        savedPath?: string;
        filename?: string;
        mime?: string;
        width?: number;
        height?: number;
        duration?: number;
        sizeBytes?: number;
        error?: string;
      } | null;
      if (!resp.ok || !payload?.savedPath) {
        throw new Error(payload?.error || `Request failed (HTTP ${resp.status}).`);
      }
      setMediaUrlModal(null);
      applyServerStreamedMedia(
        slot,
        {
          savedPath: payload.savedPath,
          filename: payload.filename || `${slot}_remote_media.mp4`,
          mime: payload.mime || 'video/mp4',
          width: payload.width,
          height: payload.height,
          duration: payload.duration,
          sizeBytes: payload.sizeBytes,
        },
        'server URL cache',
      );
      showToast(
        `Saved "${payload.filename || 'media'}" on server only — streaming preview in small chunks.`,
      );
    } catch (err) {
      setMediaUrlModal((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              error: err instanceof Error ? err.message : 'Failed to import media from URL.',
            }
          : null,
      );
    }
  };

  const handleOpenDriveMediaPicker = async (slot: 'bg' | 'main') => {
    try {
      let token = getCachedDriveToken();
      if (!token) {
        const auth = await signInToGoogleDrive();
        token = auth.accessToken;
      }
      setDriveMediaModal({
        slot,
        token,
        files: [],
        search: '',
        loading: true,
        downloadingId: null,
        error: null,
      });
      const files = await listDriveVisualMediaFiles(token);
      setDriveMediaModal((prev) => (prev && prev.slot === slot ? { ...prev, files, loading: false } : prev));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not open Google Drive.';
      setSlotNotice((prev) => ({ ...prev, [slot]: msg }));
      setDriveMediaModal(null);
    }
  };

  const handleSearchDriveMedia = async (search: string) => {
    if (!driveMediaModal) return;
    setDriveMediaModal((prev) => (prev ? { ...prev, search, loading: true, error: null } : null));
    try {
      const files = await listDriveVisualMediaFiles(driveMediaModal.token, search);
      setDriveMediaModal((prev) => (prev ? { ...prev, files, loading: false } : prev));
    } catch (err) {
      setDriveMediaModal((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              error: err instanceof Error ? err.message : 'Failed to search Google Drive.',
            }
          : null,
      );
    }
  };

  const handleImportDriveMedia = async (item: DriveMediaFile) => {
    if (!driveMediaModal) return;
    const slot = driveMediaModal.slot;
    const token = driveMediaModal.token;
    setDriveMediaModal((prev) => (prev ? { ...prev, downloadingId: item.id, error: null } : null));
    try {
      const [importResp, colabPath] = await Promise.all([
        fetch('/api/import-drive-media', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            fileId: item.id,
            name: item.name,
            mimeType: item.mimeType,
            slot,
            projectId: activeProjectId ?? undefined,
          }),
        }),
        resolveDriveFileColabPath(token, item.id, item.name).catch(() => `/content/drive/MyDrive/${item.name}`),
      ]);
      const payload = (await importResp.json().catch(() => null)) as {
        ok?: boolean;
        savedPath?: string;
        filename?: string;
        mime?: string;
        width?: number;
        height?: number;
        duration?: number;
        sizeBytes?: number;
        error?: string;
      } | null;
      if (!importResp.ok || !payload?.savedPath) {
        throw new Error(payload?.error || `Drive import failed (HTTP ${importResp.status}).`);
      }
      setDriveMediaModal(null);
      setDrivePaths((prev) =>
        slot === 'main'
          ? { ...prev, main: colabPath, mainId: item.id }
          : { ...prev, bg: colabPath, bgId: item.id },
      );
      applyServerStreamedMedia(
        slot,
        {
          savedPath: payload.savedPath,
          filename: payload.filename || item.name,
          mime: payload.mime || item.mimeType || 'video/mp4',
          width: payload.width,
          height: payload.height,
          duration: payload.duration,
          sizeBytes: payload.sizeBytes,
        },
        'Google Drive (server cache)',
      );
      showToast(`Imported "${item.name}" to server (${colabPath}) — streaming preview in chunks.`);
    } catch (err) {
      setDriveMediaModal((prev) =>
        prev
          ? {
              ...prev,
              downloadingId: null,
              error: err instanceof Error ? err.message : 'Failed to import file from Google Drive.',
            }
          : null,
      );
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
    setFaceJsonError(null);
    try {
      const text = await file.text();
      const parsed = parseGeneralDataJson(text, file.name);
      setFaceTrack(parsed);
      setRawFaceJsonText(text);
      setFaceJsonSavedPath(null);
      setFaceJsonStatus(`Loaded "${file.name}" (${parsed.targets.length} scene(s)).`);
      onTemplateChange({ videoFrameMode: 'auto-face' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON file.';
      setJsonError(msg);
      setFaceJsonError(msg);
    }
  };

  // Auto-discover any .json inside the active project temp folder when faceTrack is empty
  useEffect(() => {
    if (!activeProjectId || faceTrack) return;
    let cancelled = false;
    void (async () => {
      try {
        const resp = await fetch(`/api/projects/${encodeURIComponent(activeProjectId)}/auto-json`);
        if (!resp.ok || cancelled) return;
        const data = (await resp.json()) as { found?: boolean; filename?: string; content?: string; count?: number };
        if (!data.found || !data.content || !data.filename || cancelled) return;
        const parsed = parseGeneralDataJson(data.content, data.filename);
        if (!cancelled) {
          setFaceTrack(parsed);
          setRawFaceJsonText(data.content);
          setFaceJsonSavedPath(`temp_projects/${activeProjectId}/${data.filename}`);
          showToast(
            data.count && data.count > 1
              ? `Auto-loaded "${data.filename}" (randomly picked from ${data.count} JSON files in temp_projects/${activeProjectId}).`
              : `Auto-loaded "${data.filename}" from temp_projects/${activeProjectId}.`,
          );
        }
      } catch {
        // Non-fatal: missing or non-tracking JSON simply leaves auto-load empty.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, faceTrack, showToast]);

  // Keep per-video EnginePY plans isolated when switching projects (never leak 02.mp4's quotes onto 03.mp4).
  useEffect(() => {
    const prevProjectId = lastEnginePyProjectRef.current;
    lastEnginePyProjectRef.current = activeProjectId;
    if (prevProjectId === undefined || prevProjectId === activeProjectId) return;
    if (!activeProjectId) {
      setEnginePyPlan(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const rel = `temp_projects/${activeProjectId}/enginepy_plan.json`;
        const resp = await fetch(`/api/enginepy/plan?relPath=${encodeURIComponent(rel)}`);
        if (cancelled) return;
        if (resp.ok) {
          const data = (await resp.json()) as { ok?: boolean; plan?: EnginePyPlan };
          if (data.ok && data.plan && !cancelled) {
            setEnginePyPlan(data.plan);
            return;
          }
        }
        if (!cancelled) setEnginePyPlan(null);
      } catch {
        if (!cancelled) setEnginePyPlan(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeProjectId]);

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
      if (template.bgMode === 'custom' && bgMedia?.file) {
        form.append('bg', bgMedia.file, bgMedia.name);
      } else if (template.bgMode === 'motion') {
        const bgFrame = await canvasRef.current?.renderBgFrameBlob();
        if (bgFrame) {
          form.append('bg', bgFrame, `motion_${template.motionBgStyle}.png`);
        }
      }
      if (mainMedia?.file) {
        form.append('main', mainMedia.file, mainMedia.name);
      }
      const hasEq = template.showEqualizer && includeAssInRender;
      const hasSub = includeSubtitles && subtitleAssResult.cueCount > 0;
      if (hasEq && hasSub) {
        form.append('assText', computeMergedAssText());
      } else if (hasEq) {
        form.append('assText', getShortsEqAssText(effectiveDuration));
      } else if (hasSub) {
        form.append('assText', subtitleAssResult.fullAss);
      }
      form.append(
        'meta',
        JSON.stringify({
          width: template.width,
          height: template.height,
          fps: template.fps,
          durationSec: renderDuration,
          bgFit: template.bgFit,
          bgBlur: template.bgMode === 'custom' ? template.bgBlur : 0,
          bgDim: template.bgMode === 'custom' ? template.bgDim : 0,
          bgIsVideo: template.bgMode === 'custom' && bgMedia?.type === 'video',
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

  const activeSubtitleStyle = useMemo(
    () => subtitleStyles.find((s) => s.id === activeSubtitleStyleId) ?? subtitleStyles[0],
    [subtitleStyles, activeSubtitleStyleId],
  );

  const effectiveDuration = Math.max(0.5, mainMeta?.duration || duration || 12);

  const subtitleAssResult = useMemo(
    () =>
      buildSubtitleAssFromSrt({
        srtText,
        styleTemplate: activeSubtitleStyle,
        playResX: template.width,
        playResY: template.height,
        layer: Math.max(10, eqConfig.layer + 10),
        rtlCorrectionAllLines,
      }),
    [srtText, activeSubtitleStyle, template.width, template.height, eqConfig.layer, rtlCorrectionAllLines],
  );

  // Standalone channel.ass document (all preset lines relocated rigidly around Group X / Group Y)
  const channelAssText = useMemo(
    () =>
      buildChannelAssDocument({
        preset: activeChannelPreset,
        width: template.width,
        height: template.height,
        durationSec: effectiveDuration,
        showHandle: Boolean(template.showHandle),
        groupX: template.handleX ?? Math.round(template.width / 2),
        groupY: template.handleY,
        topLineText: activeChannelPreset.isBuiltIn ? (template.handleTopLine ?? '@far') : template.handleTopLine,
        mainLineText: template.handleText,
        fontOverride: activeChannelPreset.isBuiltIn ? template.handleFont : undefined,
        mainSizeOverride: activeChannelPreset.isBuiltIn ? template.handleSize : undefined,
        colorOverride: activeChannelPreset.isBuiltIn ? template.handleColor : undefined,
        spacingOverride: activeChannelPreset.isBuiltIn ? template.handleSpacing : undefined,
        preservePresetStyles: !activeChannelPreset.isBuiltIn,
      }),
    [
      activeChannelPreset,
      template.width,
      template.height,
      effectiveDuration,
      template.showHandle,
      template.handleX,
      template.handleY,
      template.handleTopLine,
      template.handleText,
      template.handleFont,
      template.handleSize,
      template.handleColor,
      template.handleSpacing,
    ],
  );

  // Lazy on-demand EQ + Channel + Subtitle merge — never rebuilds multi-MB EQ .ass on slider/playback ticks.
  const computeMergedAssText = useCallback(() => {
    const eqAss = getShortsEqAssText(effectiveDuration);
    return mergeAssDocuments({
      eqAss,
      channelAss: template.showHandle ? channelAssText : undefined,
      subtitleAss: subtitleAssResult.cueCount > 0 ? subtitleAssResult.fullAss : '',
      playResX: template.width,
      playResY: template.height,
    });
  }, [getShortsEqAssText, template.showHandle, channelAssText, subtitleAssResult, template.width, template.height, effectiveDuration]);

  // Built only when the user toggles "Preview: merged.ass" ON.
  const mergedPreviewAssText = useMemo(
    () => (previewMergedAss ? computeMergedAssText() : null),
    [previewMergedAss, computeMergedAssText],
  );

  const progressRatio = effectiveDuration > 0 ? Math.max(0, Math.min(1, currentTime / effectiveDuration)) : 0;
  const layout = computeShortsCardLayout(template);

  const eqAssFilename = useMemo(
    () =>
      `${audioSummary.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'shorts'}_${template.width}x${template.height}_equalizer.ass`,
    [audioSummary.name, template.width, template.height],
  );

  const activeCustomMotionStyle = useMemo(
    () => customMotionStyles.find((s) => s.id === template.motionBgStyle),
    [customMotionStyles, template.motionBgStyle],
  );

  const recordedFaceTrack = useMemo(() => {
    const layout = computeShortsCardLayout(template);
    const maxTrackEnd = faceTrack?.targets?.reduce((acc, t) => Math.max(acc, t.endTime || 0), 0) ?? 0;
    const dur =
      template.mainDurationSec > 0
        ? template.mainDurationSec
        : Math.max(mainMeta?.duration ?? 0, maxTrackEnd, effectiveDuration, renderDuration);
    return buildRecordedFaceTrackPlan({
      track: faceTrack,
      srcW: mainMeta?.width ?? faceTrack?.videoWidth ?? 1920,
      srcH: mainMeta?.height ?? faceTrack?.videoHeight ?? 1080,
      dstW: layout.video.w,
      dstH: layout.video.h,
      durationSec: dur,
      baseZoom: template.videoZoom,
      headroomBias: template.faceHeadroomBias,
      autoScaleMatch: template.autoFaceScaleMatch,
      scaleMode: template.faceScaleMode,
      targetHeightRatio: template.faceTargetHeightRatio,
      minZoom: template.faceMinZoom,
      maxZoom: template.faceMaxZoom,
      sensitivity: template.faceScaleSensitivity,
      transitionMode: template.faceTransitionMode,
    });
  }, [
    faceTrack,
    mainMeta,
    effectiveDuration,
    renderDuration,
    template,
  ]);

  // Real audio must finish extracting/decoding before baking EQ .ass files into ONE-GO Colab.
  // Subtitles (subtitle.ass) are lightweight and MUST always embed when burnSubtitlesSelected & cues exist,
  // even for Drive-linked videos where browser audio isn't decoded yet.
  const hasRealAudio =
    !isDecoding &&
    mainUploadPct === null &&
    audioSummary.sourceMethod !== 'demo' &&
    audioSummary.duration > 0;

  const resolvedEmbeddedSubtitleAss = useMemo(() => {
    if (!burnSubtitlesSelected) return undefined;
    if (subtitleAssResult.cueCount > 0 && subtitleAssResult.fullAss.length <= 512 * 1024) {
      return subtitleAssResult.fullAss;
    }
    if (
      finalizedAssText &&
      finalizedAssText.includes('[Script Info]') &&
      finalizedAssText.includes('[Events]') &&
      finalizedAssText.length <= 512 * 1024
    ) {
      return finalizedAssText;
    }
    return undefined;
  }, [burnSubtitlesSelected, subtitleAssResult, finalizedAssText]);

  const exportMeta = useMemo<ShortsExportMeta>(
    () => ({
      appRoot,
      fontsDir: fontsDir || undefined,
      bgFilename: template.bgMode === 'none' ? undefined : bgMedia?.name,
      bgIsVideo: template.bgMode === 'none' ? false : bgMedia?.type === 'video',
      savedBgPath: template.bgMode === 'none' ? undefined : savedMediaPaths.bg,
      mainFilename: mainMedia?.name,
      mainIsVideo: mainMedia?.type === 'video',
      savedMainPath: savedMediaPaths.main,
      audioFilename: audioSummary.name,
      durationSec:
        template.mainDurationSec > 0
          ? template.mainDurationSec
          : Math.max(mainMeta?.duration ?? 0, effectiveDuration, renderDuration),
      faceJsonFilename: faceTrack?.sourceName,
      faceTargets: faceTrack?.targets ?? [],
      recordedFaceTrack,
      includeAssInRender,
      includeSubtitlesInRender: Boolean(resolvedEmbeddedSubtitleAss) || (includeSubtitles && subtitleAssResult.cueCount > 0 && burnSubtitlesSelected),
      overlayFilename: `${formatSlug}_card_overlay_transparent.png`,
      assFilename: eqAssFilename,
      channelAssFilename: 'channel.ass',
      subtitleAssFilename: 'subtitle.ass',
      mergedAssFilename: 'merged_eq_and_subs.ass',
      outputFilename: `${formatSlug}_final_render.mp4`,
      projectId:
        activeProjectId && !/^proj_/i.test(activeProjectId)
          ? activeProjectId
          : deriveProjectIdFromMainVideo(drivePaths.main || savedMediaPaths.main, mainMedia?.name) ||
            activeProjectId ||
            undefined,
      outputDir: template.outputDir || 'output',
      bgMusicFilename: bgMusic?.name,
      bgMusicSavedPath: bgMusic?.savedPath,
      bgMusicDriveColabPath: bgMusic?.driveColabPath,
      bgMusicDriveFileId: bgMusic?.driveFileId,
      bgMusicDirectUrl: bgMusic?.directUrl,
      bgMusicDirectExt: bgMusic?.directExt,
      bgMusicKeyEnv: bgMusic?.keyEnv,
      bgMusicTitle: bgMusic?.title,
      bgMusicSmartMode: template.bgMusicSmartMode ?? 'python',
      bgMusicDuckLevel: template.bgMusicDuckLevel ?? 0.30,
      bgMusicAutomation: bgMusicDynamicsPlan?.segments ?? [],
      vhsGlitchSfxVolume: template.vhsGlitchSfxVolume ?? 0.55,
      bgLayers: template.bgLayers,
      assBurnMode: burnMode,
      includeColabFramingParams: showColabFraming,
      includeColabAudioParams: showColabAudio,
      rtlCorrectionAllLines,
      useExistingSrt: template.useExistingSrt,
      spellCheckSrtWithGemini: template.spellCheckSrtWithGemini,
      aiBgProvider: template.bgMode === 'none' ? undefined : template.aiBgProvider,
      autoFaceEngine: template.autoFaceEngine,
      speakerRefFrameTimeSec: template.speakerRefFrameTimeSec,
      mainDriveColabPath: drivePaths.main,
      mainDriveFileId: drivePaths.mainId,
      bgDriveColabPath: template.bgMode === 'none' ? undefined : drivePaths.bg,
      bgDriveFileId: template.bgMode === 'none' ? undefined : drivePaths.bgId,
      aiBgDirectUrl: template.bgMode === 'none' ? undefined : selectedAiBgInfo?.url,
      aiBgSelectedProvider: template.bgMode === 'none' ? undefined : selectedAiBgInfo?.provider,
      aiBgSelectedKind: template.bgMode === 'none' ? undefined : selectedAiBgInfo?.kind,
      aiBgSelectedTitle: template.bgMode === 'none' ? undefined : selectedAiBgInfo?.title,
      // Never bake multi-MB EQ .ass or merged .ass into the pasted ONE-GO Colab snippet.
      // Colab generates EQ.ass natively from ONE_GO_MAIN_DRIVE_PATH in seconds, keeping the snippet ~150-350 KB.
      embeddedEqAssText: undefined,
      embeddedChannelAssText: template.showHandle ? channelAssText : undefined,
      channelTopLine: template.handleTopLine ?? '@far',
      channelGroupX: template.handleX ?? Math.round(template.width / 2),
      channelPresetLines: activeChannelPreset.lines,
      channelPresetStyleLines: activeChannelPreset.styleLines,
      channelPresetPlayResX: activeChannelPreset.playResX,
      channelPresetPlayResY: activeChannelPreset.playResY,
      embeddedSubtitleAssText: resolvedEmbeddedSubtitleAss,
      embeddedMergedAssText: undefined,
      embeddedFaceJsonText: rawFaceJsonText ?? undefined,
      embeddedOverlayPngDataUrl:
        activeVideoStyle.rendererKind === 'glass-card' ? (oneGoOverlayDataUrl ?? undefined) : undefined,
      oneGoPreviewOnly,
      oneGoPreviewTimeSec,
      sampleFraming: sampleFraming ?? {
        offsetX: template.videoOffsetX,
        offsetY: template.videoOffsetY,
        zoom: template.videoZoom,
        headroomBias: template.faceHeadroomBias,
      },
      activeSubtitleStyle: activeSubtitleStyle
        ? {
            id: activeSubtitleStyle.id,
            name: activeSubtitleStyle.name,
            styleName: activeSubtitleStyle.styleName,
            styleLines: activeSubtitleStyle.styleLines,
            playResX: activeSubtitleStyle.playResX,
            playResY: activeSubtitleStyle.playResY,
            hasKaraokeTemplate: activeSubtitleStyle.hasKaraokeTemplate,
            requiredFonts: activeSubtitleStyle.requiredFonts,
          }
        : undefined,
      customMotionStyleId: activeCustomMotionStyle?.id,
      customMotionPySnippet: activeCustomMotionStyle?.pySnippet,
      videoStyle: activeVideoStyle,
      enginePyPlan,
      enginePyIncludeBumper,
      transitionMarkers,
      edlPlan,
      transitionsBank,
    }),
    [
      appRoot,
      fontsDir,
      bgMedia,
      mainMedia,
      mainMeta,
      effectiveDuration,
      savedMediaPaths,
      audioSummary.name,
      renderDuration,
      template.mainDurationSec,
      template.bgMode,
      template.useExistingSrt,
      template.spellCheckSrtWithGemini,
      template.aiBgProvider,
      template.autoFaceEngine,
      template.speakerRefFrameTimeSec,
      template.videoOffsetX,
      template.videoOffsetY,
      template.videoZoom,
      template.faceHeadroomBias,
      template.showHandle,
      template.handleTopLine,
      template.handleX,
      template.width,
      channelAssText,
      activeChannelPreset,
      faceTrack,
      recordedFaceTrack,
      includeAssInRender,
      includeSubtitles,
      subtitleAssResult,
      eqAssFilename,
      activeCustomMotionStyle,
      formatSlug,
      activeVideoStyle,
      activeProjectId,
      bgMusic,
      bgMusicDynamicsPlan,
      template.bgMusicSmartMode,
      template.bgMusicDuckLevel,
      template.vhsGlitchSfxVolume,
      burnMode,
      burnSubtitlesSelected,
      showColabFraming,
      showColabAudio,
      rtlCorrectionAllLines,
      activeSubtitleStyle,
      drivePaths,
      selectedAiBgInfo,
      rawFaceJsonText,
      oneGoOverlayDataUrl,
      oneGoPreviewOnly,
      oneGoPreviewTimeSec,
      sampleFraming,
      hasRealAudio,
      resolvedEmbeddedSubtitleAss,
      enginePyPlan,
      enginePyIncludeBumper,
      transitionMarkers,
      edlPlan,
      transitionsBank,
    ],
  );

  // Synced background music preview playback
  useEffect(() => {
    const el = bgAudioRef.current;
    if (!el || !bgMusicPreviewUrl) return;
    el.volume = bgMusicMuted ? 0 : Math.max(0, Math.min(1, template.bgMusicVolume));
    el.loop = Boolean(template.bgMusicLoop);
    if (isPlaying) {
      el.play().catch(() => {
        // Ignore browser autoplay block until user interacts
      });
    } else {
      el.pause();
    }
  }, [isPlaying, bgMusicPreviewUrl, template.bgMusicVolume, template.bgMusicLoop, bgMusicMuted]);

  useEffect(() => {
    const el = bgAudioRef.current;
    if (!el || !bgMusicPreviewUrl) return;
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    const target = dur > 0 && template.bgMusicLoop ? currentTime % dur : currentTime;
    if (Math.abs(el.currentTime - target) > 0.35) {
      try {
        el.currentTime = Math.max(0, target);
      } catch {
        // ignore seek before metadata loaded
      }
    }
  }, [currentTime, bgMusicPreviewUrl, template.bgMusicLoop]);

  // Build ordered timeline clips (Clip 1 synced with primary main/bg inputs)
  const timelineClips = useMemo<TimelineClip[]>(() => {
    const primaryClip: TimelineClip = {
      id: primaryClipId,
      label: primaryClipLabel,
      durationSec: Math.max(0.5, effectiveDuration),
      trimStartSec: primaryClipTrimStart,
      video: mainMedia
        ? {
            name: mainMedia.name,
            url: mainMedia.url,
            type: mainMedia.type,
            fallbackImageUrl: mainMedia.fallbackImageUrl,
            width: mainMeta?.width,
            height: mainMeta?.height,
            duration: mainMeta?.duration,
            savedPath: savedMediaPaths.main,
            drivePath: drivePaths.main,
            driveId: drivePaths.mainId,
          }
        : null,
      bgMode: template.bgMode === 'none' ? 'none' : bgMedia ? 'custom' : 'inherit',
      bg: bgMedia
        ? {
            name: bgMedia.name,
            url: bgMedia.url,
            type: bgMedia.type,
            fallbackImageUrl: bgMedia.fallbackImageUrl,
            width: bgMeta?.width,
            height: bgMeta?.height,
            duration: bgMeta?.duration,
            savedPath: savedMediaPaths.bg,
            drivePath: drivePaths.bg,
            driveId: drivePaths.bgId,
          }
        : null,
      bgMusicOverride: null,
      faceJsonName: faceTrack?.sourceName,
      note: primaryClipNote,
    };
    const byId = new Map<string, TimelineClip>();
    byId.set(primaryClipId, primaryClip);
    for (const c of extraClips) byId.set(c.id, c);
    const ordered: TimelineClip[] = [];
    for (const id of primaryClipOrder) {
      const found = byId.get(id);
      if (found) {
        ordered.push(found);
        byId.delete(id);
      }
    }
    for (const remaining of byId.values()) ordered.push(remaining);
    return ordered.length > 0 ? ordered : [primaryClip];
  }, [
    primaryClipId,
    primaryClipLabel,
    effectiveDuration,
    primaryClipTrimStart,
    primaryClipNote,
    mainMedia,
    mainMeta,
    bgMedia,
    bgMeta,
    template.bgMode,
    savedMediaPaths.main,
    savedMediaPaths.bg,
    drivePaths.main,
    drivePaths.mainId,
    drivePaths.bg,
    drivePaths.bgId,
    faceTrack?.sourceName,
    extraClips,
    primaryClipOrder,
  ]);

  const { ranges: timelineRanges, totalDurationSec: masterSequenceDuration } = useMemo(
    () => computeTimelineRanges(timelineClips),
    [timelineClips],
  );

  const masterSequenceTime = useMemo(() => {
    if (timelineClips.length <= 1) return Math.min(masterSequenceDuration, currentTime);
    if (sequenceOffsetSec !== null) return Math.min(masterSequenceDuration, Math.max(0, sequenceOffsetSec));
    return Math.min(masterSequenceDuration, currentTime);
  }, [timelineClips.length, masterSequenceDuration, sequenceOffsetSec, currentTime]);

  const activeTimelinePos = useMemo(
    () => findActiveClipAtTime(timelineRanges, masterSequenceTime),
    [timelineRanges, masterSequenceTime],
  );

  const activeCanvasMainMedia = useMemo<MediaSourceHandle | null>(() => {
    const clip = activeTimelinePos?.clip;
    if (!clip || clip.id === primaryClipId) return mainMedia;
    if (!clip.video) return null;
    return {
      url: clip.video.url,
      type: clip.video.type,
      name: clip.video.name,
      fallbackImageUrl: clip.video.fallbackImageUrl,
    };
  }, [activeTimelinePos?.clip, primaryClipId, mainMedia]);

  const activeCanvasBgMedia = useMemo<MediaSourceHandle | null>(() => {
    const clip = activeTimelinePos?.clip;
    if (!clip || clip.id === primaryClipId) return bgMedia;
    if (clip.bgMode === 'none') return null;
    if (clip.bgMode === 'custom' && clip.bg) {
      return {
        url: clip.bg.url,
        type: clip.bg.type,
        name: clip.bg.name,
        fallbackImageUrl: clip.bg.fallbackImageUrl,
      };
    }
    return bgMedia;
  }, [activeTimelinePos?.clip, primaryClipId, bgMedia]);

  const activeCanvasLocalTime = activeTimelinePos?.mediaTimeSec ?? currentTime;

  const handleSequenceSeek = useCallback(
    (timeSec: number) => {
      const clamped = Math.max(0, Math.min(masterSequenceDuration, timeSec));
      if (timelineClips.length > 1) {
        setSequenceOffsetSec(clamped);
        const pos = findActiveClipAtTime(timelineRanges, clamped);
        if (pos) {
          onSeek(pos.localTimeSec);
          return;
        }
      } else {
        setSequenceOffsetSec(null);
      }
      onSeek(clamped);
    },
    [masterSequenceDuration, timelineClips.length, timelineRanges, onSeek],
  );

  const handleAddTimelineClip = useCallback(() => {
    const newClip = createTimelineClip(timelineClips.length, {
      durationSec: 8,
      bgMode: 'inherit',
    });
    setExtraClips((prev) => [...prev, newClip]);
    setPrimaryClipOrder((prev) => [...prev, newClip.id]);
    setSelectedTimelineClipId(newClip.id);
    showToast(`Added "${newClip.label}" to the end of the timeline.`);
  }, [timelineClips.length, showToast]);

  const handleDuplicateTimelineClip = useCallback(
    (clipId: string) => {
      const src = timelineClips.find((c) => c.id === clipId);
      if (!src) return;
      const dup = createTimelineClip(timelineClips.length, {
        ...src,
        id: undefined,
        label: `${src.label} Copy`,
      });
      setExtraClips((prev) => [...prev, dup]);
      setPrimaryClipOrder((prev) => [...prev, dup.id]);
      setSelectedTimelineClipId(dup.id);
    },
    [timelineClips],
  );

  const handleRemoveTimelineClip = useCallback(
    (clipId: string) => {
      if (clipId === primaryClipId || timelineClips.length <= 1) return;
      const next = removeTimelineClip(timelineClips, clipId);
      setExtraClips((prev) => prev.filter((c) => c.id !== clipId));
      setPrimaryClipOrder((prev) => prev.filter((id) => id !== clipId));
      if (selectedTimelineClipId === clipId) {
        setSelectedTimelineClipId(next[0]?.id ?? primaryClipId);
      }
      setSequenceOffsetSec(null);
    },
    [primaryClipId, timelineClips, selectedTimelineClipId],
  );

  const handleMoveTimelineClip = useCallback(
    (fromIndex: number, toIndex: number) => {
      const ids = timelineClips.map((c) => c.id);
      const nextIds = reorderTimelineClip(
        timelineClips,
        fromIndex,
        toIndex,
      ).map((c) => c.id);
      if (nextIds.join('|') === ids.join('|')) return;
      setPrimaryClipOrder(nextIds);
    },
    [timelineClips],
  );

  const handleUpdateTimelineClip = useCallback(
    (clipId: string, patch: Partial<TimelineClip>) => {
      if (clipId === primaryClipId) {
        if (patch.label !== undefined) setPrimaryClipLabel(patch.label);
        if (patch.trimStartSec !== undefined) setPrimaryClipTrimStart(Math.max(0, patch.trimStartSec));
        if (patch.note !== undefined) setPrimaryClipNote(patch.note);
        if (patch.durationSec !== undefined && patch.durationSec > 0) {
          onTemplateChange({ mainDurationSec: patch.durationSec });
        }
        if (patch.bgMode === 'none') {
          onTemplateChange({ bgMode: 'none' });
        } else if (patch.bgMode === 'inherit' && template.bgMode === 'none') {
          onTemplateChange({ bgMode: 'motion' });
        }
        return;
      }
      setExtraClips((prev) => prev.map((c) => (c.id === clipId ? { ...c, ...patch } : c)));
    },
    [primaryClipId, onTemplateChange, template.bgMode],
  );

  const handlePickTimelineClipVideo = useCallback(
    (clipId: string, file: File) => {
      if (clipId === primaryClipId) {
        handleSelectMedia('main', file);
        return;
      }
      const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi)$/i.test(file.name);
      const url = URL.createObjectURL(file);
      const updateDur = (dur?: number, w?: number, h?: number) => {
        setExtraClips((prev) =>
          prev.map((c) =>
            c.id === clipId
              ? {
                  ...c,
                  durationSec: dur && dur > 0.5 ? Number(dur.toFixed(1)) : c.durationSec,
                  video: { name: file.name, url, type: isVideo ? 'video' : 'image', duration: dur, width: w, height: h },
                }
              : c,
          ),
        );
      };
      updateDur();
      if (isVideo) {
        const probe = document.createElement('video');
        probe.preload = 'metadata';
        probe.src = url;
        probe.onloadedmetadata = () => {
          updateDur(probe.duration, probe.videoWidth, probe.videoHeight);
        };
      }
    },
    [primaryClipId, handleSelectMedia],
  );

  const handlePickTimelineClipBg = useCallback(
    (clipId: string, file: File) => {
      if (clipId === primaryClipId) {
        handleSelectMedia('bg', file);
        return;
      }
      const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi)$/i.test(file.name);
      const url = URL.createObjectURL(file);
      setExtraClips((prev) =>
        prev.map((c) =>
          c.id === clipId
            ? {
                ...c,
                bgMode: 'custom',
                bg: { name: file.name, url, type: isVideo ? 'video' : 'image' },
              }
            : c,
        ),
      );
    },
    [primaryClipId, handleSelectMedia],
  );

  const handlePickTimelineClipMusic = useCallback(
    (clipId: string, file: File) => {
      if (clipId === primaryClipId) {
        void handleUploadBgMusic(file);
        return;
      }
      const url = URL.createObjectURL(file);
      setExtraClips((prev) =>
        prev.map((c) =>
          c.id === clipId
            ? { ...c, bgMusicOverride: { name: file.name, url, file } }
            : c,
        ),
      );
    },
    [primaryClipId],
  );

  const handlePickTimelineClipFaceJson = useCallback(
    (clipId: string, file: File) => {
      if (clipId === primaryClipId) {
        void handleUploadFaceJson(file);
        return;
      }
      file.text().then((txt) => {
        setExtraClips((prev) =>
          prev.map((c) =>
            c.id === clipId ? { ...c, faceJsonName: file.name, faceJsonText: txt } : c,
          ),
        );
      }).catch(() => {});
    },
    [primaryClipId],
  );

  // Lazy script generation: only build the currently visible tab when Render Code Zone is open.
  const activeScriptText = useMemo(() => {
    if (!zoneOpen) return '';
    switch (scriptTab) {
      case 'windows-python':
        return generateWindowsRenderEngine(eqConfig, template, exportMeta);
      case 'launcher-bat':
        return generateWindowsLauncherBat(DEFAULT_WINDOWS_PY_FILENAME, appRoot);
      case 'colab-python':
        return generateColabRenderEngine(eqConfig, template, exportMeta);
      case 'colab-one-go':
        return generateColabOneGoEngine(eqConfig, template, exportMeta);
      case 'face-track':
        if (!recordedFaceTrack) {
          return `# ASS EQ Studio — Face-Track Engine (face_track_engine.py)\n# Load a general_data.json file inside Face tab (or click Create Face Track JSON)\n# to record per-scene face coordinates, adaptive scale-matched zoom, and exact crop rectangles.\n`;
        }
        return generateFaceTrackEngineSnippet(recordedFaceTrack, {
          inputVideo: mainMedia?.name || 'main_video.mp4',
          outputVideo: `${formatSlug}_face_tracked.mp4`,
          fps: template.fps,
          preset: template.mainPreset,
          crf: template.mainCrf,
        });
      case 'ffmpeg':
        return generateShortsFfmpegCommand(eqConfig, template, exportMeta, shellMode);
      default:
        return generateShortsAiPrompt(eqConfig, template, exportMeta);
    }
  }, [
    zoneOpen,
    scriptTab,
    eqConfig,
    template,
    exportMeta,
    appRoot,
    recordedFaceTrack,
    mainMedia?.name,
    formatSlug,
    shellMode,
  ]);

  const activeScriptSizeLabel = useMemo(() => {
    if (!activeScriptText) return '';
    const bytes = activeScriptText.length;
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }, [activeScriptText]);

  const saveFileToTemp = useCallback(
    async (
      filename: string,
      content: string,
      encoding: 'utf8' | 'base64' = 'utf8',
      projectId?: string | null,
    ) => {
      const resp = await fetch('/api/save-temp-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, content, encoding, projectId }),
      });
      if (!resp.ok) return null;
      const payload = (await resp.json()) as { savedPath?: string };
      return payload.savedPath || null;
    },
    [],
  );

  const handleUploadAssStyleFile = async (file: File) => {
    setSrtError(null);
    try {
      const text = await file.text();
      const parsed = parseAssStyleTemplate(text, file.name);
      // Persist permanently into the app's root style bank (./styles/<id>.ass + saved_styles.json)
      const resp = await fetch('/api/subtitle-styles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ style: parsed }),
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        error?: string;
        style?: SubtitleStyleTemplate;
        styles?: SubtitleStyleTemplate[];
        savedAssPath?: string | null;
      };
      if (!resp.ok) {
        throw new Error(payload.error || 'Could not save subtitle style permanently to styles/.');
      }
      const savedStyle = payload.style ?? parsed;
      if (Array.isArray(payload.styles)) {
        setCustomSubtitleStyles(payload.styles);
      } else {
        setCustomSubtitleStyles((prev) => {
          const lowerName = savedStyle.name.trim().toLowerCase();
          const lowerStyleName = savedStyle.styleName.trim().toLowerCase();
          return [
            ...prev.filter(
              (s) =>
                s.id !== savedStyle.id &&
                !(s.name.trim().toLowerCase() === lowerName && s.styleName.trim().toLowerCase() === lowerStyleName),
            ),
            savedStyle,
          ];
        });
      }
      setActiveSubtitleStyleId(savedStyle.id);
      setIncludeSubtitles(true);
      setFinalizedSubInfo(null);
      setFinalizedAssText(null);
      showToast(
        savedStyle.hasKaraokeTemplate
          ? `Saved karaoke template "${savedStyle.name}" permanently in styles/ (${savedStyle.templateSummary})`
          : `Saved subtitle style "${savedStyle.name}" permanently in styles/`,
      );
    } catch (err) {
      setSrtError(err instanceof Error ? err.message : 'Could not read .ass style file.');
    }
  };

  const handleUploadSrtFile = async (file: File) => {
    setSrtError(null);
    try {
      const text = await file.text();
      setSrtText(text);
      setIncludeSubtitles(true);
      setFinalizedSubInfo(null);
      setFinalizedAssText(null);
      showToast(`Loaded SRT "${file.name}" — click "Finalize & save subtitle" to save it to temp_audio/.`);
    } catch {
      setSrtError('Could not read .srt file.');
    }
  };

  const handleUploadFontFiles = async (files: FileList | File[]) => {
    setFontError(null);
    setFontStatus(null);
    setIsBusyFont(true);
    try {
      const list = Array.from(files);
      const added: string[] = [];
      for (const file of list) {
        const form = new FormData();
        form.append('font', file, file.name);
        const resp = await fetch('/api/fonts/upload', { method: 'POST', body: form });
        const payload = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(payload.error || `Could not upload ${file.name}.`);
        }
        applyFontsPayload(payload);
        if (payload.font?.family) added.push(payload.font.family);
      }
      setFontStatus(`Saved ${added.length} font(s) to fonts/: ${added.join(', ')}`);
      // Re-evaluate missing font alert if already finalized
      if (finalizedSubInfo?.requiredFonts) {
        const latest = await fetch('/api/fonts').then((r) => (r.ok ? r.json() : null)).catch(() => null);
        if (latest) {
          applyFontsPayload(latest);
          const nextMissing = computeMissingFonts(
            finalizedSubInfo.requiredFonts,
            latest.customFonts ?? [],
            latest.systemFonts ?? [],
          );
          setFinalizedSubInfo((prev) => (prev ? { ...prev, missingFonts: nextMissing } : null));
        }
      }
    } catch (err) {
      setFontError(err instanceof Error ? err.message : 'Font upload failed.');
    } finally {
      setIsBusyFont(false);
    }
  };

  const handleFetchFontFromUrl = async (url: string) => {
    setFontError(null);
    setFontStatus(null);
    setIsBusyFont(true);
    try {
      const resp = await fetch('/api/fonts/from-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(payload.error || 'Could not download font from URL.');
      }
      applyFontsPayload(payload);
      setFontStatus(`Saved "${payload.font?.family || payload.font?.filename}" to fonts/.`);
      if (finalizedSubInfo?.requiredFonts) {
        const nextMissing = computeMissingFonts(
          finalizedSubInfo.requiredFonts,
          payload.customFonts ?? [],
          payload.systemFonts ?? [],
        );
        setFinalizedSubInfo((prev) => (prev ? { ...prev, missingFonts: nextMissing } : null));
      }
    } catch (err) {
      setFontError(err instanceof Error ? err.message : 'Font download failed.');
    } finally {
      setIsBusyFont(false);
    }
  };

  const handlePickFontFromDrive = async () => {
    setFontError(null);
    setFontStatus(null);
    try {
      let token = getCachedDriveToken();
      if (!token) {
        const auth = await signInToGoogleDrive();
        token = auth.accessToken;
      }
      setDriveFontModal({ token, files: [], loading: true, error: null });
      const files = await listDriveFontFiles(token);
      setDriveFontModal({ token, files, loading: false, error: null });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not open Google Drive.';
      setFontError(msg);
      setDriveFontModal(null);
    }
  };

  const handleImportDriveFont = async (item: DriveMediaFile) => {
    if (!driveFontModal) return;
    setIsBusyFont(true);
    setFontError(null);
    try {
      const file = await downloadDriveFileAsBlobFile(driveFontModal.token, item);
      setDriveFontModal(null);
      await handleUploadFontFiles([file]);
    } catch (err) {
      setFontError(err instanceof Error ? err.message : 'Failed to download font from Drive.');
      setIsBusyFont(false);
    }
  };

  const handleDeleteFont = async (filename: string) => {
    setFontError(null);
    setFontStatus(null);
    setIsBusyFont(true);
    try {
      const resp = await fetch(`/api/fonts/${encodeURIComponent(filename)}`, { method: 'DELETE' });
      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(payload.error || 'Could not delete font.');
      applyFontsPayload(payload);
      setFontStatus(`Removed ${filename} from fonts/.`);
      if (finalizedSubInfo?.requiredFonts) {
        const nextMissing = computeMissingFonts(
          finalizedSubInfo.requiredFonts,
          payload.customFonts ?? [],
          payload.systemFonts ?? [],
        );
        setFinalizedSubInfo((prev) => (prev ? { ...prev, missingFonts: nextMissing } : null));
      }
    } catch (err) {
      setFontError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setIsBusyFont(false);
    }
  };

  const handleGenerateGeminiSrt = async ({
    file,
    language,
    maxWordsPerLine = 4,
  }: {
    file?: File;
    language: string;
    maxWordsPerLine?: number;
  }) => {
    setGeminiSrtError(null);
    setGeminiSrtStatus(null);
    setSrtError(null);

    const targetFile = file ?? mainMedia?.file;
    const savedMainPath = !file ? savedMediaPaths.main : undefined;
    if (!targetFile && !savedMainPath) {
      setGeminiSrtError('Load a main video/audio first or pick a file to transcribe.');
      return;
    }

    const safeMaxWords = Math.max(1, Math.min(12, Math.round(Number(maxWordsPerLine) || 4)));
    setIsGeneratingGeminiSrt(true);
    try {
      let resp: Response;
      if (savedMainPath && !file) {
        resp = await fetch('/api/generate-srt-gemini', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            savedPath: savedMainPath,
            projectId: activeProjectId ?? undefined,
            filename: mainMedia?.name ?? undefined,
            language,
            maxWordsPerLine: safeMaxWords,
          }),
        });
      } else {
        const form = new FormData();
        form.append('media', targetFile!, targetFile!.name);
        form.append('language', language);
        form.append('maxWordsPerLine', String(safeMaxWords));
        resp = await fetch('/api/generate-srt-gemini', {
          method: 'POST',
          body: form,
        });
      }

      const payload = (await resp.json().catch(() => ({}))) as {
        error?: string;
        cueCount?: number;
        srtText?: string;
        savedSrtPath?: string | null;
        savedJsonPath?: string | null;
        durationSec?: number | null;
        maxWordsPerLine?: number;
      };
      if (!resp.ok) {
        throw new Error(payload.error || `Gemini transcription failed (HTTP ${resp.status}).`);
      }

      const cueCount = payload.cueCount ?? 0;
      if (cueCount === 0 || !payload.srtText) {
        setGeminiSrtStatus('No spoken dialogue was detected in this media.');
        showToast('Gemini finished — no speech detected in this clip.');
        return;
      }

      setSrtText(payload.srtText);
      setIncludeSubtitles(true);
      setFinalizedSubInfo(null);
      setFinalizedAssText(null);
      const savedNote = payload.savedSrtPath ? ` · saved to ${payload.savedSrtPath}` : '';
      const durNote = payload.durationSec ? ` (${payload.durationSec.toFixed(1)}s)` : '';
      const wordsNote = ` · max ${payload.maxWordsPerLine ?? safeMaxWords} words/line`;
      setGeminiSrtStatus(`Generated ${cueCount} cue${cueCount === 1 ? '' : 's'}${durNote}${wordsNote}${savedNote}.`);
      showToast(`Gemini generated ${cueCount} SRT cue(s) (max ${payload.maxWordsPerLine ?? safeMaxWords} words/line).`);
      if (template.bgMusicAiEnabled !== false) {
        void handleAnalyzeSrtForBgMusic(payload.srtText, 'gemini-srt');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini SRT generation failed.';
      setGeminiSrtError(msg);
    } finally {
      setIsGeneratingGeminiSrt(false);
    }
  };

  const handleSnapSpeakerFrame = () => {
    const snappedTime = Number(Math.max(0, currentTime).toFixed(2));
    const thumb = canvasRef.current?.captureMainFrameDataUrl() ?? null;
    setSpeakerRefThumbUrl(thumb);
    onTemplateChange({
      speakerRefFrameTimeSec: snappedTime,
      videoFrameMode: 'auto-face',
    });
    showToast(
      thumb
        ? `Snapped speaker reference frame at ${snappedTime.toFixed(2)}s.`
        : `Saved speaker reference timestamp at ${snappedTime.toFixed(2)}s (load main video to preview thumbnail).`,
    );
  };

  const handleClearSpeakerFrame = () => {
    setSpeakerRefThumbUrl(null);
    onTemplateChange({ speakerRefFrameTimeSec: null });
    showToast('Cleared speaker reference frame.');
  };

  const handleApplyAiBackground = async (candidate: {
    downloadUrl: string;
    title: string;
    ext: string;
    kind: 'video' | 'image';
    provider: string;
    recommendedBlur?: number;
    recommendedDim?: number;
  }) => {
    const resp = await fetch('/api/ai/download-background', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: candidate.downloadUrl,
        title: candidate.title,
        ext: candidate.ext,
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      error?: string;
      filename?: string;
      savedPath?: string;
      mime?: string;
      kind?: 'video' | 'image';
      streamUrl?: string;
    };
    if (!resp.ok || !data.streamUrl || !data.filename) {
      throw new Error(data.error || `Could not download ${candidate.provider} background.`);
    }
    const handle: MediaSourceHandle = {
      type: data.kind === 'video' ? 'video' : 'image',
      url: data.streamUrl,
      name: data.filename,
    };
    setBgMeta(null);
    setBgMedia(handle);
    setSavedMediaPaths((prev) => ({ ...prev, bg: data.savedPath }));
    setSelectedAiBgInfo({
      url: candidate.downloadUrl,
      provider: candidate.provider,
      kind: data.kind === 'video' ? 'video' : 'image',
      title: candidate.title,
    });
    const patch: Partial<ShortsTemplateConfig> = { bgMode: 'custom' };
    if (typeof candidate.recommendedBlur === 'number') patch.bgBlur = candidate.recommendedBlur;
    if (typeof candidate.recommendedDim === 'number') patch.bgDim = candidate.recommendedDim;
    onTemplateChange(patch);
    setSlotNotice((prev) => ({ ...prev, bg: `AI ${candidate.provider}: ${data.savedPath || data.filename}` }));
    showToast(`Applied ${candidate.provider} ${data.kind} background (${data.filename}).`);
  };

  // Apply background selected from the top-level "Footage & BG" popup modal
  const lastExternalBgIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!externalBgSelection || externalBgSelection.id === lastExternalBgIdRef.current) return;
    lastExternalBgIdRef.current = externalBgSelection.id;
    const handle: MediaSourceHandle = {
      type: externalBgSelection.kind,
      url: externalBgSelection.streamUrl,
      name: externalBgSelection.name,
      streamPath: externalBgSelection.savedPath,
    };
    setBgMeta(null);
    setBgMedia(handle);
    setSavedMediaPaths((prev) => ({ ...prev, bg: externalBgSelection.savedPath }));
    onTemplateChange({ bgMode: 'custom' });
    setSlotNotice((prev) => ({
      ...prev,
      bg: externalBgSelection.sourceLabel || `Cached: ${externalBgSelection.savedPath}`,
    }));
    showToast(`Applied background "${externalBgSelection.name}".`);
    onConsumeExternalBg?.();
  }, [externalBgSelection, onConsumeExternalBg, onTemplateChange, showToast]);

  const lastExternalBgMusicIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!externalBgMusicSelection || externalBgMusicSelection.id === lastExternalBgMusicIdRef.current) return;
    lastExternalBgMusicIdRef.current = externalBgMusicSelection.id;
    setBgMusic({
      name: externalBgMusicSelection.name,
      savedPath: externalBgMusicSelection.savedPath,
      driveColabPath: externalBgMusicSelection.driveColabPath,
      driveFileId: externalBgMusicSelection.driveFileId,
      directUrl: externalBgMusicSelection.directUrl,
      directExt: externalBgMusicSelection.directExt,
      title: externalBgMusicSelection.title,
    });
    setBgMusicDriveStatus(
      externalBgMusicSelection.sourceLabel ||
        (externalBgMusicSelection.directUrl ? 'Direct URL linked for Colab ONE-GO auto-download.' : null),
    );
    setBgMusicDriveError(null);
    showToast(`Attached background music "${externalBgMusicSelection.name}".`);
    onConsumeExternalBgMusic?.();
  }, [externalBgMusicSelection, onConsumeExternalBgMusic, showToast]);

  const handleUseCurrentFramingAsSample = () => {
    const anchor = {
      offsetX: template.videoOffsetX,
      offsetY: template.videoOffsetY,
      zoom: template.videoZoom,
      headroomBias: template.faceHeadroomBias,
    };
    setSampleFraming(anchor);
    setFaceJsonStatus(
      `Saved sample framing anchor (X=${anchor.offsetX}%, Y=${anchor.offsetY}%, ${anchor.zoom.toFixed(2)}x, head=${anchor.headroomBias.toFixed(2)}).`,
    );
    showToast('Saved current XY/Zoom framing as face-track sample.');
  };

  const handleClearFaceTrack = () => {
    setFaceTrack(null);
    setRawFaceJsonText(null);
    setFaceJsonSavedPath(null);
    setFaceJsonStatus(null);
    setFaceJsonError(null);
    showToast('Cleared loaded face-track JSON.');
  };

  const handleCreateFaceTrackJson = async () => {
    if (!mainMedia?.file && !savedMediaPaths.main) {
      setFaceJsonError('Load a main video first before creating face-track JSON.');
      return;
    }
    if (template.autoFaceEngine === 'json_only') {
      setFaceJsonError('Engine is set to "Existing JSON only". Switch engine to Gemini Vision or Python OpenCV, or click Load Existing JSON.');
      setFaceJsonStatus(null);
      return;
    }
    if (facePollTimerRef.current !== null) {
      window.clearTimeout(facePollTimerRef.current);
      facePollTimerRef.current = null;
    }
    setIsCreatingFaceJson(true);
    setFaceJsonError(null);
    setFaceJobPercent(3);
    setFaceJobLogs([`[${new Date().toISOString().slice(11, 19)}] Starting face-track job (${template.autoFaceEngine})…`]);
    setFaceJsonStatus('Starting face-track scan…');

    try {
      const anchor = sampleFraming ?? {
        offsetX: template.videoOffsetX,
        offsetY: template.videoOffsetY,
        zoom: template.videoZoom,
        headroomBias: template.faceHeadroomBias,
      };
      const baseFields = {
        engine: template.autoFaceEngine,
        savedPath: savedMediaPaths.main || '',
        filename: mainMedia?.name || '',
        projectId: activeProjectId || '',
        sceneThreshold: template.autoFaceSceneThreshold ?? 0.3,
        targetFaceHeight: template.autoFaceTargetHeight ?? 0.32,
        minZoom: template.faceMinZoom ?? 1.0,
        maxZoom: template.faceMaxZoom ?? 5.0,
        sampleOffsetX: anchor.offsetX,
        sampleOffsetY: anchor.offsetY,
        sampleZoom: anchor.zoom,
        sampleHeadroomBias: anchor.headroomBias,
        speakerRefTimeSec:
          template.speakerRefFrameTimeSec !== null && template.speakerRefFrameTimeSec !== undefined
            ? template.speakerRefFrameTimeSec
            : undefined,
        speakerRefDataUrl:
          speakerRefThumbUrl && speakerRefThumbUrl.startsWith('data:image/')
            ? speakerRefThumbUrl
            : undefined,
      };

      // Try tiny JSON request first using server copy (savedPath or filename lookup)
      let startResp = await fetch('/api/face-track/create-json?async=1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(baseFields),
      });

      // Only upload the raw video file if the server copy does not exist yet
      if (startResp.status === 400 && mainMedia?.file) {
        const probeData = (await startResp.json().catch(() => ({}))) as { error?: string };
        const missingOnServer = /not found on the server/i.test(probeData.error || '');
        if (!missingOnServer) {
          throw new Error(probeData.error || 'Could not start face-track JSON job.');
        }
        setFaceJobLogs((prev) => [
          ...prev,
          `[${new Date().toISOString().slice(11, 19)}] Server copy not found; uploading "${mainMedia.file!.name}"…`,
        ]);
        setFaceJsonStatus('Uploading video for face tracking…');
        const form = new FormData();
        form.append('media', mainMedia.file, mainMedia.file.name);
        form.append('engine', baseFields.engine);
        if (baseFields.projectId) form.append('projectId', baseFields.projectId);
        form.append('filename', baseFields.filename);
        form.append('sceneThreshold', String(baseFields.sceneThreshold));
        form.append('targetFaceHeight', String(baseFields.targetFaceHeight));
        form.append('minZoom', String(baseFields.minZoom));
        form.append('maxZoom', String(baseFields.maxZoom));
        form.append('sampleOffsetX', String(baseFields.sampleOffsetX));
        form.append('sampleOffsetY', String(baseFields.sampleOffsetY));
        form.append('sampleZoom', String(baseFields.sampleZoom));
        form.append('sampleHeadroomBias', String(baseFields.sampleHeadroomBias));
        if (baseFields.speakerRefTimeSec !== undefined) {
          form.append('speakerRefTimeSec', String(baseFields.speakerRefTimeSec));
        }
        if (baseFields.speakerRefDataUrl) {
          form.append('speakerRefDataUrl', baseFields.speakerRefDataUrl);
        }
        startResp = await fetch('/api/face-track/create-json?async=1', {
          method: 'POST',
          body: form,
        });
      }

      const startData = (await startResp.json().catch(() => ({}))) as {
        jobId?: string;
        status?: string;
        stage?: string;
        percent?: number;
        logs?: string[];
        error?: string;
        ok?: boolean;
        filename?: string;
        savedPath?: string;
        sceneCount?: number;
        usedSpeakerRef?: boolean;
        jsonText?: string;
      };

      if (!startResp.ok) {
        throw new Error(startData.error || `Face-track request failed (HTTP ${startResp.status}).`);
      }

      const applyCompletedResult = (result: {
        filename?: string;
        savedPath?: string;
        sceneCount?: number;
        usedSpeakerRef?: boolean;
        jsonText?: string;
      }) => {
        if (!result.jsonText || !result.filename) {
          throw new Error('Face-track finished without JSON output.');
        }
        const parsed = parseGeneralDataJson(result.jsonText, result.filename);
        setFaceTrack(parsed);
        setRawFaceJsonText(result.jsonText);
        setFaceJsonSavedPath(result.savedPath || null);
        setFaceJobPercent(100);
        setFaceJsonStatus(
          `Created ${result.filename} (${result.sceneCount ?? parsed.targets.length} scenes${result.usedSpeakerRef ? ' · speaker ref matched' : ''}).`,
        );
        onTemplateChange({ videoFrameMode: 'auto-face' });
        showToast(`Created ${result.filename} with ${result.sceneCount ?? parsed.targets.length} scene(s).`);
        setIsCreatingFaceJson(false);
      };

      // Handle synchronous response if server ever returns result directly
      if (startData.jsonText && startData.filename) {
        applyCompletedResult(startData);
        return;
      }

      if (!startData.jobId) {
        throw new Error(startData.error || 'Server did not return a face-track job ID.');
      }

      if (typeof startData.percent === 'number') setFaceJobPercent(startData.percent);
      if (Array.isArray(startData.logs) && startData.logs.length > 0) setFaceJobLogs(startData.logs);
      if (startData.stage) setFaceJsonStatus(startData.stage);

      const jobId = startData.jobId;
      let transientErrors = 0;

      const pollOnce = async () => {
        try {
          const pollResp = await fetch(`/api/face-track/jobs/${encodeURIComponent(jobId)}`);
          if (!pollResp.ok) {
            const errPayload = (await pollResp.json().catch(() => ({}))) as { error?: string };
            throw new Error(errPayload.error || `Job status check failed (HTTP ${pollResp.status}).`);
          }
          transientErrors = 0;
          const job = (await pollResp.json()) as {
            status?: 'running' | 'done' | 'error';
            stage?: string;
            percent?: number;
            logs?: string[];
            error?: string;
            result?: {
              filename?: string;
              savedPath?: string;
              sceneCount?: number;
              usedSpeakerRef?: boolean;
              jsonText?: string;
            };
          };
          if (typeof job.percent === 'number') setFaceJobPercent(job.percent);
          if (Array.isArray(job.logs)) setFaceJobLogs(job.logs);
          if (job.stage) setFaceJsonStatus(job.stage);

          if (job.status === 'done' && job.result) {
            facePollTimerRef.current = null;
            applyCompletedResult(job.result);
            return;
          }
          if (job.status === 'error') {
            facePollTimerRef.current = null;
            setFaceJsonError(job.error || 'Face-track JSON generation failed.');
            setFaceJsonStatus(null);
            setIsCreatingFaceJson(false);
            return;
          }
          facePollTimerRef.current = window.setTimeout(() => void pollOnce(), 1200);
        } catch (pollErr) {
          transientErrors += 1;
          if (transientErrors >= 4) {
            facePollTimerRef.current = null;
            const msg = pollErr instanceof Error ? pollErr.message : 'Lost connection while polling face-track job.';
            setFaceJsonError(msg);
            setFaceJsonStatus(null);
            setIsCreatingFaceJson(false);
            return;
          }
          facePollTimerRef.current = window.setTimeout(() => void pollOnce(), 1600);
        }
      };

      facePollTimerRef.current = window.setTimeout(() => void pollOnce(), 900);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Face-track JSON generation failed.';
      setFaceJsonError(msg);
      setFaceJsonStatus(null);
      setIsCreatingFaceJson(false);
    }
  };

  const handleFinalizeSubtitle = async () => {
    setSrtError(null);
    if (subtitleAssResult.cueCount === 0) {
      setSrtError('Add valid SRT cues before finalizing.');
      return;
    }
    setIsFinalizingSubtitle(true);
    try {
      // Refresh fonts list from server so missing-font check sees latest fonts/ + system fonts
      let curCustom = customFonts;
      let curSys = systemFonts;
      try {
        const fResp = await fetch('/api/fonts');
        if (fResp.ok) {
          const fData = await fResp.json();
          applyFontsPayload(fData);
          if (Array.isArray(fData.customFonts)) curCustom = fData.customFonts;
          if (Array.isArray(fData.systemFonts)) curSys = fData.systemFonts;
        }
      } catch {
        // use cached font lists if offline
      }

      const subSaved = await saveFileToTemp('subtitle.ass', subtitleAssResult.fullAss, 'utf8', activeProjectId);
      if (!subSaved) {
        throw new Error('Could not save subtitle.ass to the temp project folder.');
      }
      let mergedSaved: string | undefined;
      if (template.showEqualizer && includeAssInRender) {
        const res = await saveFileToTemp('merged_eq_and_subs.ass', computeMergedAssText(), 'utf8', activeProjectId);
        if (res) mergedSaved = res;
      }

      const missingFonts = computeMissingFonts(subtitleAssResult.requiredFonts, curCustom, curSys);
      setIncludeSubtitles(true);
      setFinalizedAssText(subtitleAssResult.fullAss);
      setFinalizedSubInfo({
        savedPath: subSaved,
        mergedPath: mergedSaved,
        cueCount: subtitleAssResult.cueCount,
        styleName: activeSubtitleStyle.styleName,
        timestamp: new Date().toLocaleTimeString(),
        usedKaraokeEngine: subtitleAssResult.usedKaraokeEngine,
        appliedFxCount: subtitleAssResult.appliedFxCount,
        rtlCorrectedCount: subtitleAssResult.rtlCorrectedCount,
        rescaledFrom: subtitleAssResult.rescaledFrom,
        requiredFonts: subtitleAssResult.requiredFonts,
        missingFonts,
      });
      showToast(
        missingFonts.length > 0
          ? `Finalized ${subtitleAssResult.cueCount} cues (missing font: ${missingFonts.join(', ')})`
          : mergedSaved
            ? `Finalized ${subtitleAssResult.cueCount} cues → saved subtitle.ass & merged_eq_and_subs.ass`
            : `Finalized ${subtitleAssResult.cueCount} cues → saved ${subSaved}`,
      );
    } catch (err) {
      setSrtError(err instanceof Error ? err.message : 'Could not finalize subtitle file.');
    } finally {
      setIsFinalizingSubtitle(false);
    }
  };

  /** Explicit EQ .ass generation: writes clean eq.ass + standalone channel.ass into the temp project folder. */
  const handleGenerateEqAss = async () => {
    setIsGeneratingEqAss(true);
    setEqAssStatus(null);
    try {
      const saved = await saveFileToTemp(eqAssFilename, getShortsEqAssText(effectiveDuration), 'utf8', activeProjectId);
      if (!saved) {
        throw new Error('Could not save the EQ .ass file.');
      }
      if (template.showHandle) {
        await saveFileToTemp('channel.ass', channelAssText, 'utf8', activeProjectId);
      }
      setEqAssSavedPath(saved);
      setEqAssStatus(
        template.showHandle
          ? 'EQ .ass (pure equalizer) and standalone channel.ass saved into the temp project folder.'
          : 'Pure EQ .ass generated and saved into the temp project folder.',
      );
      showToast(`EQ .ass saved: ${saved}`);
    } catch (err) {
      setEqAssStatus(err instanceof Error ? err.message : 'EQ .ass generation failed.');
    } finally {
      setIsGeneratingEqAss(false);
    }
  };

  /** Explicit subtitle.ass generation: saves subtitle.ass into the active temp project folder. */
  const handleGenerateSubtitleAss = async () => {
    setSrtError(null);
    setSubtitleAssStatus(null);
    if (subtitleAssResult.cueCount === 0) {
      setSrtError('Add valid SRT cues before generating subtitle.ass.');
      return;
    }
    setIsGeneratingSubtitleAss(true);
    try {
      const saved = await saveFileToTemp('subtitle.ass', subtitleAssResult.fullAss, 'utf8', activeProjectId);
      if (!saved) {
        throw new Error('Could not save subtitle.ass into the temp project folder.');
      }
      setIncludeSubtitles(true);
      setFinalizedAssText(subtitleAssResult.fullAss);
      setSubtitleAssSavedPath(saved);
      const rtlNote =
        rtlCorrectionAllLines && subtitleAssResult.rtlCorrectedCount > 0
          ? ` · RTL corrected ${subtitleAssResult.rtlCorrectedCount}`
          : '';
      setSubtitleAssStatus(`subtitle.ass generated (${subtitleAssResult.cueCount} cues · ${activeSubtitleStyle.styleName}${rtlNote}) and saved into the temp project folder.`);
      showToast(`subtitle.ass saved: ${saved}`);
    } catch (err) {
      setSubtitleAssStatus(err instanceof Error ? err.message : 'subtitle.ass generation failed.');
    } finally {
      setIsGeneratingSubtitleAss(false);
    }
  };

  /** Explicit merged.ass generation: merges EQ + subtitles and saves into the active temp project folder. */
  const handleGenerateMergedAss = async () => {
    setMergedAssStatus(null);
    setIsGeneratingMergedAss(true);
    try {
      const saved = await saveFileToTemp('merged_eq_and_subs.ass', computeMergedAssText(), 'utf8', activeProjectId);
      if (!saved) {
        throw new Error('Could not save merged_eq_and_subs.ass into the temp project folder.');
      }
      setMergedAssSavedPath(saved);
      setMergedAssStatus('merged_eq_and_subs.ass generated (EQ + channel.ass + subtitles combined) and saved into the temp project folder.');
      showToast(`merged_eq_and_subs.ass saved: ${saved}`);
    } catch (err) {
      setMergedAssStatus(err instanceof Error ? err.message : 'merged_eq_and_subs.ass generation failed.');
    } finally {
      setIsGeneratingMergedAss(false);
    }
  };

  const handleResetSection = (sectionId: SidebarSectionId) => {
    const patch = buildSectionResetPatch(
      sectionId,
      stylePresets,
      template.videoStyleId,
      template.width,
      template.height,
    );
    onTemplateChange(patch);
    showToast('Section reset to Default preset.');
  };

  const handleSaveStyleDefault = (styleId: string) => {
    setStylePresets((prev) => upsertDefaultPreset(prev, styleId, template));
    showToast('Saved current values as this style’s Default preset.');
  };

  const handleResetStyleDefault = (styleId: string) => {
    setStylePresets((prev) => resetDefaultPreset(prev, styleId));
    showToast('Reverted style Default preset to factory values.');
  };

  const handleApplyStylePreset = (values: ShortsTemplateConfig, label: string) => {
    onTemplateChange({ ...values });
    showToast(`Applied preset: ${label}`);
  };

  const handleAddStylePreset = (styleId: string, name: string) => {
    setStylePresets((prev) => addCustomPreset(prev, styleId, name, template).store);
    showToast(`Saved preset "${name}".`);
  };

  const handleUpdateStylePreset = (styleId: string, presetId: string) => {
    setStylePresets((prev) => updateCustomPreset(prev, styleId, presetId, template));
    showToast('Updated preset with current values.');
  };

  const handleDeleteStylePreset = (styleId: string, presetId: string) => {
    setStylePresets((prev) => deleteCustomPreset(prev, styleId, presetId));
    showToast('Deleted preset.');
  };

  const handleExportStylePresets = () => {
    downloadTextFile(exportStylePresetsJson(stylePresets), 'style_presets.json');
    showToast('Exported style_presets.json.');
  };

  const handleImportStylePresets = (rawJson: string) => {
    try {
      setStylePresets((prev) => importStylePresetsJson(rawJson, prev));
      showToast('Imported style presets from JSON.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid style presets JSON.');
    }
  };

  // Load saved AI music plan whenever the active project changes
  useEffect(() => {
    let cancelled = false;
    const qs = activeProjectId ? `?projectId=${encodeURIComponent(activeProjectId)}` : '';
    fetch(`/api/bg-music-plan${qs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { plan?: BgMusicAiPlan | null; savedPath?: string | null } | null) => {
        if (cancelled || !data) return;
        setBgMusicPlan(data.plan ?? null);
        setBgMusicPlanPath(data.savedPath ?? null);
      })
      .catch(() => undefined);
    fetch(`/api/bg-music-dynamics${qs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { plan?: MusicDynamicsPlan | null; savedPath?: string | null } | null) => {
        if (cancelled || !data) return;
        setBgMusicDynamicsPlan(data.plan ?? null);
        setBgMusicDynamicsPath(data.savedPath ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeProjectId]);

  const handleGenerateMusicDynamics = async () => {
    const targetSrt = srtText.trim();
    if (!targetSrt) {
      setBgMusicDynamicsError('Add or generate subtitle SRT text in the Subs tab first.');
      return;
    }
    setIsGeneratingMusicDynamics(true);
    setBgMusicDynamicsError(null);
    try {
      const resp = await fetch('/api/ai/music-dynamics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          srtText: targetSrt,
          durationSec: effectiveDuration || undefined,
          styleName: activeVideoStyle?.name || '',
          projectId: activeProjectId || undefined,
        }),
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        error?: string;
        plan?: MusicDynamicsPlan;
        savedPath?: string;
      };
      if (!resp.ok || !payload.plan) {
        throw new Error(payload.error || `AI music dynamics failed (HTTP ${resp.status}).`);
      }
      setBgMusicDynamicsPlan(payload.plan);
      setBgMusicDynamicsPath(payload.savedPath ?? null);
      showToast(`Generated ${payload.plan.segments.length} smart music volume cue(s).`);
    } catch (err) {
      setBgMusicDynamicsError(err instanceof Error ? err.message : 'Failed to generate AI music dynamics.');
    } finally {
      setIsGeneratingMusicDynamics(false);
    }
  };

  const handleAnalyzeSrtForBgMusic = async (
    srtOverride?: string,
    source: 'manual' | 'gemini-srt' = 'manual',
  ) => {
    const targetSrt = (srtOverride ?? srtText).trim();
    if (!targetSrt) {
      setBgMusicPlanError('Add or generate subtitle SRT text in the Subs tab first.');
      return;
    }
    setIsAnalyzingBgMusic(true);
    setBgMusicPlanError(null);
    try {
      const resp = await fetch('/api/ai/music-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          srtText: targetSrt,
          videoTitle: mainMedia?.name || drivePaths.main || '',
          styleName: activeVideoStyle?.name || '',
          projectId: activeProjectId || undefined,
          source,
        }),
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        error?: string;
        plan?: BgMusicAiPlan;
        savedPath?: string;
      };
      if (!resp.ok || !payload.plan) {
        throw new Error(payload.error || `AI music analysis failed (HTTP ${resp.status}).`);
      }
      setBgMusicPlan(payload.plan);
      setBgMusicPlanPath(payload.savedPath ?? null);
      showToast(
        source === 'gemini-srt'
          ? `AI analyzed SRT and saved vocalless music plan (${payload.plan.mood}).`
          : `Vocalless music plan ready (${payload.plan.mood}) — see Audio tab.`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to analyze SRT for music.';
      setBgMusicPlanError(msg);
    } finally {
      setIsAnalyzingBgMusic(false);
    }
  };

  const handleUploadBgMusicToDrive = async () => {
    if (!bgMusic) {
      setBgMusicDriveError('Attach or generate a background music track first.');
      return;
    }
    setIsUploadingBgMusicToDrive(true);
    setBgMusicDriveError(null);
    setBgMusicDriveStatus(null);
    try {
      let blob: Blob;
      let mimeType = 'audio/mpeg';
      if (bgMusic.file) {
        blob = bgMusic.file;
        mimeType = bgMusic.file.type || 'audio/mpeg';
      } else if (bgMusic.savedPath) {
        const mediaResp = await fetch(`/api/media-stream?path=${encodeURIComponent(bgMusic.savedPath)}`);
        if (!mediaResp.ok) {
          throw new Error('Could not read the saved background music file from server.');
        }
        blob = await mediaResp.blob();
        mimeType = blob.type || 'audio/mpeg';
      } else {
        throw new Error('Background music file is not available locally. Upload or regenerate it first.');
      }

      const runUploadWithToken = async (token: string) => {
        const preferredParentId = drivePaths.mainId
          ? await getDriveFileParentId(token, drivePaths.mainId).catch(() => null)
          : null;
        return uploadAudioFileToGoogleDrive(token, {
          blob,
          filename: bgMusic.name,
          mimeType,
          preferredParentId,
        });
      };

      let token = getCachedDriveToken();
      if (!token) {
        const auth = await signInToGoogleDrive();
        token = auth.accessToken;
      }

      let uploaded: { id: string; name: string; colabPath: string };
      try {
        uploaded = await runUploadWithToken(token);
      } catch (err) {
        if (err instanceof DriveAuthError) {
          const auth = await signInToGoogleDrive();
          uploaded = await runUploadWithToken(auth.accessToken);
        } else {
          throw err;
        }
      }

      setBgMusic((prev) =>
        prev
          ? {
              ...prev,
              driveColabPath: uploaded.colabPath,
              driveFileId: uploaded.id,
            }
          : prev,
      );
      setBgMusicDriveStatus(`Uploaded -> ${uploaded.colabPath}`);
      showToast(`Uploaded background music to Google Drive: ${uploaded.colabPath}`);
    } catch (err) {
      setBgMusicDriveError(err instanceof Error ? err.message : 'Google Drive upload failed.');
    } finally {
      setIsUploadingBgMusicToDrive(false);
    }
  };

  const handleUploadBgMusic = async (file: File) => {
    try {
      const form = new FormData();
      form.append('media', file, file.name);
      if (activeProjectId) form.append('projectId', activeProjectId);
      const resp = await fetch('/api/save-temp-media', { method: 'POST', body: form });
      const payload = (await resp.json().catch(() => ({}))) as { savedPath?: string; error?: string };
      if (!resp.ok) throw new Error(payload.error || 'Could not save the music file.');
      setBgMusic({ name: file.name, savedPath: payload.savedPath, file });
      setBgMusicDriveStatus(null);
      setBgMusicDriveError(null);
      showToast(`Background music "${file.name}" saved${payload.savedPath ? `: ${payload.savedPath}` : ''}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Background music upload failed.');
    }
  };

  const handleClearBgMusic = () => {
    setBgMusic(null);
    setBgMusicDriveStatus(null);
    setBgMusicDriveError(null);
    showToast('Background music removed.');
  };

  const handleAttachGeneratedBgMusic = (item: {
    name: string;
    savedPath?: string;
    directUrl?: string;
    directExt?: string;
    keyEnv?: string;
    title?: string;
  }) => {
    setBgMusic({
      name: item.name,
      savedPath: item.savedPath,
      directUrl: item.directUrl,
      directExt: item.directExt,
      keyEnv: item.keyEnv,
      title: item.title,
    });
    setBgMusicDriveStatus(
      item.directUrl ? 'Direct audio URL attached — Colab ONE-GO will auto-download it.' : null,
    );
    setBgMusicDriveError(null);
    showToast(`Attached background music "${item.name}".`);
  };

  const handleGenerateRenderCodeZone = async () => {
    setZoneGeneratedAt(new Date().toLocaleTimeString());
    setZoneOpen(true);

    if (activeVideoStyle.rendererKind === 'tafsir-cinema') {
      const planLabel = enginePyPlan
        ? 'embedded video plan — no API key needed in Colab'
        : 'no video plan yet — run EnginePY Here (Helium) in Themes for this video';
      showToast(`Generated Tafsir Cinema / EnginePY Colab cell (${planLabel}).`);
      window.setTimeout(() => {
        codeZoneRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
      return;
    }

    // Gate saving/embedding .ass files strictly on real decoded audio.
    // When audio extraction is unfinished, NO .ass files are saved/embedded and Colab builds EQ.ass itself.
    const burnEq = hasRealAudio && template.showEqualizer && includeAssInRender;
    const burnSub = hasRealAudio && includeSubtitles && subtitleAssResult.cueCount > 0;
    const saved: string[] = [];
    try {
      if (mainMedia?.file && !savedMediaPaths.main) {
        const mPath = await saveMediaFileToTemp('main', mainMedia.file);
        if (mPath) saved.push(mPath);
      } else if (savedMediaPaths.main) {
        saved.push(savedMediaPaths.main);
      }
      if (template.bgMode === 'custom' && bgMedia?.file && !savedMediaPaths.bg) {
        const bPath = await saveMediaFileToTemp('bg', bgMedia.file);
        if (bPath) saved.push(bPath);
      } else if (template.bgMode === 'custom' && savedMediaPaths.bg) {
        saved.push(savedMediaPaths.bg);
      }
      if (burnEq) {
        const eqSaved = await saveFileToTemp(eqAssFilename, getShortsEqAssText(effectiveDuration), 'utf8', activeProjectId);
        if (eqSaved) saved.push(eqSaved);
      }
      if (template.showHandle) {
        const chSaved = await saveFileToTemp('channel.ass', channelAssText, 'utf8', activeProjectId);
        if (chSaved) saved.push(chSaved);
      }
      if (burnSub) {
        const subSaved = await saveFileToTemp('subtitle.ass', subtitleAssResult.fullAss, 'utf8', activeProjectId);
        if (subSaved) saved.push(subSaved);
        let mergedSaved: string | undefined;
        if (burnEq) {
          const ms = await saveFileToTemp('merged_eq_and_subs.ass', computeMergedAssText(), 'utf8', activeProjectId);
          if (ms) {
            saved.push(ms);
            mergedSaved = ms;
          }
        }
        if (subSaved) {
          const missingFonts = computeMissingFonts(
            subtitleAssResult.requiredFonts,
            customFonts,
            systemFonts,
          );
          setFinalizedAssText(subtitleAssResult.fullAss);
          setFinalizedSubInfo({
            savedPath: subSaved,
            mergedPath: mergedSaved,
            cueCount: subtitleAssResult.cueCount,
            styleName: activeSubtitleStyle.styleName,
            timestamp: new Date().toLocaleTimeString(),
            usedKaraokeEngine: subtitleAssResult.usedKaraokeEngine,
            appliedFxCount: subtitleAssResult.appliedFxCount,
            rescaledFrom: subtitleAssResult.rescaledFrom,
            requiredFonts: subtitleAssResult.requiredFonts,
            missingFonts,
          });
        }
      }
      const overlayUrl = canvasRef.current?.renderPngDataUrl('overlay');
      if (overlayUrl) {
        setOneGoOverlayDataUrl(overlayUrl);
        const ovSaved = await saveFileToTemp('shorts_card_overlay_transparent.png', overlayUrl, 'base64', activeProjectId);
        if (ovSaved) saved.push(ovSaved);
      }
    } catch {
      // Ignore save errors on static/offline environments; code still generates cleanly
    }
    setSavedTempPaths(saved);
    const burnLabel = !hasRealAudio
      ? 'audio not ready — no .ass embedded; Colab will build EQ.ass'
      : burnEq && burnSub
        ? 'EQ + Subtitles'
        : burnEq
          ? 'EQ only'
          : burnSub
            ? 'Subtitles only'
            : 'no .ass burn';
    showToast(`Generated render code + ONE-GO bundle (${burnLabel}) · ${saved.length} asset(s) ready.`);

    window.setTimeout(() => {
      codeZoneRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleGenerateOneGoColab = async () => {
    if (activeVideoStyle.rendererKind === 'glass-card') {
      const overlayUrl = canvasRef.current?.renderPngDataUrl('overlay');
      if (overlayUrl) {
        setOneGoOverlayDataUrl(overlayUrl);
      }
    } else {
      setOneGoOverlayDataUrl(null);
    }
    setScriptTab('colab-one-go');
    await handleGenerateRenderCodeZone();
  };

  const handleRunVideoRendering = async () => {
    setIsLaunchingRender(true);
    setLaunchNotice(null);
    try {
      const resp = await fetch('/api/run-render-bat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pyFilename: DEFAULT_WINDOWS_PY_FILENAME,
          batFilename: DEFAULT_WINDOWS_BAT_FILENAME,
          pyCode: generateWindowsRenderEngine(eqConfig, template, exportMeta),
          batCode: generateWindowsLauncherBat(DEFAULT_WINDOWS_PY_FILENAME, appRoot),
        }),
      });
      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(payload.error || 'Could not start video rendering.');
      }
      const msg = String(payload.message || 'Render launcher prepared.');
      setLaunchNotice({ ok: true, text: msg });
      showToast(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not run video rendering.';
      setLaunchNotice({ ok: false, text: msg });
      showToast(msg);
    } finally {
      setIsLaunchingRender(false);
    }
  };

  const handleSelectVideoStyle = (styleId: string) => {
    setVideoStyleError(null);
    setVideoStyleStatus(null);
    const nextStyle = videoStyles.find((s) => s.id === styleId);
    if (nextStyle && nextStyle.rendererKind !== 'glass-card') {
      setOneGoOverlayDataUrl(null);
    }
    onTemplateChange({ videoStyleId: styleId });
  };

  const handleAddVideoStyleJson = async (rawJson: string) => {
    setVideoStyleError(null);
    setVideoStyleStatus(null);
    setIsBusyVideoStyle(true);
    try {
      const parsed = parseVideoStyleBlueprintJson(rawJson);
      setCustomVideoStyles((prev) => [...prev, parsed]);
      onTemplateChange({ videoStyleId: parsed.id });
      const resp = await fetch('/api/video-styles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ style: parsed }),
      });
      if (resp.ok) {
        setVideoStyleStatus(`Saved "${parsed.name}" (${parsed.motion_and_vfx_palette.length} FX) to video_styles/.`);
      } else {
        setVideoStyleStatus(`Added "${parsed.name}" locally.`);
      }
      showToast(`Activated style "${parsed.name}"`);
    } catch (err) {
      setVideoStyleError(err instanceof Error ? err.message : 'Could not parse JSON style blueprint.');
    } finally {
      setIsBusyVideoStyle(false);
    }
  };

  const handleUploadVideoStyleZip = async (file: File) => {
    setVideoStyleError(null);
    setVideoStyleStatus(null);
    setIsBusyVideoStyle(true);
    try {
      const form = new FormData();
      form.append('bundle', file, file.name);
      const resp = await fetch('/api/video-styles/upload-zip', {
        method: 'POST',
        body: form,
      });
      const payload = await resp.json().catch(() => ({}));
      if (!resp.ok || !payload.style) {
        throw new Error(payload.error || 'Could not import .zip style pack.');
      }
      const imported = payload.style as VideoStyleBlueprint;
      setCustomVideoStyles((prev) => {
        const next = prev.filter((s) => s.id !== imported.id);
        return [...next, imported];
      });
      onTemplateChange({ videoStyleId: imported.id });
      const assetCount = Array.isArray(imported.zipAssets) ? imported.zipAssets.length : 0;
      setVideoStyleStatus(
        `Extracted "${imported.name}" (${assetCount} asset${assetCount === 1 ? '' : 's'}) to video_styles/${imported.id}/.`,
      );
      showToast(`Imported style pack "${imported.name}"`);
    } catch (err) {
      setVideoStyleError(err instanceof Error ? err.message : 'Zip upload failed.');
    } finally {
      setIsBusyVideoStyle(false);
    }
  };

  const handleDeleteVideoStyle = (id: string) => {
    setVideoStyleError(null);
    setVideoStyleStatus(null);
    setCustomVideoStyles((prev) => prev.filter((s) => s.id !== id));
    fetch(`/api/video-styles/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => undefined);
    if (template.videoStyleId === id) {
      onTemplateChange({ videoStyleId: BUILT_IN_VIDEO_STYLES[0].id });
    }
    setVideoStyleStatus('Removed custom video style.');
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-[#E6E9ED]">
            {isYoutubeMode ? 'YouTube 16:9 Template Studio' : 'Phase 2: Shorts Glass Card Template'}
          </h1>
          <p className="mt-0.5 text-xs text-[#8B939E]">
            The live preview stays pinned as you scroll the right sidebar. Switch whole-video themes in{' '}
            <span className="font-mono text-[#CBD2DC]">Themes</span>, pick a{' '}
            <span className="font-mono text-[#CBD2DC]">Motion Graphic</span> background or upload media,
            and adjust <span className="font-mono text-[#CBD2DC]">EQ X/Y</span> placement or format resolution anytime.
          </p>
        </div>
        <div className="font-mono text-xs text-[#8B939E] tabular-nums">
          {template.width}×{template.height} ·{' '}
          {isVhsRendererKind(activeVideoStyle.rendererKind) ? (
            <span className="text-[#F6B86B]">{activeVideoStyle.name}</span>
          ) : (
            <>
              Video slot{' '}
              <span className="text-[#E6E9ED]">
                {layout.video.w}×{layout.video.h}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Project bar: temp project folders + live multi-project switching */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#262A30] bg-[#181B1F] px-4 py-2.5">
        <FolderOpen className="h-4 w-4 shrink-0 text-[#E86A33]" aria-hidden="true" />
        <span className="text-xs font-semibold text-[#E6E9ED]">Project</span>
        <select
          aria-label="Active temp project"
          value={activeProjectId ?? ''}
          onChange={(e) => {
            if (e.target.value === '__new__') {
              void createProject({ name: `Project ${new Date().toLocaleString()}` });
            } else if (e.target.value) {
              switchProject(e.target.value);
            }
          }}
          className="h-8 min-w-[220px] rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
        >
          <option value="">No project (uploads go to temp_audio/)</option>
          {projects.map((pr) => (
            <option key={pr.id} value={pr.id}>
              {pr.name} · temp_projects/{pr.id}
            </option>
          ))}
          <option value="__new__">+ New project (new main video)…</option>
        </select>
        {activeProjectId && (
          <span className="rounded border border-[#2E4D3B] bg-[#14231A] px-2 py-0.5 font-mono text-[10px] text-[#9CE3B8]">
            {activeProjectId}
          </span>
        )}
        <button
          type="button"
          disabled={isCreatingProject}
          onClick={() => void createProject({ name: `Project ${new Date().toLocaleString()}` })}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#323842] bg-[#1A1E24] px-3 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#242A32] disabled:opacity-50"
        >
          {isCreatingProject ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>New project</span>
        </button>
        <button
          type="button"
          onClick={() => void clearAllProjects()}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#6E2D2C] bg-[#2B1718] px-3 text-[11px] font-medium text-[#F4A6A3] hover:bg-[#3A1D1E]"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Clear projects…</span>
        </button>
        <span className="text-[10px] text-[#7E8794]">
          Every uploaded main video gets its own temp project folder; switching projects keeps each one's adjustments live.
        </span>
      </div>

      {/* Synced hidden background music preview player */}
      {bgMusicPreviewUrl && (
        <audio
          ref={bgAudioRef}
          src={bgMusicPreviewUrl}
          loop={template.bgMusicLoop}
          preload="auto"
          className="hidden"
        />
      )}

      {/* 2-column workspace: STICKY left preview + scrollable right inspector */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_356px] lg:items-start">
        <div className="min-w-0 space-y-3 lg:sticky lg:top-[72px] lg:self-start">
          <ShortsTemplateCanvas
            ref={canvasRef}
            template={template}
            eqConfig={eqConfig}
            frame={activeFrame}
            progressRatio={progressRatio}
            bgMedia={activeCanvasBgMedia}
            mainMedia={activeCanvasMainMedia}
            faceTrack={faceTrack}
            isPlaying={isPlaying}
            currentTime={activeCanvasLocalTime}
            effectiveDuration={activeTimelinePos?.clip.durationSec ?? effectiveDuration}
            videoStyle={activeVideoStyle}
            finalizedSubtitleAss={(includeSubtitles || burnSubtitlesSelected) && subtitleAssResult.cueCount > 0 ? subtitleAssResult.fullAss : (includeSubtitles ? finalizedAssText : null)}
            previewMergedAss={previewMergedAss}
            mergedAssText={mergedPreviewAssText}
            channelPreset={activeChannelPreset}
            subtitleFontRevision={subtitleFontRevision}
            enginePyPlan={enginePyPlan}
            onMediaMeta={handleMediaMeta}
            onMediaError={handleMediaError}
          />

          {/* Media slots & transport bar */}
          <div className="rounded-lg border border-[#262A30] bg-[#181B1F] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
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
                <div
                  role="group"
                  aria-label="Preview overlay source"
                  className="inline-flex h-9 items-center rounded-md border border-[#2F353F] bg-[#111315] p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewMergedAss(false)}
                    className={`h-8 rounded px-2.5 font-medium transition-colors ${
                      !previewMergedAss
                        ? 'bg-[#2A3038] text-[#E6E9ED]'
                        : 'text-[#8B939E] hover:text-[#CBD2DC]'
                    }`}
                  >
                    Live
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMergedAss(true)}
                    className={`h-8 rounded px-2.5 font-mono font-medium transition-colors ${
                      previewMergedAss
                        ? 'bg-[#E86A33] text-[#111315]'
                        : 'text-[#8B939E] hover:text-[#CBD2DC]'
                    }`}
                  >
                    merged.ass
                  </button>
                </div>
                <span className="font-mono text-xs text-[#8B939E] tabular-nums">
                  {formatShortDur(masterSequenceTime)} / {formatShortDur(masterSequenceDuration)}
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

            {/* Master sequence scrubber slider */}
            <div className="flex items-center gap-3">
              <label htmlFor="shorts-scrub" className="sr-only">
                Preview timeline position
              </label>
              <input
                id="shorts-scrub"
                type="range"
                min={0}
                max={Number(masterSequenceDuration.toFixed(2))}
                step={0.05}
                value={Math.min(masterSequenceDuration, masterSequenceTime)}
                onChange={(e) => handleSequenceSeek(Number(e.target.value))}
                className="studio-slider"
              />
            </div>

            {/* Premiere Pro-style multi-clip timeline & synced BG music bar */}
            <TimelineEditor
              clips={timelineClips}
              selectedClipId={selectedTimelineClipId}
              activeClipId={activeTimelinePos?.clip.id ?? primaryClipId}
              currentTime={masterSequenceTime}
              totalDurationSec={masterSequenceDuration}
              bgMusicName={bgMusic?.name ?? null}
              bgMusicVolume={template.bgMusicVolume}
              bgMusicLoop={template.bgMusicLoop}
              bgMusicHasPreview={Boolean(bgMusicPreviewUrl)}
              bgMusicMuted={bgMusicMuted}
              bgMusicUrlLabel={bgMusic && !bgMusicPreviewUrl && bgMusic.driveColabPath ? 'drive-only' : null}
              hasEq={Boolean(template.showEqualizer)}
              hasSubs={Boolean(resolvedEmbeddedSubtitleAss) || subtitleAssResult.cueCount > 0}
              hasChannel={Boolean(template.showHandle)}
              primaryBgLabel={
                template.bgMode === 'none'
                  ? 'No BG'
                  : bgMedia?.name || 'Motion / Default BG'
              }
              primaryVideoLabel={mainMedia?.name || 'Main video'}
              onSeek={handleSequenceSeek}
              onSelectClip={(cid) => setSelectedTimelineClipId(cid)}
              onAddClip={handleAddTimelineClip}
              onDuplicateClip={handleDuplicateTimelineClip}
              onRemoveClip={handleRemoveTimelineClip}
              onMoveClip={handleMoveTimelineClip}
              onUpdateClip={handleUpdateTimelineClip}
              onPickClipVideo={handlePickTimelineClipVideo}
              onPickClipBg={handlePickTimelineClipBg}
              onPickClipMusic={handlePickTimelineClipMusic}
              onPickClipFaceJson={handlePickTimelineClipFaceJson}
              onToggleBgMusicMute={() => setBgMusicMuted((m) => !m)}
              onBgMusicVolumeChange={(v) => {
                setBgMusicMuted(v <= 0);
                onTemplateChange({ bgMusicVolume: Number(Math.max(0, Math.min(1, v)).toFixed(2)) });
              }}
              transitionMarkers={transitionMarkers}
              transitionsBank={transitionsBank}
              selectedTransitionMarkerId={selectedTransitionMarkerId}
              onSelectTransitionMarker={setSelectedTransitionMarkerId}
              onAddTransitionMarker={(timeSec, tag) => {
                handleAddTransitionMarker(timeSec, tag);
                showToast(`Added ${tag || transitionsBank[0]?.tag || '#Bokeh'} transition marker at ${timeSec.toFixed(1)}s.`);
              }}
              onUpdateTransitionMarker={handleUpdateTransitionMarker}
              onRemoveTransitionMarker={handleRemoveTransitionMarker}
            />

            {/* VK.com-style lightweight timeline thumbnail strip (no full video download) */}
            {(thumbsLoading || timelineThumbs.length > 0 || thumbsError) && (
              <div className="space-y-1">
                {thumbsLoading ? (
                  <div className="flex items-center gap-2 rounded border border-[#2A2F38] bg-[#111315] px-2.5 py-1.5 text-[10.5px] text-[#9AA2AE]">
                    <Loader2 className="h-3 w-3 animate-spin text-[#E86A33]" aria-hidden="true" />
                    <span>Generating lightweight timeline thumbnails on server…</span>
                  </div>
                ) : thumbsError ? (
                  <div className="text-[10.5px] text-[#8B939E]">{thumbsError}</div>
                ) : (
                  <div
                    data-testid="timeline-thumb-strip"
                    className="grid gap-1 overflow-x-auto rounded border border-[#2A2F38] bg-[#0E1013] p-1"
                    style={{ gridTemplateColumns: `repeat(${timelineThumbs.length}, minmax(48px, 1fr))` }}
                  >
                    {timelineThumbs.map((thumb) => {
                      const isNear = Math.abs(currentTime - thumb.timeSec) < Math.max(0.5, effectiveDuration / (timelineThumbs.length * 2));
                      return (
                        <button
                          key={thumb.url}
                          type="button"
                          title={`Jump to ${formatShortDur(thumb.timeSec)}`}
                          onClick={() => onSeek(thumb.timeSec)}
                          className={`group relative overflow-hidden rounded-sm border transition-colors ${
                            isNear ? 'border-[#E86A33]' : 'border-transparent hover:border-[#F6B86B]/60'
                          }`}
                        >
                          <img
                            src={thumb.url}
                            alt={`Frame at ${formatShortDur(thumb.timeSec)}`}
                            loading="lazy"
                            className="aspect-video w-full object-cover"
                          />
                          <span className="pointer-events-none absolute bottom-0 right-0 rounded-tl bg-black/70 px-1 font-mono text-[9px] leading-tight text-[#E6E9ED]">
                            {formatShortDur(thumb.timeSec)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Single-upload progress & audio extraction banners visible directly on Shorts tab */}
            {mainUploadPct !== null && (
              <div className="space-y-1.5 rounded-md border border-[#3B4252] bg-[#14171D] px-3 py-2 text-xs text-[#CBD2DC]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#E86A33]" aria-hidden="true" />
                    <span className="truncate">{mainUploadText || 'Uploading video…'}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-[#F6B86B]">{mainUploadPct}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#262A30]">
                  <div
                    className="h-full bg-[#E86A33] transition-all duration-150"
                    style={{ width: `${Math.max(2, Math.min(100, mainUploadPct))}%` }}
                  />
                </div>
              </div>
            )}
            {mainUploadPct === null && isDecoding && (
              <div className="flex items-center gap-2 rounded-md border border-[#3B4252] bg-[#14171D] px-3 py-2 text-xs text-[#CBD2DC]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E86A33]" aria-hidden="true" />
                <span>{statusMessage || 'Extracting audio with ffmpeg -vn -c:a copy…'}</span>
              </div>
            )}
            {mainUploadPct === null && !isDecoding && statusMessage && !errorMessage && (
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
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-semibold text-[#E6E9ED]">
                          Background image / video
                        </span>
                        <label className="inline-flex cursor-pointer items-center gap-1 text-[10px] font-medium text-[#CBD2DC]">
                          <input
                            type="checkbox"
                            data-testid="stage-disable-bg-checkbox"
                            checked={template.bgMode === 'none'}
                            onChange={(e) => onTemplateChange({ bgMode: e.target.checked ? 'none' : 'motion' })}
                            className="h-3 w-3 accent-[#E86A33]"
                          />
                          <span>No bg</span>
                        </label>
                      </div>
                      <div className="truncate text-[11px] text-[#8B939E]">
                        {template.bgMode === 'none' ? (
                          'Background disabled (excluded from ONE-GO)'
                        ) : bgMedia ? (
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
                          setSavedMediaPaths((p) => ({ ...p, bg: undefined }));
                          setSlotNotice((p) => ({ ...p, bg: undefined }));
                          onTemplateChange({ bgMode: 'motion' });
                        }}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#323842] bg-[#1A1E24] text-[#9AA2AE] hover:text-[#E58A87]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    data-testid="bg-import-url-btn"
                    onClick={() => setMediaUrlModal({ slot: 'bg', url: '', loading: false, error: null })}
                    className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded border border-[#2E343D] bg-[#181B1F] px-2 text-[10.5px] font-medium text-[#CBD2DC] hover:border-[#E86A33]/70 hover:text-[#F6B86B]"
                  >
                    <Link2 className="h-3 w-3 text-[#E86A33]" aria-hidden="true" />
                    <span>URL / Drive link</span>
                  </button>
                  <button
                    type="button"
                    data-testid="bg-import-drive-btn"
                    onClick={() => void handleOpenDriveMediaPicker('bg')}
                    className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded border border-[#2E343D] bg-[#181B1F] px-2 text-[10.5px] font-medium text-[#CBD2DC] hover:border-[#E86A33]/70 hover:text-[#F6B86B]"
                  >
                    <FolderOpen className="h-3 w-3 text-[#E86A33]" aria-hidden="true" />
                    <span>Google Drive</span>
                  </button>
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
                          setSavedMediaPaths((p) => ({ ...p, main: undefined }));
                          setSlotNotice((p) => ({ ...p, main: undefined }));
                          setTimelineThumbs([]);
                          setThumbsError(null);
                        }}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#323842] bg-[#1A1E24] text-[#9AA2AE] hover:text-[#E58A87]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    data-testid="main-import-url-btn"
                    onClick={() => setMediaUrlModal({ slot: 'main', url: '', loading: false, error: null })}
                    className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded border border-[#2E343D] bg-[#181B1F] px-2 text-[10.5px] font-medium text-[#CBD2DC] hover:border-[#E86A33]/70 hover:text-[#F6B86B]"
                  >
                    <Link2 className="h-3 w-3 text-[#E86A33]" aria-hidden="true" />
                    <span>URL / Drive link</span>
                  </button>
                  <button
                    type="button"
                    data-testid="main-import-drive-btn"
                    onClick={() => void handleOpenDriveMediaPicker('main')}
                    className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded border border-[#2E343D] bg-[#181B1F] px-2 text-[10.5px] font-medium text-[#CBD2DC] hover:border-[#E86A33]/70 hover:text-[#F6B86B]"
                  >
                    <FolderOpen className="h-3 w-3 text-[#E86A33]" aria-hidden="true" />
                    <span>Google Drive</span>
                  </button>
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
                    showToast(`Downloaded ${template.width}×${template.height} equalizer .ass`);
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E86A33]/60 bg-[#E86A33]/12 px-3 text-xs font-medium text-[#F6B86B] transition-colors hover:bg-[#E86A33]/20"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isYoutubeMode ? 'YouTube EQ .ass' : 'Shorts EQ .ass'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleGenerateOneGoColab()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#4E9A6F] bg-[#162C20] px-3 text-xs font-semibold text-[#9CE3B8] transition-colors hover:bg-[#1E3B2B]"
                  title="Generate zero-edit self-contained ONE-GO Colab cell with baked .ass, overlay PNG, face JSON, and Drive paths"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>ONE-GO Colab</span>
                </button>
                <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-[11px] text-[#CBD2DC]">
                  <input
                    type="checkbox"
                    data-testid="one-go-preview-toggle"
                    checked={oneGoPreviewOnly}
                    onChange={(e) => setOneGoPreviewOnly(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#E86A33]"
                  />
                  <span>Preview 1 frame</span>
                </label>
                {oneGoPreviewOnly && (
                  <label className="inline-flex h-8 items-center gap-1 rounded-md border border-[#2F353F] bg-[#111315] px-2 text-[11px] text-[#9AA2AE]">
                    <span>at</span>
                    <input
                      type="number"
                      data-testid="one-go-preview-time-input"
                      aria-label="ONE-GO preview frame time in seconds"
                      min={0}
                      max={36000}
                      step={0.5}
                      value={oneGoPreviewTimeSec}
                      onChange={(e) => setOneGoPreviewTimeSec(Math.max(0, Number(e.target.value) || 0))}
                      className="w-14 bg-transparent text-right font-mono text-[11px] text-[#E6E9ED] focus:outline-none"
                    />
                    <span>s</span>
                  </label>
                )}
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
            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#262A30] pt-3">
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

        </div>

        <ShortsTemplateInspector
          template={template}
          faceTrack={faceTrack}
          renderDuration={renderDuration}
          videoDurationSec={effectiveDuration}
          customMotionStyles={customMotionStyles}
          onAddCustomMotionStyle={(style) => setCustomMotionStyles((prev) => [...prev, style])}
          onDeleteCustomMotionStyle={(id) => {
            setCustomMotionStyles((prev) => prev.filter((s) => s.id !== id));
            if (template.motionBgStyle === id) {
              onTemplateChange({
                motionBgStyle: 'ambient-pillar',
                motionBgBaseColor: '#0F161D',
                motionBgAccentColor: '#E8C290',
              });
            }
          }}
          subtitleStyles={subtitleStyles}
          activeSubtitleStyleId={activeSubtitleStyleId}
          includeSubtitles={includeSubtitles}
          srtText={srtText}
          srtCueCount={subtitleAssResult.cueCount}
          srtError={srtError}
          finalizedSubInfo={finalizedSubInfo}
          isFinalizingSubtitle={isFinalizingSubtitle}
          onFinalizeSubtitle={() => void handleFinalizeSubtitle()}
          onChange={onTemplateChange}
          onReset={onResetTemplate}
          onUploadFaceJson={() => jsonInputRef.current?.click()}
          onSelectSubtitleStyle={(id) => {
            setActiveSubtitleStyleId(id);
            setFinalizedSubInfo(null);
            setFinalizedAssText(null);
          }}
          onUploadAssStyleFile={(file) => void handleUploadAssStyleFile(file)}
          onDeleteSubtitleStyle={(id) => {
            fetch(`/api/subtitle-styles/${encodeURIComponent(id)}`, { method: 'DELETE' })
              .then((r) => (r.ok ? r.json() : null))
              .then((data: { styles?: SubtitleStyleTemplate[] } | null) => {
                if (Array.isArray(data?.styles)) {
                  setCustomSubtitleStyles(data.styles);
                } else {
                  setCustomSubtitleStyles((prev) => prev.filter((s) => s.id !== id));
                }
              })
              .catch(() => {
                setCustomSubtitleStyles((prev) => prev.filter((s) => s.id !== id));
              });
            if (activeSubtitleStyleId === id) {
              setActiveSubtitleStyleId(BUILT_IN_SUBTITLE_STYLES[0].id);
            }
            setFinalizedSubInfo(null);
            setFinalizedAssText(null);
          }}
          onToggleIncludeSubtitles={setIncludeSubtitles}
          rtlCorrectionAllLines={rtlCorrectionAllLines}
          onToggleRtlCorrectionAllLines={(enabled) => {
            setRtlCorrectionAllLines(enabled);
            setFinalizedSubInfo(null);
            setFinalizedAssText(null);
          }}
          onSrtTextChange={(txt) => {
            setSrtText(txt);
            setFinalizedSubInfo(null);
            setFinalizedAssText(null);
            if (txt.trim()) setIncludeSubtitles(true);
          }}
          onUploadSrtFile={(file) => void handleUploadSrtFile(file)}
          onDownloadSubtitleAss={() => downloadTextFile(subtitleAssResult.fullAss, 'subtitle.ass')}
          onDownloadMergedAss={() => downloadTextFile(computeMergedAssText(), 'merged_eq_and_subs.ass')}
          onGenerateEqAss={() => void handleGenerateEqAss()}
          isGeneratingEqAss={isGeneratingEqAss}
          eqAssStatus={eqAssStatus}
          eqAssSavedPath={eqAssSavedPath}
          onGenerateSubtitleAss={() => void handleGenerateSubtitleAss()}
          isGeneratingSubtitleAss={isGeneratingSubtitleAss}
          subtitleAssStatus={subtitleAssStatus}
          subtitleAssSavedPath={subtitleAssSavedPath}
          onGenerateMergedAss={() => void handleGenerateMergedAss()}
          isGeneratingMergedAss={isGeneratingMergedAss}
          mergedAssStatus={mergedAssStatus}
          mergedAssSavedPath={mergedAssSavedPath}
          bgMusicName={bgMusic?.name ?? null}
          bgMusicDriveColabPath={bgMusic?.driveColabPath ?? ''}
          onBgMusicDrivePathChange={(nextPath) =>
            setBgMusic((prev) => (prev ? { ...prev, driveColabPath: nextPath } : prev))
          }
          isUploadingBgMusicToDrive={isUploadingBgMusicToDrive}
          bgMusicDriveStatus={bgMusicDriveStatus}
          bgMusicDriveError={bgMusicDriveError}
          onUploadBgMusicToDrive={() => void handleUploadBgMusicToDrive()}
          bgMusicPlan={bgMusicPlan}
          bgMusicPlanPath={bgMusicPlanPath}
          isAnalyzingBgMusic={isAnalyzingBgMusic}
          bgMusicPlanError={bgMusicPlanError}
          onAnalyzeSrtForBgMusic={() => void handleAnalyzeSrtForBgMusic(undefined, 'manual')}
          bgMusicDynamicsPlan={bgMusicDynamicsPlan}
          bgMusicDynamicsPath={bgMusicDynamicsPath}
          isGeneratingMusicDynamics={isGeneratingMusicDynamics}
          bgMusicDynamicsError={bgMusicDynamicsError}
          onGenerateMusicDynamics={() => void handleGenerateMusicDynamics()}
          onClearMusicDynamics={() => {
            setBgMusicDynamicsPlan(null);
            setBgMusicDynamicsPath(null);
            setBgMusicDynamicsError(null);
          }}
          activeProjectId={activeProjectId}
          savedMainPath={savedMediaPaths.main ?? null}
          mainDriveColabPath={drivePaths.main ?? ''}
          enginePyPlan={enginePyPlan}
          onChangeEnginePyPlan={setEnginePyPlan}
          enginePyIncludeBumper={enginePyIncludeBumper}
          onChangeEnginePyIncludeBumper={setEnginePyIncludeBumper}
          onUploadBgMusic={(file) => void handleUploadBgMusic(file)}
          onAttachGeneratedBgMusic={handleAttachGeneratedBgMusic}
          onClearBgMusic={handleClearBgMusic}
          onLoadSrtFromJson={(extractedSrt, sourceField, cueCount) => {
            setSrtText(extractedSrt);
            setIncludeSubtitles(true);
            setFinalizedSubInfo(null);
            setFinalizedAssText(null);
            showToast(`Loaded ${cueCount} SRT cue(s) from "${sourceField}" into the subtitle editor.`);
          }}
          mainMediaName={mainMedia?.name ?? null}
          isGeneratingGeminiSrt={isGeneratingGeminiSrt}
          geminiSrtStatus={geminiSrtStatus}
          geminiSrtError={geminiSrtError}
          onGenerateGeminiSrt={(opts) => void handleGenerateGeminiSrt(opts)}
          fontsDir={fontsDir}
          customFonts={customFonts}
          isBusyFont={isBusyFont}
          fontError={fontError}
          fontStatus={fontStatus}
          onUploadFontFiles={(files) => void handleUploadFontFiles(files)}
          onFetchFontFromUrl={(url) => void handleFetchFontFromUrl(url)}
          onPickFontFromDrive={() => void handlePickFontFromDrive()}
          onDeleteFont={(filename) => void handleDeleteFont(filename)}
          videoStyles={videoStyles}
          onSelectVideoStyle={handleSelectVideoStyle}
          onAddVideoStyleJson={handleAddVideoStyleJson}
          onUploadVideoStyleZip={handleUploadVideoStyleZip}
          onDeleteVideoStyle={handleDeleteVideoStyle}
          videoStyleError={videoStyleError}
          videoStyleStatus={videoStyleStatus}
          isBusyVideoStyle={isBusyVideoStyle}
          stylePresets={stylePresets}
          onResetSection={handleResetSection}
          onSaveStyleDefault={handleSaveStyleDefault}
          onResetStyleDefault={handleResetStyleDefault}
          onApplyStylePreset={handleApplyStylePreset}
          onAddStylePreset={handleAddStylePreset}
          onUpdateStylePreset={handleUpdateStylePreset}
          onDeleteStylePreset={handleDeleteStylePreset}
          onExportStylePresets={handleExportStylePresets}
          onImportStylePresets={handleImportStylePresets}
          recordedFaceTrack={recordedFaceTrack}
          faceTrackEngineSnippet={
            recordedFaceTrack
              ? generateFaceTrackEngineSnippet(recordedFaceTrack, {
                  inputVideo: mainMedia?.name || 'main_video.mp4',
                  outputVideo: `${formatSlug}_face_tracked.mp4`,
                  fps: template.fps,
                  preset: template.mainPreset,
                  crf: template.mainCrf,
                })
              : ''
          }
          appRoot={appRoot}
          onCopyText={(text, label) => void handleCopyText(label, text)}
          onDownloadText={(content, filename) => downloadTextFile(content, filename)}
          currentTime={currentTime}
          speakerRefThumbUrl={speakerRefThumbUrl}
          onSnapSpeakerFrame={handleSnapSpeakerFrame}
          onClearSpeakerFrame={handleClearSpeakerFrame}
          sampleFraming={sampleFraming}
          onUseCurrentFramingAsSample={handleUseCurrentFramingAsSample}
          onCreateFaceTrackJson={() => void handleCreateFaceTrackJson()}
          isCreatingFaceJson={isCreatingFaceJson}
          faceJsonStatus={faceJsonStatus}
          channelPresets={channelPresets}
          activeChannelPreset={activeChannelPreset}
          onSelectChannelPreset={(presetId) => {
            const found = channelPresets.find((p) => p.id === presetId);
            if (!found) return;
            const topLn = found.lines.find((l) => l.role === 'top')?.text;
            const mainLn = found.lines.find((l) => l.role === 'main')?.text;
            const metrics = extractChannelPresetMetrics(found);
            const sx = template.width / Math.max(1, found.playResX || template.width);
            const sy = template.height / Math.max(1, found.playResY || template.height);
            onTemplateChange({
              channelPresetId: found.id,
              handleFont: metrics.font || found.defaultFont || template.handleFont,
              ...(metrics.size ? { handleSize: Math.round(metrics.size * sy) } : {}),
              ...(metrics.color ? { handleColor: metrics.color } : {}),
              ...(metrics.spacing !== undefined ? { handleSpacing: metrics.spacing } : {}),
              handleX: Math.round(found.anchorX * sx),
              handleY: Math.round(found.anchorY * sy),
              ...(topLn !== undefined ? { handleTopLine: topLn } : {}),
              ...(mainLn !== undefined ? { handleText: mainLn } : {}),
            });
            showToast(`Applied channel preset "${found.name}".`);
          }}
          onSaveChannelPreset={async (preset) => {
            setCustomChannelPresets((prev) => {
              const next = [...prev.filter((p) => p.id !== preset.id), preset];
              saveChannelPresetsToStorage(next);
              return next;
            });
            try {
              const resp = await fetch('/api/channel-presets', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(preset),
              });
              if (resp.ok) {
                const data = (await resp.json()) as { presets?: ChannelAssPreset[] };
                if (Array.isArray(data.presets)) {
                  const clean = data.presets.filter((p) => !p.isBuiltIn);
                  setCustomChannelPresets(clean);
                  saveChannelPresetsToStorage(clean);
                }
              }
            } catch {
              // Saved in localStorage fallback
            }
            const topLn = preset.lines.find((l) => l.role === 'top')?.text;
            const mainLn = preset.lines.find((l) => l.role === 'main')?.text;
            const metrics = extractChannelPresetMetrics(preset);
            const sx = template.width / Math.max(1, preset.playResX || template.width);
            const sy = template.height / Math.max(1, preset.playResY || template.height);
            onTemplateChange({
              channelPresetId: preset.id,
              handleFont: metrics.font || preset.defaultFont || template.handleFont,
              ...(metrics.size ? { handleSize: Math.round(metrics.size * sy) } : {}),
              ...(metrics.color ? { handleColor: metrics.color } : {}),
              ...(metrics.spacing !== undefined ? { handleSpacing: metrics.spacing } : {}),
              handleX: Math.round(preset.anchorX * sx),
              handleY: Math.round(preset.anchorY * sy),
              ...(topLn !== undefined ? { handleTopLine: topLn } : {}),
              ...(mainLn !== undefined ? { handleText: mainLn } : {}),
            });
            showToast(`Saved universal channel preset "${preset.name}".`);
          }}
          onDeleteChannelPreset={async (presetId) => {
            setCustomChannelPresets((prev) => {
              const next = prev.filter((p) => p.id !== presetId);
              saveChannelPresetsToStorage(next);
              return next;
            });
            try {
              await fetch(`/api/channel-presets/${encodeURIComponent(presetId)}`, { method: 'DELETE' });
            } catch {
              // ignore offline delete error
            }
            if (template.channelPresetId === presetId) {
              onTemplateChange({ channelPresetId: 'builtin-default-channel' });
            }
            showToast('Deleted channel preset.');
          }}
          onDownloadChannelAss={() => downloadTextFile(channelAssText, 'channel.ass')}
          faceJsonError={faceJsonError}
          faceJsonSavedPath={faceJsonSavedPath}
          faceJobPercent={faceJobPercent}
          faceJobLogs={faceJobLogs}
          rawFaceJsonText={rawFaceJsonText}
          onClearFaceTrack={handleClearFaceTrack}
          onApplyAiBackground={handleApplyAiBackground}
          transitionsBank={transitionsBank}
          transitionMarkers={transitionMarkers}
          edlPlan={edlPlan}
          onApplyEdlPlan={handleApplyEdlPlan}
          onClearEdlPlan={() => {
            setEdlPlan(null);
            showToast('Cleared active Director EDL.');
          }}
          aiEditorMemory={aiEditorMemory}
          capturePreviewFrame={() => canvasRef.current?.renderPngDataUrl('preview') ?? null}
          onSeekTime={handleSequenceSeek}
          onAddTransitionMarker={(timeSec, tag, note) => {
            handleAddTransitionMarker(timeSec, tag, note);
            showToast(`Added ${tag || transitionsBank[0]?.tag || '#Bokeh'} marker at ${timeSec.toFixed(1)}s.`);
          }}
          onApplyAiZoom={(zoom, t) => {
            handleSequenceSeek(t);
            const clamped = Number(Math.max(1, Math.min(5, zoom)).toFixed(2));
            onTemplateChange({ videoZoom: clamped });
            showToast(`Applied ${clamped.toFixed(2)}× zoom at ${t.toFixed(1)}s.`);
          }}
          onRecordAiEditorFeedback={handleRecordAiEditorFeedback}
          onDeleteAiEditorFeedback={handleDeleteAiEditorFeedback}
          onClearAiEditorMemory={handleClearAiEditorMemory}
        />
      </div>

      {/* Full-width bottom CTA + Unified Python Render Code Zone */}
      <div
        ref={codeZoneRef}
        className="rounded-xl border border-[#2E343D] bg-[#181B1F] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-tight text-[#E6E9ED]">
              Render Code Zone (Unified Python Engine)
            </h2>
            <p className="mt-0.5 text-xs text-[#8B939E]">
              Style cache:{' '}
              <span className="font-mono text-[#CBD2DC]">{template.stylePreset} / CRF {Math.round(template.styleCrf)}</span> ·
              Main render:{' '}
              <span className="font-mono text-[#CBD2DC]">{template.mainPreset} / CRF {Math.round(template.mainCrf)}</span> ·
              Zoom <span className="font-mono text-[#CBD2DC]">{template.videoZoom.toFixed(2)}×</span> ·
              Markers <span className="font-mono text-[#CBD2DC]">{transitionMarkers.length}</span>
              {edlPlan && (
                <>
                  {' '}·{' '}
                  <span className="font-mono text-[#9CE3B8]">
                    EDL: {edlPlan.preflight.themeScenes}S/{edlPlan.preflight.zooms}Z/{edlPlan.preflight.transitions}T/{edlPlan.preflight.cuts}C
                  </span>
                </>
              )}
              App root:{' '}
              <span className="font-mono text-[#CBD2DC]">{appRoot || '(detected automatically)'}</span>
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[#CBD2DC]">
              <span className="font-medium text-[#8B939E]">Burn in render:</span>
              {([
                { id: 'merged', label: 'Merged (EQ + Subs)' },
                { id: 'eq', label: 'EQ .ass' },
                { id: 'subs', label: 'Subs .ass' },
                { id: 'none', label: 'No burn (still build .ass)' },
              ] as const).map((opt) => (
                <label key={opt.id} className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    name="ass-burn-mode"
                    checked={burnMode === opt.id}
                    onChange={() => setBurnMode(opt.id)}
                    className="h-3.5 w-3.5 accent-[#E86A33]"
                  />
                  <span className={burnMode === opt.id ? 'text-[#F6B86B]' : undefined}>{opt.label}</span>
                </label>
              ))}
            </div>
            {savedTempPaths.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="text-[#9CE3B8] font-medium">Saved on PC:</span>
                {savedTempPaths.map((p) => (
                  <code key={p} className="rounded border border-[#2E4D3B] bg-[#14231A] px-1.5 py-0.5 font-mono text-[#9CE3B8]">
                    {p}
                  </code>
                ))}
              </div>
            )}
            <div className="mt-1.5 font-mono text-[10px] text-[#7E8794]">
              Reusable style clip key: style_cache/{buildStyleCacheFilename(template, renderDuration)}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {zoneGeneratedAt && (
              <span className="font-mono text-[11px] text-[#9CE3B8]">
                Generated at {zoneGeneratedAt}
              </span>
            )}
            <button
              type="button"
              disabled={isLaunchingRender}
              onClick={() => void handleRunVideoRendering()}
              className="inline-flex h-10 items-center gap-1.5 rounded-md border border-[#4E9A6F] bg-[#162C20] px-4 text-xs font-semibold text-[#9CE3B8] transition-colors hover:bg-[#1E3B2B] disabled:opacity-50"
            >
              {isLaunchingRender ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Terminal className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{isLaunchingRender ? 'Starting…' : 'Run Video Rendering'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleGenerateRenderCodeZone()}
              className="inline-flex h-10 items-center gap-2 rounded-md bg-[#E86A33] px-5 text-xs font-semibold text-[#111315] shadow-sm transition-colors hover:bg-[#F07A46]"
            >
              <Code2 className="h-4 w-4" aria-hidden="true" />
              <span>Generate the render code zone</span>
            </button>
          </div>
        </div>

        {/* Render encode settings (moved from the sidebar Render tab) */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="space-y-2.5 rounded-lg border border-[#262A30] bg-[#14171B] p-3.5">
            <div>
              <h3 className="text-xs font-semibold text-[#E6E9ED]">Style background render (cached)</h3>
              <p className="mt-0.5 text-[10px] leading-relaxed text-[#8B939E]">
                Saved once inside <span className="font-mono text-[#CBD2DC]">style_cache/</span>. Changing any setting creates a new file; identical settings skip re-rendering.
              </p>
            </div>
            <label className="block text-xs text-[#9AA2AE]">
              <span className="mb-1 block">FFmpeg preset</span>
              <select
                value={template.stylePreset}
                onChange={(e) => onTemplateChange({ stylePreset: e.target.value as X264Preset })}
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              >
                {X264_PRESETS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </label>
            <div>
              <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                <span className="text-[#9AA2AE]">Style CRF (quality)</span>
                <div className="flex items-center gap-1 rounded border border-[#2F353F] bg-[#111315] px-1.5 py-0.5 focus-within:border-[#E86A33]">
                  <span className="font-mono text-[10px] text-[#7E8794]">CRF</span>
                  <input
                    type="number"
                    aria-label="Style CRF value"
                    min={0}
                    max={51}
                    step={1}
                    value={Math.round(template.styleCrf)}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) {
                        onTemplateChange({ styleCrf: Math.max(0, Math.min(51, Math.round(val))) });
                      }
                    }}
                    className="w-10 bg-transparent text-right font-mono text-[11px] text-[#E6E9ED] tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={51}
                step={1}
                value={template.styleCrf}
                onChange={(e) => onTemplateChange({ styleCrf: Number(e.target.value) })}
                className="studio-slider"
                aria-label="Style CRF"
              />
            </div>
            <label className="block text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Style -t duration (s) — empty = match main video</span>
              <input
                type="number"
                min={0}
                max={300}
                step={0.5}
                value={template.styleDurationSec > 0 ? template.styleDurationSec : ''}
                onChange={(e) => onTemplateChange({ styleDurationSec: Math.max(0, Math.min(300, Number(e.target.value) || 0)) })}
                placeholder="(match main)"
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 font-mono text-xs text-[#E6E9ED] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <div className="break-all rounded-md border border-[#2E343D] bg-[#111315] p-2 font-mono text-[10px] text-[#9CE3B8]">
              style_cache/{buildStyleCacheFilename(template, renderDuration)}
            </div>
          </div>

          <div className="space-y-2.5 rounded-lg border border-[#262A30] bg-[#14171B] p-3.5">
            <div>
              <h3 className="text-xs font-semibold text-[#E6E9ED]">Main final video render</h3>
              <p className="mt-0.5 text-[10px] leading-relaxed text-[#8B939E]">
                Applies to the final MP4 combining cached style + speaker frame + glass overlay + burned .ass. Output lands in the universal output folder below.
              </p>
            </div>
            <label className="block text-xs text-[#9AA2AE]">
              <span className="mb-1 block">FFmpeg preset</span>
              <select
                value={template.mainPreset}
                onChange={(e) => onTemplateChange({ mainPreset: e.target.value as X264Preset })}
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              >
                {X264_PRESETS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </label>
            <div>
              <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                <span className="text-[#9AA2AE]">Main CRF (quality)</span>
                <div className="flex items-center gap-1 rounded border border-[#2F353F] bg-[#111315] px-1.5 py-0.5 focus-within:border-[#E86A33]">
                  <span className="font-mono text-[10px] text-[#7E8794]">CRF</span>
                  <input
                    type="number"
                    aria-label="Main CRF value"
                    min={0}
                    max={51}
                    step={1}
                    value={Math.round(template.mainCrf)}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) {
                        onTemplateChange({ mainCrf: Math.max(0, Math.min(51, Math.round(val))) });
                      }
                    }}
                    className="w-10 bg-transparent text-right font-mono text-[11px] text-[#E6E9ED] tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={51}
                step={1}
                value={template.mainCrf}
                onChange={(e) => onTemplateChange({ mainCrf: Number(e.target.value) })}
                className="studio-slider"
                aria-label="Main CRF"
              />
            </div>
            <label className="block text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Main -t duration (s) — empty = match the main video</span>
              <input
                type="number"
                min={0}
                max={600}
                step={0.5}
                value={template.mainDurationSec > 0 ? template.mainDurationSec : ''}
                onChange={(e) => onTemplateChange({ mainDurationSec: Math.max(0, Math.min(600, Number(e.target.value) || 0)) })}
                placeholder="(match main video)"
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 font-mono text-xs text-[#E6E9ED] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <label className="block text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Output folder (universal, relative to app root)</span>
              <input
                type="text"
                value={template.outputDir}
                onChange={(e) => onTemplateChange({ outputDir: e.target.value })}
                placeholder="output"
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 font-mono text-xs text-[#E6E9ED] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <p className="text-[10px] leading-relaxed text-[#7E8794]">
              Defaults: <span className="font-mono text-[#CBD2DC]">veryslow</span> / <span className="font-mono text-[#CBD2DC]">CRF 30</span>. Tip: lower CRF (18–22) for sharper detail or pick <span className="font-mono text-[#CBD2DC]">veryfast</span> while testing.
            </p>
          </div>
        </div>

        {launchNotice && (
          <div
            role={launchNotice.ok ? 'status' : 'alert'}
            className={`rounded-md border px-3 py-2 text-xs ${
              launchNotice.ok
                ? 'border-[#2E4D3B] bg-[#14231A] text-[#9CE3B8]'
                : 'border-[#6E2D2C] bg-[#2B1718] text-[#F4A6A3]'
            }`}
          >
            {launchNotice.text}
          </div>
        )}

        {zoneOpen && (
          <section className="overflow-hidden rounded-lg border border-[#262A30] bg-[#14171B]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262A30] px-4 py-3">
              <div
                role="tablist"
                aria-label="Render code target"
                className="inline-flex flex-wrap rounded-md border border-[#2E343D] bg-[#111315] p-0.5"
              >
                {([
                  { id: 'windows-python', label: 'Windows PC (Python)' },
                  { id: 'launcher-bat', label: 'Launcher (.bat)' },
                  { id: 'colab-python', label: 'Google Colab (#@param)' },
                  { id: 'colab-one-go', label: 'ONE-GO Colab (Zero-Edit)' },
                  { id: 'face-track', label: 'Face-Track Engine' },
                  { id: 'ffmpeg', label: 'FFmpeg Command' },
                  { id: 'prompt', label: 'AI Prompt & Spec' },
                ] as const).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={scriptTab === tab.id}
                    onClick={() => setScriptTab(tab.id)}
                    className={`rounded px-3 py-1.5 text-[11px] font-semibold transition-colors ${
                      scriptTab === tab.id
                        ? 'bg-[#E86A33] text-[#111315]'
                        : 'text-[#9AA2AE] hover:text-[#E6E9ED]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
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
                <button
                  type="button"
                  onClick={() => void handleCopyText(scriptTab, activeScriptText)}
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-[#323842] bg-[#111315] px-3 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#22262C]"
                >
                  {copiedKey === scriptTab ? (
                    <Check className="h-3.5 w-3.5 text-[#5FD18B]" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedKey === scriptTab ? 'Copied' : 'Copy code'}</span>
                </button>
                <button
                  type="button"
                  disabled={isLaunchingRender}
                  onClick={() => void handleRunVideoRendering()}
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-[#4E9A6F] bg-[#162C20] px-3 text-[11px] font-medium text-[#9CE3B8] hover:bg-[#1E3B2B] disabled:opacity-50"
                >
                  {isLaunchingRender ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{isLaunchingRender ? 'Starting…' : 'Run Video Rendering'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (scriptTab === 'windows-python') {
                      downloadTextFile(activeScriptText, DEFAULT_WINDOWS_PY_FILENAME);
                    } else if (scriptTab === 'launcher-bat') {
                      downloadTextFile(activeScriptText, DEFAULT_WINDOWS_BAT_FILENAME);
                    } else if (scriptTab === 'colab-python') {
                      downloadTextFile(
                        activeScriptText,
                        activeVideoStyle.rendererKind === 'tafsir-cinema'
                          ? 'enginepy_colab_render.py'
                          : 'ass_shorts_colab.py',
                      );
                    } else if (scriptTab === 'colab-one-go') {
                      downloadTextFile(
                        activeScriptText,
                        activeVideoStyle.rendererKind === 'tafsir-cinema'
                          ? 'enginepy_colab_render.py'
                          : 'ass_shorts_one_go.py',
                      );
                    } else if (scriptTab === 'face-track') {
                      downloadTextFile(activeScriptText, 'face_track_engine.py');
                    } else if (scriptTab === 'ffmpeg') {
                      downloadTextFile(
                        activeScriptText,
                        shellMode === 'windows' ? 'render_shorts.bat' : 'render_shorts.sh',
                      );
                    } else {
                      downloadTextFile(activeScriptText, 'shorts_exact_spec_prompt.md');
                    }
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-[#323842] bg-[#111315] px-3 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#22262C]"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {scriptTab === 'windows-python'
                      ? `Download ${DEFAULT_WINDOWS_PY_FILENAME}`
                      : scriptTab === 'launcher-bat'
                        ? `Download ${DEFAULT_WINDOWS_BAT_FILENAME}`
                        : scriptTab === 'colab-one-go'
                          ? activeVideoStyle.rendererKind === 'tafsir-cinema'
                            ? 'Download enginepy_colab_render.py'
                            : 'Download ass_shorts_one_go.py'
                          : scriptTab === 'face-track'
                            ? 'Download face_track_engine.py'
                            : 'Download'}
                  </span>
                </button>
              </div>
            </div>

            <div className="border-b border-[#262A30] bg-[#181B1F] px-4 py-2 text-[11px] text-[#9AA2AE]">
              {scriptTab === 'windows-python' &&
                `Self-contained Windows engine (${DEFAULT_WINDOWS_PY_FILENAME}): anchors style_cache/ & temp_audio/ to APP_ROOT, resolves your main video automatically, honors Burn EQ / Burn Subtitles toggles strictly, and uses real Windows fonts + full icons.`}
              {scriptTab === 'launcher-bat' &&
                `One-click Windows launcher (${DEFAULT_WINDOWS_BAT_FILENAME}): finds ${DEFAULT_WINDOWS_PY_FILENAME} next to this .bat, in APP_ROOT, or in Downloads, switches to APP_ROOT, runs Python, and pauses on finish.`}
              {scriptTab === 'colab-python' && (
                <div className="space-y-2">
                  <p>
                    Single #@param Colab cell: repo anchored at <span className="font-mono">/content/drive/MyDrive/ai/EQ_ASS</span>, project temp folder derived from <span className="font-mono">main_video_path</span>, auto-picks any <span className="font-mono">.json</span> when empty (random if &gt;1), Channel handle toggles <span className="font-mono">Dialogue:</span>/<span className="font-mono">Comment:</span> before merge, and <span className="font-mono">preview_without_render</span> renders one exact frame with your main video.
                  </p>
                  <div className="flex flex-wrap items-center gap-4 pt-1">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-[#E6E9ED]">
                      <input
                        type="checkbox"
                        checked={showColabFraming}
                        onChange={(e) => setShowColabFraming(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#E86A33]"
                      />
                      <span>Show Main Video Framing in Colab cell</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-[#E6E9ED]">
                      <input
                        type="checkbox"
                        checked={showColabAudio}
                        onChange={(e) => setShowColabAudio(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#E86A33]"
                      />
                      <span>Show Audio settings in Colab cell</span>
                    </label>
                  </div>
                </div>
              )}
              {scriptTab === 'colab-one-go' && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {activeVideoStyle.rendererKind === 'tafsir-cinema' ? (
                      <p>
                        <span className="font-semibold text-[#F1C553]">Tafsir Cinema / EnginePY Colab Cell:</span>{' '}
                        {enginePyPlan
                          ? `Your active per-video plan (${enginePyPlan.profile.language.toUpperCase()} · ${enginePyPlan.media.duration.toFixed(1)}s · ${enginePyPlan.timeline.split_screen_segments.length} split(s) · ${enginePyPlan.timeline.gold_callouts.length} callout(s)) is embedded — zero Gemini API key needed in Colab.`
                          : 'Pure EnginePY renderer (zero VHS code). Run EnginePY Here (Helium) inside Themes -> Tafsir Cinema first to embed this video’s plan without needing an API key in Colab.'}
                      </p>
                    ) : (
                      <p>
                        Zero-edit Colab cell (<span className="font-mono">ass_shorts_one_go.py</span>): zero <span className="font-mono">#@param</span> fields, no embedded video, and no huge <span className="font-mono">EQ.ass</span> — Colab reads your video from Drive and generates EQ natively.
                      </p>
                    )}
                    {activeScriptSizeLabel && (
                      <span className="shrink-0 rounded border border-[#2E4D3B] bg-[#14231A] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#9CE3B8]">
                        {activeScriptSizeLabel}
                      </span>
                    )}
                  </div>
                  <label className="block space-y-1">
                    <span className="text-[10.5px] font-medium text-[#CBD2DC]">
                      Main video path in Google Drive ({activeVideoStyle.rendererKind === 'tafsir-cinema' ? 'pre-fills VIDEO_PATH in EnginePY' : 'baked into ONE-GO — no #@param needed'})
                    </span>
                    <input
                      type="text"
                      value={drivePaths.main ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDrivePaths((prev) => ({ ...prev, main: val }));
                      }}
                      placeholder={`/content/drive/MyDrive/ai_video_pipeline/folder/${mainMedia?.name || 'your_video.mp4'}`}
                      className="h-8 w-full rounded border border-[#323842] bg-[#111315] px-2.5 font-mono text-[11px] text-[#E6E9ED] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
                    />
                  </label>
                  {activeVideoStyle.rendererKind === 'tafsir-cinema' && !enginePyPlan && (
                    <p className="rounded border border-[#5A421D] bg-[#241B0E] px-2.5 py-1 text-[10.5px] text-[#F6B86B]">
                      Tip: each video (02.mp4, 03.mp4, ...) gets its own EnginePY plan. Open Themes -&gt; Tafsir Cinema to run EnginePY for this video or pick a saved plan from the Saved Video Plans drawer.
                    </p>
                  )}
                  {activeVideoStyle.rendererKind !== 'tafsir-cinema' && !hasRealAudio && (
                    <p className="rounded border border-[#5A421D] bg-[#241B0E] px-2.5 py-1 text-[10.5px] text-[#F6B86B]">
                      Audio extraction is not finished yet — NO .ass files are embedded in this ONE-GO cell. Colab will generate EQ.ass automatically from your Drive video.
                    </p>
                  )}
                </div>
              )}
              {scriptTab === 'face-track' &&
                'Standalone scale-aware FFmpeg + Python face-tracking engine (face_track_engine.py) with every recorded scene keyframe, adaptive zoom factor, and exact crop box auto-embedded.'}
              {scriptTab === 'ffmpeg' &&
                'Direct FFmpeg CLI command using the exported transparent cutout overlay PNG and your media files.'}
              {scriptTab === 'prompt' &&
                'Complete coordinates, colors, layers, and JSON specification ready to paste into any AI tool.'}
            </div>

            <pre className="studio-scroll max-h-[460px] overflow-auto bg-[#111315] p-4 font-mono text-[11px] leading-relaxed text-[#C9D1DC]">
              {activeScriptText}
            </pre>
          </section>
        )}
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

      {/* Google Drive Font Picker Modal */}
      {driveFontModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Import font from Google Drive"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setDriveFontModal(null)}
        >
          <div
            className="flex max-h-[80vh] w-full max-w-[460px] flex-col overflow-hidden rounded-xl border border-[#2E343D] bg-[#181B1F] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#262A30] px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-[#E6E9ED]">Import Font from Google Drive</h2>
                <p className="text-[11px] text-[#8B939E]">Downloads directly into your app <span className="font-mono">fonts/</span> folder.</p>
              </div>
              <button
                type="button"
                aria-label="Close Google Drive font picker"
                onClick={() => setDriveFontModal(null)}
                className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#323842] bg-[#111315] text-[#9AA2AE] hover:text-[#E6E9ED]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="studio-scroll flex-1 overflow-auto p-3 space-y-1.5">
              {driveFontModal.loading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9AA2AE]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#E86A33]" aria-hidden="true" />
                  <span>Listing fonts in Google Drive…</span>
                </div>
              ) : driveFontModal.files.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#8B939E]">
                  No .ttf, .otf, .ttc, or .woff font files found in Google Drive.
                </div>
              ) : (
                driveFontModal.files.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isBusyFont}
                    onClick={() => void handleImportDriveFont(item)}
                    className="flex w-full items-center justify-between gap-2 rounded-md border border-[#2E343D] bg-[#111315] px-3 py-2 text-left text-xs text-[#E6E9ED] hover:border-[#E86A33] disabled:opacity-50"
                  >
                    <span className="truncate font-medium">{item.name}</span>
                    {item.size && (
                      <span className="shrink-0 font-mono text-[10px] text-[#8B939E]">
                        {(Number(item.size) / 1024).toFixed(0)} KB
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      {/* Media URL / Google Drive Link Modal (for Background & Main slots) */}
      {mediaUrlModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Import ${mediaUrlModal.slot === 'bg' ? 'background' : 'main frame'} media from URL`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => !mediaUrlModal.loading && setMediaUrlModal(null)}
        >
          <div
            className="w-full max-w-[460px] overflow-hidden rounded-xl border border-[#2E343D] bg-[#181B1F] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#262A30] px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-[#E6E9ED]">
                  Import {mediaUrlModal.slot === 'bg' ? 'Background' : 'Main Frame'} from URL / Drive
                </h2>
                <p className="text-[11px] text-[#8B939E]">
                  Paste a direct video/image URL or a public Google Drive share link (max 100 MB).
                </p>
              </div>
              <button
                type="button"
                aria-label="Close URL import dialog"
                disabled={mediaUrlModal.loading}
                onClick={() => setMediaUrlModal(null)}
                className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#323842] bg-[#111315] text-[#9AA2AE] hover:text-[#E6E9ED] disabled:opacity-50"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleFetchMediaFromUrl();
              }}
              className="p-4 space-y-3"
            >
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[#CBD2DC]">Video or image URL</span>
                <input
                  type="url"
                  autoFocus
                  value={mediaUrlModal.url}
                  disabled={mediaUrlModal.loading}
                  onChange={(e) =>
                    setMediaUrlModal((prev) => (prev ? { ...prev, url: e.target.value, error: null } : null))
                  }
                  placeholder="https://drive.google.com/file/d/.../view or https://.../video.mp4"
                  className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-3 text-xs text-[#E6E9ED] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
                />
              </label>
              {mediaUrlModal.error && (
                <div
                  role="alert"
                  className="rounded border border-[#6E2D2C] bg-[#2B1718] px-3 py-2 text-[11px] leading-relaxed text-[#F4A6A3]"
                >
                  {mediaUrlModal.error}
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={mediaUrlModal.loading}
                  onClick={() => setMediaUrlModal(null)}
                  className="h-8 rounded-md border border-[#323842] bg-[#111315] px-3 text-xs font-medium text-[#CBD2DC] hover:bg-[#1E2228] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={mediaUrlModal.loading || !mediaUrlModal.url.trim()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#E86A33] px-4 text-xs font-semibold text-[#111315] hover:bg-[#F07A46] disabled:opacity-50"
                >
                  {mediaUrlModal.loading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      <span>Downloading…</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Load media</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Google Drive Video/Image Picker Modal (for Background & Main slots) */}
      {driveMediaModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Import ${driveMediaModal.slot === 'bg' ? 'background' : 'main frame'} media from Google Drive`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => !driveMediaModal.downloadingId && setDriveMediaModal(null)}
        >
          <div
            className="flex max-h-[82vh] w-full max-w-[500px] flex-col overflow-hidden rounded-xl border border-[#2E343D] bg-[#181B1F] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#262A30] px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-[#E6E9ED]">
                  Pick {driveMediaModal.slot === 'bg' ? 'Background' : 'Main Frame'} from Google Drive
                </h2>
                <p className="text-[11px] text-[#8B939E]">
                  Videos and images from your Drive load directly into the preview and <span className="font-mono">temp_audio/</span>.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close Google Drive media picker"
                disabled={Boolean(driveMediaModal.downloadingId)}
                onClick={() => setDriveMediaModal(null)}
                className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#323842] bg-[#111315] text-[#9AA2AE] hover:text-[#E6E9ED] disabled:opacity-50"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSearchDriveMedia(driveMediaModal.search);
              }}
              className="flex gap-1.5 border-b border-[#262A30] px-3 py-2.5"
            >
              <input
                type="text"
                value={driveMediaModal.search}
                onChange={(e) =>
                  setDriveMediaModal((prev) => (prev ? { ...prev, search: e.target.value } : null))
                }
                placeholder="Search Drive videos or images…"
                className="h-8 flex-1 rounded border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
              />
              <button
                type="submit"
                disabled={driveMediaModal.loading}
                className="h-8 rounded border border-[#323842] bg-[#1A1E24] px-3 text-xs font-medium text-[#E6E9ED] hover:bg-[#242A32] disabled:opacity-50"
              >
                Search
              </button>
            </form>
            {driveMediaModal.error && (
              <div role="alert" className="mx-3 mt-2 rounded border border-[#6E2D2C] bg-[#2B1718] px-3 py-2 text-[11px] text-[#F4A6A3]">
                {driveMediaModal.error}
              </div>
            )}
            <div className="studio-scroll flex-1 overflow-auto p-3 space-y-1.5">
              {driveMediaModal.loading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9AA2AE]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#E86A33]" aria-hidden="true" />
                  <span>Listing videos and images in Google Drive…</span>
                </div>
              ) : driveMediaModal.files.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#8B939E]">
                  No video or image files matched in Google Drive.
                </div>
              ) : (
                driveMediaModal.files.map((item) => {
                  const isVid = item.mimeType.startsWith('video/');
                  const isDownloading = driveMediaModal.downloadingId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={Boolean(driveMediaModal.downloadingId)}
                      onClick={() => void handleImportDriveMedia(item)}
                      className="flex w-full items-center justify-between gap-2.5 rounded-md border border-[#2E343D] bg-[#111315] px-3 py-2 text-left text-xs text-[#E6E9ED] hover:border-[#E86A33] disabled:opacity-60"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        {isDownloading ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#E86A33]" aria-hidden="true" />
                        ) : isVid ? (
                          <Film className="h-3.5 w-3.5 shrink-0 text-[#E86A33]" aria-hidden="true" />
                        ) : (
                          <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#9CE3B8]" aria-hidden="true" />
                        )}
                        <span className="truncate font-medium">{item.name}</span>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-[#8B939E]">
                        {item.size ? `${(Number(item.size) / (1024 * 1024)).toFixed(1)} MB` : isVid ? 'VIDEO' : 'IMAGE'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
