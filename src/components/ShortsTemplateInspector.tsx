import { AlertTriangle, Check, ChevronDown, ChevronRight, Copy, Download, FileArchive, FileJson, FolderOpen, Link2, Loader2, Plus, RotateCcw, Sparkles, Trash2, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  adaptTemplateForResolution,
  type BackgroundMode,
  type MediaFitMode,
  type ShortsTemplateConfig,
  VIDEO_FORMAT_PRESETS,
  X264_PRESETS,
  type X264Preset,
} from '../types/template';
import type { VideoStyleBlueprint } from '../types/videoStyle';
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
import type { SidebarSectionId, StylePresetStore } from '../utils/stylePresets';
import type { SubtitleStyleTemplate } from '../utils/subtitles';

export type InspectorSubTab = 'styles' | 'layout' | 'background' | 'audio' | 'subtitles';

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
  rescaledFrom?: { x: number; y: number };
  requiredFonts?: string[];
  missingFonts?: string[];
}

interface ShortsTemplateInspectorProps {
  template: ShortsTemplateConfig;
  faceTrack: ParsedFaceTrack | null;
  renderDuration: number;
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
  onUploadBgMusic?: (file: File) => void;
  onClearBgMusic?: () => void;
  onLoadSrtFromJson?: (srtText: string, sourceField: string, cueCount: number) => void;
  mainMediaName?: string | null;
  isGeneratingGeminiSrt?: boolean;
  geminiSrtStatus?: string | null;
  geminiSrtError?: string | null;
  onGenerateGeminiSrt?: (options: { file?: File; language: string }) => void;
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
}

const SUB_TABS: Array<{ id: InspectorSubTab; label: string }> = [
  { id: 'styles', label: 'Styles' },
  { id: 'layout', label: 'Layout' },
  { id: 'background', label: 'Bg' },
  { id: 'audio', label: 'Audio' },
  { id: 'subtitles', label: 'Subs & EQ' },
];

export function ShortsTemplateInspector({
  template,
  faceTrack,
  renderDuration,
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
  onUploadBgMusic,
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
}: ShortsTemplateInspectorProps) {
  const [subTab, setSubTab] = useState<InspectorSubTab>('layout');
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
  const fontInputRef = useRef<HTMLInputElement | null>(null);
  const videoStyleJsonFileRef = useRef<HTMLInputElement | null>(null);
  const videoStyleZipFileRef = useRef<HTMLInputElement | null>(null);
  const [fontUrlInput, setFontUrlInput] = useState('');
  const [isDraggingFont, setIsDraggingFont] = useState(false);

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
      {/* Compact 5-tab bar keeps sidebar organized and easy to scan */}
      <div
        role="tablist"
        aria-label="Template inspector sections"
        className="grid grid-cols-5 border-b border-[#262A30] bg-[#14171B] p-1 gap-1 rounded-t-lg"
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
              className={`rounded-md py-1.5 text-[10.5px] font-semibold transition-colors ${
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
                            {st.rendererKind === 'vhs-grunge'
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

          {activeVideoStyle && activeVideoStyle.rendererKind === 'vhs-grunge' && (
            <div className="p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#E6E9ED]">Outro title card (final 2.8s)</h3>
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

      {/* ── TAB 1: LAYOUT (Resolution, Card, Video Frame, EQ Placement, Player UI, Handle) ── */}
      {subTab === 'layout' && (
        <div>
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

          <div className="border-b border-[#262A30] p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#E6E9ED]">Main video rectangle</h2>
              <SectionDefaultButton onClick={() => onResetSection?.('mainVideo')} />
            </div>
            <div className="mt-3 space-y-3">
              <SliderRow id="tpl-vid-pad" label="Inner padding" value={template.videoPadding} min={16} max={72} step={2} display={`${template.videoPadding} px`} onChange={(v) => onChange({ videoPadding: v })} />
              <SliderRow id="tpl-vid-ratio" label="Width share" value={template.videoWidthRatio} min={0.34} max={0.58} step={0.01} display={`${Math.round(template.videoWidthRatio * 100)}%`} onChange={(v) => onChange({ videoWidthRatio: v })} />
              <SliderRow id="tpl-vid-radius" label="Frame corner radius" value={template.videoRadius} min={0} max={36} step={2} display={`${template.videoRadius} px`} onChange={(v) => onChange({ videoRadius: v })} />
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

                {template.videoFrameMode === 'manual' ? (
                  <>
                    <SliderRow id="tpl-vid-ox" label="Manual pan X" value={template.videoOffsetX} min={-100} max={100} step={2} display={`${template.videoOffsetX}%`} onChange={(v) => onChange({ videoOffsetX: v })} />
                    <SliderRow id="tpl-vid-oy" label="Manual pan Y" value={template.videoOffsetY} min={-100} max={100} step={2} display={`${template.videoOffsetY}%`} onChange={(v) => onChange({ videoOffsetY: v })} />
                  </>
                ) : (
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

        </div>
      )}

      {/* ── TAB 2: BACKGROUND (Motion Graphics Library + Media Fit/Blur) ── */}
      {subTab === 'background' && (
        <div className="p-4 space-y-3">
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
                <span>Channel handle below EQ</span>
                <input type="checkbox" checked={template.showHandle} onChange={(e) => onChange({ showHandle: e.target.checked })} className="h-4 w-4 accent-[#E86A33]" />
              </label>
              <SectionDefaultButton onClick={() => onResetSection?.('handle')} />
            </div>
            {template.showHandle && (
              <div className="mt-3 space-y-3">
                <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-2.5 py-1.5 text-[10px] leading-relaxed text-[#9CE3B8]">
                  The handle is written as its own dedicated line in the EQ .ass file
                  (<span className="font-mono">Style: Channel</span> + one <span className="font-mono">Dialogue</span> event
                  with <span className="font-mono">{'{\\pos(x,y)}'}</span> at {Math.round(template.width / 2)},{template.handleY}),
                  spanning the full video duration — it is not baked into the overlay PNG anymore.
                </div>
                <label className="block text-xs text-[#9AA2AE]">
                  <span className="mb-1 block">Channel / handle text</span>
                  <input type="text" value={template.handleText} onChange={(e) => onChange({ handleText: e.target.value })} placeholder="Masaf Fars" className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none" />
                </label>
                <SliderRow id="tpl-handle-y" label="Handle Y" value={template.handleY} min={Math.round(template.height * 0.5)} max={Math.round(template.height * 0.96)} step={4} display={`${template.handleY} px`} onChange={(v) => onChange({ handleY: v })} />
                <SliderRow id="tpl-handle-size" label="Handle size" value={template.handleSize} min={18} max={64} step={2} display={`${template.handleSize} px`} onChange={(v) => onChange({ handleSize: v })} />
                <SliderRow id="tpl-handle-space" label="Letter spacing" value={template.handleSpacing} min={0} max={16} step={1} display={`${template.handleSpacing} px`} onChange={(v) => onChange({ handleSpacing: v })} />
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="tpl-handle-color" className="text-xs text-[#9AA2AE]">Handle color</label>
                  <input id="tpl-handle-color" type="color" value={template.handleColor} onChange={(e) => onChange({ handleColor: e.target.value })} className="h-7 w-9 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5" />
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
                    if (f) onGenerateGeminiSrt({ file: f, language: geminiLanguage });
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
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    data-testid="generate-srt-gemini-btn"
                    disabled={isGeneratingGeminiSrt}
                    onClick={() => {
                      if (mainMediaName) {
                        onGenerateGeminiSrt({ language: geminiLanguage });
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
              onChange={(e) => onSrtTextChange(e.target.value)}
              rows={5}
              placeholder={'1\n00:00:00,500 --> 00:00:03,200\nPaste or upload your .srt cues here'}
              className="studio-scroll w-full rounded-md border border-[#2F353F] bg-[#111315] p-2.5 font-mono text-[10px] leading-relaxed text-[#CBD2DC] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
            />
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
              Top header <strong>Download .ass</strong> exports standalone EQ only. Use <strong>Download merged.ass</strong> for EQ + subtitles combined in one file.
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
