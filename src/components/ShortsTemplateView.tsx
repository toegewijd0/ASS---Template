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
  parseVideoStyleBlueprintJson,
  type VideoStyleBlueprint,
} from '../types/videoStyle';
import {
  buildRecordedFaceTrackPlan,
  generateFaceTrackEngineSnippet,
  parseGeneralDataJson,
  type ParsedFaceTrack,
} from '../utils/faceFraming';
import {
  downloadDriveFileAsBlobFile,
  type DriveMediaFile,
  getCachedDriveToken,
  listDriveFontFiles,
  listDriveVisualMediaFiles,
  signInToGoogleDrive,
} from '../utils/googleDrive';
import {
  type CustomMotionBgStyle,
  loadCustomMotionStyles,
  saveCustomMotionStyles,
} from '../utils/motionBackgrounds';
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
  type MediaDimensions,
  type MediaSourceHandle,
  ShortsTemplateCanvas,
  type ShortsTemplateCanvasHandle,
} from './ShortsTemplateCanvas';
import {
  type FinalizedSubtitleInfo,
  type InstalledCustomFont,
  ShortsTemplateInspector,
} from './ShortsTemplateInspector';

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
  onExtractAudioFromVideo: (file: File) => void;
  onDownloadShortsEqAss: () => void;
  getShortsEqAssText: (durationSec?: number) => string;
  onOpenColabTab: () => void;
}

type ExportScriptTab = 'windows-python' | 'launcher-bat' | 'colab-python' | 'face-track' | 'ffmpeg' | 'prompt';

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
  const [stylePresets, setStylePresets] = useState<StylePresetStore>(() =>
    loadStylePresetsFromStorage(),
  );
  useEffect(() => {
    saveStylePresetsToStorage(stylePresets);
  }, [stylePresets]);

  // Server app root, fonts dir & media saved inside temp_audio/ for zero-config PC Python runs
  const [appRoot, setAppRoot] = useState<string>('');
  const [fontsDir, setFontsDir] = useState<string>('');
  const [savedMediaPaths, setSavedMediaPaths] = useState<{ bg?: string; main?: string }>({});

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
  const [srtText, setSrtText] = useState('');
  const [srtError, setSrtError] = useState<string | null>(null);
  const [finalizedSubInfo, setFinalizedSubInfo] = useState<FinalizedSubtitleInfo | null>(null);
  const [finalizedAssText, setFinalizedAssText] = useState<string | null>(null);
  const [isFinalizingSubtitle, setIsFinalizingSubtitle] = useState(false);
  const [isGeneratingGeminiSrt, setIsGeneratingGeminiSrt] = useState(false);
  const [geminiSrtStatus, setGeminiSrtStatus] = useState<string | null>(null);
  const [geminiSrtError, setGeminiSrtError] = useState<string | null>(null);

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
  const [bgMusic, setBgMusic] = useState<{ name: string; savedPath?: string; file?: File } | null>(null);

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
    }),
    [template, savedMediaPaths, bgMedia, mainMedia, srtText, activeSubtitleStyleId, finalizedSubInfo, includeSubtitles, burnMode, faceTrack, bgMusic],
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
          ? { name: snap.bgMusicName, savedPath: snap.bgMusicSavedPath, file: undefined }
          : null,
      );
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

  // Sync saved uploaded .ass styles from disk (./styles/saved_styles.json) merged with localStorage
  useEffect(() => {
    let active = true;
    fetch('/api/subtitle-styles')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { styles?: SubtitleStyleTemplate[] } | null) => {
        if (!active || !Array.isArray(data?.styles) || data.styles.length === 0) return;
        setCustomSubtitleStyles((prev) => {
          const map = new Map<string, SubtitleStyleTemplate>();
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
      window.localStorage.setItem('ass_eq_subtitle_styles_v1', JSON.stringify(customSubtitleStyles));
    } catch {
      // ignore storage quota failures
    }
  }, [customSubtitleStyles]);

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
    async (slot: 'bg' | 'main', file: File, projectId?: string | null): Promise<string | null> => {
      try {
        const form = new FormData();
        form.append('media', file, file.name);
        if (projectId) form.append('projectId', projectId);
        const resp = await fetch('/api/save-temp-media', { method: 'POST', body: form });
        if (!resp.ok) return null;
        const data = (await resp.json()) as { savedPath?: string };
        if (data.savedPath) {
          setSavedMediaPaths((prev) => ({ ...prev, [slot]: data.savedPath }));
          return data.savedPath;
        }
        return null;
      } catch {
        return null;
      }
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
      if (isVideo && syncVideoAudio) {
        onExtractAudioFromVideo(file);
      }
    }
    if (!opts?.preSavedPath) {
      // Name the temp project folder after the folder containing the main video file
      // (falls back to sanitized filename stem when no directory path is available).
      const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const folderId =
        slot === 'main' ? deriveProjectIdFromMainVideo(relPath || opts?.preSavedPath, file.name) : undefined;
      const ensureProject =
        slot === 'main' && !activeProjectId
          ? createProject({ name: folderId || file.name.replace(/\.[^.]+$/, ''), id: folderId })
          : Promise.resolve<string | null>(activeProjectId);
      void ensureProject
        .then((pid) => saveMediaFileToTemp(slot, file, pid ?? undefined))
        .then((savedPath) => {
          if (savedPath) {
            setSlotNotice((prev) => ({
              ...prev,
              [slot]: `Saved for Python render: ${savedPath}`,
            }));
          }
        });
    }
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
      const resp = await fetch('/api/fetch-media-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: targetUrl, slot }),
      });
      if (!resp.ok) {
        const errPayload = await resp.json().catch(() => ({ error: 'Could not download media from URL.' }));
        throw new Error(errPayload.error || `Request failed (HTTP ${resp.status}).`);
      }
      const savedPath = resp.headers.get('X-Saved-Media-Path') || undefined;
      const filename = resp.headers.get('X-Media-Filename') || `${slot}_remote_media.mp4`;
      const mime = resp.headers.get('X-Media-Mime') || resp.headers.get('Content-Type') || 'video/mp4';
      const blob = await resp.blob();
      const file = new File([blob], filename, { type: mime });
      setMediaUrlModal(null);
      handleSelectMedia(slot, file, { preSavedPath: savedPath });
      showToast(`Loaded "${filename}" into ${slot === 'bg' ? 'background' : 'main frame'} slot.`);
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
    setDriveMediaModal((prev) => (prev ? { ...prev, downloadingId: item.id, error: null } : null));
    try {
      const file = await downloadDriveFileAsBlobFile(driveMediaModal.token, item);
      setDriveMediaModal(null);
      handleSelectMedia(slot, file);
      showToast(`Imported "${item.name}" from Google Drive into ${slot === 'bg' ? 'background' : 'main frame'}.`);
    } catch (err) {
      setDriveMediaModal((prev) =>
        prev
          ? {
              ...prev,
              downloadingId: null,
              error: err instanceof Error ? err.message : 'Failed to download file from Drive.',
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
    try {
      const text = await file.text();
      const parsed = parseGeneralDataJson(text, file.name);
      setFaceTrack(parsed);
      onTemplateChange({ videoFrameMode: 'auto-face' });
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'Invalid JSON file.');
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
        form.append('assText', mergedAssText);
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
      }),
    [srtText, activeSubtitleStyle, template.width, template.height, eqConfig.layer],
  );

  const mergedAssText = useMemo(() => {
    const eqAss = getShortsEqAssText(effectiveDuration);
    if (subtitleAssResult.cueCount === 0) return eqAss;
    return mergeAssDocuments({
      eqAss,
      subtitleAss: subtitleAssResult.fullAss,
      playResX: template.width,
      playResY: template.height,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getShortsEqAssText, subtitleAssResult, template.width, template.height, effectiveDuration]);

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

  const exportMeta = useMemo<ShortsExportMeta>(
    () => ({
      appRoot,
      fontsDir: fontsDir || undefined,
      bgFilename: bgMedia?.name,
      bgIsVideo: bgMedia?.type === 'video',
      savedBgPath: savedMediaPaths.bg,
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
      includeSubtitlesInRender: includeSubtitles && subtitleAssResult.cueCount > 0 && burnSubtitlesSelected,
      overlayFilename: `${formatSlug}_card_overlay_transparent.png`,
      assFilename: eqAssFilename,
      subtitleAssFilename: 'subtitle.ass',
      mergedAssFilename: 'merged_eq_and_subs.ass',
      outputFilename: `${formatSlug}_final_render.mp4`,
      projectId: activeProjectId ?? undefined,
      outputDir: template.outputDir || 'output',
      bgMusicFilename: bgMusic?.name,
      bgMusicSavedPath: bgMusic?.savedPath,
      assBurnMode: burnMode,
      includeColabFramingParams: showColabFraming,
      includeColabAudioParams: showColabAudio,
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
      faceTrack,
      recordedFaceTrack,
      includeAssInRender,
      includeSubtitles,
      subtitleAssResult.cueCount,
      eqAssFilename,
      activeCustomMotionStyle,
      formatSlug,
      activeVideoStyle,
      activeProjectId,
      bgMusic,
      burnMode,
      showColabFraming,
      showColabAudio,
      activeSubtitleStyle,
    ],
  );

  const windowsEngineCode = useMemo(
    () => generateWindowsRenderEngine(eqConfig, template, exportMeta),
    [eqConfig, template, exportMeta],
  );
  const launcherBatCode = useMemo(
    () => generateWindowsLauncherBat(DEFAULT_WINDOWS_PY_FILENAME, appRoot),
    [appRoot],
  );
  const colabEngineCode = useMemo(
    () => generateColabRenderEngine(eqConfig, template, exportMeta),
    [eqConfig, template, exportMeta],
  );
  const ffmpegCmd = useMemo(
    () => generateShortsFfmpegCommand(eqConfig, template, exportMeta, shellMode),
    [eqConfig, template, exportMeta, shellMode],
  );
  const aiPromptText = useMemo(
    () => generateShortsAiPrompt(eqConfig, template, exportMeta),
    [eqConfig, template, exportMeta],
  );

  const faceTrackEngineCode = useMemo(() => {
    if (!recordedFaceTrack) {
      return `# ASS EQ Studio — Face-Track Engine (face_track_engine.py)\n# Load a general_data.json file inside Layout -> Auto Face (or the Face Track button)\n# to record per-scene face coordinates, adaptive scale-matched zoom, and exact crop rectangles.\n`;
    }
    return generateFaceTrackEngineSnippet(recordedFaceTrack, {
      inputVideo: mainMedia?.name || 'main_video.mp4',
      outputVideo: `${formatSlug}_face_tracked.mp4`,
      fps: template.fps,
      preset: template.mainPreset,
      crf: template.mainCrf,
    });
  }, [recordedFaceTrack, mainMedia?.name, formatSlug, template.fps, template.mainPreset, template.mainCrf]);

  const activeScriptText =
    scriptTab === 'windows-python'
      ? windowsEngineCode
      : scriptTab === 'launcher-bat'
        ? launcherBatCode
        : scriptTab === 'colab-python'
          ? colabEngineCode
          : scriptTab === 'face-track'
            ? faceTrackEngineCode
            : scriptTab === 'ffmpeg'
              ? ffmpegCmd
              : aiPromptText;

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
      setCustomSubtitleStyles((prev) => [...prev, parsed]);
      setActiveSubtitleStyleId(parsed.id);
      setIncludeSubtitles(true);
      setFinalizedSubInfo(null);
      setFinalizedAssText(null);
      // Persist full .ass template (including code/template comments) to ./styles/
      fetch('/api/subtitle-styles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ style: parsed }),
      }).catch(() => undefined);
      showToast(
        parsed.hasKaraokeTemplate
          ? `Added karaoke template "${parsed.name}" (${parsed.templateSummary})`
          : `Added subtitle style "${parsed.name}"`,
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

  const handleGenerateGeminiSrt = async ({ file, language }: { file?: File; language: string }) => {
    setGeminiSrtError(null);
    setGeminiSrtStatus(null);
    setSrtError(null);

    const targetFile = file ?? mainMedia?.file;
    const savedMainPath = !file ? savedMediaPaths.main : undefined;
    if (!targetFile && !savedMainPath) {
      setGeminiSrtError('Load a main video/audio first or pick a file to transcribe.');
      return;
    }

    setIsGeneratingGeminiSrt(true);
    try {
      let resp: Response;
      if (savedMainPath && !file) {
        resp = await fetch('/api/generate-srt-gemini', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ savedPath: savedMainPath, language }),
        });
      } else {
        const form = new FormData();
        form.append('media', targetFile!, targetFile!.name);
        form.append('language', language);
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
      setGeminiSrtStatus(`Generated ${cueCount} cue${cueCount === 1 ? '' : 's'}${durNote}${savedNote}.`);
      showToast(`Gemini generated ${cueCount} SRT cue(s) — loaded into subtitle editor.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini SRT generation failed.';
      setGeminiSrtError(msg);
    } finally {
      setIsGeneratingGeminiSrt(false);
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
        const res = await saveFileToTemp('merged_eq_and_subs.ass', mergedAssText, 'utf8', activeProjectId);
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

  /** Explicit EQ .ass generation: writes the EQ .ass (incl. Channel handle line) into the temp project folder. */
  const handleGenerateEqAss = async () => {
    setIsGeneratingEqAss(true);
    setEqAssStatus(null);
    try {
      const saved = await saveFileToTemp(eqAssFilename, getShortsEqAssText(effectiveDuration), 'utf8', activeProjectId);
      if (!saved) {
        throw new Error('Could not save the EQ .ass file.');
      }
      setEqAssSavedPath(saved);
      setEqAssStatus('EQ .ass generated (equalizer Dialogue lines + dedicated Channel handle line) and saved into the temp project folder.');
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
      setSubtitleAssStatus(`subtitle.ass generated (${subtitleAssResult.cueCount} cues · ${activeSubtitleStyle.styleName}) and saved into the temp project folder.`);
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
      const saved = await saveFileToTemp('merged_eq_and_subs.ass', mergedAssText, 'utf8', activeProjectId);
      if (!saved) {
        throw new Error('Could not save merged_eq_and_subs.ass into the temp project folder.');
      }
      setMergedAssSavedPath(saved);
      setMergedAssStatus('merged_eq_and_subs.ass generated (EQ + subtitles combined) and saved into the temp project folder.');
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

  const handleUploadBgMusic = async (file: File) => {
    try {
      const form = new FormData();
      form.append('media', file, file.name);
      if (activeProjectId) form.append('projectId', activeProjectId);
      const resp = await fetch('/api/save-temp-media', { method: 'POST', body: form });
      const payload = (await resp.json().catch(() => ({}))) as { savedPath?: string; error?: string };
      if (!resp.ok) throw new Error(payload.error || 'Could not save the music file.');
      setBgMusic({ name: file.name, savedPath: payload.savedPath, file });
      showToast(`Background music "${file.name}" saved${payload.savedPath ? `: ${payload.savedPath}` : ''}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Background music upload failed.');
    }
  };

  const handleClearBgMusic = () => {
    setBgMusic(null);
    showToast('Background music removed.');
  };

  const handleGenerateRenderCodeZone = async () => {
    setZoneGeneratedAt(new Date().toLocaleTimeString());
    setZoneOpen(true);

    const burnEq = template.showEqualizer && includeAssInRender;
    const burnSub = includeSubtitles && subtitleAssResult.cueCount > 0;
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
      if (burnSub) {
        const subSaved = await saveFileToTemp('subtitle.ass', subtitleAssResult.fullAss, 'utf8', activeProjectId);
        if (subSaved) saved.push(subSaved);
        let mergedSaved: string | undefined;
        if (burnEq) {
          const ms = await saveFileToTemp('merged_eq_and_subs.ass', mergedAssText, 'utf8', activeProjectId);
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
        const ovSaved = await saveFileToTemp('shorts_card_overlay_transparent.png', overlayUrl, 'base64', activeProjectId);
        if (ovSaved) saved.push(ovSaved);
      }
    } catch {
      // Ignore save errors on static/offline environments; code still generates cleanly
    }
    setSavedTempPaths(saved);
    const burnLabel =
      burnEq && burnSub
        ? 'EQ + Subtitles'
        : burnEq
          ? 'EQ only'
          : burnSub
            ? 'Subtitles only'
            : 'no .ass burn';
    showToast(`Generated render code (${burnLabel}) · ${saved.length} asset(s) ready in temp_audio/.`);

    window.setTimeout(() => {
      codeZoneRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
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
          pyCode: windowsEngineCode,
          batCode: launcherBatCode,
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
            The live preview stays pinned as you scroll the right sidebar. Switch whole-video styles in{' '}
            <span className="font-mono text-[#CBD2DC]">Styles</span>, pick a{' '}
            <span className="font-mono text-[#CBD2DC]">Motion Graphic</span> background or upload media,
            and adjust <span className="font-mono text-[#CBD2DC]">EQ X/Y</span> placement or format resolution anytime.
          </p>
        </div>
        <div className="font-mono text-xs text-[#8B939E] tabular-nums">
          {template.width}×{template.height} ·{' '}
          {activeVideoStyle.rendererKind === 'vhs-grunge' ? (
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

      {/* 2-column workspace: STICKY left preview + scrollable right inspector */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_356px] lg:items-start">
        <div className="min-w-0 space-y-3 lg:sticky lg:top-[72px] lg:self-start">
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
            effectiveDuration={effectiveDuration}
            videoStyle={activeVideoStyle}
            finalizedSubtitleAss={includeSubtitles ? finalizedAssText : null}
            subtitleFontRevision={subtitleFontRevision}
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

        </div>

        <ShortsTemplateInspector
          template={template}
          faceTrack={faceTrack}
          renderDuration={renderDuration}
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
            setCustomSubtitleStyles((prev) => prev.filter((s) => s.id !== id));
            fetch(`/api/subtitle-styles/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => undefined);
            if (activeSubtitleStyleId === id) {
              setActiveSubtitleStyleId(BUILT_IN_SUBTITLE_STYLES[0].id);
            }
            setFinalizedSubInfo(null);
            setFinalizedAssText(null);
          }}
          onToggleIncludeSubtitles={setIncludeSubtitles}
          onSrtTextChange={(txt) => {
            setSrtText(txt);
            setFinalizedSubInfo(null);
            setFinalizedAssText(null);
            if (txt.trim()) setIncludeSubtitles(true);
          }}
          onUploadSrtFile={(file) => void handleUploadSrtFile(file)}
          onDownloadSubtitleAss={() => downloadTextFile(subtitleAssResult.fullAss, 'subtitle.ass')}
          onDownloadMergedAss={() => downloadTextFile(mergedAssText, 'merged_eq_and_subs.ass')}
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
          onUploadBgMusic={(file) => void handleUploadBgMusic(file)}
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
          faceTrackEngineSnippet={faceTrackEngineCode}
          appRoot={appRoot}
          onCopyText={(text, label) => void handleCopyText(label, text)}
          onDownloadText={(content, filename) => downloadTextFile(content, filename)}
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
              App root:{' '}
              <span className="font-mono text-[#CBD2DC]">{appRoot || '(detected automatically)'}</span>
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[#CBD2DC]">
              <span className="font-medium text-[#8B939E]">Burn in render:</span>
              {([
                { id: 'merged', label: 'Merged (EQ + Subs)' },
                { id: 'eq', label: 'EQ .ass' },
                { id: 'subs', label: 'Subs .ass' },
                { id: 'none', label: 'No burn' },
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
                      downloadTextFile(activeScriptText, 'ass_shorts_colab.py');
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
