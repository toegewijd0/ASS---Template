import { AlertTriangle, ArrowDown, ArrowUp, Camera, Check, ChevronDown, ChevronRight, CloudUpload, Copy, Download, Eye, EyeOff, FileArchive, FileJson, FolderOpen, Link2, Loader2, Music, Plus, RotateCcw, Scissors, Search, Sparkles, Trash2, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  adaptTemplateForResolution,
  type AiBgProvider,
  type AutoFaceEngine,
  type BackgroundLayer,
  type BackgroundMode,
  type BgBlendMode,
  type MediaFitMode,
  type ShortsTemplateConfig,
  VIDEO_FORMAT_PRESETS,
  X264_PRESETS,
  type X264Preset,
} from '../types/template';
import {
  DriveAuthError,
  getCachedDriveToken,
  signInToGoogleDrive,
  uploadMediaToDriveBank,
} from '../utils/googleDrive';
import { isVhsRendererKind, type VideoStyleBlueprint } from '../types/videoStyle';
import type { ParsedFaceTrack, RecordedFaceTrackPlan } from '../utils/faceFraming';
import { extractSrtFromJsonText, type ExtractedSrtResult } from '../utils/jsonSrtExtractor';
import {
  CUSTOM_STYLE_EXAMPLE_JS,
  CUSTOM_STYLE_EXAMPLE_PY,
  type CustomMotionBgStyle,
  drawMotionBackground,
  MOTION_BG_PRESETS,
  MOTION_THUMB_DURATION_SEC,
  MOTION_THUMB_HEIGHT,
  MOTION_THUMB_WIDTH,
  type MotionBgPreset,
  validateAndBuildCustomStyle,
} from '../utils/motionBackgrounds';
import { generateBatchBgPrerenderScript } from '../utils/motionBatchPrerender';
import type { BgMusicSmartMode, MusicDynamicsPlan } from '../utils/musicDynamics';
import type { SidebarSectionId, StylePresetStore } from '../utils/stylePresets';
import { clampSplitWordsCount, splitSrtByWordsMasaf } from '../utils/masafSplitLine';
import type { SubtitleStyleTemplate } from '../utils/subtitles';
import {
  type ChannelAssPreset,
  parseChannelAssPreset,
} from '../utils/channelAss';
import type {
  AiEditorMemoryStore,
  AiEditorSuggestion,
  SavedTransitionPreset,
  TimelineTransitionMarker,
} from '../types/transitions';
import type { DirectorEdlPlan } from '../types/aiCatalog';
import { AiEditorPanel } from './AiEditorPanel';
import {
  generateTafsirCinemaColabCell,
  generateTafsirCinemaPythonEngine,
  TAFSIR_CINEMA_PY_FILENAME,
} from '../utils/tafsirCinemaEngine';
import {
  ENGINE_PY_FILENAME,
  generateEnginePyColabCell,
  generateEnginePyScript,
} from '../utils/enginePy';
import { validateEnginePyPlan, type EnginePyPlan } from '../types/enginePy';
import { formatEnginePySummary } from '../utils/enginePyRunner';

export type InspectorSubTab = 'styles' | 'layout' | 'background' | 'audio' | 'subtitles' | 'face' | 'ai-editor';

export interface InstalledCustomFont {
  filename: string;
  family: string;
  sizeBytes: number;
  url: string;
}

export interface FinalizedSubtitleInfo {
  savedPath: string;
  mergedPath?: string;
  cueCount: number;
  styleName: string;
  timestamp: string;
  usedKaraokeEngine?: boolean;
  appliedFxCount?: number;
  rtlCorrectedCount?: number;
  rescaledFrom?: { x: number; y: number };
  requiredFonts?: string[];
  missingFonts?: string[];
}

export interface BgMusicAiPlan {
  conceptSummary: string;
  mood: string;
  genre: string;
  bpmRange: string;
  instruments: string[];
  mozartPrompt: string;
  searchQueries: string[];
  source?: string;
  updatedAt?: string;
  videoTitle?: string;
}

interface ShortsTemplateInspectorProps {
  template: ShortsTemplateConfig;
  faceTrack: ParsedFaceTrack | null;
  renderDuration: number;
  videoDurationSec?: number;
  customMotionStyles: CustomMotionBgStyle[];
  onAddCustomMotionStyle: (style: CustomMotionBgStyle) => void;
  onDeleteCustomMotionStyle: (id: string) => void;
  subtitleStyles: SubtitleStyleTemplate[];
  activeSubtitleStyleId: string;
  includeSubtitles: boolean;
  srtText: string;
  srtCueCount: number;
  srtError: string | null;
  finalizedSubInfo: FinalizedSubtitleInfo | null;
  isFinalizingSubtitle: boolean;
  onFinalizeSubtitle: () => void;
  onChange: (patch: Partial<ShortsTemplateConfig>) => void;
  onReset: () => void;
  onUploadFaceJson: () => void;
  onSelectSubtitleStyle: (id: string) => void;
  onUploadAssStyleFile: (file: File) => void;
  onDeleteSubtitleStyle: (id: string) => void;
  onToggleIncludeSubtitles: (enabled: boolean) => void;
  rtlCorrectionAllLines: boolean;
  onToggleRtlCorrectionAllLines: (enabled: boolean) => void;
  onSrtTextChange: (text: string) => void;
  onUploadSrtFile: (file: File) => void;
  onDownloadSubtitleAss: () => void;
  onDownloadMergedAss: () => void;
  // Explicit "Generate EQ .ass", "Generate subtitle.ass", and "Generate merged.ass" buttons
  onGenerateEqAss?: () => void;
  isGeneratingEqAss?: boolean;
  eqAssStatus?: string | null;
  eqAssSavedPath?: string | null;
  onGenerateSubtitleAss?: () => void;
  isGeneratingSubtitleAss?: boolean;
  subtitleAssStatus?: string | null;
  subtitleAssSavedPath?: string | null;
  onGenerateMergedAss?: () => void;
  isGeneratingMergedAss?: boolean;
  mergedAssStatus?: string | null;
  mergedAssSavedPath?: string | null;
  // Background music (Audio sub-tab)
  bgMusicName?: string | null;
  bgMusicDriveColabPath?: string | null;
  onBgMusicDrivePathChange?: (path: string) => void;
  isUploadingBgMusicToDrive?: boolean;
  bgMusicDriveStatus?: string | null;
  bgMusicDriveError?: string | null;
  onUploadBgMusicToDrive?: () => void;
  bgMusicPlan?: BgMusicAiPlan | null;
  bgMusicPlanPath?: string | null;
  isAnalyzingBgMusic?: boolean;
  bgMusicPlanError?: string | null;
  onAnalyzeSrtForBgMusic?: () => void;
  bgMusicDynamicsPlan?: MusicDynamicsPlan | null;
  bgMusicDynamicsPath?: string | null;
  isGeneratingMusicDynamics?: boolean;
  bgMusicDynamicsError?: string | null;
  onGenerateMusicDynamics?: () => void;
  onClearMusicDynamics?: () => void;
  activeProjectId?: string | null;
  savedMainPath?: string | null;
  mainDriveColabPath?: string;
  enginePyPlan?: EnginePyPlan | null;
  onChangeEnginePyPlan?: (plan: EnginePyPlan | null) => void;
  enginePyIncludeBumper?: boolean;
  onChangeEnginePyIncludeBumper?: (next: boolean) => void;
  onUploadBgMusic?: (file: File) => void;
  onAttachGeneratedBgMusic?: (item: {
    name: string;
    savedPath?: string;
    directUrl?: string;
    directExt?: string;
    keyEnv?: string;
    title?: string;
  }) => void;
  onClearBgMusic?: () => void;
  onLoadSrtFromJson?: (srtText: string, sourceField: string, cueCount: number) => void;
  mainMediaName?: string | null;
  isGeneratingGeminiSrt?: boolean;
  geminiSrtStatus?: string | null;
  geminiSrtError?: string | null;
  onGenerateGeminiSrt?: (options: { file?: File; language: string; maxWordsPerLine?: number }) => void;
  fontsDir: string;
  customFonts: InstalledCustomFont[];
  isBusyFont: boolean;
  fontError: string | null;
  fontStatus: string | null;
  onUploadFontFiles: (files: FileList | File[]) => void;
  onFetchFontFromUrl: (url: string) => void;
  onPickFontFromDrive: () => void;
  onDeleteFont: (filename: string) => void;
  // Whole-video style blueprints (Styles sub-tab)
  videoStyles: VideoStyleBlueprint[];
  onSelectVideoStyle: (styleId: string) => void;
  onAddVideoStyleJson: (rawJson: string) => Promise<void> | void;
  onUploadVideoStyleZip: (file: File) => Promise<void> | void;
  onDeleteVideoStyle: (id: string) => void;
  videoStyleError?: string | null;
  videoStyleStatus?: string | null;
  isBusyVideoStyle?: boolean;
  // Per-style presets (editable Default + custom JSON presets) & section resets
  stylePresets?: StylePresetStore;
  onResetSection?: (sectionId: SidebarSectionId) => void;
  onSaveStyleDefault?: (styleId: string) => void;
  onResetStyleDefault?: (styleId: string) => void;
  onApplyStylePreset?: (values: ShortsTemplateConfig, label: string) => void;
  onAddStylePreset?: (styleId: string, name: string) => void;
  onUpdateStylePreset?: (styleId: string, presetId: string) => void;
  onDeleteStylePreset?: (styleId: string, presetId: string) => void;
  onExportStylePresets?: () => void;
  onImportStylePresets?: (rawJson: string) => void;
  // Scale-aware recorded face tracking + batch bg pre-render helpers
  recordedFaceTrack?: RecordedFaceTrackPlan | null;
  faceTrackEngineSnippet?: string;
  appRoot?: string;
  onCopyText?: (text: string, label: string) => void;
  onDownloadText?: (content: string, filename: string) => void;
  // Update #5 & #6: Speaker reference frame snap, Face Track builder & AI stock background apply
  currentTime?: number;
  speakerRefThumbUrl?: string | null;
  onSnapSpeakerFrame?: () => void;
  onClearSpeakerFrame?: () => void;
  sampleFraming?: { offsetX: number; offsetY: number; zoom: number; headroomBias: number } | null;
  onUseCurrentFramingAsSample?: () => void;
  onCreateFaceTrackJson?: () => void;
  isCreatingFaceJson?: boolean;
  faceJsonStatus?: string | null;
  faceJsonError?: string | null;
  faceJsonSavedPath?: string | null;
  faceJobPercent?: number | null;
  faceJobLogs?: string[];
  rawFaceJsonText?: string | null;
  onClearFaceTrack?: () => void;
  onApplyAiBackground?: (candidate: {
    downloadUrl: string;
    title: string;
    ext: string;
    kind: 'video' | 'image';
    provider: string;
    recommendedBlur?: number;
    recommendedDim?: number;
  }) => Promise<void> | void;
  // Standalone channel.ass presets & group controls
  channelPresets?: ChannelAssPreset[];
  activeChannelPreset?: ChannelAssPreset | null;
  onSelectChannelPreset?: (presetId: string) => void;
  onSaveChannelPreset?: (preset: ChannelAssPreset) => Promise<void> | void;
  onDeleteChannelPreset?: (presetId: string) => Promise<void> | void;
  onDownloadChannelAss?: () => void;
  // Transitions & Ai-Editor
  transitionsBank?: SavedTransitionPreset[];
  transitionMarkers?: TimelineTransitionMarker[];
  edlPlan?: DirectorEdlPlan | null;
  onApplyEdlPlan?: (plan: DirectorEdlPlan) => void;
  onClearEdlPlan?: () => void;
  aiEditorMemory?: AiEditorMemoryStore;
  capturePreviewFrame?: () => string | null;
  onSeekTime?: (timeSec: number) => void;
  onAddTransitionMarker?: (timeSec: number, tag?: string, note?: string) => void;
  onApplyAiZoom?: (zoom: number, timeSec: number) => void;
  onRecordAiEditorFeedback?: (input: {
    suggestion: AiEditorSuggestion;
    rating: 'good' | 'bad';
    note?: string;
    applied?: boolean;
  }) => void;
  onDeleteAiEditorFeedback?: (entryId: string) => void;
  onClearAiEditorMemory?: () => void;
}

const SUB_TABS: Array<{ id: InspectorSubTab; label: string }> = [
  { id: 'styles', label: 'Themes' },
  { id: 'layout', label: 'Layout' },
  { id: 'background', label: 'Bg' },
  { id: 'audio', label: 'Audio' },
  { id: 'subtitles', label: 'Subs' },
  { id: 'face', label: 'Face' },
  { id: 'ai-editor', label: 'Ai-Editor' },
];

export function ShortsTemplateInspector({
  template,
  faceTrack,
  renderDuration,
  videoDurationSec,
  customMotionStyles,
  onAddCustomMotionStyle,
  onDeleteCustomMotionStyle,
  subtitleStyles,
  activeSubtitleStyleId,
  includeSubtitles,
  srtText,
  srtCueCount,
  srtError,
  finalizedSubInfo,
  isFinalizingSubtitle,
  onFinalizeSubtitle,
  onChange,
  onReset,
  onUploadFaceJson,
  onSelectSubtitleStyle,
  onUploadAssStyleFile,
  onDeleteSubtitleStyle,
  onToggleIncludeSubtitles,
  rtlCorrectionAllLines,
  onToggleRtlCorrectionAllLines,
  onSrtTextChange,
  onUploadSrtFile,
  onDownloadSubtitleAss,
  onDownloadMergedAss,
  onGenerateEqAss,
  isGeneratingEqAss,
  eqAssStatus,
  eqAssSavedPath,
  onGenerateSubtitleAss,
  isGeneratingSubtitleAss,
  subtitleAssStatus,
  subtitleAssSavedPath,
  onGenerateMergedAss,
  isGeneratingMergedAss,
  mergedAssStatus,
  mergedAssSavedPath,
  bgMusicName,
  bgMusicDriveColabPath,
  onBgMusicDrivePathChange,
  isUploadingBgMusicToDrive = false,
  bgMusicDriveStatus,
  bgMusicDriveError,
  onUploadBgMusicToDrive,
  bgMusicPlan,
  bgMusicPlanPath,
  isAnalyzingBgMusic = false,
  bgMusicPlanError,
  onAnalyzeSrtForBgMusic,
  bgMusicDynamicsPlan,
  bgMusicDynamicsPath,
  isGeneratingMusicDynamics = false,
  bgMusicDynamicsError,
  onGenerateMusicDynamics,
  onClearMusicDynamics,
  activeProjectId,
  onUploadBgMusic,
  onAttachGeneratedBgMusic,
  onClearBgMusic,
  onLoadSrtFromJson,
  mainMediaName,
  isGeneratingGeminiSrt,
  geminiSrtStatus,
  geminiSrtError,
  onGenerateGeminiSrt,
  fontsDir,
  customFonts,
  isBusyFont,
  fontError,
  fontStatus,
  onUploadFontFiles,
  onFetchFontFromUrl,
  onPickFontFromDrive,
  onDeleteFont,
  videoStyles,
  onSelectVideoStyle,
  onAddVideoStyleJson,
  onUploadVideoStyleZip,
  onDeleteVideoStyle,
  videoStyleError,
  videoStyleStatus,
  isBusyVideoStyle,
  stylePresets,
  onResetSection,
  onSaveStyleDefault,
  onResetStyleDefault,
  onApplyStylePreset,
  onAddStylePreset,
  onUpdateStylePreset,
  onDeleteStylePreset,
  onExportStylePresets,
  onImportStylePresets,
  recordedFaceTrack,
  faceTrackEngineSnippet,
  appRoot,
  onCopyText,
  onDownloadText,
  currentTime = 0,
  speakerRefThumbUrl,
  onSnapSpeakerFrame,
  onClearSpeakerFrame,
  sampleFraming,
  onUseCurrentFramingAsSample,
  onCreateFaceTrackJson,
  isCreatingFaceJson = false,
  faceJsonStatus,
  faceJsonError,
  faceJsonSavedPath,
  faceJobPercent = null,
  faceJobLogs = [],
  rawFaceJsonText,
  onClearFaceTrack,
  onApplyAiBackground,
  channelPresets = [],
  activeChannelPreset = null,
  onSelectChannelPreset,
  onSaveChannelPreset,
  onDeleteChannelPreset,
  onDownloadChannelAss,
  transitionsBank = [],
  transitionMarkers = [],
  edlPlan = null,
  onApplyEdlPlan,
  onClearEdlPlan,
  aiEditorMemory = { entries: [], updatedAt: '' },
  capturePreviewFrame,
  onSeekTime,
  onAddTransitionMarker,
  onApplyAiZoom,
  onRecordAiEditorFeedback,
  onDeleteAiEditorFeedback,
  onClearAiEditorMemory,
  savedMainPath,
  mainDriveColabPath = '',
  enginePyPlan = null,
  onChangeEnginePyPlan,
  enginePyIncludeBumper = false,
  onChangeEnginePyIncludeBumper,
}: ShortsTemplateInspectorProps) {
  const [subTab, setSubTab] = useState<InspectorSubTab>('layout');
  const [showChannelPasteBox, setShowChannelPasteBox] = useState(false);
  const [channelPasteName, setChannelPasteName] = useState('');
  const [channelPasteAss, setChannelPasteAss] = useState('');
  const [channelPasteError, setChannelPasteError] = useState<string | null>(null);
  const [channelPasteStatus, setChannelPasteStatus] = useState<string | null>(null);
  // Update #5 AI tab state
  const [aiProviders, setAiProviders] = useState<
    Array<{
      id: string;
      label: string;
      supportsVideo: boolean;
      supportsImage: boolean;
      requiresKey: boolean;
      envVar: string | null;
      configured: boolean;
      note: string;
    }>
  >([]);
  const [aiGeminiConfigured, setAiGeminiConfigured] = useState<boolean | null>(null);
  const [aiTranscriptionModel, setAiTranscriptionModel] = useState<string>('gemini-helium');
  const [aiTopicHint, setAiTopicHint] = useState('');
  const [aiSearchQuery, setAiSearchQuery] = useState('');
  const [aiPlan, setAiPlan] = useState<{
    themeSummary: string;
    atmosphere: string;
    colorPalette: string[];
    searchQueries: string[];
    recommendedBlur: number;
    recommendedDim: number;
    rationale: string;
  } | null>(null);
  const [aiCandidates, setAiCandidates] = useState<
    Array<{
      id: string;
      provider: string;
      kind: 'video' | 'image';
      title: string;
      previewUrl: string;
      downloadUrl: string;
      width?: number;
      height?: number;
      durationSec?: number;
      ext: string;
    }>
  >([]);
  const [aiWarnings, setAiWarnings] = useState<string[]>([]);
  const [aiBusyPlan, setAiBusyPlan] = useState(false);
  const [aiBusySearch, setAiBusySearch] = useState(false);
  const [aiApplyingId, setAiApplyingId] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [tafsirIncludeBumperLocal, setTafsirIncludeBumperLocal] = useState(false);
  const tafsirIncludeBumper = onChangeEnginePyIncludeBumper ? enginePyIncludeBumper : tafsirIncludeBumperLocal;
  const setTafsirIncludeBumper = onChangeEnginePyIncludeBumper ?? setTafsirIncludeBumperLocal;
  const [tafsirCopiedColab, setTafsirCopiedColab] = useState(false);
  const [enginePyPlanOnly, setEnginePyPlanOnly] = useState(true);
  const [enginePyCopiedColab, setEnginePyCopiedColab] = useState(false);
  const [enginePyUseCreditHints, setEnginePyUseCreditHints] = useState(false);
  const [enginePyWordJsonName, setEnginePyWordJsonName] = useState<string | null>(null);
  const [enginePyWordJsonText, setEnginePyWordJsonText] = useState<string>('');
  const [enginePyRunning, setEnginePyRunning] = useState(false);
  const [enginePyError, setEnginePyError] = useState<string | null>(null);
  const [enginePyResult, setEnginePyResult] = useState<{
    plan: EnginePyPlan;
    summary: string;
    savedPath: string;
    signalMode: 'server_video_full' | 'srt_and_face';
    elapsedMs: number;
  } | null>(null);
  const [enginePyCopiedPlan, setEnginePyCopiedPlan] = useState(false);
  const [enginePyCopiedRenderCell, setEnginePyCopiedRenderCell] = useState(false);
  const [savedPlansDrawerOpen, setSavedPlansDrawerOpen] = useState(true);
  const [savedPlansLoading, setSavedPlansLoading] = useState(false);
  const [savedPlansList, setSavedPlansList] = useState<
    Array<{
      id: string;
      label: string;
      source: 'project' | 'history' | 'latest';
      relPath: string;
      projectId: string | null;
      modifiedAt: number;
      deletable: boolean;
      language: string;
      direction: 'rtl' | 'ltr';
      topicDomain: string;
      durationSec: number;
      cueCount: number;
      splitCount: number;
      bwSharePct: number;
      calloutCount: number;
      dissolveCount: number;
    }>
  >([]);
  const [loadingPlanRelPath, setLoadingPlanRelPath] = useState<string | null>(null);
  const enginePyWordInputRef = useRef<HTMLInputElement | null>(null);
  const enginePyPlanInputRef = useRef<HTMLInputElement | null>(null);

  const activeEnginePyPlan = enginePyPlan ?? enginePyResult?.plan ?? null;

  const refreshSavedEnginePyPlans = async () => {
    setSavedPlansLoading(true);
    try {
      const resp = await fetch('/api/enginepy/plans');
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        ok?: boolean;
        plans?: typeof savedPlansList;
      };
      if (data.ok && Array.isArray(data.plans)) {
        setSavedPlansList(data.plans);
      }
    } catch {
      // Ignore transient list errors
    } finally {
      setSavedPlansLoading(false);
    }
  };

  const enginePyCurrentRenderer = (videoStyles.find((s) => s.id === template.videoStyleId) ?? videoStyles[0])?.rendererKind;
  useEffect(() => {
    if (enginePyCurrentRenderer !== 'tafsir-cinema') return;
    void refreshSavedEnginePyPlans();
  }, [enginePyCurrentRenderer, activeProjectId]);

  const handleLoadSavedEnginePyPlan = async (relPath: string) => {
    setEnginePyError(null);
    setLoadingPlanRelPath(relPath);
    try {
      const resp = await fetch(`/api/enginepy/plan?relPath=${encodeURIComponent(relPath)}`);
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        plan?: EnginePyPlan;
        summary?: string;
        relPath?: string;
      };
      if (!resp.ok || !data.plan) {
        throw new Error(data.error || 'Could not load saved plan.');
      }
      onChangeEnginePyPlan?.(data.plan);
      setEnginePyResult({
        plan: data.plan,
        summary: data.summary || formatEnginePySummary(data.plan),
        savedPath: data.relPath || relPath,
        signalMode: data.plan.media.silence_count > 0 ? 'server_video_full' : 'srt_and_face',
        elapsedMs: 0,
      });
    } catch (err) {
      setEnginePyError(err instanceof Error ? err.message : 'Failed to load saved plan.');
    } finally {
      setLoadingPlanRelPath(null);
    }
  };

  const handleDeleteSavedEnginePyPlan = async (relPath: string) => {
    try {
      const resp = await fetch(`/api/enginepy/plan?relPath=${encodeURIComponent(relPath)}`, {
        method: 'DELETE',
      });
      if (resp.ok) {
        setSavedPlansList((prev) => prev.filter((item) => item.relPath !== relPath));
      }
    } catch {
      // Ignore delete error
    }
  };

  const handleImportEnginePyPlanJson = (rawText: string) => {
    setEnginePyError(null);
    try {
      const parsed = JSON.parse(rawText);
      const checked = validateEnginePyPlan(parsed);
      if (!checked.ok || !checked.plan) {
        throw new Error(checked.errors[0] || 'Invalid enginepy.v1 JSON schema.');
      }
      onChangeEnginePyPlan?.(checked.plan);
      setEnginePyResult({
        plan: checked.plan,
        summary: formatEnginePySummary(checked.plan),
        savedPath: 'imported enginepy_plan.json',
        signalMode: checked.plan.media.silence_count > 0 ? 'server_video_full' : 'srt_and_face',
        elapsedMs: 0,
      });
    } catch (err) {
      setEnginePyError(err instanceof Error ? err.message : 'Failed to parse EnginePY plan JSON.');
    }
  };

  const handleRunEnginePyInStudio = async () => {
    setEnginePyError(null);
    if (!srtText.trim() && !savedMainPath) {
      setEnginePyError(
        'Load an SRT subtitle file in the Subs tab (or upload a video to the Studio server) first, then click Run EnginePY Here.',
      );
      return;
    }
    setEnginePyRunning(true);
    try {
      const resp = await fetch('/api/enginepy/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          srtText,
          transcriptionJsonText: enginePyWordJsonText || undefined,
          faceTrack: faceTrack ?? undefined,
          savedMainPath: savedMainPath || undefined,
          sourceVideoName: mainMediaName || undefined,
          activeProjectId: activeProjectId || undefined,
          durationSec: videoDurationSec || renderDuration || undefined,
          width: template.width,
          height: template.height,
          fps: template.fps,
          title: enginePyUseCreditHints ? template.outroTitle || undefined : undefined,
          subtitle: enginePyUseCreditHints ? template.handleText || undefined : undefined,
          dateLabel: enginePyUseCreditHints ? template.outroDate || undefined : undefined,
          model: 'gemini-helium',
          includeBrandBumper: tafsirIncludeBumper,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        plan?: EnginePyPlan;
        summary?: string;
        savedPath?: string;
        signalMode?: 'server_video_full' | 'srt_and_face';
        elapsedMs?: number;
      };
      if (!resp.ok || !data.plan) {
        throw new Error(data.error || `EnginePY failed (${resp.status}).`);
      }
      onChangeEnginePyPlan?.(data.plan);
      setEnginePyResult({
        plan: data.plan,
        summary: data.summary || formatEnginePySummary(data.plan),
        savedPath: data.savedPath || 'output/enginepy_plan.json',
        signalMode: data.signalMode || 'srt_and_face',
        elapsedMs: data.elapsedMs || 0,
      });
      void refreshSavedEnginePyPlans();
    } catch (err) {
      setEnginePyError(err instanceof Error ? err.message : 'EnginePY run failed.');
    } finally {
      setEnginePyRunning(false);
    }
  };

  useEffect(() => {
    if (subTab !== 'ai-editor') return;
    let active = true;
    fetch('/api/ai/providers')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: {
        providers?: typeof aiProviders;
        geminiConfigured?: boolean;
        transcriptionModel?: string;
      } | null) => {
        if (!active || !data) return;
        if (Array.isArray(data.providers)) setAiProviders(data.providers);
        if (typeof data.geminiConfigured === 'boolean') setAiGeminiConfigured(data.geminiConfigured);
        if (data.transcriptionModel) setAiTranscriptionModel(data.transcriptionModel);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [subTab]);

  const handleAiSearch = async (queryOverride?: string) => {
    const q = (queryOverride ?? aiSearchQuery).trim();
    if (!q) {
      setAiError('Enter a search query or run "Analyze Mood" first.');
      return;
    }
    setAiError(null);
    setAiWarnings([]);
    setAiBusySearch(true);
    try {
      const resp = await fetch('/api/ai/search-background', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          provider: template.aiBgProvider,
          useImage: template.aiBgUseImage,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        error?: string;
        candidates?: typeof aiCandidates;
        warnings?: string[];
      };
      if (!resp.ok) throw new Error(data.error || `Search failed (HTTP ${resp.status}).`);
      setAiCandidates(Array.isArray(data.candidates) ? data.candidates : []);
      setAiWarnings(Array.isArray(data.warnings) ? data.warnings : []);
      if ((data.candidates ?? []).length === 0 && (data.warnings ?? []).length === 0) {
        setAiWarnings([`No results found for "${q}". Try a different keyword or provider.`]);
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Stock search failed.');
    } finally {
      setAiBusySearch(false);
    }
  };

  const handleAiAnalyzeAndSearch = async () => {
    setAiError(null);
    setAiWarnings([]);
    setAiBusyPlan(true);
    try {
      const resp = await fetch('/api/ai/background-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: srtText,
          topicHint: aiTopicHint,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        error?: string;
        plan?: typeof aiPlan;
      };
      if (!resp.ok || !data.plan) throw new Error(data.error || `AI analysis failed (HTTP ${resp.status}).`);
      setAiPlan(data.plan);
      if (template.aiBgApplyEffects) {
        onChange({
          bgBlur: data.plan.recommendedBlur,
          bgDim: data.plan.recommendedDim,
        });
      }
      const firstQuery = data.plan.searchQueries[0];
      if (firstQuery) {
        setAiSearchQuery(firstQuery);
        await handleAiSearch(firstQuery);
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI mood planning failed.');
    } finally {
      setAiBusyPlan(false);
    }
  };
  const [addingPresetForStyleId, setAddingPresetForStyleId] = useState<string | null>(null);
  const [newPresetName, setNewPresetName] = useState('');
  const presetJsonInputRef = useRef<HTMLInputElement | null>(null);
  // Collapsible batch pre-render background styles sub-tab state
  const [batchBgOpen, setBatchBgOpen] = useState(false);
  const [batchBgSelectedIds, setBatchBgSelectedIds] = useState<string[]>(() => [template.motionBgStyle]);
  const [batchBgWidth, setBatchBgWidth] = useState<number>(template.width);
  const [batchBgHeight, setBatchBgHeight] = useState<number>(template.height);
  const [batchBgFps, setBatchBgFps] = useState<number>(template.fps);
  const [batchBgDuration, setBatchBgDuration] = useState<number>(
    template.styleDurationSec > 0 ? template.styleDurationSec : Math.max(5, Math.min(60, Math.round(renderDuration))),
  );
  const [batchBgPreset, setBatchBgPreset] = useState<X264Preset>(template.stylePreset);
  const [batchBgCrf, setBatchBgCrf] = useState<number>(Math.round(template.styleCrf));
  const [batchBgSkipCached, setBatchBgSkipCached] = useState(true);
  const [batchBgPrefix, setBatchBgPrefix] = useState('');
  const [batchBgMode, setBatchBgMode] = useState<'pc' | 'colab'>('pc');
  const [batchBgCopied, setBatchBgCopied] = useState(false);
  const styleAssInputRef = useRef<HTMLInputElement | null>(null);
  const bgMusicInputRef = useRef<HTMLInputElement | null>(null);
  const srtInputRef = useRef<HTMLInputElement | null>(null);
  const geminiMediaInputRef = useRef<HTMLInputElement | null>(null);
  const jsonSrtInputRef = useRef<HTMLInputElement | null>(null);
  const [geminiLanguage, setGeminiLanguage] = useState('auto');
  const [geminiMaxWords, setGeminiMaxWords] = useState(4);
  const [masafSplitWords, setMasafSplitWords] = useState(4);
  const [masafSplitStatus, setMasafSplitStatus] = useState<string | null>(null);
  const fontInputRef = useRef<HTMLInputElement | null>(null);
  const videoStyleJsonFileRef = useRef<HTMLInputElement | null>(null);
  const videoStyleZipFileRef = useRef<HTMLInputElement | null>(null);
  const [fontUrlInput, setFontUrlInput] = useState('');
  const [isDraggingFont, setIsDraggingFont] = useState(false);

  // Mozart AI background music generation state
  const [mozartConfigured, setMozartConfigured] = useState<boolean | null>(null);
  const [mozartPrompt, setMozartPrompt] = useState('dark moody VHS ambient analog synth drone, slow warm tape texture, subtle low pulse');
  const [mozartInstrumental, setMozartInstrumental] = useState(true);
  const [mozartBusy, setMozartBusy] = useState(false);
  const [mozartStatus, setMozartStatus] = useState<string | null>(null);
  const [mozartError, setMozartError] = useState<string | null>(null);

  useEffect(() => {
    if (subTab !== 'audio') return;
    let cancelled = false;
    fetch('/api/mozart/status')
      .then((r) => r.json())
      .then((d: { configured?: boolean }) => {
        if (!cancelled) setMozartConfigured(Boolean(d?.configured));
      })
      .catch(() => {
        if (!cancelled) setMozartConfigured(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab]);

  // Auto-populate Mozart AI prompt (strictly instrumental) when a new AI music plan is generated.
  const lastPlanUpdatedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!bgMusicPlan?.mozartPrompt) return;
    const stamp = bgMusicPlan.updatedAt || bgMusicPlan.mozartPrompt;
    if (lastPlanUpdatedRef.current === stamp) return;
    lastPlanUpdatedRef.current = stamp;
    setMozartPrompt(bgMusicPlan.mozartPrompt);
    setMozartInstrumental(true);
  }, [bgMusicPlan]);

  // Playable AI Music Search state (inline <audio controls> + direct URL auto-download)
  interface AiMusicTrackCandidate {
    id: string;
    provider: string;
    title: string;
    artist?: string;
    durationSec?: number;
    license?: string;
    ext: string;
    downloadUrl: string;
    streamUrl: string;
  }
  const [aiTrackQuery, setAiTrackQuery] = useState('');
  const [aiTracks, setAiTracks] = useState<AiMusicTrackCandidate[]>([]);
  const [aiTrackSearching, setAiTrackSearching] = useState(false);
  const [aiTrackError, setAiTrackError] = useState<string | null>(null);
  const [aiTrackStatus, setAiTrackStatus] = useState<string | null>(null);
  const [aiTrackWarnings, setAiTrackWarnings] = useState<string[]>([]);
  const [aiTrackBusyId, setAiTrackBusyId] = useState<string | null>(null);

  const handleSearchPlayableMusic = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? aiTrackQuery).trim();
    if (!q) return;
    setAiTrackQuery(q);
    setAiTrackSearching(true);
    setAiTrackError(null);
    setAiTrackWarnings([]);
    setAiTrackStatus(null);
    try {
      const resp = await fetch('/api/ai/search-music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, provider: 'auto', instrumentalOnly: true }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        candidates?: AiMusicTrackCandidate[];
        warnings?: string[];
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || `Music search failed (HTTP ${resp.status}).`);
      const list = Array.isArray(data.candidates) ? data.candidates : [];
      setAiTracks(list);
      setAiTrackWarnings(Array.isArray(data.warnings) ? data.warnings : []);
      if (list.length === 0) {
        setAiTrackStatus('No playable tracks found for that query. Try a simpler instrumental phrase.');
      }
    } catch (err) {
      setAiTrackError(err instanceof Error ? err.message : 'Music search failed.');
    } finally {
      setAiTrackSearching(false);
    }
  };

  // Auto-run playable search when a fresh AI SRT music plan arrives
  const lastAutoSearchRef = useRef<string | null>(null);
  useEffect(() => {
    const firstQ = bgMusicPlan?.searchQueries?.[0];
    if (!firstQ || template.bgMusicAiEnabled === false) return;
    const stamp = `${bgMusicPlan?.updatedAt || ''}:${firstQ}`;
    if (lastAutoSearchRef.current === stamp) return;
    lastAutoSearchRef.current = stamp;
    void handleSearchPlayableMusic(firstQ);
  }, [bgMusicPlan, template.bgMusicAiEnabled]);

  const handleUsePlayableTrack = async (track: AiMusicTrackCandidate, saveToDriveBank = false) => {
    setAiTrackBusyId(track.id);
    setAiTrackError(null);
    setAiTrackStatus(null);
    try {
      const dlResp = await fetch('/api/ai/download-music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: track.downloadUrl, title: track.title, ext: track.ext }),
      });
      const dlData = (await dlResp.json().catch(() => ({}))) as {
        filename?: string;
        savedPath?: string;
        streamUrl?: string;
        ext?: string;
        mime?: string;
        error?: string;
      };
      if (saveToDriveBank) {
        if (!dlResp.ok || !dlData.streamUrl || !dlData.filename) {
          throw new Error(dlData.error || 'Could not download track for Drive Bank.');
        }
        const blobResp = await fetch(dlData.streamUrl);
        if (!blobResp.ok) throw new Error('Could not read downloaded audio.');
        const blob = await blobResp.blob();
        let token = getCachedDriveToken();
        if (!token) token = (await signInToGoogleDrive()).accessToken;
        try {
          await uploadMediaToDriveBank(token, {
            blob,
            filename: dlData.filename,
            mimeType: dlData.mime || blob.type || 'audio/mpeg',
            subFolder: 'music',
          });
        } catch (err) {
          if (err instanceof DriveAuthError) {
            token = (await signInToGoogleDrive()).accessToken;
            await uploadMediaToDriveBank(token, {
              blob,
              filename: dlData.filename,
              mimeType: dlData.mime || blob.type || 'audio/mpeg',
              subFolder: 'music',
            });
          } else {
            throw err;
          }
        }
        setAiTrackStatus(`Saved "${dlData.filename}" to Drive Footage Bank (music).`);
        return;
      }

      onAttachGeneratedBgMusic?.({
        name: dlData.filename || `${track.title.slice(0, 40).replace(/\s+/g, '_')}${track.ext || '.mp3'}`,
        savedPath: dlResp.ok ? dlData.savedPath : undefined,
        directUrl: track.downloadUrl,
        directExt: dlData.ext || track.ext || '.mp3',
        title: track.title,
      });
      setAiTrackStatus(`Attached "${track.title}" (auto-downloads inside Colab ONE-GO).`);
    } catch (err) {
      setAiTrackError(err instanceof Error ? err.message : 'Could not attach track.');
    } finally {
      setAiTrackBusyId(null);
    }
  };

  // Multi-layer overlay background helpers
  const bgLayers = useMemo<BackgroundLayer[]>(
    () => (Array.isArray(template.bgLayers) ? template.bgLayers : []),
    [template.bgLayers],
  );
  const handleAddBgLayer = () => {
    const idx = bgLayers.length + 1;
    const next: BackgroundLayer = {
      id: `bgl_${Date.now().toString(36)}_${idx}`,
      label: `Overlay Layer ${idx}`,
      enabled: true,
      mode: 'motion',
      motionStyle: template.motionBgStyle,
      baseColor: template.motionBgBaseColor,
      accentColor: template.motionBgAccentColor,
      speed: template.motionBgSpeed,
      intensity: Math.min(1, template.motionBgIntensity),
      opacity: 0.4,
      blendMode: 'screen',
      fit: 'cover',
      blur: 0,
      dim: 0,
    };
    onChange({ bgLayers: [...bgLayers, next] });
  };
  const updateBgLayer = (id: string, patch: Partial<BackgroundLayer>) => {
    onChange({
      bgLayers: bgLayers.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    });
  };
  const moveBgLayer = (id: string, dir: -1 | 1) => {
    const i = bgLayers.findIndex((l) => l.id === id);
    if (i < 0) return;
    const j = i + dir;
    if (j < 0 || j >= bgLayers.length) return;
    const copy = [...bgLayers];
    const [item] = copy.splice(i, 1);
    copy.splice(j, 0, item);
    onChange({ bgLayers: copy });
  };
  const deleteBgLayer = (id: string) => {
    onChange({ bgLayers: bgLayers.filter((l) => l.id !== id) });
  };
  const handleUploadBgLayerFile = async (id: string, file: File) => {
    try {
      const form = new FormData();
      form.append('media', file, file.name);
      const resp = await fetch('/api/bg-cache/upload', { method: 'POST', body: form });
      const data = (await resp.json().catch(() => ({}))) as {
        item?: { name: string; relPath: string; streamUrl: string; kind: string };
      };
      if (!resp.ok || !data.item) return;
      updateBgLayer(id, {
        mode: 'custom',
        mediaKind: data.item.kind === 'video' ? 'video' : 'image',
        mediaName: data.item.name,
        mediaPath: data.item.relPath,
        mediaUrl: data.item.streamUrl,
      });
    } catch {
      // ignore transient upload errors
    }
  };

  const handleGenerateMozartMusic = async () => {
    const prompt = mozartPrompt.trim();
    if (!prompt) {
      setMozartError('Enter a music prompt first.');
      return;
    }
    setMozartBusy(true);
    setMozartError(null);
    setMozartStatus('Submitting generation request to Mozart AI…');
    try {
      const startResp = await fetch('/api/mozart/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, instrumental: mozartInstrumental, model: 'hans-2' }),
      });
      const startData = (await startResp.json().catch(() => ({}))) as {
        jobId?: string;
        songIds?: string[];
        error?: string;
      };
      if (!startResp.ok) {
        if (startResp.status === 503) setMozartConfigured(false);
        throw new Error(startData.error || 'Could not start Mozart AI generation.');
      }
      let songId = startData.songIds?.[0] || '';
      const jobId = startData.jobId || '';
      if (!songId && jobId) {
        for (let attempt = 1; attempt <= 9; attempt += 1) {
          setMozartStatus(`Composing instrumental track (step ${attempt}/9)…`);
          const waitResp = await fetch('/api/mozart/wait', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jobId, waitSeconds: 20 }),
          });
          const waitData = (await waitResp.json().catch(() => ({}))) as {
            status?: string;
            songIds?: string[];
            error?: string | null;
          };
          if (!waitResp.ok) {
            throw new Error(waitData.error || 'Polling Mozart AI failed.');
          }
          if (waitData.status === 'failed' || waitData.status === 'error') {
            throw new Error(waitData.error || 'Mozart AI generation failed.');
          }
          if (waitData.songIds?.length) {
            songId = waitData.songIds[0];
          }
          if (waitData.status === 'complete' || waitData.status === 'completed' || waitData.status === 'succeeded') {
            break;
          }
        }
      }
      if (!songId) {
        throw new Error('Mozart AI finished without returning a song ID. Try again.');
      }
      setMozartStatus('Downloading MP3 into project & cache…');
      const dlResp = await fetch('/api/mozart/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ songId, title: prompt.slice(0, 32), projectId: activeProjectId || '' }),
      });
      const dlData = (await dlResp.json().catch(() => ({}))) as {
        filename?: string;
        savedPath?: string;
        error?: string;
      };
      if (!dlResp.ok || !dlData.filename || !dlData.savedPath) {
        throw new Error(dlData.error || 'Failed to download generated MP3.');
      }
      onAttachGeneratedBgMusic?.({ name: dlData.filename, savedPath: dlData.savedPath });
      setMozartStatus(`Saved & attached "${dlData.filename}".`);
    } catch (err) {
      setMozartError(err instanceof Error ? err.message : 'Music generation failed.');
      setMozartStatus(null);
    } finally {
      setMozartBusy(false);
    }
  };

  // Extract SRT from JSON state
  const [jsonSrtInput, setJsonSrtInput] = useState('');
  const [jsonSrtResult, setJsonSrtResult] = useState<ExtractedSrtResult | null>(null);
  const [jsonSrtError, setJsonSrtError] = useState<string | null>(null);
  const [jsonSrtCopied, setJsonSrtCopied] = useState(false);
  const [jsonSrtFileName, setJsonSrtFileName] = useState<string | null>(null);

  const batchBgScriptText = useMemo(
    () =>
      generateBatchBgPrerenderScript(template, {
        styleIds: batchBgSelectedIds,
        width: batchBgWidth,
        height: batchBgHeight,
        fps: batchBgFps,
        durationSec: batchBgDuration,
        preset: batchBgPreset,
        crf: batchBgCrf,
        baseColor: template.motionBgBaseColor,
        accentColor: template.motionBgAccentColor,
        speed: template.motionBgSpeed,
        intensity: template.motionBgIntensity,
        bgDim: template.bgDim,
        appRoot,
        skipIfCached: batchBgSkipCached,
        filenamePrefix: batchBgPrefix,
        customStyles: customMotionStyles,
        mode: batchBgMode,
      }),
    [
      template,
      batchBgSelectedIds,
      batchBgWidth,
      batchBgHeight,
      batchBgFps,
      batchBgDuration,
      batchBgPreset,
      batchBgCrf,
      appRoot,
      batchBgSkipCached,
      batchBgPrefix,
      customMotionStyles,
      batchBgMode,
    ],
  );

  const toggleBatchStyleId = (id: string) => {
    setBatchBgSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const runJsonSrtExtract = (raw: string, filename?: string | null) => {
    setJsonSrtError(null);
    if (filename !== undefined) setJsonSrtFileName(filename);
    try {
      const extracted = extractSrtFromJsonText(raw);
      setJsonSrtResult(extracted);
    } catch (err) {
      setJsonSrtResult(null);
      setJsonSrtError(err instanceof Error ? err.message : 'Could not extract SRT from JSON.');
    }
  };

  const handleCopyExtractedSrt = async () => {
    if (!jsonSrtResult) return;
    try {
      await navigator.clipboard.writeText(jsonSrtResult.srtText);
    } catch {
      const area = document.createElement('textarea');
      area.value = jsonSrtResult.srtText;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    }
    setJsonSrtCopied(true);
    window.setTimeout(() => setJsonSrtCopied(false), 1800);
  };

  const handleDownloadExtractedSrt = () => {
    if (!jsonSrtResult) return;
    const base = (jsonSrtFileName || 'extracted_subtitles').replace(/\.json$/i, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'extracted_subtitles';
    const blob = new Blob([jsonSrtResult.srtText], { type: 'application/x-subrip;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${base}.srt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  // Add whole-video style state
  const [addVideoStyleOpen, setAddVideoStyleOpen] = useState(false);
  const [videoStyleJsonInput, setVideoStyleJsonInput] = useState('');
  const activeVideoStyle = videoStyles.find((s) => s.id === template.videoStyleId) ?? videoStyles[0];
  const isVhsStyle = isVhsRendererKind(activeVideoStyle?.rendererKind);

  // Custom motion style entry state
  const [customOpen, setCustomOpen] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customMood, setCustomMood] = useState('');
  const [customBase, setCustomBase] = useState('#0B1220');
  const [customAccent, setCustomAccent] = useState('#7DD3FC');
  const [customJsSnippet, setCustomJsSnippet] = useState('');
  const [customPySnippet, setCustomPySnippet] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);
  const [customStatus, setCustomStatus] = useState<string | null>(null);

  const activeStyleObj = subtitleStyles.find((s) => s.id === activeSubtitleStyleId) ?? subtitleStyles[0];
  const allMotionPresets: MotionBgPreset[] = [
    ...MOTION_BG_PRESETS,
    ...customMotionStyles.map((cs) => ({
      id: cs.id,
      name: cs.name,
      mood: cs.mood,
      defaultBaseColor: cs.baseColor,
      defaultAccentColor: cs.accentColor,
      isCustom: true,
      thumbGifDataUrl: cs.thumbGifDataUrl,
      jsSnippet: cs.jsSnippet,
      pySnippet: cs.pySnippet,
    })),
  ];

  const handleAddCustomStyle = () => {
    setCustomError(null);
    setCustomStatus(null);
    try {
      const built = validateAndBuildCustomStyle({
        rawSnippet: customJsSnippet,
        name: customName,
        mood: customMood,
        baseColor: customBase,
        accentColor: customAccent,
        pySnippet: customPySnippet,
      });
      onAddCustomMotionStyle(built);
      onChange({
        bgMode: 'motion',
        motionBgStyle: built.id,
        motionBgBaseColor: built.baseColor,
        motionBgAccentColor: built.accentColor,
      });
      setCustomStatus(`Added "${built.name}" with animated ${MOTION_THUMB_WIDTH}×${MOTION_THUMB_HEIGHT} GIF (${MOTION_THUMB_DURATION_SEC}s).`);
      setCustomName('');
      setCustomMood('');
      setCustomJsSnippet('');
      setCustomPySnippet('');
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : 'Invalid style snippet.');
    }
  };

  return (
    <aside
      aria-label="Shorts template settings"
      className="rounded-lg border border-[#262A30] bg-[#181B1F]"
    >
      {/* Compact 7-tab bar keeps sidebar organized and easy to scan */}
      <div
        role="tablist"
        aria-label="Template inspector sections"
        className="grid grid-cols-7 border-b border-[#262A30] bg-[#14171B] p-1 gap-0.5 rounded-t-lg"
      >
        {SUB_TABS.map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSubTab(tab.id)}
              className={`rounded-md py-1.5 text-[10px] font-semibold transition-colors ${
                active
                  ? 'bg-[#E86A33] text-[#111315]'
                  : 'text-[#8B939E] hover:bg-[#1E2228] hover:text-[#E6E9ED]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ── TAB 0: STYLES (Whole-Video Style Blueprint Library + Add Style JSON/ZIP) ── */}
      {subTab === 'styles' && (
        <div className="divide-y divide-[#262A30]">
          <div className="p-4 space-y-3">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-[#E6E9ED]">
                  Whole-video styles ({videoStyles.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setAddVideoStyleOpen((v) => !v)}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-[#E86A33]/60 bg-[#E86A33]/12 px-2 py-0.5 text-[10px] font-semibold text-[#F6B86B] hover:bg-[#E86A33]/20"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  <span>{addVideoStyleOpen ? 'Hide' : 'Add style'}</span>
                </button>
              </div>
              {(onExportStylePresets || onImportStylePresets) && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-[#7E8794]">Style presets JSON</span>
                  <div className="flex items-center gap-1.5">
                    {onExportStylePresets && (
                      <button
                        type="button"
                        onClick={onExportStylePresets}
                        title="Export all style presets as JSON"
                        className="whitespace-nowrap rounded border border-[#2E343D] bg-[#121417] px-2 py-0.5 text-[9.5px] font-medium text-[#9AA2AE] hover:text-[#E6E9ED]"
                      >
                        Export JSON
                      </button>
                    )}
                    {onImportStylePresets && (
                      <>
                        <input
                          ref={presetJsonInputRef}
                          type="file"
                          accept=".json,application/json"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              void f.text().then((txt) => onImportStylePresets(txt));
                            }
                            e.target.value = '';
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => presetJsonInputRef.current?.click()}
                          title="Import style presets JSON"
                          className="whitespace-nowrap rounded border border-[#2E343D] bg-[#121417] px-2 py-0.5 text-[9.5px] font-medium text-[#9AA2AE] hover:text-[#E6E9ED]"
                        >
                          Import JSON
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              {videoStyles.map((st) => {
                const isActive = st.id === template.videoStyleId;
                const bucket = stylePresets?.[st.id];
                const hasCustomDefault = Boolean(bucket?.defaultPreset);
                const savedPresets = bucket?.customPresets ?? [];
                const isAddingPreset = addingPresetForStyleId === st.id;
                return (
                  <div
                    key={st.id}
                    className={`rounded-md border p-2.5 transition-colors ${
                      isActive
                        ? 'border-[#E86A33] bg-[#E86A33]/12'
                        : 'border-[#2E343D] bg-[#121417] hover:border-[#464E5B]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectVideoStyle(st.id)}
                        aria-pressed={isActive}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className={`truncate text-[11.5px] font-semibold ${isActive ? 'text-[#F6B86B]' : 'text-[#E6E9ED]'}`}>
                            {st.name}
                          </span>
                          <span className="shrink-0 rounded bg-[#1E2228] px-1.5 py-0.5 font-mono text-[9px] text-[#9AA2AE]">
                            {st.rendererKind === 'tafsir-cinema'
                              ? 'HELIUM'
                              : st.rendererKind === 'vhs2'
                                ? 'VHS2'
                                : st.rendererKind === 'vhs-grunge'
                                  ? 'VHS'
                                  : st.rendererKind === 'glass-card'
                                    ? 'CARD'
                                    : st.sourceType === 'zip'
                                      ? 'ZIP'
                                      : 'JSON'}
                          </span>
                        </div>
                        {st.subtitle && (
                          <div className="mt-0.5 text-[10px] leading-relaxed text-[#8B939E]">
                            {st.subtitle}
                          </div>
                        )}
                        <div className="mt-1 font-mono text-[9.5px] text-[#7E8794]">
                          {st.motion_and_vfx_palette.length} FX layer(s)
                          {st.pacing_rules?.target_avg_cut_interval_sec
                            ? ` · avg cut ${st.pacing_rules.target_avg_cut_interval_sec}s`
                            : ''}
                          {st.zipAssets?.length ? ` · ${st.zipAssets.length} zip file(s)` : ''}
                        </div>
                      </button>
                      {!st.isBuiltIn && (
                        <button
                          type="button"
                          aria-label={`Delete video style ${st.name}`}
                          onClick={() => onDeleteVideoStyle(st.id)}
                          className="shrink-0 rounded p-1 text-[#8B939E] hover:text-[#F4A6A3]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {st.rendererKind === 'tafsir-cinema' && isActive && (
                      <div className="mt-2 space-y-2 rounded-md border border-[#F1C553]/35 bg-[#0F1114] p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10.5px] font-semibold text-[#F1C553]">
                            Tafsir Cinema Engine (Gemini Helium)
                          </span>
                          <span className="font-mono text-[9px] text-[#9AA2AE]">gemini-helium</span>
                        </div>
                        <p className="text-[10px] leading-relaxed text-[#8B939E]">
                          Topic-agnostic Python engine: learns your video&apos;s own topic, language (auto RTL/LTR), key callouts, credit card, face-tracked 14° duality splits, ramped blur dissolves, and -14 LUFS master via Gemini Helium.
                        </p>
                        <label className="flex cursor-pointer items-center justify-between gap-2 text-[10.5px] text-[#CBD2DC]">
                          <span>Include optional closing brand bumper</span>
                          <input
                            type="checkbox"
                            checked={tafsirIncludeBumper}
                            onChange={(e) => setTafsirIncludeBumper(e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#F1C553]"
                          />
                        </label>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const engineSrc = generateTafsirCinemaPythonEngine({
                                model: 'gemini-helium',
                                includeTealBumper: tafsirIncludeBumper,
                                title: template.outroTitle || undefined,
                                subtitle: template.handleText || undefined,
                                dateLabel: template.outroDate || undefined,
                                isPortrait: template.height > template.width,
                              });
                              const blob = new Blob([engineSrc], { type: 'text/x-python;charset=utf-8' });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement('a');
                              a.href = url;
                              a.download = TAFSIR_CINEMA_PY_FILENAME;
                              document.body.appendChild(a);
                              a.click();
                              a.remove();
                              window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                            }}
                            className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded border border-[#F1C553]/55 bg-[#F1C553]/12 px-2.5 text-[10px] font-semibold text-[#F1C553] hover:bg-[#F1C553]/22"
                          >
                            <Download className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>Download .py</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const cell = generateTafsirCinemaColabCell({
                                model: 'gemini-helium',
                                includeTealBumper: tafsirIncludeBumper,
                                title: template.outroTitle || undefined,
                                subtitle: template.handleText || undefined,
                                dateLabel: template.outroDate || undefined,
                                isPortrait: template.height > template.width,
                              });
                              void navigator.clipboard?.writeText(cell).then(() => {
                                setTafsirCopiedColab(true);
                                window.setTimeout(() => setTafsirCopiedColab(false), 2000);
                              });
                            }}
                            className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded border border-[#323842] bg-[#181B1F] px-2.5 text-[10.5px] font-medium text-[#E6E9ED] hover:border-[#F1C553]"
                          >
                            {tafsirCopiedColab ? (
                              <Check className="h-3 w-3 text-[#9CE3B8]" aria-hidden="true" />
                            ) : (
                              <Copy className="h-3 w-3" aria-hidden="true" />
                            )}
                            <span>{tafsirCopiedColab ? 'Copied!' : 'Copy Colab Cell'}</span>
                          </button>
                        </div>

                        <div className="space-y-1.5 border-t border-[#F1C553]/25 pt-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10.5px] font-semibold text-[#9CE3B8]">
                              EnginePY (Phase 1 · enginepy.v1)
                            </span>
                            <span className="font-mono text-[9px] text-[#8B939E]">dry-run + solver</span>
                          </div>
                          <p className="text-[9.5px] leading-relaxed text-[#8B939E]">
                            Keeps word-level <span className="font-mono text-[#CBD2DC]">transcription.json</span> local in Python for ms snapping, tags each SRT cue with acoustic RMS/WPM/pause deltas for Gemini Helium, fills empty stylized archetypes, and writes <span className="font-mono text-[#CBD2DC]">enginepy_plan.json</span>.
                          </p>
                          <label className="flex cursor-pointer items-center justify-between gap-2 text-[10px] text-[#CBD2DC]">
                            <span>Plan-only dry run (~30-60s, no render)</span>
                            <input
                              type="checkbox"
                              checked={enginePyPlanOnly}
                              onChange={(e) => setEnginePyPlanOnly(e.target.checked)}
                              className="h-3.5 w-3.5 accent-[#9CE3B8]"
                            />
                          </label>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                const src = generateEnginePyScript({
                                  model: 'gemini-helium',
                                  planOnly: enginePyPlanOnly,
                                  includeBrandBumper: tafsirIncludeBumper,
                                  title: template.outroTitle || undefined,
                                  subtitle: template.handleText || undefined,
                                  dateLabel: template.outroDate || undefined,
                                });
                                const blob = new Blob([src], { type: 'text/x-python;charset=utf-8' });
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = ENGINE_PY_FILENAME;
                                document.body.appendChild(a);
                                a.click();
                                a.remove();
                                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                              }}
                              className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded border border-[#9CE3B8]/50 bg-[#9CE3B8]/10 px-2 text-[10px] font-semibold text-[#9CE3B8] hover:bg-[#9CE3B8]/20"
                            >
                              <Download className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>engine_py.py</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const cell = generateEnginePyColabCell({
                                  model: 'gemini-helium',
                                  planOnly: enginePyPlanOnly,
                                  includeBrandBumper: tafsirIncludeBumper,
                                  title: enginePyUseCreditHints ? template.outroTitle || undefined : undefined,
                                  subtitle: enginePyUseCreditHints ? template.handleText || undefined : undefined,
                                  dateLabel: enginePyUseCreditHints ? template.outroDate || undefined : undefined,
                                });
                                void navigator.clipboard?.writeText(cell).then(() => {
                                  setEnginePyCopiedColab(true);
                                  window.setTimeout(() => setEnginePyCopiedColab(false), 2000);
                                });
                              }}
                              className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded border border-[#323842] bg-[#181B1F] px-2.5 text-[10px] font-medium text-[#E6E9ED] hover:border-[#9CE3B8]"
                            >
                              {enginePyCopiedColab ? (
                                <Check className="h-3 w-3 text-[#9CE3B8]" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{enginePyCopiedColab ? 'Copied!' : 'Copy EnginePY Cell'}</span>
                            </button>
                          </div>

                          <div className="space-y-1.5 border-t border-[#262A30] pt-2">
                            <label className="flex cursor-pointer items-center justify-between gap-2 text-[10px] text-[#CBD2DC]">
                              <span>Use Studio credit card hints</span>
                              <input
                                type="checkbox"
                                checked={enginePyUseCreditHints}
                                onChange={(e) => setEnginePyUseCreditHints(e.target.checked)}
                                className="h-3.5 w-3.5 accent-[#9CE3B8]"
                              />
                            </label>
                            <div className="flex items-center justify-between gap-1.5 text-[9.5px] text-[#8B939E]">
                              <span className="truncate">
                                {srtCueCount > 0 ? `${srtCueCount} SRT cues loaded` : 'No SRT loaded yet'}
                                {faceTrack ? ' · Face track ready' : ''}
                                {savedMainPath ? ' · Video on server' : ''}
                              </span>
                              <input
                                ref={enginePyWordInputRef}
                                type="file"
                                accept=".json,application/json"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  e.target.value = '';
                                  if (!f) return;
                                  void f.text().then((txt) => {
                                    setEnginePyWordJsonName(f.name);
                                    setEnginePyWordJsonText(txt);
                                  });
                                }}
                              />
                              <button
                                type="button"
                                onClick={() => enginePyWordInputRef.current?.click()}
                                className="shrink-0 rounded border border-[#323842] bg-[#181B1F] px-1.5 py-0.5 text-[9px] text-[#CBD2DC] hover:border-[#9CE3B8]"
                              >
                                {enginePyWordJsonName ? 'Replace word JSON' : '+ Word JSON'}
                              </button>
                            </div>
                            {enginePyWordJsonName && (
                              <div className="flex items-center justify-between gap-1 text-[9px] text-[#9CE3B8]">
                                <span className="truncate">Local word snap: {enginePyWordJsonName}</span>
                                <button
                                  type="button"
                                  aria-label="Remove word JSON"
                                  onClick={() => {
                                    setEnginePyWordJsonName(null);
                                    setEnginePyWordJsonText('');
                                  }}
                                  className="text-[#8B939E] hover:text-[#F4A6A3]"
                                >
                                  Clear
                                </button>
                              </div>
                            )}
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={enginePyRunning}
                                onClick={() => void handleRunEnginePyInStudio()}
                                className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded border border-[#9CE3B8] bg-[#9CE3B8]/20 px-2.5 text-[10.5px] font-semibold text-[#E8FFF2] hover:bg-[#9CE3B8]/30 disabled:cursor-wait disabled:opacity-60"
                              >
                                {enginePyRunning ? (
                                  <>
                                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                                    <span>Running Helium...</span>
                                  </>
                                ) : (
                                  <>
                                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#9CE3B8]" aria-hidden="true" />
                                    <span>Run EnginePY Here (Helium)</span>
                                  </>
                                )}
                              </button>
                              <input
                                ref={enginePyPlanInputRef}
                                type="file"
                                accept=".json,application/json"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  e.target.value = '';
                                  if (!f) return;
                                  void f.text().then((txt) => handleImportEnginePyPlanJson(txt));
                                }}
                              />
                              <button
                                type="button"
                                onClick={() => enginePyPlanInputRef.current?.click()}
                                title="Load a saved per-video enginepy_plan.json file from your computer"
                                className="inline-flex h-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded border border-[#323842] bg-[#181B1F] px-2 text-[9.5px] font-medium text-[#CBD2DC] hover:border-[#F1C553] hover:text-[#F1C553]"
                              >
                                <span>Load Plan (.json)</span>
                              </button>
                            </div>
                            {/* Per-video Saved Plans Drawer */}
                            <div className="rounded border border-[#262A30] bg-[#0B0D10]">
                              <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSavedPlansDrawerOpen((open) => !open)}
                                  className="inline-flex flex-1 items-center gap-1 text-left text-[9.5px] font-semibold text-[#CBD2DC] hover:text-[#F1C553]"
                                >
                                  {savedPlansDrawerOpen ? (
                                    <ChevronDown className="h-3 w-3 shrink-0 text-[#8B939E]" aria-hidden="true" />
                                  ) : (
                                    <ChevronRight className="h-3 w-3 shrink-0 text-[#8B939E]" aria-hidden="true" />
                                  )}
                                  <FolderOpen className="h-3 w-3 shrink-0 text-[#F1C553]" aria-hidden="true" />
                                  <span>Saved Video Plans ({savedPlansList.length})</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void refreshSavedEnginePyPlans()}
                                  aria-label="Refresh saved video plans"
                                  className="rounded p-0.5 text-[#8B939E] hover:text-[#E6E9ED]"
                                >
                                  <RotateCcw
                                    className={`h-2.5 w-2.5 ${savedPlansLoading ? 'animate-spin' : ''}`}
                                    aria-hidden="true"
                                  />
                                </button>
                              </div>
                              {savedPlansDrawerOpen && (
                                <div className="space-y-1.5 border-t border-[#262A30] px-2 py-2">
                                  <p className="text-[8.5px] leading-snug text-[#8B939E]">
                                    Each plan belongs to <span className="text-[#CBD2DC]">one video</span> (its exact quotes, face positions &amp; cuts). For a new video (e.g. 03.mp4), run <span className="text-[#9CE3B8]">Run EnginePY Here</span> again.
                                  </p>
                                  {savedPlansList.length === 0 ? (
                                    <div className="rounded bg-[#111315] px-2 py-1.5 text-[9px] text-[#7E8794]">
                                      {savedPlansLoading ? 'Loading saved plans...' : 'No saved per-video plans yet.'}
                                    </div>
                                  ) : (
                                    <div className="max-h-36 space-y-1 overflow-auto pr-0.5">
                                      {savedPlansList.map((item) => {
                                        const isSelected = enginePyResult?.savedPath === item.relPath;
                                        return (
                                          <div
                                            key={item.relPath}
                                            className={`flex items-start justify-between gap-1.5 rounded border px-1.5 py-1 ${
                                              isSelected
                                                ? 'border-[#9CE3B8]/60 bg-[#122019]'
                                                : 'border-[#262A30] bg-[#121519] hover:border-[#3A414C]'
                                            }`}
                                          >
                                            <button
                                              type="button"
                                              disabled={loadingPlanRelPath === item.relPath}
                                              onClick={() => void handleLoadSavedEnginePyPlan(item.relPath)}
                                              className="min-w-0 flex-1 text-left"
                                            >
                                              <div className="flex items-center gap-1.5">
                                                <span className="truncate text-[9.5px] font-semibold text-[#E6E9ED]">
                                                  {item.label}
                                                </span>
                                                <span className="shrink-0 font-mono text-[8px] uppercase text-[#9AA2AE]">
                                                  {item.source === 'project' ? 'proj' : item.source}
                                                </span>
                                              </div>
                                              <div className="truncate text-[8.5px] text-[#8B939E]">
                                                {item.language.toUpperCase()} · {Math.round(item.durationSec)}s · {item.splitCount} split · {item.calloutCount} callout
                                              </div>
                                              {item.topicDomain && (
                                                <div className="truncate text-[8px] text-[#6E7681]">
                                                  {item.topicDomain}
                                                </div>
                                              )}
                                            </button>
                                            {item.deletable && (
                                              <button
                                                type="button"
                                                aria-label={`Delete saved plan ${item.label}`}
                                                onClick={() => void handleDeleteSavedEnginePyPlan(item.relPath)}
                                                className="shrink-0 rounded p-0.5 text-[#6E7681] hover:text-[#F4A6A3]"
                                              >
                                                <Trash2 className="h-2.5 w-2.5" aria-hidden="true" />
                                              </button>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                            {enginePyError && (
                              <div className="rounded border border-[#F4A6A3]/40 bg-[#F4A6A3]/10 p-2 text-[9.5px] leading-relaxed text-[#F4A6A3]">
                                {enginePyError}
                              </div>
                            )}
                            {activeEnginePyPlan && (
                              <div className="space-y-1.5 rounded border border-[#9CE3B8]/35 bg-[#0A110E] p-2">
                                <div className="flex items-center justify-between gap-2 text-[9.5px]">
                                  <span className="font-semibold text-[#9CE3B8]">
                                    Plan synced to preview ({activeEnginePyPlan.schema_version})
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onChangeEnginePyPlan?.(null);
                                      setEnginePyResult(null);
                                    }}
                                    className="text-[8.5px] text-[#8B939E] hover:text-[#F4A6A3]"
                                  >
                                    Clear
                                  </button>
                                </div>
                                <div className="grid grid-cols-4 gap-1 text-center text-[9px]">
                                  <div className="rounded bg-[#141C19] py-1">
                                    <div className="font-mono font-semibold text-[#E6E9ED]">
                                      {activeEnginePyPlan.timeline.split_screen_segments.length}
                                    </div>
                                    <div className="text-[8px] text-[#8B939E]">Splits</div>
                                  </div>
                                  <div className="rounded bg-[#141C19] py-1">
                                    <div className="font-mono font-semibold text-[#E6E9ED]">
                                      {activeEnginePyPlan.audit.bw_share_pct}%
                                    </div>
                                    <div className="text-[8px] text-[#8B939E]">B&amp;W</div>
                                  </div>
                                  <div className="rounded bg-[#141C19] py-1">
                                    <div className="font-mono font-semibold text-[#F1C553]">
                                      {activeEnginePyPlan.timeline.gold_callouts.length}
                                    </div>
                                    <div className="text-[8px] text-[#8B939E]">Callouts</div>
                                  </div>
                                  <div className="rounded bg-[#141C19] py-1">
                                    <div className="font-mono font-semibold text-[#E6E9ED]">
                                      {activeEnginePyPlan.timeline.blur_dissolves.length}
                                    </div>
                                    <div className="text-[8px] text-[#8B939E]">Dissolves</div>
                                  </div>
                                </div>
                                {onSeekTime && (
                                  <div className="flex flex-wrap gap-1">
                                    {activeEnginePyPlan.timeline.split_screen_segments.map((s) => (
                                      <button
                                        key={`sp-${s.id}`}
                                        type="button"
                                        onClick={() => onSeekTime(s.start + 0.5)}
                                        className="rounded border border-[#6EA8FE]/35 bg-[#6EA8FE]/10 px-1.5 py-0.5 font-mono text-[8px] text-[#B9D3FF] hover:bg-[#6EA8FE]/20"
                                      >
                                        Split {s.start.toFixed(1)}s
                                      </button>
                                    ))}
                                    {activeEnginePyPlan.timeline.bw_segments.map((b) => (
                                      <button
                                        key={`bw-${b.id}`}
                                        type="button"
                                        onClick={() => onSeekTime(b.start + 0.5)}
                                        className="rounded border border-[#8B939E]/40 bg-[#262A30]/70 px-1.5 py-0.5 font-mono text-[8px] text-[#CBD2DC] hover:bg-[#323842]"
                                      >
                                        B&amp;W {b.start.toFixed(1)}s
                                      </button>
                                    ))}
                                    {activeEnginePyPlan.timeline.gold_callouts.map((c) => (
                                      <button
                                        key={`cl-${c.id}`}
                                        type="button"
                                        onClick={() => onSeekTime(c.start + 0.5)}
                                        className="rounded border border-[#F1C553]/40 bg-[#F1C553]/10 px-1.5 py-0.5 font-mono text-[8px] text-[#F1C553] hover:bg-[#F1C553]/20"
                                      >
                                        Gold {c.start.toFixed(1)}s
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {enginePyResult?.summary && (
                                  <pre className="max-h-28 overflow-auto whitespace-pre-wrap rounded bg-[#070A09] p-1.5 font-mono text-[8.5px] leading-snug text-[#CBD2DC]">
                                    {enginePyResult.summary}
                                  </pre>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    const cell = generateEnginePyColabCell({
                                      model: 'gemini-helium',
                                      planOnly: false,
                                      includeBrandBumper: tafsirIncludeBumper,
                                      embeddedPlan: activeEnginePyPlan,
                                      videoPath: mainDriveColabPath || undefined,
                                      bgMusicPath: bgMusicDriveColabPath || undefined,
                                      bgMusicVolume: template.bgMusicVolume,
                                    });
                                    void navigator.clipboard?.writeText(cell).then(() => {
                                      setEnginePyCopiedRenderCell(true);
                                      window.setTimeout(() => setEnginePyCopiedRenderCell(false), 2200);
                                    });
                                  }}
                                  className="inline-flex h-7 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded border border-[#F1C553] bg-[#F1C553]/18 px-2 text-[10px] font-semibold text-[#FFF4D1] hover:bg-[#F1C553]/28"
                                >
                                  {enginePyCopiedRenderCell ? (
                                    <Check className="h-3 w-3 shrink-0 text-[#9CE3B8]" aria-hidden="true" />
                                  ) : (
                                    <Copy className="h-3 w-3 shrink-0 text-[#F1C553]" aria-hidden="true" />
                                  )}
                                  <span>
                                    {enginePyCopiedRenderCell
                                      ? 'Copied One-Go Render Cell!'
                                      : 'Copy Colab Render Cell (No API Key)'}
                                  </span>
                                </button>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const jsonStr = JSON.stringify(activeEnginePyPlan, null, 2);
                                      const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
                                      const url = URL.createObjectURL(blob);
                                      const a = document.createElement('a');
                                      a.href = url;
                                      a.download = 'enginepy_plan.json';
                                      document.body.appendChild(a);
                                      a.click();
                                      a.remove();
                                      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                                    }}
                                    className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded border border-[#9CE3B8]/50 bg-[#9CE3B8]/10 px-2 text-[9.5px] font-medium text-[#9CE3B8] hover:bg-[#9CE3B8]/20"
                                  >
                                    <Download className="h-2.5 w-2.5" aria-hidden="true" />
                                    <span>Download JSON</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void navigator.clipboard
                                        ?.writeText(JSON.stringify(activeEnginePyPlan, null, 2))
                                        .then(() => {
                                          setEnginePyCopiedPlan(true);
                                          window.setTimeout(() => setEnginePyCopiedPlan(false), 2000);
                                        });
                                    }}
                                    className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded border border-[#323842] bg-[#181B1F] px-2 text-[9.5px] font-medium text-[#E6E9ED] hover:border-[#9CE3B8]"
                                  >
                                    {enginePyCopiedPlan ? (
                                      <Check className="h-2.5 w-2.5 text-[#9CE3B8]" aria-hidden="true" />
                                    ) : (
                                      <Copy className="h-2.5 w-2.5" aria-hidden="true" />
                                    )}
                                    <span>{enginePyCopiedPlan ? 'Copied!' : 'Copy JSON'}</span>
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Per-style Presets (Editable Default + saved custom JSON presets) */}
                    <div className="mt-2 space-y-1.5 border-t border-[#262A30]/80 pt-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[9.5px] font-semibold uppercase tracking-wide text-[#7E8794]">
                          Presets ({savedPresets.length + 1})
                        </span>
                        {onAddStylePreset && (
                          <button
                            type="button"
                            onClick={() => {
                              if (isAddingPreset) {
                                setAddingPresetForStyleId(null);
                                setNewPresetName('');
                              } else {
                                setAddingPresetForStyleId(st.id);
                                setNewPresetName('');
                              }
                            }}
                            className="inline-flex items-center gap-0.5 rounded border border-[#E86A33]/45 bg-[#E86A33]/10 px-1.5 py-0.5 text-[9.5px] font-medium text-[#F6B86B] hover:bg-[#E86A33]/20"
                          >
                            <Plus className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>{isAddingPreset ? 'Cancel' : 'Add preset'}</span>
                          </button>
                        )}
                      </div>

                      {/* Editable Default preset row */}
                      <div className="flex flex-wrap items-center justify-between gap-1.5 rounded border border-[#262A30] bg-[#0F1114] px-2 py-1">
                        <div className="flex items-center gap-1.5 text-[10.5px]">
                          <span className="font-semibold text-[#CBD2DC]">Default</span>
                          {hasCustomDefault && (
                            <span className="rounded bg-[#1E2E24] px-1 py-0.5 font-mono text-[8.5px] text-[#9CE3B8]">
                              edited
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          {onApplyStylePreset && (
                            <button
                              type="button"
                              onClick={() => {
                                if (bucket?.defaultPreset) {
                                  onApplyStylePreset(bucket.defaultPreset, `${st.name} · Default`);
                                } else {
                                  onSelectVideoStyle(st.id);
                                  onReset();
                                }
                              }}
                              className="rounded border border-[#323842] bg-[#181B1F] px-1.5 py-0.5 text-[9.5px] font-medium text-[#E6E9ED] hover:border-[#E86A33]"
                            >
                              Apply
                            </button>
                          )}
                          {onSaveStyleDefault && (
                            <button
                              type="button"
                              title="Save all current values as this style's Default preset"
                              onClick={() => onSaveStyleDefault(st.id)}
                              className="rounded border border-[#E86A33]/50 bg-[#E86A33]/12 px-1.5 py-0.5 text-[9.5px] font-medium text-[#F6B86B] hover:bg-[#E86A33]/22"
                            >
                              Save current
                            </button>
                          )}
                          {hasCustomDefault && onResetStyleDefault && (
                            <button
                              type="button"
                              title="Revert Default preset back to factory values"
                              onClick={() => onResetStyleDefault(st.id)}
                              className="rounded p-0.5 text-[#8B939E] hover:text-[#E6E9ED]"
                              aria-label={`Revert ${st.name} default preset`}
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Saved custom presets under this style */}
                      {savedPresets.map((preset) => (
                        <div
                          key={preset.id}
                          className="flex flex-wrap items-center justify-between gap-1.5 rounded border border-[#262A30] bg-[#0F1114] px-2 py-1"
                        >
                          <span className="min-w-0 flex-1 truncate text-[10.5px] text-[#CBD2DC]" title={preset.name}>
                            {preset.name}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            {onApplyStylePreset && (
                              <button
                                type="button"
                                onClick={() => onApplyStylePreset(preset.values, `${st.name} · ${preset.name}`)}
                                className="rounded border border-[#323842] bg-[#181B1F] px-1.5 py-0.5 text-[9.5px] font-medium text-[#E6E9ED] hover:border-[#E86A33]"
                              >
                                Apply
                              </button>
                            )}
                            {onUpdateStylePreset && (
                              <button
                                type="button"
                                title="Overwrite this preset with current values"
                                onClick={() => onUpdateStylePreset(st.id, preset.id)}
                                className="rounded border border-[#323842] bg-[#181B1F] px-1.5 py-0.5 text-[9.5px] font-medium text-[#9AA2AE] hover:text-[#F6B86B]"
                              >
                                Update
                              </button>
                            )}
                            {onDeleteStylePreset && (
                              <button
                                type="button"
                                aria-label={`Delete preset ${preset.name}`}
                                onClick={() => onDeleteStylePreset(st.id, preset.id)}
                                className="rounded p-0.5 text-[#8B939E] hover:text-[#F4A6A3]"
                              >
                                <Trash2 className="h-3 w-3" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}

                      {/* Inline add-preset form */}
                      {isAddingPreset && onAddStylePreset && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            onAddStylePreset(st.id, newPresetName.trim() || `Preset ${savedPresets.length + 1}`);
                            setNewPresetName('');
                            setAddingPresetForStyleId(null);
                          }}
                          className="flex items-center gap-1.5 pt-0.5"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={newPresetName}
                            onChange={(e) => setNewPresetName(e.target.value)}
                            placeholder="Preset name (saves current values)"
                            className="h-7 min-w-0 flex-1 rounded border border-[#2F353F] bg-[#111315] px-2 text-[10.5px] text-[#E6E9ED] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="h-7 shrink-0 rounded bg-[#E86A33] px-2.5 text-[10px] font-semibold text-[#111315] hover:bg-[#F07A46]"
                          >
                            Save
                          </button>
                        </form>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {addVideoStyleOpen && (
              <div className="space-y-2.5 rounded-md border border-[#3B4252] bg-[#14171D] p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold text-[#E6E9ED]">
                    Add style (JSON or .zip pack)
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setVideoStyleJsonInput(
                        JSON.stringify(
                          {
                            blueprint_name: 'noir_cinema_talkhead',
                            name: 'Noir Cinema Talkhead',
                            pacing_rules: { target_avg_cut_interval_sec: 10.5, j_cut_lead_sec: 0.25 },
                            motion_and_vfx_palette: [
                              {
                                id: 'film_strip_frame_mask',
                                parameters: { border_height_ratio: 0.1, sprocket_holes_per_row: 12, border_color: '#111111', footage_window_corner_radius_px: 8 },
                              },
                              {
                                id: 'red_sepia_crush_grade',
                                parameters: { tint_shadows: '#181414', tint_highlights: '#d2c2b6', eq_contrast: 1.32, eq_saturation: 0.28, eq_gamma: 0.92, grain_intensity: 0.16, black_crush_level: 20 },
                              },
                              {
                                id: 'crt_scanline_overlay',
                                parameters: { line_period_px: 4, line_opacity: 0.14 },
                              },
                            ],
                          },
                          null,
                          2,
                        ),
                      )
                    }
                    className="text-[10px] font-medium text-[#E86A33] hover:text-[#F6B86B]"
                  >
                    Load example
                  </button>
                </div>

                <textarea
                  value={videoStyleJsonInput}
                  onChange={(e) => setVideoStyleJsonInput(e.target.value)}
                  rows={6}
                  aria-label="Video style blueprint JSON"
                  placeholder={'Paste a JSON blueprint snippet ({ "blueprint_name": "...", "motion_and_vfx_palette": [...] })'}
                  className="studio-scroll w-full rounded border border-[#2F353F] bg-[#111315] p-2 font-mono text-[10px] leading-relaxed text-[#CBD2DC] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
                />

                <button
                  type="button"
                  disabled={isBusyVideoStyle || !videoStyleJsonInput.trim()}
                  onClick={() => {
                    void Promise.resolve(onAddVideoStyleJson(videoStyleJsonInput)).then(() => {
                      setVideoStyleJsonInput('');
                    });
                  }}
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded bg-[#E86A33] px-3 text-[11px] font-semibold text-[#111315] hover:bg-[#F07A46] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Save JSON style</span>
                </button>

                <input
                  ref={videoStyleJsonFileRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      void f.text().then((txt) => onAddVideoStyleJson(txt));
                    }
                    e.target.value = '';
                  }}
                />
                <input
                  ref={videoStyleZipFileRef}
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void onUploadVideoStyleZip(f);
                    e.target.value = '';
                  }}
                />

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={isBusyVideoStyle}
                    onClick={() => videoStyleJsonFileRef.current?.click()}
                    className="inline-flex h-7 items-center justify-center gap-1 rounded border border-[#323842] bg-[#111315] px-2 text-[10.5px] font-medium text-[#E6E9ED] hover:bg-[#1E2228] disabled:opacity-40"
                  >
                    <Upload className="h-3 w-3" aria-hidden="true" />
                    <span>Upload .json</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusyVideoStyle}
                    onClick={() => videoStyleZipFileRef.current?.click()}
                    className="inline-flex h-7 items-center justify-center gap-1 rounded border border-[#323842] bg-[#111315] px-2 text-[10.5px] font-medium text-[#E6E9ED] hover:bg-[#1E2228] disabled:opacity-40"
                  >
                    <FileArchive className="h-3 w-3 text-[#E86A33]" aria-hidden="true" />
                    <span>Upload .zip pack</span>
                  </button>
                </div>

                {videoStyleError && (
                  <div role="alert" className="rounded border border-[#6E2D2C] bg-[#2B1718] px-2 py-1 text-[10px] text-[#F4A6A3]">
                    {videoStyleError}
                  </div>
                )}
                {videoStyleStatus && !videoStyleError && (
                  <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-2 py-1 text-[10px] text-[#9CE3B8]">
                    {videoStyleStatus}
                  </div>
                )}

                <p className="text-[9.5px] leading-relaxed text-[#7E8794]">
                  Single JSON blueprints work immediately. Multi-asset packs (LUTs, overlays, fonts + <span className="font-mono">style.json</span>) can be uploaded as a <span className="font-mono">.zip</span> and extract into <span className="font-mono">video_styles/</span>.
                </p>
              </div>
            )}
          </div>

          {isVhsStyle && (
            <div className="p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#E6E9ED]">
                  {activeVideoStyle?.rendererKind === 'vhs2' ? 'Outro title card (final 2.9s)' : 'Outro title card (final 2.8s)'}
                </h3>
                <SectionDefaultButton onClick={() => onResetSection?.('outro')} />
              </div>
              <label className="block text-[11px] text-[#9AA2AE]">
                <span className="mb-1 block">Tier 1 · Speaker / Channel</span>
                <input
                  type="text"
                  value={template.outroSpeaker}
                  onChange={(e) => onChange({ outroSpeaker: e.target.value })}
                  className="h-7 w-full rounded border border-[#2F353F] bg-[#111315] px-2 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                />
              </label>
              <label className="block text-[11px] text-[#9AA2AE]">
                <span className="mb-1 block">Tier 2 · Title line</span>
                <input
                  type="text"
                  value={template.outroTitle}
                  onChange={(e) => onChange({ outroTitle: e.target.value })}
                  className="h-7 w-full rounded border border-[#2F353F] bg-[#111315] px-2 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                />
              </label>
              <label className="block text-[11px] text-[#9AA2AE]">
                <span className="mb-1 block">Tier 2 · Highlight phrase (#e8c33a)</span>
                <input
                  type="text"
                  value={template.outroHighlight}
                  onChange={(e) => onChange({ outroHighlight: e.target.value })}
                  className="h-7 w-full rounded border border-[#2F353F] bg-[#111315] px-2 text-xs text-[#E8C33A] focus:border-[#E86A33] focus:outline-none"
                />
              </label>
              <label className="block text-[11px] text-[#9AA2AE]">
                <span className="mb-1 block">Tier 3 · Date / Subtitle</span>
                <input
                  type="text"
                  value={template.outroDate}
                  onChange={(e) => onChange({ outroDate: e.target.value })}
                  className="h-7 w-full rounded border border-[#2F353F] bg-[#111315] px-2 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                />
              </label>
            </div>
          )}

          {activeVideoStyle && (
            <div className="p-4 space-y-2">
              <div className="text-[11px] font-semibold text-[#CBD2DC]">
                Active blueprint: <span className="font-mono text-[#F6B86B]">{activeVideoStyle.blueprint_name}</span>
              </div>
              {activeVideoStyle.analysis_notes && (
                <p className="text-[10px] leading-relaxed text-[#8B939E]">
                  {activeVideoStyle.analysis_notes}
                </p>
              )}
              <div className="flex flex-wrap gap-1 pt-0.5">
                {activeVideoStyle.motion_and_vfx_palette.map((fx) => (
                  <span
                    key={fx.id}
                    className="rounded border border-[#2E343D] bg-[#121417] px-1.5 py-0.5 font-mono text-[9px] text-[#A3ABB8]"
                  >
                    {fx.id}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── TAB 1: LAYOUT (Personalized per active style) ── */}
      {subTab === 'layout' && (
        <div>
          <div className="flex items-center justify-between gap-2 border-b border-[#262A30] bg-[#14171D] px-4 py-2">
            <div className="min-w-0">
              <div className="truncate text-[10.5px] font-semibold text-[#F6B86B]">
                {activeVideoStyle ? activeVideoStyle.name : 'Shorts Card'}
              </div>
              <div className="text-[9.5px] text-[#8B939E]">
                {isVhsStyle
                  ? 'VHS layout — glass card & player UI controls hidden'
                  : 'Shorts card layout — full card, frame & player controls'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSubTab('styles')}
              className="shrink-0 rounded border border-[#323842] bg-[#181B1F] px-2 py-0.5 text-[9.5px] font-medium text-[#CBD2DC] hover:border-[#E86A33] hover:text-[#F6B86B]"
            >
              Switch style
            </button>
          </div>

          <div className="border-b border-[#262A30] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#E6E9ED]">Canvas format &amp; resolution</h2>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] text-[#9CE3B8]">
                  {template.width}×{template.height}
                </span>
                <SectionDefaultButton onClick={() => onResetSection?.('canvas')} />
              </div>
            </div>
            <label className="sr-only" htmlFor="tpl-format-preset">Select video resolution preset</label>
            <select
              id="tpl-format-preset"
              value={
                VIDEO_FORMAT_PRESETS.find((p) => p.width === template.width && p.height === template.height)?.id ??
                'custom'
              }
              onChange={(e) => {
                const chosen = VIDEO_FORMAT_PRESETS.find((p) => p.id === e.target.value);
                if (chosen) {
                  onChange(adaptTemplateForResolution(template, chosen.width, chosen.height));
                }
              }}
              className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
            >
              {VIDEO_FORMAT_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
            <div className="flex flex-wrap gap-1">
              {VIDEO_FORMAT_PRESETS.slice(0, 5).map((p) => {
                const active = p.width === template.width && p.height === template.height;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onChange(adaptTemplateForResolution(template, p.width, p.height))}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[9.5px] transition-colors ${
                      active
                        ? 'border-[#E86A33] bg-[#E86A33]/18 text-[#F6B86B]'
                        : 'border-[#2E343D] bg-[#121417] text-[#8B939E] hover:text-[#E6E9ED]'
                    }`}
                  >
                    {p.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-b border-[#262A30] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#E6E9ED]">Equalizer pack location</h2>
              <div className="flex items-center gap-2">
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[#9AA2AE]">
                  <input
                    type="checkbox"
                    checked={template.showEqualizer}
                    onChange={(e) => onChange({ showEqualizer: e.target.checked })}
                    className="h-3.5 w-3.5 accent-[#E86A33]"
                  />
                  <span>Show</span>
                </label>
                <SectionDefaultButton onClick={() => onResetSection?.('eqLayout')} />
              </div>
            </div>
            <SliderRow
              id="tpl-layout-eq-x"
              label="Horizontal offset (EQ X)"
              value={template.eqXOffset}
              min={-Math.round(template.width * 0.45)}
              max={Math.round(template.width * 0.45)}
              step={4}
              display={`${template.eqXOffset > 0 ? '+' : ''}${template.eqXOffset} px`}
              onChange={(v) => onChange({ eqXOffset: v })}
            />
            <SliderRow
              id="tpl-layout-eq-y"
              label="Vertical position (EQ Y)"
              value={template.eqY}
              min={Math.round(template.height * 0.08)}
              max={Math.round(template.height * 0.96)}
              step={4}
              display={`${template.eqY} px`}
              onChange={(v) => onChange({ eqY: v })}
            />
            <SliderRow
              id="tpl-layout-eq-scale"
              label="EQ scale"
              value={template.eqScale}
              min={0.35}
              max={1.4}
              step={0.02}
              display={`${Math.round(template.eqScale * 100)}%`}
              onChange={(v) => onChange({ eqScale: v })}
            />
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => onChange({ eqXOffset: 0, eqY: Math.round(template.height * 0.72) })}
                className="rounded border border-[#2E343D] bg-[#121417] px-2 py-0.5 text-[10px] text-[#CBD2DC] hover:border-[#E86A33]"
              >
                Center
              </button>
              <button
                type="button"
                onClick={() => onChange({ eqXOffset: 0, eqY: Math.max(120, template.handleY - Math.round(template.height * 0.05)) })}
                className="rounded border border-[#2E343D] bg-[#121417] px-2 py-0.5 text-[10px] text-[#CBD2DC] hover:border-[#E86A33]"
              >
                Above handle
              </button>
              <button
                type="button"
                onClick={() => onChange({ eqXOffset: 0, eqY: Math.round(template.height * 0.84) })}
                className="rounded border border-[#2E343D] bg-[#121417] px-2 py-0.5 text-[10px] text-[#CBD2DC] hover:border-[#E86A33]"
              >
                Lower third
              </button>
            </div>
          </div>

          {isVhsStyle && (
            <div className="border-b border-[#262A30] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-[#E6E9ED]">VHS outro title card (final 2.8s)</h2>
                <SectionDefaultButton onClick={() => onResetSection?.('outro')} />
              </div>
              <p className="text-[10px] leading-relaxed text-[#8B939E]">
                Film-strip sprocket bars, red-sepia crushed grade, CRT scanlines, and grain are driven by the active{' '}
                <span className="font-mono text-[#CBD2DC]">{activeVideoStyle?.blueprint_name}</span> blueprint.
              </p>
              <label className="block text-[11px] text-[#9AA2AE]">
                <span className="mb-1 block">Tier 1 · Speaker / Channel</span>
                <input
                  type="text"
                  value={template.outroSpeaker}
                  onChange={(e) => onChange({ outroSpeaker: e.target.value })}
                  className="h-7 w-full rounded border border-[#2F353F] bg-[#111315] px-2 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                />
              </label>
              <label className="block text-[11px] text-[#9AA2AE]">
                <span className="mb-1 block">Tier 2 · Title line</span>
                <input
                  type="text"
                  value={template.outroTitle}
                  onChange={(e) => onChange({ outroTitle: e.target.value })}
                  className="h-7 w-full rounded border border-[#2F353F] bg-[#111315] px-2 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                />
              </label>
              <label className="block text-[11px] text-[#9AA2AE]">
                <span className="mb-1 block">Tier 2 · Highlight phrase</span>
                <input
                  type="text"
                  value={template.outroHighlight}
                  onChange={(e) => onChange({ outroHighlight: e.target.value })}
                  className="h-7 w-full rounded border border-[#2F353F] bg-[#111315] px-2 text-xs text-[#E8C33A] focus:border-[#E86A33] focus:outline-none"
                />
              </label>
              <label className="block text-[11px] text-[#9AA2AE]">
                <span className="mb-1 block">Tier 3 · Date / Subtitle</span>
                <input
                  type="text"
                  value={template.outroDate}
                  onChange={(e) => onChange({ outroDate: e.target.value })}
                  className="h-7 w-full rounded border border-[#2F353F] bg-[#111315] px-2 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                />
              </label>
            </div>
          )}

          {!isVhsStyle && (
            <div className="border-b border-[#262A30] p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-[#E6E9ED]">Frosted glass card</h2>
                <SectionDefaultButton onClick={() => (onResetSection ? onResetSection('card') : onReset())} />
              </div>
              <div className="mt-3 space-y-3">
                <SliderRow id="tpl-card-y" label="Card Y position" value={template.cardY} min={Math.round(template.height * 0.16)} max={Math.round(template.height * 0.82)} step={4} display={`${template.cardY} px`} onChange={(v) => onChange({ cardY: v })} />
                <SliderRow id="tpl-card-w" label="Card width" value={template.cardWidth} min={Math.round(template.width * 0.4)} max={template.width - 24} step={4} display={`${template.cardWidth} px`} onChange={(v) => onChange({ cardWidth: v })} />
                <SliderRow id="tpl-card-h" label="Card height" value={template.cardHeight} min={Math.round(template.height * 0.18)} max={Math.round(template.height * 0.72)} step={4} display={`${template.cardHeight} px`} onChange={(v) => onChange({ cardHeight: v })} />
                <SliderRow id="tpl-card-radius" label="Corner radius" value={template.cardRadius} min={0} max={88} step={2} display={`${template.cardRadius} px`} onChange={(v) => onChange({ cardRadius: v })} />
                <SliderRow id="tpl-card-opacity" label="Glass opacity" value={template.cardOpacity} min={0.05} max={0.92} step={0.02} display={`${Math.round(template.cardOpacity * 100)}%`} onChange={(v) => onChange({ cardOpacity: v })} />
                <SliderRow id="tpl-card-blur" label="Backdrop blur" value={template.cardBlur} min={0} max={45} step={1} display={`${template.cardBlur} px`} onChange={(v) => onChange({ cardBlur: v })} />
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="tpl-card-tint" className="text-xs text-[#9AA2AE]">Glass tint</label>
                  <input id="tpl-card-tint" type="color" value={template.cardTint} onChange={(e) => onChange({ cardTint: e.target.value })} className="h-7 w-9 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5" />
                </div>
                <SliderRow id="tpl-card-border" label="Rim border opacity" value={template.cardBorderOpacity} min={0} max={0.6} step={0.02} display={`${Math.round(template.cardBorderOpacity * 100)}%`} onChange={(v) => onChange({ cardBorderOpacity: v })} />
              </div>
            </div>
          )}

          <div className="border-b border-[#262A30] p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#E6E9ED]">
                {isVhsStyle ? 'Speaker video framing' : 'Main video rectangle'}
              </h2>
              <SectionDefaultButton onClick={() => onResetSection?.('mainVideo')} />
            </div>
            <div className="mt-3 space-y-3">
              {!isVhsStyle && (
                <>
                  <SliderRow id="tpl-vid-pad" label="Inner padding" value={template.videoPadding} min={16} max={72} step={2} display={`${template.videoPadding} px`} onChange={(v) => onChange({ videoPadding: v })} />
                  <SliderRow id="tpl-vid-ratio" label="Width share" value={template.videoWidthRatio} min={0.34} max={0.58} step={0.01} display={`${Math.round(template.videoWidthRatio * 100)}%`} onChange={(v) => onChange({ videoWidthRatio: v })} />
                  <SliderRow id="tpl-vid-radius" label="Frame corner radius" value={template.videoRadius} min={0} max={36} step={2} display={`${template.videoRadius} px`} onChange={(v) => onChange({ videoRadius: v })} />
                </>
              )}
              <div className="flex items-center justify-between gap-2 text-xs text-[#9AA2AE]">
                <span>Video fit</span>
                <FitToggle value={template.videoFit} onChange={(videoFit) => onChange({ videoFit })} />
              </div>

              <div className="border-t border-[#262A30] pt-3 space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs text-[#9AA2AE]">
                  <span>Framing mode</span>
                  <div className="inline-flex rounded border border-[#2E343D] bg-[#121417] p-0.5">
                    {([
                      { id: 'manual', label: 'Manual' },
                      { id: 'auto-face', label: 'Auto Face' },
                    ] as const).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChange({ videoFrameMode: opt.id })}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          template.videoFrameMode === opt.id
                            ? 'bg-[#E86A33]/20 text-[#F6B86B]'
                            : 'text-[#8B939E] hover:text-[#E6E9ED]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <SliderRow id="tpl-vid-zoom" label="Video zoom (up to 5×)" value={template.videoZoom} min={1} max={5} step={0.05} display={`${template.videoZoom.toFixed(2)}×`} onChange={(v) => onChange({ videoZoom: v })} />
                <div className="flex flex-wrap items-center gap-1">
                  {[1, 1.5, 2, 3, 4, 5].map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => onChange({ videoZoom: z })}
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                        Math.abs(template.videoZoom - z) < 0.03
                          ? 'border-[#E86A33]/70 bg-[#E86A33]/18 text-[#F6B86B]'
                          : 'border-[#2E343D] bg-[#121417] text-[#8B939E] hover:text-[#E6E9ED]'
                      }`}
                    >
                      {z}×
                    </button>
                  ))}
                </div>

                <div className="space-y-2.5 pt-0.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#9AA2AE]">
                    <span>
                      Main video position X / Y
                      {template.videoFrameMode === 'auto-face' && (
                        <span className="ml-1.5 text-[10px] text-[#7E8794]">(used in Manual mode)</span>
                      )}
                    </span>
                    {(template.videoOffsetX !== 0 || template.videoOffsetY !== 0) && (
                      <button
                        type="button"
                        onClick={() => onChange({ videoOffsetX: 0, videoOffsetY: 0 })}
                        className="rounded border border-[#323842] bg-[#14171C] px-1.5 py-0.5 text-[10px] text-[#CBD2DC] hover:border-[#E86A33]/70 hover:text-[#F6B86B]"
                      >
                        Reset X/Y
                      </button>
                    )}
                  </div>
                  <SliderRow id="tpl-vid-ox" label="Position X" value={template.videoOffsetX} min={-100} max={100} step={2} display={`${template.videoOffsetX}%`} onChange={(v) => onChange({ videoOffsetX: v })} />
                  <SliderRow id="tpl-vid-oy" label="Position Y" value={template.videoOffsetY} min={-100} max={100} step={2} display={`${template.videoOffsetY}%`} onChange={(v) => onChange({ videoOffsetY: v })} />
                </div>

                {template.videoFrameMode === 'auto-face' && (
                  <div className="space-y-2.5 rounded-md border border-[#2E343D] bg-[#121417] p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 text-[11px] text-[#A3ABB8]">
                        {faceTrack ? (
                          faceTrack.warning ? (
                            <span className="text-[#F6B86B]">{faceTrack.warning}</span>
                          ) : (
                            <span>
                              <strong className="text-[#E6E9ED]">{faceTrack.sourceName}</strong> ·{' '}
                              {faceTrack.sceneCount} scenes ({faceTrack.targets.length} pts)
                            </span>
                          )
                        ) : (
                          <span>Load <span className="font-mono text-[#E6E9ED]">general_data.json</span> for scene-aware face tracking.</span>
                        )}
                      </div>
                      <button type="button" onClick={onUploadFaceJson} className="shrink-0 rounded border border-[#323842] bg-[#1A1E24] px-2 py-1 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#242A32]">
                        {faceTrack ? 'Replace' : 'Upload JSON'}
                      </button>
                    </div>
                    <SliderRow id="tpl-headroom" label="Face vertical headroom" value={template.faceHeadroomBias} min={0.2} max={0.55} step={0.02} display={`${Math.round(template.faceHeadroomBias * 100)}%`} onChange={(v) => onChange({ faceHeadroomBias: v })} />

                    <div className="border-t border-[#262A30] pt-2.5 space-y-2.5">
                      <label className="flex cursor-pointer items-center justify-between text-[11px] font-medium text-[#E6E9ED]">
                        <span>Smart scale match across cuts</span>
                        <input
                          type="checkbox"
                          checked={template.autoFaceScaleMatch}
                          onChange={(e) => onChange({ autoFaceScaleMatch: e.target.checked })}
                          className="h-3.5 w-3.5 accent-[#E86A33]"
                        />
                      </label>

                      {template.autoFaceScaleMatch && (
                        <>
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[#9AA2AE]">
                            <span>Target scale</span>
                            <div className="inline-flex rounded border border-[#2E343D] bg-[#111315] p-0.5">
                              {([
                                { id: 'auto-first', label: '1st Face' },
                                { id: 'manual-ratio', label: 'Manual %' },
                              ] as const).map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => onChange({ faceScaleMode: opt.id })}
                                  className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                                    template.faceScaleMode === opt.id
                                      ? 'bg-[#E86A33]/20 text-[#F6B86B]'
                                      : 'text-[#8B939E] hover:text-[#E6E9ED]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>
                          {template.faceScaleMode === 'manual-ratio' && (
                            <SliderRow
                              id="tpl-face-target-h"
                              label="Target face height"
                              value={template.faceTargetHeightRatio}
                              min={0.12}
                              max={0.60}
                              step={0.02}
                              display={`${Math.round(template.faceTargetHeightRatio * 100)}%`}
                              onChange={(v) => onChange({ faceTargetHeightRatio: v })}
                            />
                          )}
                          <SliderRow
                            id="tpl-face-min-zoom"
                            label="Min adaptive zoom"
                            value={template.faceMinZoom}
                            min={1.0}
                            max={3.0}
                            step={0.05}
                            display={`${template.faceMinZoom.toFixed(2)}×`}
                            onChange={(v) =>
                              onChange({
                                faceMinZoom: v,
                                faceMaxZoom: Math.max(v + 0.1, template.faceMaxZoom),
                              })
                            }
                          />
                          <SliderRow
                            id="tpl-face-max-zoom"
                            label="Max adaptive zoom"
                            value={template.faceMaxZoom}
                            min={1.2}
                            max={5.0}
                            step={0.05}
                            display={`${template.faceMaxZoom.toFixed(2)}×`}
                            onChange={(v) => onChange({ faceMaxZoom: Math.max(template.faceMinZoom, v) })}
                          />
                          <SliderRow
                            id="tpl-face-sens"
                            label="Scale match sensitivity"
                            value={template.faceScaleSensitivity}
                            min={0.25}
                            max={1.5}
                            step={0.05}
                            display={`${Math.round(template.faceScaleSensitivity * 100)}%`}
                            onChange={(v) => onChange({ faceScaleSensitivity: v })}
                          />
                        </>
                      )}

                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#9AA2AE]">
                        <span>Scene transition</span>
                        <div className="inline-flex rounded border border-[#2E343D] bg-[#111315] p-0.5">
                          {([
                            { id: 'cut', label: 'Hard Cut' },
                            { id: 'smooth', label: 'Smooth Glide' },
                          ] as const).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => onChange({ faceTransitionMode: opt.id })}
                              className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                                template.faceTransitionMode === opt.id
                                  ? 'bg-[#E86A33]/20 text-[#F6B86B]'
                                  : 'text-[#8B939E] hover:text-[#E6E9ED]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <label className="flex cursor-pointer items-center justify-between text-[11px] text-[#9AA2AE]">
                      <span>Show face target marker</span>
                      <input type="checkbox" checked={template.showFaceGuide} onChange={(e) => onChange({ showFaceGuide: e.target.checked })} className="h-3.5 w-3.5 accent-[#E86A33]" />
                    </label>

                    {recordedFaceTrack && (
                      <div className="space-y-2 rounded border border-[#262A30] bg-[#0F1114] p-2">
                        <div className="text-[10px] text-[#9AA2AE]">
                          <strong className="text-[#9CE3B8]">Recorded:</strong>{' '}
                          {recordedFaceTrack.keyframes.length} kf · {recordedFaceTrack.sceneCount} scenes · zoom{' '}
                          <span className="font-mono text-[#E6E9ED]">
                            {recordedFaceTrack.zoomRange.min.toFixed(2)}×–{recordedFaceTrack.zoomRange.max.toFixed(2)}×
                          </span>
                          {recordedFaceTrack.targetFaceHeight && (
                            <> · target H {Math.round(recordedFaceTrack.targetFaceHeight * 100)}%</>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (!faceTrackEngineSnippet) return;
                              if (onCopyText) onCopyText(faceTrackEngineSnippet, 'face-track');
                              else void navigator.clipboard.writeText(faceTrackEngineSnippet);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-[#323842] bg-[#1A1E24] px-2 py-1 text-[10px] font-medium text-[#E6E9ED] hover:bg-[#242A32]"
                          >
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>Copy engine</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (!faceTrackEngineSnippet || !onDownloadText) return;
                              onDownloadText(faceTrackEngineSnippet, 'face_track_engine.py');
                            }}
                            className="inline-flex items-center gap-1 rounded border border-[#E86A33]/50 bg-[#E86A33]/12 px-2 py-1 text-[10px] font-medium text-[#F6B86B] hover:bg-[#E86A33]/22"
                          >
                            <Download className="h-3 w-3" aria-hidden="true" />
                            <span>.py snippet</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (!onDownloadText) return;
                              onDownloadText(JSON.stringify(recordedFaceTrack, null, 2), 'recorded_face_track.json');
                            }}
                            className="inline-flex items-center gap-1 rounded border border-[#323842] bg-[#1A1E24] px-2 py-1 text-[10px] font-medium text-[#9AA2AE] hover:text-[#E6E9ED]"
                          >
                            <FileJson className="h-3 w-3" aria-hidden="true" />
                            <span>JSON</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {!isVhsStyle && (
            <div className="border-b border-[#262A30] p-4">
              <div className="flex items-center justify-between gap-2">
                <label className="flex flex-1 cursor-pointer items-center justify-between text-xs font-semibold text-[#E6E9ED]">
                  <span>Now-playing player UI</span>
                  <input type="checkbox" checked={template.showPlayerControls} onChange={(e) => onChange({ showPlayerControls: e.target.checked })} className="h-4 w-4 accent-[#E86A33]" />
                </label>
                <SectionDefaultButton onClick={() => onResetSection?.('playerUi')} />
              </div>
              {template.showPlayerControls && (
                <div className="mt-3 space-y-3">
                  <label className="block text-xs text-[#9AA2AE]">
                    <span className="mb-1 block">Device label</span>
                    <input type="text" value={template.deviceLabel} onChange={(e) => onChange({ deviceLabel: e.target.value })} placeholder="AirPods" className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none" />
                  </label>
                  <div className="grid grid-cols-2 gap-2 text-xs text-[#9AA2AE]">
                    <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={template.showAirplayIcon} onChange={(e) => onChange({ showAirplayIcon: e.target.checked })} className="h-3.5 w-3.5 accent-[#E86A33]" /><span>AirPlay icon</span></label>
                    <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={template.showProgressBar} onChange={(e) => onChange({ showProgressBar: e.target.checked })} className="h-3.5 w-3.5 accent-[#E86A33]" /><span>Progress bar</span></label>
                    <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={template.showTransportButtons} onChange={(e) => onChange({ showTransportButtons: e.target.checked })} className="h-3.5 w-3.5 accent-[#E86A33]" /><span>Transport icons</span></label>
                    <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={template.showVolumeSlider} onChange={(e) => onChange({ showVolumeSlider: e.target.checked })} className="h-3.5 w-3.5 accent-[#E86A33]" /><span>Volume slider</span></label>
                  </div>
                  <SliderRow id="tpl-vol-level" label="Volume knob position" value={template.volumeLevel} min={0} max={1} step={0.02} display={`${Math.round(template.volumeLevel * 100)}%`} onChange={(v) => onChange({ volumeLevel: v })} />
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="tpl-ctrl-color" className="text-xs text-[#9AA2AE]">Controls color</label>
                    <input id="tpl-ctrl-color" type="color" value={template.controlColor} onChange={(e) => onChange({ controlColor: e.target.value })} className="h-7 w-9 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5" />
                  </div>
                  <SliderRow id="tpl-ctrl-opacity" label="Controls opacity" value={template.controlOpacity} min={0.2} max={1} step={0.04} display={`${Math.round(template.controlOpacity * 100)}%`} onChange={(v) => onChange({ controlOpacity: v })} />
                </div>
              )}
            </div>
          )}

        </div>
      )}

      {/* ── TAB 2: BACKGROUND (Motion Graphics Library + Media Fit/Blur) ── */}
      {subTab === 'background' && (
        <div className="p-4 space-y-3">
          {isVhsStyle && (
            <div className="rounded-md border border-[#5A421D] bg-[#241B0E] px-2.5 py-2 text-[10.5px] leading-relaxed text-[#F6B86B]">
              The active <strong>{activeVideoStyle?.name}</strong> style renders its own dark film-strip backdrop directly behind the speaker clip, so background media/motion changes are only visible if you switch back to Shorts Card style.
            </div>
          )}
          {/* Disable background completely (excluded from preview, render & ONE-GO Colab) */}
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-[#2E343D] bg-[#121417] px-3 py-2 text-xs text-[#E6E9ED]">
            <div>
              <div className="font-semibold">Disable background</div>
              <div className="text-[10.5px] text-[#8B939E]">
                No background layer in preview, render, or ONE-GO Colab.
              </div>
            </div>
            <input
              type="checkbox"
              data-testid="disable-background-checkbox"
              checked={template.bgMode === 'none'}
              onChange={(e) => onChange({ bgMode: e.target.checked ? 'none' : 'motion' })}
              className="h-4 w-4 shrink-0 accent-[#E86A33]"
            />
          </label>

          {template.bgMode !== 'none' && (
            <>
              <div className="flex items-center justify-between gap-2 text-xs text-[#9AA2AE]">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[#E6E9ED]">Background mode</span>
                  <SectionDefaultButton onClick={() => onResetSection?.('background')} />
                </div>
                <div className="inline-flex rounded border border-[#2E343D] bg-[#121417] p-0.5">
                  {([
                    { id: 'motion', label: 'Motion' },
                    { id: 'custom', label: 'Media' },
                    { id: 'default', label: 'Default' },
                  ] as Array<{ id: BackgroundMode; label: string }>).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChange({ bgMode: opt.id })}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                        template.bgMode === opt.id
                          ? 'bg-[#E86A33]/20 text-[#F6B86B]'
                          : 'text-[#8B939E] hover:text-[#E6E9ED]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {template.bgMode === 'motion' && (
            <div className="space-y-3 rounded-md border border-[#2E343D] bg-[#121417] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-medium text-[#CBD2DC]">
                  Motion graphics library ({allMotionPresets.length} styles)
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCustomOpen((v) => !v);
                    setCustomError(null);
                    setCustomStatus(null);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-[#E86A33]/60 bg-[#E86A33]/12 px-2 py-0.5 text-[10px] font-semibold text-[#F6B86B] hover:bg-[#E86A33]/20"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  <span>{customOpen ? 'Hide' : 'Add snippet'}</span>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {allMotionPresets.map((preset) => (
                  <MotionPresetTile
                    key={preset.id}
                    preset={preset}
                    active={template.motionBgStyle === preset.id}
                    customStyles={customMotionStyles}
                    onSelect={() =>
                      onChange({
                        bgMode: 'motion',
                        motionBgStyle: preset.id,
                        motionBgBaseColor: preset.defaultBaseColor,
                        motionBgAccentColor: preset.defaultAccentColor,
                      })
                    }
                    onDelete={preset.isCustom ? () => onDeleteCustomMotionStyle(preset.id) : undefined}
                  />
                ))}
              </div>

              {customOpen && (
                <div className="space-y-2 rounded-md border border-[#3B4252] bg-[#15181E] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-semibold text-[#E6E9ED]">
                      Add custom style (auto GIF)
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomName('Silk Horizon');
                        setCustomMood('Custom Wave');
                        setCustomJsSnippet(CUSTOM_STYLE_EXAMPLE_JS);
                        setCustomPySnippet(CUSTOM_STYLE_EXAMPLE_PY);
                        setCustomError(null);
                      }}
                      className="text-[10px] font-medium text-[#E86A33] hover:text-[#F6B86B]"
                    >
                      Load example
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder="Style name"
                      aria-label="Custom style name"
                      className="h-7 rounded border border-[#2F353F] bg-[#111315] px-2 text-[11px] text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={customMood}
                      onChange={(e) => setCustomMood(e.target.value)}
                      placeholder="Mood label"
                      aria-label="Custom style mood"
                      className="h-7 rounded border border-[#2F353F] bg-[#111315] px-2 text-[11px] text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[10px] text-[#9AA2AE]">
                    <label className="flex items-center justify-between gap-2">
                      <span>Default Base</span>
                      <input type="color" value={customBase} onChange={(e) => setCustomBase(e.target.value)} className="h-5 w-7 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5" />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span>Default Accent</span>
                      <input type="color" value={customAccent} onChange={(e) => setCustomAccent(e.target.value)} className="h-5 w-7 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5" />
                    </label>
                  </div>
                  <textarea
                    value={customJsSnippet}
                    onChange={(e) => setCustomJsSnippet(e.target.value)}
                    rows={5}
                    aria-label="Custom Canvas 2D style snippet"
                    placeholder={'Paste Canvas 2D JS snippet body (or JSON preset).\nUses: ctx, w, h, t, base, accent, bright, deep, inten, pulse, rgba, mixRgb, hash01'}
                    className="studio-scroll w-full rounded border border-[#2F353F] bg-[#111315] p-2 font-mono text-[10px] leading-relaxed text-[#CBD2DC] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
                  />
                  <textarea
                    value={customPySnippet}
                    onChange={(e) => setCustomPySnippet(e.target.value)}
                    rows={3}
                    aria-label="Optional Python snippet for PC/Colab"
                    placeholder="Optional: Python/NumPy frame snippet for PC & Colab MP4 export"
                    className="studio-scroll w-full rounded border border-[#2F353F] bg-[#111315] p-2 font-mono text-[10px] leading-relaxed text-[#9AA2AE] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
                  />
                  {customError && (
                    <div className="rounded border border-[#6E2D2C] bg-[#2B1718] px-2 py-1 text-[10px] text-[#F4A6A3]">
                      {customError}
                    </div>
                  )}
                  {customStatus && (
                    <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-2 py-1 text-[10px] text-[#9CE3B8]">
                      {customStatus}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={handleAddCustomStyle}
                    className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded bg-[#E86A33] px-3 text-[11px] font-semibold text-[#111315] hover:bg-[#F07A46]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add style &amp; generate GIF</span>
                  </button>
                  <p className="text-[9px] text-[#7E8794]">
                    Generates a looping {MOTION_THUMB_WIDTH}×{MOTION_THUMB_HEIGHT} animated GIF ({MOTION_THUMB_DURATION_SEC}s) and saves it locally to your style list.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="tpl-motion-base" className="text-[11px] text-[#9AA2AE]">Base</label>
                  <input id="tpl-motion-base" type="color" value={template.motionBgBaseColor} onChange={(e) => onChange({ motionBgBaseColor: e.target.value })} className="h-6 w-8 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5" />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="tpl-motion-accent" className="text-[11px] text-[#9AA2AE]">Accent</label>
                  <input id="tpl-motion-accent" type="color" value={template.motionBgAccentColor} onChange={(e) => onChange({ motionBgAccentColor: e.target.value })} className="h-6 w-8 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5" />
                </div>
              </div>
              <SliderRow id="tpl-motion-speed" label="Motion speed" value={template.motionBgSpeed} min={0.2} max={2.5} step={0.05} display={`${template.motionBgSpeed.toFixed(2)}×`} onChange={(v) => onChange({ motionBgSpeed: v })} />
              <SliderRow id="tpl-motion-intensity" label="Glow intensity" value={template.motionBgIntensity} min={0.2} max={1.5} step={0.05} display={`${Math.round(template.motionBgIntensity * 100)}%`} onChange={(v) => onChange({ motionBgIntensity: v })} />
              <label className="flex cursor-pointer items-center justify-between text-[11px] text-[#9AA2AE]">
                <span>React subtly to audio beat</span>
                <input type="checkbox" checked={template.motionBgAudioReactive} onChange={(e) => onChange({ motionBgAudioReactive: e.target.checked })} className="h-3.5 w-3.5 accent-[#E86A33]" />
              </label>
            </div>
          )}

          <SliderRow id="tpl-bg-dim" label="Background dim" value={template.bgDim} min={0} max={0.8} step={0.02} display={`${Math.round(template.bgDim * 100)}%`} onChange={(v) => onChange({ bgDim: v })} />
          {template.bgMode === 'custom' && (
            <>
              <SliderRow id="tpl-bg-blur" label="Background blur" value={template.bgBlur} min={0} max={24} step={1} display={`${template.bgBlur} px`} onChange={(v) => onChange({ bgBlur: v })} />
              <div className="flex items-center justify-between gap-2 text-xs text-[#9AA2AE]">
                <span>Background fit</span>
                <FitToggle value={template.bgFit} onChange={(bgFit) => onChange({ bgFit })} />
              </div>
            </>
          )}
            </>
          )}

          {/* ── Overlay Background Layers Stack (composited above base background) ── */}
          <div className="space-y-2.5 rounded-lg border border-[#2E343D] bg-[#121417] p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[11px] font-semibold text-[#E6E9ED]">
                  Overlay Background Layers ({bgLayers.length})
                </h3>
                <p className="text-[9.5px] text-[#8B939E]">
                  Stack extra motion graphics, videos, or images above the base background with blend modes &amp; opacity.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddBgLayer}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded bg-[#E86A33] px-2 text-[10.5px] font-semibold text-[#111315] hover:bg-[#F07A46]"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>Add layer</span>
              </button>
            </div>

            {bgLayers.length === 0 ? (
              <p className="rounded border border-dashed border-[#2C323B] bg-[#0F1114] px-2.5 py-2 text-[10px] text-[#7E8794]">
                No extra overlay layers yet. Click <span className="font-semibold text-[#CBD2DC]">Add layer</span> to blend another motion loop, image, or video on top.
              </p>
            ) : (
              <div className="space-y-2">
                {bgLayers.map((layer, idx) => (
                  <div key={layer.id} className="space-y-2 rounded-md border border-[#262B33] bg-[#0F1114] p-2.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateBgLayer(layer.id, { enabled: layer.enabled === false })}
                        aria-label={layer.enabled === false ? 'Enable layer' : 'Disable layer'}
                        className={`inline-flex h-6 w-6 items-center justify-center rounded border ${
                          layer.enabled === false
                            ? 'border-[#2E343D] text-[#66707D]'
                            : 'border-[#2E4D3B] bg-[#14231A] text-[#9CE3B8]'
                        }`}
                      >
                        {layer.enabled === false ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      </button>
                      <input
                        type="text"
                        value={layer.label}
                        onChange={(e) => updateBgLayer(layer.id, { label: e.target.value })}
                        aria-label={`Layer ${idx + 1} label`}
                        className="h-6 min-w-0 flex-1 rounded border border-[#2A3038] bg-[#16191D] px-1.5 text-[10.5px] font-medium text-[#E6E9ED]"
                      />
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveBgLayer(layer.id, -1)}
                        aria-label="Move layer up"
                        className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#2A3038] text-[#9AA2AE] hover:text-[#E6E9ED] disabled:opacity-35"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === bgLayers.length - 1}
                        onClick={() => moveBgLayer(layer.id, 1)}
                        aria-label="Move layer down"
                        className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#2A3038] text-[#9AA2AE] hover:text-[#E6E9ED] disabled:opacity-35"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteBgLayer(layer.id)}
                        aria-label="Delete layer"
                        className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#5A2D2C] bg-[#241414] text-[#F4A6A3]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 text-[10px] text-[#9AA2AE]">
                      <label>
                        <span className="mb-0.5 block">Source</span>
                        <select
                          value={layer.mode}
                          onChange={(e) =>
                            updateBgLayer(layer.id, { mode: e.target.value as 'motion' | 'custom' | 'default' })
                          }
                          className="h-7 w-full rounded border border-[#2E343D] bg-[#16191D] px-1.5 text-[10px] text-[#E6E9ED]"
                        >
                          <option value="motion">Motion graphics</option>
                          <option value="custom">Custom image / video</option>
                          <option value="default">Default ambient</option>
                        </select>
                      </label>
                      <label>
                        <span className="mb-0.5 block">Blend mode</span>
                        <select
                          value={layer.blendMode || 'normal'}
                          onChange={(e) =>
                            updateBgLayer(layer.id, { blendMode: e.target.value as BgBlendMode })
                          }
                          className="h-7 w-full rounded border border-[#2E343D] bg-[#16191D] px-1.5 text-[10px] text-[#E6E9ED]"
                        >
                          <option value="normal">Normal</option>
                          <option value="screen">Screen</option>
                          <option value="multiply">Multiply</option>
                          <option value="overlay">Overlay</option>
                          <option value="lighten">Lighten</option>
                          <option value="darken">Darken</option>
                        </select>
                      </label>
                    </div>

                    {layer.mode === 'motion' && (
                      <div className="space-y-1.5">
                        <select
                          value={layer.motionStyle || template.motionBgStyle}
                          onChange={(e) => updateBgLayer(layer.id, { motionStyle: e.target.value })}
                          aria-label="Layer motion style"
                          className="h-7 w-full rounded border border-[#2E343D] bg-[#16191D] px-1.5 text-[10px] text-[#E6E9ED]"
                        >
                          {allMotionPresets.map((p) => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                          ))}
                        </select>
                        <div className="grid grid-cols-2 gap-2 text-[10px] text-[#9AA2AE]">
                          <label className="flex items-center justify-between gap-1">
                            <span>Base</span>
                            <input
                              type="color"
                              value={layer.baseColor || template.motionBgBaseColor}
                              onChange={(e) => updateBgLayer(layer.id, { baseColor: e.target.value })}
                              className="h-5 w-7 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5"
                            />
                          </label>
                          <label className="flex items-center justify-between gap-1">
                            <span>Accent</span>
                            <input
                              type="color"
                              value={layer.accentColor || template.motionBgAccentColor}
                              onChange={(e) => updateBgLayer(layer.id, { accentColor: e.target.value })}
                              className="h-5 w-7 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5"
                            />
                          </label>
                        </div>
                        <SliderRow
                          id={`bgl-spd-${layer.id}`}
                          label="Speed"
                          value={layer.speed ?? template.motionBgSpeed}
                          min={0.2}
                          max={2.5}
                          step={0.05}
                          display={`${(layer.speed ?? template.motionBgSpeed).toFixed(2)}×`}
                          onChange={(speed) => updateBgLayer(layer.id, { speed })}
                        />
                        <SliderRow
                          id={`bgl-int-${layer.id}`}
                          label="Intensity"
                          value={layer.intensity ?? template.motionBgIntensity}
                          min={0.2}
                          max={1.5}
                          step={0.05}
                          display={`${Math.round((layer.intensity ?? template.motionBgIntensity) * 100)}%`}
                          onChange={(intensity) => updateBgLayer(layer.id, { intensity })}
                        />
                      </div>
                    )}

                    {layer.mode === 'custom' && (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <label className="inline-flex h-7 flex-1 cursor-pointer items-center justify-center gap-1 rounded border border-[#2E343D] bg-[#181B1F] px-2 text-[10px] text-[#E6E9ED] hover:bg-[#232830]">
                            <Upload className="h-3 w-3" aria-hidden="true" />
                            <span className="truncate">{layer.mediaName || 'Upload image / video'}</span>
                            <input
                              type="file"
                              accept="image/*,video/*"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) void handleUploadBgLayerFile(layer.id, f);
                                e.target.value = '';
                              }}
                            />
                          </label>
                          <FitToggle value={layer.fit || 'cover'} onChange={(fit) => updateBgLayer(layer.id, { fit })} />
                        </div>
                        <input
                          type="text"
                          value={layer.mediaPath || ''}
                          onChange={(e) => updateBgLayer(layer.id, { mediaPath: e.target.value })}
                          placeholder="bg_cache/... or /content/drive/MyDrive/..."
                          className="h-6 w-full rounded border border-[#2A3038] bg-[#16191D] px-1.5 font-mono text-[9.5px] text-[#CBD2DC] placeholder-[#5D6572]"
                        />
                        <SliderRow
                          id={`bgl-blur-${layer.id}`}
                          label="Blur"
                          value={layer.blur ?? 0}
                          min={0}
                          max={24}
                          step={1}
                          display={`${layer.blur ?? 0} px`}
                          onChange={(blur) => updateBgLayer(layer.id, { blur })}
                        />
                      </div>
                    )}

                    <SliderRow
                      id={`bgl-op-${layer.id}`}
                      label="Opacity"
                      value={layer.opacity ?? 0.5}
                      min={0}
                      max={1}
                      step={0.02}
                      display={`${Math.round((layer.opacity ?? 0.5) * 100)}%`}
                      onChange={(opacity) => updateBgLayer(layer.id, { opacity })}
                    />
                    <SliderRow
                      id={`bgl-dim-${layer.id}`}
                      label="Dim"
                      value={layer.dim ?? 0}
                      min={0}
                      max={0.8}
                      step={0.02}
                      display={`${Math.round((layer.dim ?? 0) * 100)}%`}
                      onChange={(dim) => updateBgLayer(layer.id, { dim })}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ── COLLAPSIBLE SUB-TAB: Pre-render / Batch Background Motion Styles ── */}
          <div className="overflow-hidden rounded-lg border border-[#2E343D] bg-[#121417]">
            <button
              type="button"
              aria-expanded={batchBgOpen}
              onClick={() => setBatchBgOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-[#191D23]"
            >
              <div className="flex items-center gap-2 min-w-0">
                {batchBgOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#F6B86B]" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#8B939E]" aria-hidden="true" />
                )}
                <span className="truncate text-[11px] font-semibold text-[#E6E9ED]">
                  Pre-render / Batch bg styles
                </span>
              </div>
              <span className="shrink-0 font-mono text-[10px] text-[#8B939E]">
                {batchBgSelectedIds.length} sel
              </span>
            </button>

            {batchBgOpen && (
              <div className="space-y-3 border-t border-[#262A30] p-3">
                <p className="text-[10px] leading-relaxed text-[#8B939E]">
                  Pre-render one or more motion styles into{' '}
                  <span className="font-mono text-[#CBD2DC]">style_cache/</span>{' '}
                  inside APP_ROOT ({appRoot || 'app folder'}) so main renders reuse them instantly. Each selected style gets its own sequential snippet block.
                </p>

                {/* Style multi-select */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[#CBD2DC]">
                      Select styles ({batchBgSelectedIds.length}/{allMotionPresets.length})
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setBatchBgSelectedIds([template.motionBgStyle])}
                        className="rounded border border-[#2E343D] bg-[#181B1F] px-1.5 py-0.5 text-[9px] text-[#9AA2AE] hover:text-[#E6E9ED]"
                      >
                        Current
                      </button>
                      <button
                        type="button"
                        onClick={() => setBatchBgSelectedIds(allMotionPresets.map((p) => p.id))}
                        className="rounded border border-[#2E343D] bg-[#181B1F] px-1.5 py-0.5 text-[9px] text-[#9AA2AE] hover:text-[#E6E9ED]"
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => setBatchBgSelectedIds([])}
                        className="rounded border border-[#2E343D] bg-[#181B1F] px-1.5 py-0.5 text-[9px] text-[#9AA2AE] hover:text-[#E6E9ED]"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <div className="studio-scroll max-h-40 space-y-1 overflow-y-auto rounded border border-[#262A30] bg-[#0F1114] p-1.5">
                    {allMotionPresets.map((preset) => {
                      const checked = batchBgSelectedIds.includes(preset.id);
                      const isCustom = customMotionStyles.some((c) => c.id === preset.id);
                      return (
                        <label
                          key={preset.id}
                          className={`flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1 text-[11px] transition-colors ${
                            checked ? 'bg-[#E86A33]/12 text-[#E6E9ED]' : 'text-[#9AA2AE] hover:bg-[#181B1F]'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleBatchStyleId(preset.id)}
                              className="h-3.5 w-3.5 shrink-0 accent-[#E86A33]"
                            />
                            <span className="truncate">{preset.name}</span>
                          </span>
                          {isCustom && (
                            <span className="shrink-0 font-mono text-[9px] text-[#F6B86B]">custom</span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Pre-render encode settings */}
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[10px] text-[#9AA2AE]">
                    <span className="mb-1 block">Width (px)</span>
                    <input
                      type="number"
                      min={240}
                      max={3840}
                      step={2}
                      value={batchBgWidth}
                      onChange={(e) => setBatchBgWidth(Math.max(240, Number(e.target.value) || 1080))}
                      className="h-7 w-full rounded border border-[#2E343D] bg-[#0F1114] px-2 font-mono text-[11px] text-[#E6E9ED]"
                    />
                  </label>
                  <label className="block text-[10px] text-[#9AA2AE]">
                    <span className="mb-1 block">Height (px)</span>
                    <input
                      type="number"
                      min={240}
                      max={3840}
                      step={2}
                      value={batchBgHeight}
                      onChange={(e) => setBatchBgHeight(Math.max(240, Number(e.target.value) || 1920))}
                      className="h-7 w-full rounded border border-[#2E343D] bg-[#0F1114] px-2 font-mono text-[11px] text-[#E6E9ED]"
                    />
                  </label>
                  <label className="block text-[10px] text-[#9AA2AE]">
                    <span className="mb-1 block">FPS</span>
                    <input
                      type="number"
                      min={12}
                      max={60}
                      value={batchBgFps}
                      onChange={(e) => setBatchBgFps(Math.max(12, Math.min(60, Number(e.target.value) || 30)))}
                      className="h-7 w-full rounded border border-[#2E343D] bg-[#0F1114] px-2 font-mono text-[11px] text-[#E6E9ED]"
                    />
                  </label>
                  <label className="block text-[10px] text-[#9AA2AE]">
                    <span className="mb-1 block">Duration (-t sec)</span>
                    <input
                      type="number"
                      min={0.5}
                      max={600}
                      step={0.5}
                      value={batchBgDuration}
                      onChange={(e) => setBatchBgDuration(Math.max(0.5, Number(e.target.value) || 10))}
                      className="h-7 w-full rounded border border-[#2E343D] bg-[#0F1114] px-2 font-mono text-[11px] text-[#E6E9ED]"
                    />
                  </label>
                  <label className="block text-[10px] text-[#9AA2AE]">
                    <span className="mb-1 block">Preset</span>
                    <select
                      value={batchBgPreset}
                      onChange={(e) => setBatchBgPreset(e.target.value as X264Preset)}
                      className="h-7 w-full rounded border border-[#2E343D] bg-[#0F1114] px-1.5 font-mono text-[11px] text-[#E6E9ED]"
                    >
                      {X264_PRESETS.map((p) => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-[10px] text-[#9AA2AE]">
                    <span className="mb-1 block">CRF ({batchBgCrf})</span>
                    <input
                      type="number"
                      min={0}
                      max={51}
                      value={batchBgCrf}
                      onChange={(e) => setBatchBgCrf(Math.max(0, Math.min(51, Number(e.target.value) || 30)))}
                      className="h-7 w-full rounded border border-[#2E343D] bg-[#0F1114] px-2 font-mono text-[11px] text-[#E6E9ED]"
                    />
                  </label>
                </div>

                <label className="block text-[10px] text-[#9AA2AE]">
                  <span className="mb-1 block">Output filename tag (optional prefix)</span>
                  <input
                    type="text"
                    value={batchBgPrefix}
                    onChange={(e) => setBatchBgPrefix(e.target.value)}
                    placeholder="leave blank for exact cache key"
                    className="h-7 w-full rounded border border-[#2E343D] bg-[#0F1114] px-2 font-mono text-[11px] text-[#E6E9ED]"
                  />
                </label>

                <div className="flex items-center justify-between gap-2 text-[11px] text-[#9AA2AE]">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={batchBgSkipCached}
                      onChange={(e) => setBatchBgSkipCached(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#E86A33]"
                    />
                    <span>Skip if already cached</span>
                  </label>
                  <div className="inline-flex rounded border border-[#2E343D] bg-[#111315] p-0.5">
                    {([
                      { id: 'pc', label: 'PC' },
                      { id: 'colab', label: 'Colab' },
                    ] as const).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBatchBgMode(opt.id)}
                        className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                          batchBgMode === opt.id ? 'bg-[#E86A33]/20 text-[#F6B86B]' : 'text-[#8B939E]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={batchBgSelectedIds.length === 0}
                    onClick={() => {
                      if (onCopyText) onCopyText(batchBgScriptText, 'batch-bg');
                      else void navigator.clipboard.writeText(batchBgScriptText);
                      setBatchBgCopied(true);
                      setTimeout(() => setBatchBgCopied(false), 1800);
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded border border-[#323842] bg-[#1A1E24] px-2.5 py-1.5 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#242A32] disabled:opacity-45"
                  >
                    {batchBgCopied ? (
                      <Check className="h-3.5 w-3.5 text-[#5FD18B]" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{batchBgCopied ? 'Copied!' : 'Copy batch cell'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={batchBgSelectedIds.length === 0}
                    onClick={() => {
                      if (onDownloadText) {
                        onDownloadText(batchBgScriptText, 'prerender_bg_styles.py');
                      }
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded border border-[#E86A33]/60 bg-[#E86A33]/15 px-2.5 py-1.5 text-[11px] font-semibold text-[#F6B86B] hover:bg-[#E86A33]/25 disabled:opacity-45"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download .py</span>
                  </button>
                </div>

                <pre className="studio-scroll max-h-56 overflow-auto rounded border border-[#262A30] bg-[#0B0D10] p-2.5 font-mono text-[10px] leading-relaxed text-[#B9C2CF]">
                  {batchBgScriptText}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB 3: SUBTITLES & EQ (.ass Style Library + SRT Converter + Merger) ── */}
      {subTab === 'subtitles' && (
        <div className="divide-y divide-[#262A30]">
          <div className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#E6E9ED]">
                Equalizer placement ({template.width}×{template.height} locked)
              </h2>
              <SectionDefaultButton onClick={() => onResetSection?.('eqPlacement')} />
            </div>
            <label className="flex cursor-pointer items-center justify-between text-xs text-[#9AA2AE]">
              <span>Show live equalizer</span>
              <input type="checkbox" checked={template.showEqualizer} onChange={(e) => onChange({ showEqualizer: e.target.checked })} className="h-4 w-4 accent-[#E86A33]" />
            </label>
            <SliderRow id="tpl-eq-x" label="Equalizer X offset" value={template.eqXOffset} min={-Math.round(template.width * 0.45)} max={Math.round(template.width * 0.45)} step={4} display={`${template.eqXOffset > 0 ? '+' : ''}${template.eqXOffset} px`} onChange={(v) => onChange({ eqXOffset: v })} />
            <SliderRow id="tpl-eq-y" label="Equalizer Y" value={template.eqY} min={Math.round(template.height * 0.08)} max={Math.round(template.height * 0.96)} step={4} display={`${template.eqY} px`} onChange={(v) => onChange({ eqY: v })} />
            <SliderRow id="tpl-eq-scale" label="Equalizer scale" value={template.eqScale} min={0.35} max={1.4} step={0.02} display={`${Math.round(template.eqScale * 100)}%`} onChange={(v) => onChange({ eqScale: v })} />
            <label className="flex cursor-pointer items-center justify-between text-xs text-[#9AA2AE]">
              <span>Show subtitle slot guide</span>
              <input type="checkbox" checked={template.showSubtitleGuide} onChange={(e) => onChange({ showSubtitleGuide: e.target.checked })} className="h-4 w-4 accent-[#E86A33]" />
            </label>
          </div>

          <div className="p-4 space-y-3">
            <div>
              <h2 className="text-xs font-semibold text-[#E6E9ED]">EQ .ass generation</h2>
              <p className="mt-0.5 text-[10px] leading-relaxed text-[#8B939E]">
                Renders the equalizer .ass (with the Channel handle line) and saves it into the current temp project folder.
              </p>
            </div>
            <button
              type="button"
              disabled={isGeneratingEqAss}
              onClick={() => onGenerateEqAss?.()}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-[#E86A33] px-3 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isGeneratingEqAss ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{isGeneratingEqAss ? 'Generating…' : 'Generate EQ .ass'}</span>
            </button>
            {eqAssStatus && (
              <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-2.5 py-1.5 text-[10px] leading-relaxed text-[#9CE3B8]">
                {eqAssStatus}
              </div>
            )}
            {eqAssSavedPath && (
              <div className="break-all rounded border border-[#2E343D] bg-[#111315] px-2.5 py-1.5 font-mono text-[10px] text-[#9CE3B8]">
                {eqAssSavedPath}
              </div>
            )}
          </div>

          <div className="p-4">
            <div className="flex items-center justify-between gap-2">
              <label className="flex flex-1 cursor-pointer items-center justify-between text-xs font-semibold text-[#E6E9ED]">
                <span>Channel watermark (channel.ass)</span>
                <input type="checkbox" checked={template.showHandle} onChange={(e) => onChange({ showHandle: e.target.checked })} className="h-4 w-4 accent-[#E86A33]" />
              </label>
              <SectionDefaultButton onClick={() => onResetSection?.('handle')} />
            </div>
            {template.showHandle && (
              <div className="mt-3 space-y-3">
                <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-2.5 py-1.5 text-[10px] leading-relaxed text-[#9CE3B8]">
                  Saved as its own standalone <span className="font-mono">channel.ass</span> file (never inside{' '}
                  <span className="font-mono">eq.ass</span>) and merged into{' '}
                  <span className="font-mono">merged_eq_and_subs.ass</span>. Moving Group X / Y relocates all lines
                  together while preserving exact preset spacing.
                </div>

                {/* Preset selector */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#9AA2AE]">Channel preset</span>
                    {onDownloadChannelAss && (
                      <button
                        type="button"
                        onClick={onDownloadChannelAss}
                        className="inline-flex items-center gap-1 rounded border border-[#2F353F] bg-[#1A1E24] px-1.5 py-0.5 text-[10px] text-[#CBD2DC] hover:bg-[#242A32]"
                      >
                        <Download className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>channel.ass</span>
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Channel preset"
                      value={activeChannelPreset?.id || template.channelPresetId || 'builtin-default-channel'}
                      onChange={(e) => onSelectChannelPreset?.(e.target.value)}
                      className="h-8 min-w-0 flex-1 rounded-md border border-[#2F353F] bg-[#111315] px-2 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                    >
                      {channelPresets.map((pr) => (
                        <option key={pr.id} value={pr.id}>
                          {pr.name} ({pr.lines.length} ln)
                        </option>
                      ))}
                    </select>
                    {activeChannelPreset && !activeChannelPreset.isBuiltIn && onDeleteChannelPreset && (
                      <button
                        type="button"
                        title="Delete custom channel preset"
                        onClick={() => void onDeleteChannelPreset(activeChannelPreset.id)}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#6E2D2C] bg-[#2B1718] text-[#F4A6A3] hover:bg-[#3A1D1E]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                <label className="block text-xs text-[#9AA2AE]">
                  <span className="mb-1 block">Top line (above handle)</span>
                  <input
                    type="text"
                    value={template.handleTopLine ?? '@far'}
                    onChange={(e) => onChange({ handleTopLine: e.target.value })}
                    placeholder="@far"
                    className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                  />
                </label>

                <label className="block text-xs text-[#9AA2AE]">
                  <span className="mb-1 block">Main channel / handle text</span>
                  <input
                    type="text"
                    value={template.handleText}
                    onChange={(e) => onChange({ handleText: e.target.value })}
                    placeholder="Masaf Fars"
                    className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                  />
                </label>

                <label className="block text-xs text-[#9AA2AE]">
                  <span className="mb-1 block">Channel font family</span>
                  <input
                    type="text"
                    list="channel-font-suggestions"
                    value={template.handleFont}
                    onChange={(e) => onChange({ handleFont: e.target.value })}
                    placeholder="Georgia"
                    className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                  />
                  <datalist id="channel-font-suggestions">
                    <option value="Georgia" />
                    <option value="Arial" />
                    <option value="Vazirmatn" />
                    <option value="IRANSansX" />
                    <option value="Noto Naskh Arabic" />
                    {customFonts.map((f) => (
                      <option key={f.filename} value={f.family} />
                    ))}
                  </datalist>
                </label>

                <SliderRow
                  id="tpl-handle-x"
                  label="Group X"
                  value={template.handleX ?? Math.round(template.width / 2)}
                  min={Math.round(template.width * 0.05)}
                  max={Math.round(template.width * 0.95)}
                  step={4}
                  display={`${Math.round(template.handleX ?? template.width / 2)} px`}
                  onChange={(v) => onChange({ handleX: v })}
                />
                <SliderRow
                  id="tpl-handle-y"
                  label="Group Y"
                  value={template.handleY}
                  min={Math.round(template.height * 0.08)}
                  max={Math.round(template.height * 0.96)}
                  step={4}
                  display={`${template.handleY} px`}
                  onChange={(v) => onChange({ handleY: v })}
                />
                <SliderRow
                  id="tpl-handle-size"
                  label="Handle size"
                  value={template.handleSize}
                  min={18}
                  max={64}
                  step={2}
                  display={`${template.handleSize} px`}
                  onChange={(v) => onChange({ handleSize: v })}
                />
                <SliderRow
                  id="tpl-handle-space"
                  label="Letter spacing"
                  value={template.handleSpacing}
                  min={0}
                  max={16}
                  step={1}
                  display={`${template.handleSpacing} px`}
                  onChange={(v) => onChange({ handleSpacing: v })}
                />
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="tpl-handle-color" className="text-xs text-[#9AA2AE]">Handle color</label>
                  <input id="tpl-handle-color" type="color" value={template.handleColor} onChange={(e) => onChange({ handleColor: e.target.value })} className="h-7 w-9 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5" />
                </div>

                {/* Paste complete .ass script to learn styles & relative line positions */}
                <div className="rounded-md border border-[#2A3038] bg-[#14171B] p-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowChannelPasteBox((prev) => !prev);
                      setChannelPasteError(null);
                      setChannelPasteStatus(null);
                    }}
                    className="flex w-full items-center justify-between text-[11px] font-semibold text-[#E6E9ED]"
                  >
                    <span>Paste complete .ass script (learn preset)</span>
                    {showChannelPasteBox ? (
                      <ChevronDown className="h-3.5 w-3.5 text-[#8B939E]" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-[#8B939E]" aria-hidden="true" />
                    )}
                  </button>
                  {showChannelPasteBox && (
                    <div className="mt-2.5 space-y-2">
                      <input
                        type="text"
                        value={channelPasteName}
                        onChange={(e) => setChannelPasteName(e.target.value)}
                        placeholder="Preset name (e.g. Heyat Stacked)"
                        className="h-8 w-full rounded border border-[#2F353F] bg-[#111315] px-2 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                      />
                      <textarea
                        rows={6}
                        value={channelPasteAss}
                        onChange={(e) => {
                          setChannelPasteAss(e.target.value);
                          setChannelPasteError(null);
                        }}
                        placeholder={'[Script Info]\nPlayResX: 1080\nPlayResY: 1920\n\n[V4+ Styles]\nStyle: ...\n\n[Events]\nDialogue: 5,0:00:00.00,0:00:10.00,...{\\pos(540,1604)}@far\nDialogue: 5,0:00:00.00,0:00:10.00,...{\\pos(540,1660)}Masaf Fars'}
                        className="w-full rounded border border-[#2F353F] bg-[#111315] p-2 font-mono text-[10px] leading-relaxed text-[#C9D1DC] focus:border-[#E86A33] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setChannelPasteError(null);
                          setChannelPasteStatus(null);
                          try {
                            const parsed = parseChannelAssPreset(channelPasteAss, channelPasteName);
                            void onSaveChannelPreset?.(parsed);
                            setChannelPasteStatus(
                              `Saved "${parsed.name}" (${parsed.lines.length} line${parsed.lines.length > 1 ? 's' : ''}, font: ${parsed.defaultFont}).`,
                            );
                            setChannelPasteName('');
                            setChannelPasteAss('');
                          } catch (err) {
                            setChannelPasteError(err instanceof Error ? err.message : 'Invalid .ass script.');
                          }
                        }}
                        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded bg-[#E86A33] px-3 text-xs font-semibold text-[#111315] hover:bg-[#F07A46]"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Learn &amp; Save Preset</span>
                      </button>
                      {channelPasteError && (
                        <div className="rounded border border-[#6E2D2C] bg-[#2B1718] px-2 py-1 text-[10px] text-[#F4A6A3]">
                          {channelPasteError}
                        </div>
                      )}
                      {channelPasteStatus && (
                        <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-2 py-1 text-[10px] text-[#9CE3B8]">
                          {channelPasteStatus}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#E6E9ED]">Subtitle styles (.ass)</h2>
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[#9AA2AE]">
                <input
                  type="checkbox"
                  checked={includeSubtitles}
                  onChange={(e) => onToggleIncludeSubtitles(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#E86A33]"
                />
                <span>Burn subtitles</span>
              </label>
            </div>

            <input
              ref={styleAssInputRef}
              type="file"
              accept=".ass"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadAssStyleFile(f);
                e.target.value = '';
              }}
            />

            <div className="space-y-1.5">
              {subtitleStyles.map((st) => {
                const isActive = st.id === activeSubtitleStyleId;
                return (
                  <div
                    key={st.id}
                    className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors ${
                      isActive
                        ? 'border-[#E86A33] bg-[#E86A33]/12 text-[#E6E9ED]'
                        : 'border-[#2E343D] bg-[#121417] text-[#9AA2AE] hover:border-[#464E5B]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectSubtitleStyle(st.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate font-semibold text-[11px] flex items-center gap-1.5">
                        <span className="truncate">{st.name}</span>
                        {st.hasKaraokeTemplate && (
                          <span className="shrink-0 rounded bg-[#E86A33]/20 px-1 py-0.5 font-mono text-[9px] font-semibold text-[#F6B86B]">
                            FX
                          </span>
                        )}
                      </div>
                      <div className="truncate font-mono text-[10px] opacity-75">
                        Style: {st.styleName}
                        {st.playResX && st.playResY ? ` · ${st.playResX}×${st.playResY}` : ''}
                        {st.requiredFonts && st.requiredFonts.length > 0 ? ` · ${st.requiredFonts.join(', ')}` : ''}
                      </div>
                      {st.hasKaraokeTemplate && st.templateSummary && (
                        <div className="truncate text-[9.5px] text-[#F6B86B]/90">
                          {st.templateSummary}
                        </div>
                      )}
                    </button>
                    {!st.isBuiltIn && (
                      <button
                        type="button"
                        aria-label={`Delete ${st.name}`}
                        onClick={() => onDeleteSubtitleStyle(st.id)}
                        className="shrink-0 rounded p-1 text-[#8B939E] hover:text-[#F4A6A3]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => styleAssInputRef.current?.click()}
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-[#323842] bg-[#1A1E24] px-3 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#242A32]"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add style / karaoke .ass file</span>
            </button>

            <label className="flex cursor-pointer items-start gap-2 rounded-md border border-[#2E343D] bg-[#121417] px-2.5 py-2 text-[11px] text-[#CBD2DC] hover:border-[#464E5B]">
              <input
                type="checkbox"
                data-testid="rtl-correction-all-lines-checkbox"
                checked={rtlCorrectionAllLines}
                onChange={(e) => onToggleRtlCorrectionAllLines(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#E86A33]"
              />
              <span className="leading-snug">
                <span className="font-medium text-[#E6E9ED]">RTL correction all lines</span>
                <span className="block text-[10px] text-[#8B939E]">
                  Fixes Persian/Arabic bidi &amp; punctuation (MasafAutomation) before applying karaoke FX.
                </span>
              </span>
            </label>
          </div>

          <div className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#E6E9ED]">SRT subtitles input</h2>
              <button
                type="button"
                onClick={() => srtInputRef.current?.click()}
                className="text-[11px] font-medium text-[#E86A33] hover:text-[#F6B86B]"
              >
                Upload .srt
              </button>
            </div>
            <input
              ref={srtInputRef}
              type="file"
              accept=".srt,text/plain"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadSrtFile(f);
                e.target.value = '';
              }}
            />
            {onGenerateGeminiSrt && (
              <div className="space-y-2 rounded-md border border-[#3B4252] bg-[#14171D] p-2.5">
                <input
                  ref={geminiMediaInputRef}
                  type="file"
                  accept="audio/*,video/*,.mkv,.avi,.mov,.flv,.wmv,.aac,.m4a,.mp3,.wav"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onGenerateGeminiSrt({ file: f, language: geminiLanguage, maxWordsPerLine: geminiMaxWords });
                    e.target.value = '';
                  }}
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[10px] text-[#9AA2AE]">
                    {mainMediaName ? (
                      <>Source: <strong className="text-[#CBD2DC]">{mainMediaName}</strong></>
                    ) : (
                      'Auto-transcribe with timestamps'
                    )}
                  </span>
                  <select
                    aria-label="Gemini transcription language"
                    value={geminiLanguage}
                    disabled={isGeneratingGeminiSrt}
                    onChange={(e) => setGeminiLanguage(e.target.value)}
                    className="h-6 rounded border border-[#2F353F] bg-[#111315] px-1.5 text-[10px] text-[#CBD2DC] focus:border-[#E86A33] focus:outline-none disabled:opacity-50"
                  >
                    <option value="auto">Auto-detect</option>
                    <option value="English">English</option>
                    <option value="Persian">Persian (Farsi)</option>
                    <option value="Arabic">Arabic</option>
                    <option value="Turkish">Turkish</option>
                    <option value="Urdu">Urdu</option>
                    <option value="Spanish">Spanish</option>
                    <option value="French">French</option>
                    <option value="German">German</option>
                  </select>
                </div>
                <label className="flex items-center justify-between gap-2 text-[10px] text-[#9AA2AE]">
                  <span>Max words per line (sooner cue end timings)</span>
                  <input
                    type="number"
                    data-testid="gemini-srt-max-words-input"
                    aria-label="Max words per subtitle line"
                    min={1}
                    max={12}
                    step={1}
                    value={geminiMaxWords}
                    disabled={isGeneratingGeminiSrt}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) {
                        setGeminiMaxWords(Math.max(1, Math.min(12, Math.round(v))));
                      }
                    }}
                    className="h-6 w-14 rounded border border-[#2F353F] bg-[#111315] px-1.5 text-center font-mono text-[10px] text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none disabled:opacity-50"
                  />
                </label>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    data-testid="generate-srt-gemini-btn"
                    disabled={isGeneratingGeminiSrt}
                    onClick={() => {
                      if (mainMediaName) {
                        onGenerateGeminiSrt({ language: geminiLanguage, maxWordsPerLine: geminiMaxWords });
                      } else {
                        geminiMediaInputRef.current?.click();
                      }
                    }}
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-[#E86A33]/70 bg-[#E86A33]/18 px-3 text-[11px] font-semibold text-[#F6B86B] hover:bg-[#E86A33]/28 disabled:opacity-50"
                  >
                    {isGeneratingGeminiSrt ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Transcribing with Gemini…</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Generate SRT via Gemini</span>
                      </>
                    )}
                  </button>
                  {mainMediaName && (
                    <button
                      type="button"
                      disabled={isGeneratingGeminiSrt}
                      title="Pick a different audio or video file to transcribe"
                      onClick={() => geminiMediaInputRef.current?.click()}
                      className="h-8 shrink-0 rounded-md border border-[#323842] bg-[#111315] px-2 text-[10px] font-medium text-[#CBD2DC] hover:bg-[#22262C] disabled:opacity-40"
                    >
                      Other file
                    </button>
                  )}
                </div>
                {geminiSrtError && (
                  <div
                    role="alert"
                    className="rounded border border-[#6E2D2C] bg-[#2B1718] px-2 py-1 text-[10px] leading-relaxed text-[#F4A6A3]"
                  >
                    {geminiSrtError}
                  </div>
                )}
                {geminiSrtStatus && !geminiSrtError && (
                  <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-2 py-1 text-[10px] leading-relaxed text-[#9CE3B8]">
                    {geminiSrtStatus}
                  </div>
                )}
              </div>
            )}
            <textarea
              value={srtText}
              onChange={(e) => {
                setMasafSplitStatus(null);
                onSrtTextChange(e.target.value);
              }}
              rows={5}
              placeholder={'1\n00:00:00,500 --> 00:00:03,200\nPaste or upload your .srt cues here'}
              className="studio-scroll w-full rounded-md border border-[#2F353F] bg-[#111315] p-2.5 font-mono text-[10px] leading-relaxed text-[#CBD2DC] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
            />
            <div className="space-y-1.5 rounded-md border border-[#2F353F] bg-[#14171D] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="masaf-split-words-input"
                  className="text-[10px] leading-tight text-[#9AA2AE]"
                >
                  Split Line <span className="text-[#CBD2DC]">(Masaf timing)</span> · words/line
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="masaf-split-words-input"
                    type="number"
                    data-testid="masaf-split-words-input"
                    aria-label="Words per line for Split Line"
                    min={1}
                    max={20}
                    step={1}
                    value={masafSplitWords}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) {
                        setMasafSplitWords(clampSplitWordsCount(v, 4));
                        setMasafSplitStatus(null);
                      }
                    }}
                    className="h-7 w-14 rounded border border-[#2F353F] bg-[#111315] px-1.5 text-center font-mono text-[10px] text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                  />
                  <button
                    type="button"
                    data-testid="masaf-split-line-btn"
                    disabled={srtCueCount === 0}
                    onClick={() => {
                      const res = splitSrtByWordsMasaf(srtText, masafSplitWords);
                      if (res.originalCueCount === 0) {
                        setMasafSplitStatus('No valid SRT cues found to split.');
                        return;
                      }
                      if (res.splitCueCount === 0) {
                        setMasafSplitStatus(
                          `All ${res.originalCueCount} cue${res.originalCueCount === 1 ? '' : 's'} already have ≤ ${masafSplitWords} word${masafSplitWords === 1 ? '' : 's'}.`,
                        );
                        return;
                      }
                      onSrtTextChange(res.srtText);
                      setMasafSplitStatus(
                        `Split ${res.splitCueCount} line${res.splitCueCount === 1 ? '' : 's'} → ${res.outputCueCount} cues (max ${masafSplitWords} word${masafSplitWords === 1 ? '' : 's'}/line, Masaf timing).`,
                      );
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded border border-[#3B4252] bg-[#1E232A] px-2.5 text-[10.5px] font-medium text-[#E6E9ED] hover:border-[#E86A33]/70 hover:bg-[#262C35] disabled:opacity-40"
                  >
                    <Scissors className="h-3 w-3 text-[#F6B86B]" aria-hidden="true" />
                    <span>Split Line</span>
                  </button>
                </div>
              </div>
              {masafSplitStatus && (
                <div
                  data-testid="masaf-split-status"
                  className="rounded border border-[#2E4D3B] bg-[#14231A] px-2 py-1 text-[10px] text-[#9CE3B8]"
                >
                  {masafSplitStatus}
                </div>
              )}
            </div>
            {srtError && (
              <div className="rounded border border-[#6E2D2C] bg-[#2B1718] px-2.5 py-1.5 text-[10px] text-[#F4A6A3]">
                {srtError}
              </div>
            )}
            <div className="text-[11px] text-[#8B939E]">
              {srtCueCount > 0 ? (
                <span className="text-[#CBD2DC]">
                  {srtCueCount} cues parsed → style <span className="font-mono text-[#F6B86B]">{activeStyleObj?.styleName}</span>. Click <strong>Finalize &amp; save subtitle</strong> below to write it to <span className="font-mono">temp_audio/</span>.
                </span>
              ) : (
                'Paste or upload an .srt file, pick a style above, then click Finalize & save subtitle.'
              )}
            </div>
            <button
              type="button"
              onClick={onFinalizeSubtitle}
              disabled={srtCueCount === 0 || isFinalizingSubtitle}
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-[#E86A33] px-3 text-[11px] font-semibold text-[#111315] hover:bg-[#F07A46] disabled:opacity-40"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isFinalizingSubtitle ? 'Saving to temp_audio/…' : 'Finalize & save subtitle'}</span>
            </button>
            {finalizedSubInfo && (
              <div className="space-y-1.5">
                <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-2.5 py-1.5 text-[10px] leading-relaxed text-[#9CE3B8]">
                  <div className="font-semibold">
                    Finalized at {finalizedSubInfo.timestamp} ({finalizedSubInfo.cueCount} cues · {finalizedSubInfo.styleName})
                  </div>
                  {finalizedSubInfo.rescaledFrom && (
                    <div className="font-mono text-[9.5px] text-[#F6B86B]">
                      Auto-matched resolution {finalizedSubInfo.rescaledFrom.x}×{finalizedSubInfo.rescaledFrom.y} → {template.width}×{template.height} before FX
                    </div>
                  )}
                  {finalizedSubInfo.rtlCorrectedCount !== undefined && finalizedSubInfo.rtlCorrectedCount > 0 && (
                    <div className="text-[#CBD2DC]">
                      RTL correction applied to {finalizedSubInfo.rtlCorrectedCount} cue{finalizedSubInfo.rtlCorrectedCount === 1 ? '' : 's'} before FX
                    </div>
                  )}
                  {finalizedSubInfo.usedKaraokeEngine && (
                    <div className="text-[#CBD2DC]">
                      Karaoke engine emitted {finalizedSubInfo.appliedFxCount ?? 0} FX lines
                    </div>
                  )}
                  <div className="font-mono break-all">{finalizedSubInfo.savedPath}</div>
                  {finalizedSubInfo.mergedPath && (
                    <div className="font-mono break-all">+ {finalizedSubInfo.mergedPath}</div>
                  )}
                </div>
                {finalizedSubInfo.missingFonts && finalizedSubInfo.missingFonts.length > 0 && (
                  <div
                    role="alert"
                    data-testid="missing-fonts-alert"
                    className="flex items-start gap-2 rounded border border-[#9E3533] bg-[#361718] px-2.5 py-2 text-[10.5px] leading-relaxed text-[#FFB4B1]"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F87171]" aria-hidden="true" />
                    <div>
                      <div className="font-semibold text-[#FCA5A5]">
                        Missing font(s): {finalizedSubInfo.missingFonts.join(', ')}
                      </div>
                      <div className="text-[#F4B6B4]">
                        Upload the font file(s) below into <span className="font-mono">fonts/</span> so the live preview, FFmpeg, and Colab render them accurately.
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="generate-subtitle-ass-btn"
                onClick={() => onGenerateSubtitleAss?.()}
                disabled={srtCueCount === 0 || isGeneratingSubtitleAss}
                className="inline-flex h-8 items-center justify-center gap-1 rounded-md border border-[#E86A33]/65 bg-[#E86A33]/18 px-2 text-[10.5px] font-semibold text-[#F6B86B] hover:bg-[#E86A33]/28 disabled:opacity-40"
              >
                {isGeneratingSubtitleAss ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                )}
                <span>{isGeneratingSubtitleAss ? 'Saving…' : 'Generate subtitle.ass'}</span>
              </button>
              <button
                type="button"
                data-testid="generate-merged-ass-btn"
                onClick={() => onGenerateMergedAss?.()}
                disabled={isGeneratingMergedAss}
                className="inline-flex h-8 items-center justify-center gap-1 rounded-md border border-[#4E9A6F] bg-[#162C20] px-2 text-[10.5px] font-semibold text-[#9CE3B8] hover:bg-[#1E3B2B] disabled:opacity-40"
              >
                {isGeneratingMergedAss ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                )}
                <span>{isGeneratingMergedAss ? 'Merging…' : 'Generate merged.ass'}</span>
              </button>
            </div>
            {subtitleAssStatus && (
              <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-2.5 py-1.5 text-[10px] leading-relaxed text-[#9CE3B8]">
                {subtitleAssStatus}
                {subtitleAssSavedPath && (
                  <div className="mt-0.5 break-all font-mono text-[9.5px]">{subtitleAssSavedPath}</div>
                )}
              </div>
            )}
            {mergedAssStatus && (
              <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-2.5 py-1.5 text-[10px] leading-relaxed text-[#9CE3B8]">
                {mergedAssStatus}
                {mergedAssSavedPath && (
                  <div className="mt-0.5 break-all font-mono text-[9.5px]">{mergedAssSavedPath}</div>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={onDownloadSubtitleAss}
                disabled={srtCueCount === 0}
                className="h-7 rounded border border-[#323842] bg-[#111315] px-2 text-[10px] font-medium text-[#E6E9ED] hover:bg-[#22262C] disabled:opacity-40"
              >
                Download subtitle.ass
              </button>
              <button
                type="button"
                onClick={onDownloadMergedAss}
                className="h-7 rounded border border-[#E86A33]/60 bg-[#E86A33]/12 px-2 text-[10px] font-medium text-[#F6B86B] hover:bg-[#E86A33]/20"
              >
                Download merged.ass
              </button>
            </div>
            <p className="text-[9.5px] leading-relaxed text-[#7E8794]">
              Use <strong>Download subtitle.ass</strong> for captions only, or <strong>Download merged.ass</strong> for EQ + subtitles combined in one file.
            </p>
          </div>

          {/* ── Extract & export SRT from pasted/uploaded JSON (Whisper, custom, embedded SRT) ── */}
          <div className="p-4 space-y-2.5" data-testid="json-srt-extractor">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <FileJson className="h-3.5 w-3.5 text-[#E86A33]" aria-hidden="true" />
                <h2 className="text-xs font-semibold text-[#E6E9ED]">Extract SRT from JSON</h2>
              </div>
              <button
                type="button"
                onClick={() => jsonSrtInputRef.current?.click()}
                className="text-[11px] font-medium text-[#E86A33] hover:text-[#F6B86B]"
              >
                Upload .json
              </button>
            </div>
            <p className="text-[10px] leading-relaxed text-[#8B939E]">
              Paste or upload a JSON containing an <span className="font-mono text-[#CBD2DC]">srt</span> field, Whisper <span className="font-mono text-[#CBD2DC]">segments[]</span>, <span className="font-mono text-[#CBD2DC]">subtitles[]</span>, or <span className="font-mono text-[#CBD2DC]">words[]</span> to copy, download <span className="font-mono">.srt</span>, or load into the editor.
            </p>
            <input
              ref={jsonSrtInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  void f.text().then((txt) => {
                    setJsonSrtInput(txt);
                    runJsonSrtExtract(txt, f.name);
                  });
                }
                e.target.value = '';
              }}
            />
            <textarea
              value={jsonSrtInput}
              onChange={(e) => {
                setJsonSrtInput(e.target.value);
                setJsonSrtError(null);
              }}
              rows={4}
              aria-label="JSON subtitle source"
              placeholder={'{\n  "segments": [{ "start": 0.0, "end": 2.4, "text": "Hello" }]\n}'}
              className="studio-scroll w-full rounded-md border border-[#2F353F] bg-[#111315] p-2 font-mono text-[10px] leading-relaxed text-[#CBD2DC] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
            />
            <button
              type="button"
              disabled={!jsonSrtInput.trim()}
              onClick={() => runJsonSrtExtract(jsonSrtInput, jsonSrtFileName)}
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-[#E86A33]/60 bg-[#E86A33]/15 px-3 text-[11px] font-semibold text-[#F6B86B] hover:bg-[#E86A33]/25 disabled:opacity-40"
            >
              <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Extract SRT from JSON</span>
            </button>
            {jsonSrtError && (
              <div
                role="alert"
                className="rounded border border-[#6E2D2C] bg-[#2B1718] px-2.5 py-1.5 text-[10px] leading-relaxed text-[#F4A6A3]"
              >
                {jsonSrtError}
              </div>
            )}
            {jsonSrtResult && (
              <div className="space-y-2 rounded-md border border-[#2E4D3B] bg-[#111315] p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-[#9CE3B8]">
                  <span className="font-semibold">
                    {jsonSrtResult.cueCount} cue{jsonSrtResult.cueCount === 1 ? '' : 's'} found
                  </span>
                  <span className="font-mono text-[9.5px] text-[#CBD2DC]">
                    {jsonSrtResult.sourceField} ({jsonSrtResult.format})
                  </span>
                </div>
                <pre className="studio-scroll max-h-28 overflow-auto rounded border border-[#262A30] bg-[#0D0F12] p-2 font-mono text-[9.5px] leading-relaxed text-[#C9D1DC]">
                  {jsonSrtResult.srtText}
                </pre>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyExtractedSrt()}
                    className="inline-flex h-7 items-center justify-center gap-1 rounded border border-[#323842] bg-[#1A1E24] px-2 text-[10.5px] font-medium text-[#E6E9ED] hover:bg-[#242A32]"
                  >
                    {jsonSrtCopied ? (
                      <Check className="h-3 w-3 text-[#5FD18B]" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>{jsonSrtCopied ? 'Copied!' : 'Copy SRT'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadExtractedSrt}
                    className="inline-flex h-7 items-center justify-center gap-1 rounded border border-[#323842] bg-[#1A1E24] px-2 text-[10.5px] font-medium text-[#E6E9ED] hover:bg-[#242A32]"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    <span>Download .srt</span>
                  </button>
                </div>
                {onLoadSrtFromJson && (
                  <button
                    type="button"
                    onClick={() =>
                      onLoadSrtFromJson(
                        jsonSrtResult.srtText,
                        jsonSrtResult.sourceField,
                        jsonSrtResult.cueCount,
                      )
                    }
                    className="inline-flex h-7 w-full items-center justify-center gap-1.5 rounded bg-[#E86A33] px-2 text-[10.5px] font-semibold text-[#111315] hover:bg-[#F07A46]"
                  >
                    <Check className="h-3 w-3" aria-hidden="true" />
                    <span>Load into SRT editor</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* ── Fonts folder (./fonts/) manager for libass fontsdir= + live preview ── */}
          <div className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#E6E9ED]">Fonts folder (fonts/)</h2>
              <span className="font-mono text-[10px] text-[#8B939E]">
                {customFonts.length} custom
              </span>
            </div>
            <p className="text-[10px] leading-relaxed text-[#8B939E]">
              Stored in <span className="font-mono text-[#CBD2DC]">{fontsDir || 'fonts/'}</span>. FFmpeg &amp; Colab read this folder via <span className="font-mono">fontsdir=</span> without installing fonts into Windows.
            </p>

            <input
              ref={fontInputRef}
              type="file"
              accept=".ttf,.otf,.ttc,.woff,.woff2"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onUploadFontFiles(e.target.files);
                }
                e.target.value = '';
              }}
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFont(true);
              }}
              onDragLeave={() => setIsDraggingFont(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingFont(false);
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  onUploadFontFiles(e.dataTransfer.files);
                }
              }}
              onClick={() => fontInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fontInputRef.current?.click();
                }
              }}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed px-3 py-3 text-center transition-colors ${
                isDraggingFont
                  ? 'border-[#E86A33] bg-[#E86A33]/12 text-[#F6B86B]'
                  : 'border-[#38404B] bg-[#111315] text-[#9AA2AE] hover:border-[#E86A33]/70'
              }`}
            >
              {isBusyFont ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#E86A33]" aria-hidden="true" />
              ) : (
                <Upload className="h-4 w-4 text-[#E86A33]" aria-hidden="true" />
              )}
              <span className="mt-1 text-[10.5px] font-medium text-[#E6E9ED]">
                Drop .ttf / .otf / .woff font here or click
              </span>
            </div>

            <div className="flex gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Link2 className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#6E7785]" aria-hidden="true" />
                <input
                  type="url"
                  value={fontUrlInput}
                  onChange={(e) => setFontUrlInput(e.target.value)}
                  placeholder="Paste font URL or Drive share link"
                  aria-label="Font URL or Google Drive link"
                  className="h-7 w-full rounded border border-[#2F353F] bg-[#111315] pl-6 pr-2 text-[10.5px] text-[#E6E9ED] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
                />
              </div>
              <button
                type="button"
                disabled={isBusyFont || !fontUrlInput.trim()}
                onClick={() => {
                  const u = fontUrlInput.trim();
                  if (!u) return;
                  onFetchFontFromUrl(u);
                  setFontUrlInput('');
                }}
                className="h-7 shrink-0 rounded border border-[#323842] bg-[#1A1E24] px-2.5 text-[10.5px] font-medium text-[#E6E9ED] hover:bg-[#242A32] disabled:opacity-40"
              >
                Fetch
              </button>
            </div>

            <button
              type="button"
              disabled={isBusyFont}
              onClick={onPickFontFromDrive}
              className="inline-flex h-7 w-full items-center justify-center gap-1.5 rounded border border-[#323842] bg-[#111315] px-2.5 text-[10.5px] font-medium text-[#CBD2DC] hover:bg-[#1E2228] disabled:opacity-40"
            >
              <FolderOpen className="h-3.5 w-3.5 text-[#E86A33]" aria-hidden="true" />
              <span>Import font from Google Drive</span>
            </button>

            {fontError && (
              <div role="alert" className="rounded border border-[#6E2D2C] bg-[#2B1718] px-2 py-1 text-[10px] text-[#F4A6A3]">
                {fontError}
              </div>
            )}
            {fontStatus && !fontError && (
              <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-2 py-1 text-[10px] text-[#9CE3B8]">
                {fontStatus}
              </div>
            )}

            {customFonts.length > 0 && (
              <div className="space-y-1">
                {customFonts.map((f) => (
                  <div
                    key={f.filename}
                    className="flex items-center justify-between gap-2 rounded border border-[#2E343D] bg-[#121417] px-2 py-1.5 text-[10.5px]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[#E6E9ED]">{f.family}</div>
                      <div className="truncate font-mono text-[9.5px] text-[#8B939E]">
                        {f.filename} · {(f.sizeBytes / 1024).toFixed(0)} KB
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove font ${f.filename}`}
                      onClick={() => onDeleteFont(f.filename)}
                      className="shrink-0 rounded p-1 text-[#8B939E] hover:text-[#F4A6A3]"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB 4: AUDIO (Background music bed) — encode settings moved to the Render Code Zone ── */}
      {subTab === 'audio' && (
        <div className="divide-y divide-[#262A30]">
          <div className="p-4 space-y-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-[#E6E9ED]">Background music</h2>
                <SectionDefaultButton onClick={() => onResetSection?.('audio')} />
              </div>
              <p className="mt-0.5 text-[10px] leading-relaxed text-[#8B939E]">
                Mixed under the main video audio (or alone if the main clip is silent). Saved into the current temp project folder.
              </p>
            </div>
            <input
              ref={bgMusicInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.mka"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadBgMusic?.(f);
                e.target.value = '';
              }}
            />
            {bgMusicName ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 rounded-md border border-[#2E4D3B] bg-[#14231A] px-2.5 py-2 text-xs text-[#9CE3B8]">
                  <span className="min-w-0 truncate font-medium">{bgMusicName}</span>
                  <button
                    type="button"
                    onClick={() => onClearBgMusic?.()}
                    className="shrink-0 rounded p-1 text-[#8B939E] hover:text-[#F4A6A3]"
                    aria-label="Remove background music"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                <div className="space-y-1.5 rounded-md border border-[#2A2F38] bg-[#121519] p-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-medium text-[#CBD2DC]">Google Drive (for ONE-GO)</span>
                    <button
                      type="button"
                      disabled={isUploadingBgMusicToDrive || !onUploadBgMusicToDrive}
                      onClick={() => onUploadBgMusicToDrive?.()}
                      className="inline-flex h-6 items-center gap-1 rounded border border-[#E86A33]/60 bg-[#E86A33]/15 px-2 text-[10px] font-medium text-[#F6B86B] hover:bg-[#E86A33]/25 disabled:opacity-50"
                    >
                      {isUploadingBgMusicToDrive ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Upload className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>{isUploadingBgMusicToDrive ? 'Uploading…' : bgMusicDriveColabPath ? 'Re-upload' : 'Upload to Drive'}</span>
                    </button>
                  </div>
                  <input
                    type="text"
                    value={bgMusicDriveColabPath || ''}
                    onChange={(e) => onBgMusicDrivePathChange?.(e.target.value)}
                    placeholder="/content/drive/MyDrive/EQ_ASS_Music/track.mp3"
                    aria-label="Background music Google Drive Colab path"
                    className="h-7 w-full rounded border border-[#2F353F] bg-[#0D1014] px-2 font-mono text-[10px] text-[#E6E9ED] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
                  />
                  {bgMusicDriveStatus && !bgMusicDriveError && (
                    <div className="text-[9.5px] text-[#9CE3B8]">{bgMusicDriveStatus}</div>
                  )}
                  {bgMusicDriveError && (
                    <div role="alert" className="text-[9.5px] text-[#F4A6A3]">{bgMusicDriveError}</div>
                  )}
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => bgMusicInputRef.current?.click()}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-[#323842] bg-[#1A1E24] px-3 text-xs font-medium text-[#E6E9ED] hover:bg-[#242A32]"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>Upload background music</span>
              </button>
            )}
            <SliderRow
              id="tpl-bg-music-vol"
              label="Background music volume"
              value={template.bgMusicVolume}
              min={0}
              max={1}
              step={0.05}
              display={`${Math.round(template.bgMusicVolume * 100)}%`}
              onChange={(v) => onChange({ bgMusicVolume: v })}
            />
            <SliderRow
              id="tpl-main-audio-vol"
              label="Main audio volume"
              value={template.mainAudioVolume}
              min={0}
              max={1}
              step={0.05}
              display={`${Math.round(template.mainAudioVolume * 100)}%`}
              onChange={(v) => onChange({ mainAudioVolume: v })}
            />
            <label className="block text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Fade in (s)</span>
              <input
                type="number"
                min={0}
                max={30}
                step={0.5}
                value={template.bgMusicFadeInSec}
                onChange={(e) => onChange({ bgMusicFadeInSec: Math.max(0, Math.min(30, Number(e.target.value) || 0)) })}
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 font-mono text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <label className="block text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Fade out (s)</span>
              <input
                type="number"
                min={0}
                max={30}
                step={0.5}
                value={template.bgMusicFadeOutSec}
                onChange={(e) => onChange({ bgMusicFadeOutSec: Math.max(0, Math.min(30, Number(e.target.value) || 0)) })}
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 font-mono text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between text-xs text-[#9AA2AE]">
              <span>Loop music to fill the main video duration</span>
              <input type="checkbox" checked={template.bgMusicLoop} onChange={(e) => onChange({ bgMusicLoop: e.target.checked })} className="h-4 w-4 accent-[#E86A33]" />
            </label>

            {/* Smart Dynamic Background Music Adjustment (Python Auto-Duck / Gemini AI / Both) */}
            <div className="mt-2 space-y-2.5 rounded-md border border-[#2E343D] bg-[#14171D] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#E6E9ED]">Smart Music Dynamics</span>
                <span className="font-mono text-[9.5px] uppercase tracking-wider text-[#F6B86B]">
                  {(template.bgMusicSmartMode ?? 'python') === 'both'
                    ? 'Python + Gemini'
                    : (template.bgMusicSmartMode ?? 'python') === 'warm_mix'
                      ? 'Warm Mix (Ref)'
                      : template.bgMusicSmartMode ?? 'python'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Smart music adjustment mode">
                {(
                  [
                    { id: 'static', label: 'Static (Flat)' },
                    { id: 'python', label: 'Python Auto-Duck' },
                    { id: 'warm_mix', label: 'Warm Mix (Ref)' },
                    { id: 'gemini', label: 'Gemini AI Curve' },
                    { id: 'both', label: 'Both (Hybrid)' },
                  ] as Array<{ id: BgMusicSmartMode; label: string }>
                ).map((opt) => {
                  const active = (template.bgMusicSmartMode ?? 'python') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`smart-music-mode-${opt.id}`}
                      aria-pressed={active}
                      onClick={() => onChange({ bgMusicSmartMode: opt.id })}
                      className={`h-7 rounded border px-2 text-[10px] font-medium transition-colors ${
                        opt.id === 'both' ? 'col-span-2 ' : ''
                      }${
                        active
                          ? 'border-[#E86A33] bg-[#E86A33]/20 text-[#F6B86B]'
                          : 'border-[#2E343D] bg-[#111315] text-[#9AA2AE] hover:border-[#414957] hover:text-[#E6E9ED]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              {(template.bgMusicSmartMode ?? 'python') !== 'static' && (
                <p className="text-[10px] leading-relaxed text-[#8B939E]">
                  {(template.bgMusicSmartMode ?? 'python') === 'warm_mix'
                    ? 'Reverse-engineered broadcast preset: levels center speech, widens & warms stereo music bed, ducks deeply under voice, and glues with a soft peak limiter.'
                    : (template.bgMusicSmartMode ?? 'python') === 'python'
                      ? 'FFmpeg sidechain ducking + vocal-pocket EQ automatically lowers music under speech and swells in pauses.'
                      : (template.bgMusicSmartMode ?? 'python') === 'gemini'
                        ? 'Gemini reads your timestamped SRT and builds a dynamic emotional volume curve across the video.'
                        : 'Combines Gemini emotional macro-swells with real-time Python/FFmpeg speech ducking.'}
                </p>
              )}
              {((template.bgMusicSmartMode ?? 'python') === 'python' ||
                (template.bgMusicSmartMode ?? 'python') === 'warm_mix' ||
                (template.bgMusicSmartMode ?? 'python') === 'both') && (
                <SliderRow
                  id="tpl-bg-music-duck"
                  label="Duck level under speech"
                  value={template.bgMusicDuckLevel ?? 0.3}
                  min={0.05}
                  max={0.95}
                  step={0.05}
                  display={`${Math.round((template.bgMusicDuckLevel ?? 0.3) * 100)}%`}
                  onChange={(v) => onChange({ bgMusicDuckLevel: v })}
                />
              )}
              {((template.bgMusicSmartMode ?? 'python') === 'gemini' ||
                (template.bgMusicSmartMode ?? 'python') === 'both') && (
                <div className="space-y-2">
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      data-testid="generate-music-dynamics-btn"
                      disabled={isGeneratingMusicDynamics || !srtText.trim()}
                      onClick={() => onGenerateMusicDynamics?.()}
                      className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-[#E86A33]/70 bg-[#E86A33]/18 px-2.5 text-[10.5px] font-semibold text-[#F6B86B] hover:bg-[#E86A33]/28 disabled:opacity-45"
                    >
                      {isGeneratingMusicDynamics ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          <span>Building AI curve…</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{bgMusicDynamicsPlan ? 'Regenerate AI Mix Curve' : 'Generate AI Mix Curve'}</span>
                        </>
                      )}
                    </button>
                    {bgMusicDynamicsPlan && onClearMusicDynamics && (
                      <button
                        type="button"
                        onClick={() => onClearMusicDynamics()}
                        aria-label="Clear AI music dynamics curve"
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#2E343D] bg-[#111315] text-[#8B939E] hover:text-[#F4A6A3]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  {bgMusicDynamicsError && (
                    <div role="alert" className="rounded border border-[#6E2D2C] bg-[#2B1718] px-2 py-1 text-[10px] text-[#F4A6A3]">
                      {bgMusicDynamicsError}
                    </div>
                  )}
                  {bgMusicDynamicsPlan && (
                    <div className="space-y-1.5 rounded border border-[#2A2F38] bg-[#101216] p-2 text-[10px]">
                      <div className="text-[#CBD2DC]">{bgMusicDynamicsPlan.strategySummary}</div>
                      <div className="max-h-28 space-y-1 overflow-y-auto studio-scroll pr-1">
                        {bgMusicDynamicsPlan.segments.map((seg, i) => (
                          <div key={`${seg.start_sec}-${i}`} className="flex items-center justify-between gap-2 font-mono text-[9.5px] text-[#9AA2AE]">
                            <span>{seg.start_sec.toFixed(1)}–{seg.end_sec.toFixed(1)}s · {seg.mood_cue}</span>
                            <span className="text-[#F6B86B]">{Math.round(seg.gain * 100)}%</span>
                          </div>
                        ))}
                      </div>
                      {bgMusicDynamicsPath && (
                        <div className="truncate font-mono text-[9px] text-[#6E7681]">Saved: {bgMusicDynamicsPath}</div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {activeVideoStyle?.rendererKind === 'vhs2' && (
              <div className="mt-2 rounded-md border border-[#2E343D] bg-[#14171D] p-2.5">
                <SliderRow
                  id="tpl-vhs-glitch-sfx-vol"
                  label="VHS glitch transition SFX"
                  value={template.vhsGlitchSfxVolume ?? 0.55}
                  min={0}
                  max={1}
                  step={0.05}
                  display={`${Math.round((template.vhsGlitchSfxVolume ?? 0.55) * 100)}%`}
                  onChange={(v) => onChange({ vhsGlitchSfxVolume: v })}
                />
              </div>
            )}
          </div>

          {/* AI SRT-based Vocalless Background Music Finder */}
          <div className="p-4 space-y-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E6E9ED]">
                <Sparkles className="h-3.5 w-3.5 text-[#E86A33]" aria-hidden="true" />
                <span>AI Music Finder (Vocalless)</span>
              </span>
              <input
                type="checkbox"
                checked={template.bgMusicAiEnabled !== false}
                onChange={(e) => onChange({ bgMusicAiEnabled: e.target.checked })}
                className="h-4 w-4 accent-[#E86A33]"
                aria-label="Enable AI vocalless background music finder"
              />
            </label>
            {template.bgMusicAiEnabled !== false ? (
              <div className="space-y-2.5">
                <p className="text-[10px] leading-relaxed text-[#8B939E]">
                  Reads the SRT in the <span className="font-medium text-[#CBD2DC]">Subs</span> tab to suggest strictly instrumental (vocalless) background music. Runs automatically after <span className="font-medium text-[#CBD2DC]">Generate via Gemini</span>; click below for pasted/uploaded SRT.
                </p>
                <button
                  type="button"
                  disabled={isAnalyzingBgMusic || !srtText.trim()}
                  onClick={() => onAnalyzeSrtForBgMusic?.()}
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-[#E86A33]/60 bg-[#E86A33]/15 px-3 text-xs font-medium text-[#F6B86B] hover:bg-[#E86A33]/25 disabled:opacity-45"
                >
                  {isAnalyzingBgMusic ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {isAnalyzingBgMusic
                      ? 'Analyzing SRT…'
                      : srtText.trim()
                        ? 'Analyze SRT & suggest vocalless music'
                        : 'Add SRT in Subs tab first'}
                  </span>
                </button>
                {bgMusicPlanError && (
                  <div role="alert" className="rounded border border-[#5A2D2C] bg-[#241414] px-2 py-1.5 text-[10px] text-[#F4A6A3]">
                    {bgMusicPlanError}
                  </div>
                )}
                {bgMusicPlan && (
                  <div className="space-y-2 rounded-md border border-[#2E343D] bg-[#121519] p-2.5 text-[10px]">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-semibold text-[#F6B86B]">{bgMusicPlan.mood}</span>
                      <span className="font-mono text-[9.5px] text-[#8B939E]">
                        {bgMusicPlan.bpmRange}
                      </span>
                    </div>
                    <p className="leading-relaxed text-[#CBD2DC]">{bgMusicPlan.conceptSummary}</p>
                    <div className="flex flex-wrap gap-1 text-[9.5px] text-[#9AA2AE]">
                      <span className="rounded border border-[#2E343D] bg-[#181B1F] px-1.5 py-0.5">{bgMusicPlan.genre}</span>
                      {bgMusicPlan.instruments.slice(0, 4).map((inst) => (
                        <span key={inst} className="rounded border border-[#2E343D] bg-[#181B1F] px-1.5 py-0.5">
                          {inst}
                        </span>
                      ))}
                    </div>
                    {bgMusicPlan.searchQueries.length > 0 && (
                      <div className="space-y-1 pt-1">
                        <div className="text-[9.5px] font-medium text-[#8B939E]">Suggested queries (click to load playable tracks):</div>
                        <div className="space-y-1">
                          {bgMusicPlan.searchQueries.map((q) => (
                            <div key={q} className="flex items-center justify-between gap-1.5 rounded border border-[#262B33] bg-[#0E1115] px-2 py-1">
                              <button
                                type="button"
                                onClick={() => void handleSearchPlayableMusic(q)}
                                className="min-w-0 flex-1 truncate text-left text-[#E6E9ED] hover:text-[#F6B86B]"
                              >
                                {q}
                              </button>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleSearchPlayableMusic(q)}
                                  className="rounded border border-[#E86A33]/60 bg-[#E86A33]/15 px-1.5 py-0.5 text-[9px] text-[#F6B86B] hover:bg-[#E86A33]/25"
                                >
                                  Search
                                </button>
                                <a
                                  href={`https://pixabay.com/music/search/${encodeURIComponent(q)}/`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="rounded border border-[#323842] bg-[#181B1F] px-1.5 py-0.5 text-[9px] text-[#9CE3B8] hover:border-[#9CE3B8]"
                                >
                                  Pixabay
                                </a>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {bgMusicPlanPath && (
                      <div className="truncate font-mono text-[9px] text-[#6E7785]">
                        Saved: {bgMusicPlanPath}
                      </div>
                    )}
                  </div>
                )}

                {/* Playable free/instrumental audio search */}
                <div className="space-y-2 rounded-md border border-[#2A2F38] bg-[#121519] p-2.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={aiTrackQuery}
                      onChange={(e) => setAiTrackQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleSearchPlayableMusic();
                      }}
                      placeholder="Search playable audio (e.g. ambient drone, soft piano)..."
                      className="h-7 min-w-0 flex-1 rounded border border-[#2F353F] bg-[#0D1014] px-2 text-[10.5px] text-[#E6E9ED] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={aiTrackSearching || !aiTrackQuery.trim()}
                      onClick={() => void handleSearchPlayableMusic()}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded bg-[#E86A33] px-2.5 text-[10px] font-semibold text-[#111315] hover:bg-[#F07A46] disabled:opacity-45"
                    >
                      {aiTrackSearching ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Search className="h-3 w-3" aria-hidden="true" />}
                      <span>Find</span>
                    </button>
                  </div>

                  {aiTrackError && (
                    <div role="alert" className="rounded border border-[#5A2D2C] bg-[#241414] px-2 py-1 text-[10px] text-[#F4A6A3]">
                      {aiTrackError}
                    </div>
                  )}
                  {aiTrackWarnings.length > 0 && (
                    <div className="text-[9.5px] text-[#F6B86B]">{aiTrackWarnings.join(' · ')}</div>
                  )}
                  {aiTrackStatus && (
                    <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-2 py-1 text-[10px] text-[#9CE3B8]">
                      {aiTrackStatus}
                    </div>
                  )}

                  {aiTracks.length > 0 && (
                    <div className="studio-scroll max-h-64 space-y-2 overflow-y-auto pr-0.5">
                      {aiTracks.slice(0, 8).map((track) => {
                        const busy = aiTrackBusyId === track.id;
                        return (
                          <div key={track.id} className="space-y-1.5 rounded border border-[#262B33] bg-[#0D1014] p-2">
                            <div className="min-w-0">
                              <div className="truncate text-[10.5px] font-medium text-[#E6E9ED]" title={track.title}>
                                {track.title}
                              </div>
                              <div className="font-mono text-[9px] text-[#8B939E]">
                                {track.provider}
                                {track.durationSec ? ` · ${Math.round(track.durationSec)}s` : ''}
                                {track.license ? ` · ${track.license}` : ''}
                              </div>
                            </div>
                            <audio controls preload="none" src={track.streamUrl} className="h-7 w-full" />
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleUsePlayableTrack(track, false)}
                                className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded bg-[#E86A33] px-2 text-[9.5px] font-semibold text-[#111315] hover:bg-[#F07A46] disabled:opacity-50"
                              >
                                {busy ? <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" /> : <Check className="h-2.5 w-2.5" aria-hidden="true" />}
                                <span>Use for Render</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleUsePlayableTrack(track, true)}
                                className="inline-flex h-6 items-center gap-1 rounded border border-[#2F353F] bg-[#16191D] px-2 text-[9.5px] text-[#F6B86B] hover:bg-[#232830] disabled:opacity-50"
                              >
                                <CloudUpload className="h-2.5 w-2.5" aria-hidden="true" />
                                <span>Save to Bank</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-[10px] text-[#6E7785]">
                AI SRT music analysis is disabled. Toggle on to auto-analyze generated or pasted SRT scripts.
              </p>
            )}
          </div>

          <div className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E6E9ED]">
                <Music className="h-3.5 w-3.5 text-[#E86A33]" aria-hidden="true" />
                <span>Generate with Mozart AI</span>
              </h2>
              {mozartConfigured === false && (
                <span className="rounded bg-[#3A2218] px-1.5 py-0.5 font-mono text-[9px] text-[#F6B86B]">
                  Key needed
                </span>
              )}
            </div>
            <p className="text-[10px] leading-relaxed text-[#8B939E]">
              Creates an AI background soundtrack via Mozart AI (<span className="font-mono">mozartai.com</span>), saves it into <span className="font-mono">bg_cache/</span> &amp; your active project, and attaches it automatically.
              {mozartConfigured === false && (
                <> Add <span className="font-mono text-[#F6B86B]">MOZART_AI_API_KEY</span> under Settings &gt; Secrets.</>
              )}
            </p>
            <textarea
              rows={2}
              value={mozartPrompt}
              onChange={(e) => setMozartPrompt(e.target.value)}
              placeholder="Describe the mood, instruments, and tempo..."
              className="w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 py-1.5 text-[11px] text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
            />
            <div className="flex flex-wrap gap-1">
              {[
                { label: 'VHS dark drone', prompt: 'dark moody VHS ambient analog synth drone, slow warm tape texture, subtle low pulse' },
                { label: 'Soft oud / nasheed', prompt: 'solemn warm ambient pads with gentle distant oud resonance, reflective emotional mood, slow tempo' },
                { label: 'Cinematic tension', prompt: 'deep cinematic low string drone with subtle atmospheric swell, documentary talkhead underscore' },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setMozartPrompt(preset.prompt)}
                  className="rounded border border-[#2E343D] bg-[#121417] px-2 py-0.5 text-[9.5px] text-[#A3ABB8] hover:border-[#E86A33] hover:text-[#F6B86B]"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <label className="flex cursor-pointer items-center justify-between text-[11px] text-[#9AA2AE]">
              <span>Instrumental only (no vocals)</span>
              <input
                type="checkbox"
                checked={mozartInstrumental}
                onChange={(e) => setMozartInstrumental(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#E86A33]"
              />
            </label>
            <button
              type="button"
              disabled={mozartBusy}
              onClick={() => void handleGenerateMozartMusic()}
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-[#E86A33]/60 bg-[#E86A33]/15 px-3 text-xs font-medium text-[#F6B86B] hover:bg-[#E86A33]/25 disabled:opacity-50"
            >
              {mozartBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{mozartBusy ? 'Generating track…' : 'Generate & attach music'}</span>
            </button>
            {mozartStatus && (
              <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-2 py-1.5 text-[10px] text-[#9CE3B8]">
                {mozartStatus}
              </div>
            )}
            {mozartError && (
              <div className="rounded border border-[#5A2D2C] bg-[#241414] px-2 py-1.5 text-[10px] text-[#F4A6A3]">
                {mozartError}
              </div>
            )}
          </div>

          <div className="p-4 space-y-2">
            <h2 className="text-xs font-semibold text-[#E6E9ED]">Encode settings</h2>
            <p className="text-[10px] leading-relaxed text-[#8B939E]">
              Style cache &amp; main render encoding (preset / CRF / duration) now live inside the{' '}
              <span className="font-medium text-[#F6B86B]">Render Code Zone</span> at the bottom of the main screen.
            </p>
          </div>
        </div>
      )}

      {/* ── TAB 5: AI (Background Providers, Mood Finder, Smart Auto-Face & Speaker Reference) ── */}
      {/* ── TAB 5: FACE (Dedicated Face Tracking JSON Builder, Speaker Ref & Sample Framing) ── */}
      {subTab === 'face' && (
        <div className="divide-y divide-[#262A30]">
          {/* Active Face-Track JSON Status */}
          <div className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#E6E9ED]">Face Tracking JSON</h2>
              <span
                className={`font-mono text-[10px] ${
                  faceTrack ? 'text-[#9CE3B8]' : 'text-[#8B939E]'
                }`}
              >
                {faceTrack ? `${faceTrack.targets.length} scene(s)` : 'Not loaded'}
              </span>
            </div>
            <p className="text-[10px] leading-relaxed text-[#8B939E]">
              Build a speaker-locked <span className="font-mono text-[#CBD2DC]">&lt;video_name&gt;.json</span> right here in Studio UI, or leave empty in Colab to auto-generate and save beside your main video.
            </p>

            {faceTrack && (
              <div className="rounded-md border border-[#2E4D3B] bg-[#14231A] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-[10.5px] font-semibold text-[#9CE3B8]">
                    {faceTrack.sourceName}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {rawFaceJsonText && onDownloadText && (
                      <button
                        type="button"
                        onClick={() => onDownloadText(rawFaceJsonText, faceTrack.sourceName || 'face_track.json')}
                        className="inline-flex h-6 items-center gap-1 rounded border border-[#3E6B50] bg-[#1A3022] px-2 text-[9.5px] font-medium text-[#B8F0CD] hover:bg-[#23402E]"
                      >
                        <Download className="h-3 w-3" aria-hidden="true" />
                        <span>Save</span>
                      </button>
                    )}
                    {onClearFaceTrack && (
                      <button
                        type="button"
                        onClick={onClearFaceTrack}
                        aria-label="Clear loaded face tracking JSON"
                        className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#3E6B50] bg-[#1A3022] text-[#9CE3B8] hover:text-[#F4A6A3]"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
                {faceJsonSavedPath && (
                  <p className="truncate font-mono text-[9.5px] text-[#7FB895]">
                    Saved: {faceJsonSavedPath}
                  </p>
                )}
              </div>
            )}

            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={onUploadFaceJson}
                className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded border border-[#323842] bg-[#111315] px-2.5 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#22262C]"
              >
                <FileJson className="h-3.5 w-3.5 text-[#E86A33]" aria-hidden="true" />
                <span>Load Existing JSON</span>
              </button>
              {rawFaceJsonText && onDownloadText && (
                <button
                  type="button"
                  onClick={() =>
                    onDownloadText(
                      rawFaceJsonText,
                      faceTrack?.sourceName ||
                        `${(mainMediaName || 'video').replace(/\.[^.]+$/, '')}.json`,
                    )
                  }
                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded border border-[#323842] bg-[#111315] px-2.5 text-[11px] font-medium text-[#CBD2DC] hover:bg-[#22262C]"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>JSON</span>
                </button>
              )}
            </div>
          </div>

          {/* Sample Framing Anchor (XY / Zoom / Headroom) */}
          <div className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#E6E9ED]">Sample Framing Anchor</h2>
              <span className="font-mono text-[9.5px] text-[#F6B86B]">
                {sampleFraming ? 'Anchor locked' : 'Live'}
              </span>
            </div>
            <p className="text-[10px] leading-relaxed text-[#8B939E]">
              Position the speaker inside the style frame using XY &amp; Zoom, then save that framing as the target pattern for face tracking.
            </p>
            <div className="grid grid-cols-4 gap-1.5 rounded-md border border-[#2E343D] bg-[#121417] p-2 text-center font-mono">
              <div>
                <div className="text-[8.5px] uppercase text-[#7E8794]">X%</div>
                <div className="text-[11px] font-semibold text-[#E6E9ED]">
                  {(sampleFraming ? sampleFraming.offsetX : template.videoOffsetX).toFixed(0)}
                </div>
              </div>
              <div>
                <div className="text-[8.5px] uppercase text-[#7E8794]">Y%</div>
                <div className="text-[11px] font-semibold text-[#E6E9ED]">
                  {(sampleFraming ? sampleFraming.offsetY : template.videoOffsetY).toFixed(0)}
                </div>
              </div>
              <div>
                <div className="text-[8.5px] uppercase text-[#7E8794]">Zoom</div>
                <div className="text-[11px] font-semibold text-[#E6E9ED]">
                  {(sampleFraming ? sampleFraming.zoom : template.videoZoom).toFixed(2)}x
                </div>
              </div>
              <div>
                <div className="text-[8.5px] uppercase text-[#7E8794]">Head</div>
                <div className="text-[11px] font-semibold text-[#E6E9ED]">
                  {(sampleFraming ? sampleFraming.headroomBias : template.faceHeadroomBias).toFixed(2)}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onUseCurrentFramingAsSample?.()}
              disabled={!onUseCurrentFramingAsSample}
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded border border-[#323842] bg-[#111315] px-2.5 text-[11px] font-semibold text-[#E6E9ED] hover:border-[#E86A33]/60 hover:bg-[#1E2228] disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5 text-[#E86A33]" aria-hidden="true" />
              <span>Use current XY/Zoom as face sample</span>
            </button>
          </div>

          {/* Speaker Reference Frame Snapshot */}
          <div className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#E6E9ED]">Speaker Reference Pattern</h2>
              <span className="font-mono text-[10px] text-[#8B939E]">
                {template.speakerRefFrameTimeSec !== null
                  ? `${template.speakerRefFrameTimeSec.toFixed(2)}s`
                  : `now ${currentTime.toFixed(1)}s`}
              </span>
            </div>
            <p className="text-[10px] leading-relaxed text-[#8B939E]">
              In videos with multiple faces, scrub to a clear frame of the main speaker and click Snap. This exact image is sent first to Gemini Vision (and saved for Python/Colab) so tracking locks onto that person.
            </p>
            {speakerRefThumbUrl && (
              <div className="relative overflow-hidden rounded border border-[#2E343D]">
                <img
                  src={speakerRefThumbUrl}
                  alt="Snapped speaker reference frame"
                  className="h-28 w-full object-cover"
                />
                <span className="absolute bottom-1 left-1 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[9px] text-[#9CE3B8]">
                  Ref @ {template.speakerRefFrameTimeSec?.toFixed(2) ?? '0.00'}s
                </span>
              </div>
            )}
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => onSnapSpeakerFrame?.()}
                disabled={!onSnapSpeakerFrame}
                className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded border border-[#E86A33]/60 bg-[#E86A33]/12 px-2.5 text-[11px] font-semibold text-[#F6B86B] hover:bg-[#E86A33]/25 disabled:opacity-50"
              >
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Snap current frame ({currentTime.toFixed(1)}s)</span>
              </button>
              {template.speakerRefFrameTimeSec !== null && (
                <button
                  type="button"
                  onClick={() => onClearSpeakerFrame?.()}
                  aria-label="Clear speaker reference frame"
                  className="inline-flex h-8 items-center justify-center rounded border border-[#323842] bg-[#181B1F] px-2 text-[#8B939E] hover:text-[#F4A6A3]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {/* Detection Settings & Create Face Track JSON Button */}
          <div className="p-4 space-y-3">
            <label className="block text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Face recognition engine (Colab / Python)</span>
              <select
                value={template.autoFaceEngine}
                onChange={(e) => onChange({ autoFaceEngine: e.target.value as AutoFaceEngine })}
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              >
                <option value="python">Python OpenCV (YuNet -&gt; Haar -&gt; DNN -&gt; Gemini)</option>
                <option value="gemini">Gemini Vision (reference-aware active speaker)</option>
                <option value="json_only">Existing JSON only (no auto-detect)</option>
              </select>
              {template.autoFaceEngine === 'python' && (
                <span className="mt-1 block text-[10px] leading-snug text-[#8B939E]">
                  In Studio UI, this uses FFmpeg + fast Vision AI to build the exact same JSON (Colab/Windows uses OpenCV).
                </span>
              )}
            </label>

            <SliderRow
              id="tpl-af-target-height"
              label="Target face height"
              value={template.autoFaceTargetHeight}
              min={0.14}
              max={0.6}
              step={0.02}
              display={`${Math.round(template.autoFaceTargetHeight * 100)}%`}
              onChange={(v) => onChange({ autoFaceTargetHeight: v })}
            />

            <label className="block text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Scene change sensitivity</span>
              <input
                type="number"
                min={0.08}
                max={0.8}
                step={0.02}
                value={template.autoFaceSceneThreshold}
                onChange={(e) =>
                  onChange({
                    autoFaceSceneThreshold: Math.max(0.08, Math.min(0.8, Number(e.target.value) || 0.3)),
                  })
                }
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 font-mono text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px] text-[#9AA2AE]">
              <span>Force re-detect face (overwrite JSON)</span>
              <input
                type="checkbox"
                checked={template.forceRedetectFace}
                onChange={(e) => onChange({ forceRedetectFace: e.target.checked })}
                className="h-3.5 w-3.5 accent-[#E86A33]"
              />
            </label>

            <button
              type="button"
              disabled={isCreatingFaceJson || !onCreateFaceTrackJson || !mainMediaName}
              onClick={() => onCreateFaceTrackJson?.()}
              className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md bg-[#E86A33] px-3 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isCreatingFaceJson ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{isCreatingFaceJson ? 'Scanning video scenes…' : 'Create Face Track JSON'}</span>
            </button>

            {!mainMediaName && (
              <p className="text-[10px] text-[#8B939E]">
                Load a main video in the stage first to generate face-track keyframes.
              </p>
            )}

            {faceJobPercent !== null && (isCreatingFaceJson || faceJobPercent > 0) && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-[#9AA2AE]">
                  <span>{isCreatingFaceJson ? 'Face-track progress' : faceJobPercent >= 100 ? 'Complete' : 'Progress'}</span>
                  <span className="font-mono text-[#F6B86B]">{Math.max(0, Math.min(100, Math.round(faceJobPercent)))}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#262A30]">
                  <div
                    className="h-full bg-[#E86A33] transition-all duration-200"
                    style={{ width: `${Math.max(2, Math.min(100, faceJobPercent))}%` }}
                  />
                </div>
              </div>
            )}

            {faceJsonStatus && (
              <p role="status" className="rounded border border-[#2E4D3B] bg-[#14231A] px-2.5 py-1.5 text-[10.5px] text-[#9CE3B8]">
                {faceJsonStatus}
              </p>
            )}
            {faceJsonError && (
              <p role="alert" className="rounded border border-[#6E2D2C] bg-[#2B1718] px-2.5 py-1.5 text-[10.5px] text-[#F4A6A3]">
                {faceJsonError}
              </p>
            )}

            {faceJobLogs.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8B939E]">
                  Face-track log
                </div>
                <pre className="studio-scroll max-h-36 overflow-auto rounded border border-[#262A30] bg-[#0F1114] p-2 font-mono text-[9.5px] leading-relaxed text-[#B4BCC8] whitespace-pre-wrap break-words">
                  {faceJobLogs.join('\n')}
                </pre>
              </div>
            )}

            {faceTrack && faceTrack.targets.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8B939E]">
                  Detected scenes ({faceTrack.targets.length})
                </div>
                <div className="studio-scroll flex max-h-36 flex-wrap gap-1 overflow-auto pr-1">
                  {faceTrack.targets.slice(0, 48).map((t, idx) => (
                    <span
                      key={`${t.sceneIndex}-${idx}`}
                      className="inline-flex items-center gap-1 rounded border border-[#2E343D] bg-[#111315] px-1.5 py-0.5 font-mono text-[9.5px] text-[#CBD2DC]"
                      title={`cx=${t.cx.toFixed(2)}, cy=${t.cy.toFixed(2)}`}
                    >
                      <span className="text-[#F6B86B]">S{idx + 1}</span>
                      <span>
                        {t.startTime.toFixed(1)}–{t.endTime.toFixed(1)}s
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'ai-editor' && (
        <AiEditorPanel
          memoryStore={aiEditorMemory}
          transitions={transitionsBank}
          transitionMarkers={transitionMarkers}
          currentTime={currentTime}
          durationSec={videoDurationSec && videoDurationSec > 0 ? videoDurationSec : renderDuration > 0 ? renderDuration : 8}
          srtText={srtText}
          faceCutTimes={
            faceTrack?.targets
              ? faceTrack.targets
                  .map((t) => Number(t.startTime))
                  .filter((v, i, arr) => Number.isFinite(v) && v > 0 && (i === 0 || Math.abs(v - arr[i - 1]) > 0.05))
              : []
          }
          styleName={activeVideoStyle?.name || template.bgMode}
          currentThemeId={activeVideoStyle?.id || template.videoStyleId}
          edlPlan={edlPlan}
          onApplyEdlPlan={onApplyEdlPlan}
          onClearEdlPlan={onClearEdlPlan}
          themeProfile={
            activeVideoStyle
              ? {
                  name: activeVideoStyle.name,
                  rendererKind: activeVideoStyle.rendererKind,
                  subtitle: activeVideoStyle.subtitle,
                  pacingRules: activeVideoStyle.pacing_rules,
                  vfxPalette: (activeVideoStyle.motion_and_vfx_palette || []).map((item) => ({
                    id: item.id,
                    layer: item.layer,
                    timing: item.timing,
                    description: item.description,
                  })),
                  transitions: (activeVideoStyle.transition_palette || [])
                    .map((t) => String((t as { type?: unknown }).type || ''))
                    .filter(Boolean),
                  notes: activeVideoStyle.analysis_notes,
                }
              : undefined
          }
          videoZoom={template.videoZoom}
          bgMusicName={bgMusicName ?? null}
          capturePreviewFrame={capturePreviewFrame}
          onSeek={(t) => onSeekTime?.(t)}
          onApplyTransition={(t, tag, note) => onAddTransitionMarker?.(t, tag, note)}
          onApplyZoom={(zoom, t) => {
            if (onApplyAiZoom) {
              onApplyAiZoom(zoom, t);
            } else {
              onChange({ videoZoom: Number(Math.max(1, Math.min(5, zoom)).toFixed(2)) });
            }
          }}
          onRecordFeedback={(input) => onRecordAiEditorFeedback?.(input)}
          onDeleteFeedbackEntry={(id) => onDeleteAiEditorFeedback?.(id)}
          onClearMemory={() => onClearAiEditorMemory?.()}
        />
      )}
    </aside>
  );
}

function FitToggle({
  value,
  onChange,
}: {
  value: MediaFitMode;
  onChange: (next: MediaFitMode) => void;
}) {
  return (
    <div className="inline-flex rounded border border-[#2E343D] bg-[#121417] p-0.5">
      {(['cover', 'contain'] as const).map((mode) => (
        <button
          key={mode}
          type="button"
          onClick={() => onChange(mode)}
          className={`rounded px-2 py-0.5 text-[11px] font-medium capitalize transition-colors ${
            value === mode
              ? 'bg-[#E86A33]/20 text-[#F6B86B]'
              : 'text-[#8B939E] hover:text-[#E6E9ED]'
          }`}
        >
          {mode}
        </button>
      ))}
    </div>
  );
}

function MotionPresetTile({
  preset,
  active,
  customStyles,
  onSelect,
  onDelete,
}: {
  preset: MotionBgPreset;
  active: boolean;
  customStyles: CustomMotionBgStyle[];
  onSelect: () => void;
  onDelete?: () => void;
}) {
  const thumbRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (preset.thumbGifDataUrl) return;
    const c = thumbRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    drawMotionBackground(ctx, c.width, c.height, 2.2, {
      style: preset.id,
      baseColor: preset.defaultBaseColor,
      accentColor: preset.defaultAccentColor,
      speed: 1,
      intensity: 1.05,
      audioEnergy: 0.35,
      customStyles,
    });
  }, [preset, customStyles]);

  return (
    <div
      className={`group relative overflow-hidden rounded border text-left transition-colors ${
        active
          ? 'border-[#E86A33] bg-[#E86A33]/12'
          : 'border-[#2E343D] bg-[#181B1F] hover:border-[#464E5B]'
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={active}
        className="block w-full text-left"
      >
        {preset.thumbGifDataUrl ? (
          <img
            src={preset.thumbGifDataUrl}
            alt={`${preset.name} animated preview`}
            className="block h-11 w-full object-cover"
          />
        ) : (
          <canvas
            ref={thumbRef}
            width={MOTION_THUMB_WIDTH}
            height={MOTION_THUMB_HEIGHT}
            className="block h-11 w-full object-cover"
          />
        )}
        <div className="px-1.5 py-1">
          <div className={`truncate text-[10px] font-semibold ${active ? 'text-[#F6B86B]' : 'text-[#E6E9ED]'}`}>
            {preset.name}
          </div>
          <div className="truncate text-[9px] text-[#8B939E]">
            {preset.isCustom ? `GIF · ${preset.mood}` : preset.mood}
          </div>
        </div>
      </button>
      {onDelete && (
        <button
          type="button"
          aria-label={`Delete custom style ${preset.name}`}
          onClick={onDelete}
          className="absolute right-1 top-1 rounded bg-black/65 p-1 text-[#CBD2DC] hover:bg-[#6E2D2C] hover:text-white"
        >
          <Trash2 className="h-3 w-3" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function SectionDefaultButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Reset this section to the active style's Default preset"
      className="inline-flex shrink-0 items-center gap-1 rounded border border-[#2E343D] bg-[#121417] px-1.5 py-0.5 text-[10px] font-medium text-[#8B939E] transition-colors hover:border-[#E86A33]/60 hover:text-[#F6B86B]"
    >
      <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
      <span>Default</span>
    </button>
  );
}

function parseSliderUnit(display: string, max: number): { unit: string; scale: number } {
  const trimmed = display.trim();
  if (trimmed.endsWith('%')) {
    return { unit: '%', scale: max <= 2 ? 100 : 1 };
  }
  if (trimmed.endsWith('px')) {
    return { unit: 'px', scale: 1 };
  }
  if (trimmed.endsWith('×') || trimmed.endsWith('x')) {
    return { unit: '×', scale: 1 };
  }
  return { unit: '', scale: 1 };
}

function SliderRow({
  id,
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}) {
  const { unit, scale } = parseSliderUnit(display, max);
  const displayMin = Number((min * scale).toFixed(4));
  const displayMax = Number((max * scale).toFixed(4));
  const displayStep = Number((step * scale).toFixed(4));
  const decimals = scale === 100 ? 0 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
  const formattedNumeric = (value * scale).toFixed(decimals);

  const [isFocused, setIsFocused] = useState(false);
  const [draft, setDraft] = useState(formattedNumeric);

  useEffect(() => {
    if (!isFocused) {
      setDraft(formattedNumeric);
    }
  }, [formattedNumeric, isFocused]);

  const commitValue = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      setDraft(formattedNumeric);
      return;
    }
    const clampedDisplay = Math.max(displayMin, Math.min(displayMax, parsed));
    const actual = clampedDisplay / scale;
    const rounded = Number(actual.toFixed(6));
    onChange(rounded);
    setDraft((rounded * scale).toFixed(decimals));
  };

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
        <label htmlFor={id} className="truncate text-[#9AA2AE]">
          {label}
        </label>
        <div className="flex shrink-0 items-center gap-1 rounded border border-[#2F353F] bg-[#111315] px-1.5 py-0.5 focus-within:border-[#E86A33]">
          <input
            type="number"
            aria-label={`${label} value`}
            min={displayMin}
            max={displayMax}
            step={displayStep}
            value={draft}
            onFocus={() => setIsFocused(true)}
            onBlur={() => {
              setIsFocused(false);
              commitValue(draft);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                (e.currentTarget as HTMLInputElement).blur();
              } else if (e.key === 'Escape') {
                setDraft(formattedNumeric);
                setIsFocused(false);
                (e.currentTarget as HTMLInputElement).blur();
              }
            }}
            onChange={(e) => {
              const next = e.target.value;
              setDraft(next);
              const parsed = Number(next);
              if (next.trim() !== '' && Number.isFinite(parsed)) {
                const clampedDisplay = Math.max(displayMin, Math.min(displayMax, parsed));
                onChange(Number((clampedDisplay / scale).toFixed(6)));
              }
            }}
            className="w-12 bg-transparent text-right font-mono text-[11px] text-[#E6E9ED] tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          {unit && (
            <span className="select-none font-mono text-[10px] text-[#7E8794]">{unit}</span>
          )}
        </div>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="studio-slider"
      />
    </div>
  );
}
