import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Copy,
  Download,
  Eye,
  FileJson,
  FileText,
  Layers,
  Loader2,
  Play,
  Plus,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Wand2,
  ZoomIn,
} from 'lucide-react';
import type {
  AiEditorFeedbackEntry,
  AiEditorMemoryStore,
  AiEditorSuggestion,
  SavedTransitionPreset,
  TimelineTransitionMarker,
} from '../types/transitions';
import {
  AI_CARD_KINDS,
  type AiCardKind,
  type AiCatalogCard,
  type DirectorEdlPlan,
  type DirectorStep1Selection,
  type DirectorUsageReport,
} from '../types/aiCatalog';
import {
  buildMemoryPromptContext,
  computeMemorySummary,
} from '../utils/aiEditorMemory';
import { formatMarkerTime } from '../utils/transitionsBank';

export interface AiEditorThemeProfile {
  name: string;
  rendererKind: string;
  subtitle?: string;
  pacingRules?: Record<string, unknown>;
  vfxPalette?: Array<{ id: string; layer?: string; timing?: string; description?: string }>;
  transitions?: string[];
  notes?: string;
}

interface AiEditorPanelProps {
  memoryStore: AiEditorMemoryStore;
  transitions: SavedTransitionPreset[];
  transitionMarkers: TimelineTransitionMarker[];
  currentTime: number;
  durationSec: number;
  srtText: string;
  faceCutTimes: number[];
  styleName: string;
  currentThemeId?: string;
  themeProfile?: AiEditorThemeProfile;
  videoZoom: number;
  bgMusicName?: string | null;
  edlPlan?: DirectorEdlPlan | null;
  onApplyEdlPlan?: (plan: DirectorEdlPlan) => void;
  onClearEdlPlan?: () => void;
  capturePreviewFrame?: () => string | null;
  onSeek: (timeSec: number) => void;
  onApplyTransition: (timeSec: number, tag: string, note?: string) => void;
  onApplyZoom: (zoom: number, timeSec: number) => void;
  onRecordFeedback: (input: {
    suggestion: AiEditorSuggestion;
    rating: 'good' | 'bad';
    note?: string;
    applied?: boolean;
  }) => void;
  onDeleteFeedbackEntry: (entryId: string) => void;
  onClearMemory: () => void;
}

type PanelSubTab = 'director' | 'library' | 'memory';

type DirectorModelId = 'gemini-helium' | 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen';

const DIRECTOR_MODELS: Array<{ id: DirectorModelId; label: string; hint: string }> = [
  { id: 'gemini-helium', label: 'Gemini Helium (Default)', hint: 'Balanced reasoning' },
  { id: 'gemini-3.5-flash-lite', label: 'Flash Lite (Fast)', hint: 'Fast · low quota' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', hint: 'Fast alternate' },
];

export function AiEditorPanel({
  memoryStore,
  transitions,
  transitionMarkers,
  currentTime,
  durationSec,
  srtText,
  faceCutTimes,
  styleName,
  currentThemeId,
  themeProfile,
  videoZoom,
  bgMusicName,
  edlPlan,
  onApplyEdlPlan,
  onClearEdlPlan,
  capturePreviewFrame,
  onSeek,
  onApplyTransition,
  onApplyZoom,
  onRecordFeedback,
  onDeleteFeedbackEntry,
  onClearMemory,
}: AiEditorPanelProps) {
  const [enabled, setEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('ass_eq_ai_editor_enabled_v1') === 'true';
    } catch {
      return false;
    }
  });
  const [subTab, setSubTab] = useState<PanelSubTab>('director');
  const [analysisMode, setAnalysisMode] = useState<'text' | 'vision'>(() => {
    try {
      return window.localStorage.getItem('ass_eq_ai_editor_mode_v1') === 'vision' ? 'vision' : 'text';
    } catch {
      return 'text';
    }
  });
  const [selectedModel, setSelectedModel] = useState<DirectorModelId>(() => {
    try {
      const saved = window.localStorage.getItem('ass_eq_ai_editor_model_v1');
      if (saved === 'gemini-3.5-flash-lite' || saved === 'gemini-4-hydrogen' || saved === 'gemini-helium') {
        return saved;
      }
      return 'gemini-helium';
    } catch {
      return 'gemini-helium';
    }
  });

  const selectMode = (mode: 'text' | 'vision') => {
    setAnalysisMode(mode);
    setError(null);
    try {
      window.localStorage.setItem('ass_eq_ai_editor_mode_v1', mode);
    } catch {
      // ignore
    }
  };
  const selectModel = (model: DirectorModelId) => {
    setSelectedModel(model);
    setError(null);
    try {
      window.localStorage.setItem('ass_eq_ai_editor_model_v1', model);
    } catch {
      // ignore
    }
  };
  const toggleEnabled = () => {
    setEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('ass_eq_ai_editor_enabled_v1', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Director state
  const [goalPrompt, setGoalPrompt] = useState(
    'Direct like a senior human editor: choose the strongest theme (or justified scene switches), keyframed speaker zooms, transitions, and dead-pause trims.',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftEdl, setDraftEdl] = useState<DirectorEdlPlan | null>(null);
  const [lastStep1, setLastStep1] = useState<DirectorStep1Selection | null>(null);
  const [directorUsage, setDirectorUsage] = useState<DirectorUsageReport | null>(null);
  const [edlAppliedNotice, setEdlAppliedNotice] = useState<string | null>(null);

  // Quick single-shot suggestions (kept for optional rating/memory workflow)
  const [suggestions, setSuggestions] = useState<AiEditorSuggestion[]>([]);
  const [appliedIds, setAppliedIds] = useState<Record<string, boolean>>({});
  const [feedbackDraftNotes, setFeedbackDraftNotes] = useState<Record<string, string>>({});
  const [ratingsMap, setRatingsMap] = useState<Record<string, 'good' | 'bad'>>({});
  const [showMemoryDrawer, setShowMemoryDrawer] = useState(false);
  const [copiedPack, setCopiedPack] = useState(false);

  // External AI Prompt Generator & Paste-EDL state (zero quota)
  const [extPromptBusy, setExtPromptBusy] = useState(false);
  const [extPromptText, setExtPromptText] = useState('');
  const [extSkeletonText, setExtSkeletonText] = useState('');
  const [extPromptMeta, setExtPromptMeta] = useState<{
    estTokens: number;
    catalogCards: number;
    genresCount: number;
    srtCuesSent: number;
    srtCuesTotal: number;
  } | null>(null);
  const [copiedExtPrompt, setCopiedExtPrompt] = useState(false);
  const [copiedExtSkeleton, setCopiedExtSkeleton] = useState(false);
  const [pasteEdlText, setPasteEdlText] = useState('');
  const [importEdlBusy, setImportEdlBusy] = useState(false);
  const [importEdlErr, setImportEdlErr] = useState<string | null>(null);
  const [importEdlOk, setImportEdlOk] = useState<string | null>(null);

  // AI Library state
  const [catalogCards, setCatalogCards] = useState<AiCatalogCard[]>([]);
  const [catalogTokens, setCatalogTokens] = useState<number>(0);
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [libraryMsg, setLibraryMsg] = useState<string | null>(null);
  const [libraryErr, setLibraryErr] = useState<string | null>(null);
  const [pasteJson, setPasteJson] = useState('');
  const [genName, setGenName] = useState('');
  const [genKind, setGenKind] = useState<AiCardKind>('transition');
  const [genTag, setGenTag] = useState('');
  const [genMediaPath, setGenMediaPath] = useState('');
  const [genNotes, setGenNotes] = useState('');
  const [copiedTemplate, setCopiedTemplate] = useState(false);

  const summary = useMemo(() => computeMemorySummary(memoryStore), [memoryStore]);
  const activeDisplayEdl = draftEdl || edlPlan || null;

  const loadCatalog = useCallback(async () => {
    try {
      const resp = await fetch('/api/ai-library');
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        catalog?: { cards?: AiCatalogCard[] };
        compactEstTokens?: number;
      };
      if (resp.ok && data.ok && Array.isArray(data.catalog?.cards)) {
        setCatalogCards(data.catalog.cards);
        setCatalogTokens(Number(data.compactEstTokens || 0));
      }
    } catch {
      // ignore offline load failure
    }
  }, []);

  useEffect(() => {
    if (enabled) void loadCatalog();
  }, [enabled, loadCatalog]);

  const groupedCards = useMemo(() => {
    const groups: Record<string, AiCatalogCard[]> = {};
    for (const c of catalogCards) {
      if (!groups[c.kind]) groups[c.kind] = [];
      groups[c.kind].push(c);
    }
    return groups;
  }, [catalogCards]);

  const estTokensPreview = useMemo(() => {
    const srtBudget = analysisMode === 'text' ? 8500 : 10000;
    const srtEst = Math.min(srtBudget, Math.round(srtText.trim().length * 0.55));
    const step1Est = catalogTokens + Math.ceil(Math.min(2400, srtEst) / 4) + 280;
    const step2Est = Math.ceil(srtEst / 4) + 550 + (analysisMode === 'vision' ? 1100 : 0);
    return step1Est + step2Est;
  }, [analysisMode, catalogTokens, srtText]);

  const mapEdlSuggestions = (edl: DirectorEdlPlan): AiEditorSuggestion[] => [
    ...edl.transitions.map((t) => ({
      id: t.id,
      timeSec: t.timeSec,
      category: 'transition' as const,
      title: `Transition ${t.tag}`,
      action: `Apply ${t.tag} (${t.durationSec}s)`,
      reason: t.reason,
      priority: 'high' as const,
      transitionTag: t.tag,
    })),
    ...edl.zooms.map((z) => ({
      id: z.id,
      timeSec: z.startSec,
      endSec: z.endSec,
      category: 'zoom' as const,
      title: `Zoom ${z.targetZoom.toFixed(2)}× (${z.speed})`,
      action: `Ramp to ${z.targetZoom.toFixed(2)}× from ${z.startSec.toFixed(1)}s–${z.endSec.toFixed(1)}s`,
      reason: z.reason,
      priority: 'medium' as const,
      zoomTarget: z.targetZoom,
      zoomSpeed: z.speed,
    })),
  ];

  const handleRunDirector = async (
    overrideMode?: 'text' | 'vision',
    overrideModel?: DirectorModelId,
  ) => {
    const activeMode = overrideMode ?? analysisMode;
    const activeModel = overrideModel ?? selectedModel;
    setBusy(true);
    setError(null);
    setEdlAppliedNotice(null);
    setImportEdlErr(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 95000);
    try {
      const previewImageDataUrl =
        activeMode === 'vision' && capturePreviewFrame ? capturePreviewFrame() : null;
      const resp = await fetch('/api/ai/director-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          analysisMode: activeMode,
          model: activeModel,
          previewImageDataUrl,
          goalPrompt: goalPrompt.trim(),
          context: {
            durationSec,
            currentThemeId: currentThemeId || '',
            styleName,
            bgMusicName: bgMusicName || '',
            srtText: srtText.slice(0, 80000),
            faceCutTimes: faceCutTimes.slice(0, 200),
          },
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        error?: string;
        edl?: DirectorEdlPlan;
        step1?: DirectorStep1Selection;
        usage?: DirectorUsageReport;
      };
      if (!resp.ok || !data.edl) {
        throw new Error(data.error || `Director failed (${resp.status}).`);
      }
      setDraftEdl(data.edl);
      setLastStep1(data.step1 || null);
      setDirectorUsage(data.usage || null);
      setSuggestions(mapEdlSuggestions(data.edl));
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Request timed out (95s). Try Flash Lite (fast) or click "Generate External AI Prompt" below to run it with zero quota.');
      } else {
        const rawMsg = err instanceof Error ? err.message : '2-Step AI Director failed.';
        if (/failed to fetch|networkerror/i.test(rawMsg)) {
          setError('Failed to fetch from AI Director (proxy timeout or server restart). Retry with Flash Lite or use "Generate External AI Prompt" below.');
        } else {
          setError(rawMsg);
        }
      }
    } finally {
      window.clearTimeout(timer);
      setBusy(false);
    }
  };

  const handleGenerateExternalPrompt = async () => {
    setExtPromptBusy(true);
    setImportEdlErr(null);
    setImportEdlOk(null);
    try {
      const resp = await fetch('/api/ai/director-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          goalPrompt: goalPrompt.trim(),
          context: {
            durationSec,
            currentThemeId: currentThemeId || '',
            bgMusicName: bgMusicName || '',
            srtText: srtText.slice(0, 80000),
            faceCutTimes: faceCutTimes.slice(0, 200),
            existingMarkers: transitionMarkers.map((m) => ({ timeSec: m.timeSec, tag: m.tag })),
          },
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        prompt?: string;
        skeleton?: string;
        estTokens?: number;
        catalogCards?: number;
        genresCount?: number;
        srtCuesSent?: number;
        srtCuesTotal?: number;
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.prompt) {
        throw new Error(data.error || 'Could not generate prompt.');
      }
      setExtPromptText(data.prompt);
      setExtSkeletonText(data.skeleton || '{}');
      setExtPromptMeta({
        estTokens: Number(data.estTokens || 0),
        catalogCards: Number(data.catalogCards || 0),
        genresCount: Number(data.genresCount || 0),
        srtCuesSent: Number(data.srtCuesSent || 0),
        srtCuesTotal: Number(data.srtCuesTotal || 0),
      });
    } catch (err) {
      setImportEdlErr(err instanceof Error ? err.message : 'Failed to build external AI prompt.');
    } finally {
      setExtPromptBusy(false);
    }
  };

  const handleCopyExtPrompt = async () => {
    if (!extPromptText) return;
    try {
      await navigator.clipboard.writeText(extPromptText);
      setCopiedExtPrompt(true);
      window.setTimeout(() => setCopiedExtPrompt(false), 1800);
    } catch {
      setImportEdlErr('Could not copy prompt to clipboard.');
    }
  };

  const handleCopyExtSkeleton = async () => {
    if (!extSkeletonText) return;
    try {
      await navigator.clipboard.writeText(extSkeletonText);
      setCopiedExtSkeleton(true);
      window.setTimeout(() => setCopiedExtSkeleton(false), 1800);
    } catch {
      setImportEdlErr('Could not copy skeleton to clipboard.');
    }
  };

  const handleDownloadExtPrompt = () => {
    if (!extPromptText) return;
    const blob = new Blob([extPromptText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ass_eq_director_prompt.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleImportExternalEdl = async () => {
    if (!pasteEdlText.trim()) {
      setImportEdlErr('Paste the JSON EDL output from your external AI first.');
      return;
    }
    setImportEdlBusy(true);
    setImportEdlErr(null);
    setImportEdlOk(null);
    setEdlAppliedNotice(null);
    try {
      const resp = await fetch('/api/ai/director-import-edl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawJson: pasteEdlText,
          durationSec,
          currentThemeId: currentThemeId || '',
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        edl?: DirectorEdlPlan;
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.edl) {
        throw new Error(data.error || 'Could not validate pasted EDL JSON.');
      }
      setDraftEdl(data.edl);
      setLastStep1(null);
      setDirectorUsage(null);
      setSuggestions(mapEdlSuggestions(data.edl));
      setImportEdlOk(
        `Loaded EDL: ${data.edl.preflight.themeScenes} scene(s), ${data.edl.preflight.zooms} zoom(s), ${data.edl.preflight.transitions} transition(s)${data.edl.dominantGenre ? ` · genre=${data.edl.dominantGenre}` : ''}. Click "Apply Full EDL" below.`,
      );
    } catch (err) {
      setImportEdlErr(err instanceof Error ? err.message : 'Invalid EDL JSON.');
    } finally {
      setImportEdlBusy(false);
    }
  };

  const handleCommitEdl = () => {
    const plan = draftEdl || edlPlan;
    if (!plan) return;
    if (onApplyEdlPlan) {
      onApplyEdlPlan(plan);
    } else {
      for (const tr of plan.transitions) {
        onApplyTransition(tr.timeSec, tr.tag, tr.reason);
      }
    }
    setEdlAppliedNotice(
      `Applied to timeline & One-Go render: ${plan.preflight.transitions} transition(s), ${plan.preflight.zooms} keyframed zoom(s), ${plan.preflight.themeScenes} theme scene(s).`,
    );
  };

  const handleCopyDataPack = async () => {
    const lines = [
      'ASS EQ STUDIO — AI DIRECTOR TEXT DATA PACK',
      `Duration: ${durationSec.toFixed(2)}s | Playhead: ${currentTime.toFixed(2)}s | Zoom: ${videoZoom.toFixed(2)}x`,
      `Style: ${styleName}${themeProfile?.rendererKind ? ` (${themeProfile.rendererKind})` : ''}`,
      `Background music: ${bgMusicName || 'None'}`,
      `Face cuts (s): ${faceCutTimes.slice(0, 200).map((t) => t.toFixed(2)).join(', ') || 'None'}`,
      `Existing markers: ${transitionMarkers.map((m) => `${m.tag}@${m.timeSec.toFixed(1)}s`).join(', ') || 'None'}`,
      `Catalog cards: ${catalogCards.map((c) => `${c.id}(${c.kind}${c.tag ? `,${c.tag}` : ''})`).join(', ')}`,
      '',
      `Goal: ${goalPrompt.trim()}`,
      '',
      'SRT:',
      srtText.trim().slice(0, 40000) || '(empty)',
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedPack(true);
      window.setTimeout(() => setCopiedPack(false), 1800);
    } catch {
      setError('Could not copy to clipboard.');
    }
  };

  const handleCopyExternalTemplate = async () => {
    try {
      const resp = await fetch('/api/ai-library/template');
      const data = (await resp.json().catch(() => ({}))) as {
        instructions?: string;
        cardSkeleton?: string;
      };
      if (!resp.ok) throw new Error('Could not load template.');
      const combined = `${data.instructions || ''}\n\n## Skeleton Template\n\`\`\`json\n${data.cardSkeleton || '{}'}\n\`\`\``;
      await navigator.clipboard.writeText(combined);
      setCopiedTemplate(true);
      setLibraryMsg('Copied skeleton template + instructions for any external AI.');
      setLibraryErr(null);
      window.setTimeout(() => setCopiedTemplate(false), 2000);
    } catch (err) {
      setLibraryErr(err instanceof Error ? err.message : 'Failed to copy template.');
    }
  };

  const handleSavePastedCards = async () => {
    setLibraryBusy(true);
    setLibraryErr(null);
    setLibraryMsg(null);
    try {
      const resp = await fetch('/api/ai-library/cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawJson: pasteJson }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        addedCount?: number;
        totalCards?: number;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Validation failed.');
      }
      setPasteJson('');
      setLibraryMsg(`Saved ${data.addedCount} card(s) to ai_library/ai_index.json (${data.totalCards} total, ready for GitHub sync).`);
      await loadCatalog();
    } catch (err) {
      setLibraryErr(err instanceof Error ? err.message : 'Could not save pasted AI card(s).');
    } finally {
      setLibraryBusy(false);
    }
  };

  const handleGenerateCard = async () => {
    if (!genName.trim() && !genNotes.trim()) {
      setLibraryErr('Enter an asset name or short description first.');
      return;
    }
    setLibraryBusy(true);
    setLibraryErr(null);
    setLibraryMsg(null);
    try {
      const resp = await fetch('/api/ai-library/generate-card', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: genName.trim(),
          kind: genKind,
          tag: genTag.trim(),
          localMedia: genMediaPath.trim(),
          notes: genNotes.trim(),
          autoSave: true,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        card?: AiCatalogCard;
        estInputTokens?: number;
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.card) {
        throw new Error(data.error || 'Card generation failed.');
      }
      setGenName('');
      setGenTag('');
      setGenMediaPath('');
      setGenNotes('');
      setLibraryMsg(`Generated & saved "${data.card.id}" (~${data.estInputTokens || 0} input tokens) to ai_library/ai_index.json.`);
      await loadCatalog();
    } catch (err) {
      setLibraryErr(err instanceof Error ? err.message : 'Could not generate AI card.');
    } finally {
      setLibraryBusy(false);
    }
  };

  const handleDeleteCard = async (id: string) => {
    try {
      const resp = await fetch(`/api/ai-library/cards/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (resp.ok) {
        setLibraryMsg(`Removed "${id}" from ai_library/ai_index.json.`);
        await loadCatalog();
      }
    } catch {
      setLibraryErr('Failed to delete card.');
    }
  };

  const handleRate = (s: AiEditorSuggestion, rating: 'good' | 'bad') => {
    setRatingsMap((prev) => ({ ...prev, [s.id]: rating }));
    onRecordFeedback({
      suggestion: s,
      rating,
      note: feedbackDraftNotes[s.id] || undefined,
      applied: Boolean(appliedIds[s.id]),
    });
  };

  if (!enabled) {
    return (
      <div data-testid="ai-editor-panel" className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 text-xs font-semibold text-[#E6E9ED]">
              <Wand2 className="h-3.5 w-3.5 text-[#7D8796]" aria-hidden="true" />
              <span>Ai-Editor</span>
              <span className="rounded bg-[#1E222A] px-1.5 py-0.5 font-mono text-[9px] text-[#8B939E]">
                OFF
              </span>
            </h2>
            <p className="mt-1 text-[10.5px] leading-relaxed text-[#8B939E]">
              Ai-Editor is disabled. Turn it on to run the 2-Step AI Director, manage your root GitHub-synced AI Library cards, and export executable EDL edits.
            </p>
          </div>
        </div>
        <button
          type="button"
          data-testid="ai-editor-enable-toggle"
          onClick={toggleEnabled}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-[#E86A33]/70 bg-[#2A1B14] px-3 text-xs font-semibold text-[#F6B86B] hover:bg-[#3A241A]"
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Enable Ai-Editor</span>
        </button>
      </div>
    );
  }

  return (
    <div data-testid="ai-editor-panel" className="divide-y divide-[#262A30]">
      {/* Header + 3 compact tabs */}
      <div className="p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-xs font-semibold text-[#E6E9ED]">
            <Wand2 className="h-3.5 w-3.5 text-[#E86A33]" aria-hidden="true" />
            <span>Ai-Editor</span>
            <span className="rounded bg-[#14271D] px-1.5 py-0.5 font-mono text-[9px] text-[#9CE3B8]">
              ON
            </span>
          </h2>
          <button
            type="button"
            data-testid="ai-editor-enable-toggle"
            onClick={toggleEnabled}
            className="rounded border border-[#323842] bg-[#16191F] px-1.5 py-0.5 font-mono text-[9.5px] text-[#9AA2AE] hover:border-[#F4A6A3] hover:text-[#F4A6A3]"
          >
            Disable
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1">
          <button
            type="button"
            onClick={() => setSubTab('director')}
            className={`inline-flex h-7 items-center justify-center gap-1 rounded border text-[10px] font-semibold ${
              subTab === 'director'
                ? 'border-[#E86A33] bg-[#2A1B14] text-[#F6B86B]'
                : 'border-[#2B313B] bg-[#14171D] text-[#9AA2AE] hover:text-[#E6E9ED]'
            }`}
          >
            <Clapperboard className="h-3 w-3" aria-hidden="true" />
            <span>Director</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('library')}
            className={`inline-flex h-7 items-center justify-center gap-1 rounded border text-[10px] font-semibold ${
              subTab === 'library'
                ? 'border-[#E86A33] bg-[#2A1B14] text-[#F6B86B]'
                : 'border-[#2B313B] bg-[#14171D] text-[#9AA2AE] hover:text-[#E6E9ED]'
            }`}
          >
            <Layers className="h-3 w-3" aria-hidden="true" />
            <span>Library ({catalogCards.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('memory')}
            className={`inline-flex h-7 items-center justify-center gap-1 rounded border text-[10px] font-semibold ${
              subTab === 'memory'
                ? 'border-[#E86A33] bg-[#2A1B14] text-[#F6B86B]'
                : 'border-[#2B313B] bg-[#14171D] text-[#9AA2AE] hover:text-[#E6E9ED]'
            }`}
          >
            <Brain className="h-3 w-3" aria-hidden="true" />
            <span>Memory ({summary.total})</span>
          </button>
        </div>
      </div>

      {/* DIRECTOR TAB */}
      {subTab === 'director' && (
        <div className="p-3.5 space-y-3">
          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="ai-editor-mode-text"
                onClick={() => selectMode('text')}
                className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md border px-2 text-[10.5px] font-semibold ${
                  analysisMode === 'text'
                    ? 'border-[#E86A33] bg-[#2A1B14] text-[#F6B86B]'
                    : 'border-[#2F353F] bg-[#14171D] text-[#9AA2AE] hover:text-[#CBD2DC]'
                }`}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Text Data Only</span>
              </button>
              <button
                type="button"
                data-testid="ai-editor-mode-vision"
                onClick={() => selectMode('vision')}
                className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md border px-2 text-[10.5px] font-semibold ${
                  analysisMode === 'vision'
                    ? 'border-[#E86A33] bg-[#2A1B14] text-[#F6B86B]'
                    : 'border-[#2F353F] bg-[#14171D] text-[#9AA2AE] hover:text-[#CBD2DC]'
                }`}
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Vision + Text</span>
              </button>
            </div>
            <label className="block space-y-1 text-[10px] text-[#9AA2AE]">
              <span>AI Model</span>
              <select
                data-testid="ai-editor-model-select"
                value={selectedModel}
                onChange={(e) => selectModel(e.target.value as DirectorModelId)}
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2 text-[10.5px] font-medium text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              >
                {DIRECTOR_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} — {m.hint}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-[10px] text-[#8B939E]">
              2-Step Director · est. ~{estTokensPreview.toLocaleString()} total tokens ({catalogCards.length} cards → compact shortlist)
            </p>
          </div>

          <label className="block space-y-1 text-[10.5px] text-[#9AA2AE]">
            <span>Direction brief</span>
            <textarea
              rows={2}
              value={goalPrompt}
              onChange={(e) => setGoalPrompt(e.target.value)}
              className="w-full rounded-md border border-[#2F353F] bg-[#111315] p-2 text-[11px] leading-relaxed text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
            />
          </label>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="ai-editor-analyze-btn"
              disabled={busy}
              onClick={() => void handleRunDirector()}
              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md bg-[#E86A33] px-3 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46] disabled:opacity-50"
            >
              {busy ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Directing 2-step EDL…</span>
                </>
              ) : (
                <>
                  <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Run 2-Step AI Director</span>
                </>
              )}
            </button>
            <button
              type="button"
              data-testid="ai-editor-copy-pack-btn"
              onClick={() => void handleCopyDataPack()}
              title="Copy quick text data pack (zero quota)"
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-md border border-[#2F353F] bg-[#14171D] px-2.5 text-[10.5px] font-medium text-[#CBD2DC] hover:bg-[#1C212A]"
            >
              {copiedPack ? <Check className="h-3.5 w-3.5 text-[#9CE3B8]" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="space-y-1.5 rounded border border-[#6E2D2C] bg-[#2B1718] px-2.5 py-2 text-[10.5px] leading-relaxed text-[#F4A6A3]"
            >
              <div>{error}</div>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {selectedModel !== 'gemini-3.5-flash-lite' && (
                  <button
                    type="button"
                    onClick={() => {
                      selectModel('gemini-3.5-flash-lite');
                      void handleRunDirector(analysisMode, 'gemini-3.5-flash-lite');
                    }}
                    className="inline-flex h-6 items-center gap-1 rounded border border-[#E86A33]/70 bg-[#2A1B14] px-2 text-[10px] font-semibold text-[#F6B86B]"
                  >
                    Retry with Flash Lite
                  </button>
                )}
                {analysisMode === 'vision' && /quota/i.test(error) && (
                  <button
                    type="button"
                    onClick={() => {
                      selectMode('text');
                      void handleRunDirector('text');
                    }}
                    className="inline-flex h-6 items-center gap-1 rounded border border-[#E86A33]/70 bg-[#2A1B14] px-2 text-[10px] font-semibold text-[#F6B86B]"
                  >
                    Retry with Text Data Only
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleGenerateExternalPrompt()}
                  className="inline-flex h-6 items-center gap-1 rounded border border-[#2D4B63] bg-[#14232E] px-2 text-[10px] font-semibold text-[#8CCBF5]"
                >
                  Generate External AI Prompt
                </button>
              </div>
            </div>
          )}

          {/* One-Go External AI Prompt Generator + Paste EDL Zone (Zero Quota) */}
          <div className="space-y-2 rounded-md border border-[#2B313B] bg-[#111419] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10.5px] font-semibold text-[#E6E9ED]">
                External AI Mode (Zero Quota)
              </div>
              {extPromptMeta && (
                <span className="font-mono text-[9px] text-[#9CE3B8]">
                  ~{extPromptMeta.estTokens.toLocaleString()} tok
                </span>
              )}
            </div>
            <p className="text-[9.5px] leading-relaxed text-[#8B939E]">
              Exports the exact data sent to Gemini (genre rules, BG music sections, face cuts, catalog &amp; SRT) plus the EDL JSON skeleton. Run it in any AI, then paste the JSON below to apply.
            </p>
            <button
              type="button"
              data-testid="ai-director-gen-prompt-btn"
              disabled={extPromptBusy}
              onClick={() => void handleGenerateExternalPrompt()}
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-[#2D4B63] bg-[#14232E] px-2.5 text-[10.5px] font-semibold text-[#8CCBF5] hover:bg-[#1B2F3D] disabled:opacity-50"
            >
              {extPromptBusy ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Building exact prompt…</span>
                </>
              ) : (
                <>
                  <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Generate Prompt + Skeleton for External AI</span>
                </>
              )}
            </button>

            {extPromptText && (
              <div className="space-y-1.5">
                {extPromptMeta && (
                  <div className="font-mono text-[9px] text-[#7D8796]">
                    {extPromptMeta.catalogCards} cards · {extPromptMeta.genresCount} genres · {extPromptMeta.srtCuesSent}/{extPromptMeta.srtCuesTotal} SRT cues
                  </div>
                )}
                <textarea
                  readOnly
                  rows={5}
                  data-testid="ai-director-ext-prompt-output"
                  value={extPromptText}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full rounded border border-[#2C333F] bg-[#0C0E12] p-2 font-mono text-[9px] leading-relaxed text-[#CBD2DC]"
                />
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    data-testid="ai-director-copy-ext-prompt-btn"
                    onClick={() => void handleCopyExtPrompt()}
                    className="inline-flex h-7 items-center justify-center gap-1 rounded border border-[#2E6E46] bg-[#142B1E] px-1.5 text-[9.5px] font-semibold text-[#9CE3B8]"
                  >
                    {copiedExtPrompt ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedExtPrompt ? 'Copied!' : 'Copy Prompt'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyExtSkeleton()}
                    className="inline-flex h-7 items-center justify-center gap-1 rounded border border-[#2F353F] bg-[#14171D] px-1.5 text-[9.5px] font-medium text-[#CBD2DC]"
                  >
                    {copiedExtSkeleton ? <Check className="h-3 w-3 text-[#9CE3B8]" /> : <FileJson className="h-3 w-3" />}
                    <span>{copiedExtSkeleton ? 'Copied!' : 'Skeleton'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadExtPrompt}
                    className="inline-flex h-7 items-center justify-center gap-1 rounded border border-[#2F353F] bg-[#14171D] px-1.5 text-[9.5px] font-medium text-[#CBD2DC]"
                  >
                    <Download className="h-3 w-3" />
                    <span>.txt</span>
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-1.5 pt-1 border-t border-[#232831]">
              <label className="block space-y-1 text-[10px] text-[#9AA2AE]">
                <span>Paste EDL JSON from External AI</span>
                <textarea
                  rows={4}
                  data-testid="ai-director-paste-edl-input"
                  placeholder='Paste the returned JSON { "primary_theme_id": "...", "zooms": [...], "transitions": [...] }…'
                  value={pasteEdlText}
                  onChange={(e) => {
                    setPasteEdlText(e.target.value);
                    setImportEdlErr(null);
                  }}
                  className="w-full rounded border border-[#2C333F] bg-[#0C0E12] p-2 font-mono text-[9.5px] text-[#CBD2DC] focus:border-[#E86A33] focus:outline-none"
                />
              </label>
              <button
                type="button"
                data-testid="ai-director-import-edl-btn"
                disabled={importEdlBusy || !pasteEdlText.trim()}
                onClick={() => void handleImportExternalEdl()}
                className="inline-flex h-7 w-full items-center justify-center gap-1 rounded border border-[#2E6E46] bg-[#142B1E] text-[10.5px] font-semibold text-[#9CE3B8] hover:bg-[#1A3927] disabled:opacity-50"
              >
                {importEdlBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                <span>Read &amp; Validate Pasted EDL</span>
              </button>
              {importEdlErr && (
                <div className="rounded border border-[#6E2D2C] bg-[#2B1718] px-2 py-1 text-[9.5px] text-[#F4A6A3]">
                  {importEdlErr}
                </div>
              )}
              {importEdlOk && (
                <div className="rounded border border-[#2E543D] bg-[#12241A] px-2 py-1 text-[9.5px] text-[#9CE3B8]">
                  {importEdlOk}
                </div>
              )}
            </div>
          </div>

          {edlAppliedNotice && (
            <div className="rounded border border-[#2E543D] bg-[#12241A] px-2.5 py-1.5 text-[10.5px] text-[#9CE3B8]">
              {edlAppliedNotice}
            </div>
          )}

          {/* Active / Draft EDL Pre-flight & One-Click Apply */}
          {activeDisplayEdl && (
            <div className="space-y-2.5 rounded-md border border-[#2F353F] bg-[#111419] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-semibold text-[#E6E9ED]">
                  Executable EDL Plan
                </div>
                {edlPlan && onClearEdlPlan && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftEdl(null);
                      onClearEdlPlan();
                      setEdlAppliedNotice(null);
                    }}
                    className="text-[9.5px] text-[#F4A6A3] hover:underline"
                  >
                    Clear EDL
                  </button>
                )}
              </div>

              {activeDisplayEdl.directorNotes && (
                <p className="text-[10.5px] leading-relaxed text-[#CBD2DC]">
                  {activeDisplayEdl.directorNotes}
                </p>
              )}

              {activeDisplayEdl.dominantGenre && (
                <p className="text-[10px] text-[#8B939E]">
                  Dominant genre:{' '}
                  <span className="font-mono text-[#C692F2]">{activeDisplayEdl.dominantGenre}</span>
                </p>
              )}

              {lastStep1 && (
                <p className="text-[10px] text-[#8B939E]">
                  Step 1: <span className="font-mono text-[#CBD2DC]">{lastStep1.primary_theme_id}</span>
                  {lastStep1.use_scene_theme_switches ? ' (scene theme switches enabled)' : ' (single cohesive shell)'}
                </p>
              )}

              <div className="grid grid-cols-4 gap-1 text-center font-mono text-[9.5px]">
                <div className="rounded border border-[#252A33] bg-[#0D1014] py-1">
                  <div className="font-semibold text-[#F6B86B]">{activeDisplayEdl.preflight.themeScenes}</div>
                  <div className="text-[8.5px] text-[#7D8796]">SCENES</div>
                </div>
                <div className="rounded border border-[#252A33] bg-[#0D1014] py-1">
                  <div className="font-semibold text-[#8CCBF5]">{activeDisplayEdl.preflight.zooms}</div>
                  <div className="text-[8.5px] text-[#7D8796]">ZOOMS</div>
                </div>
                <div className="rounded border border-[#252A33] bg-[#0D1014] py-1">
                  <div className="font-semibold text-[#9CE3B8]">{activeDisplayEdl.preflight.transitions}</div>
                  <div className="text-[8.5px] text-[#7D8796]">TRANS</div>
                </div>
                <div className="rounded border border-[#252A33] bg-[#0D1014] py-1">
                  <div className="font-semibold text-[#CBD2DC]">{activeDisplayEdl.preflight.cuts}</div>
                  <div className="text-[8.5px] text-[#7D8796]">CUTS</div>
                </div>
              </div>

              {directorUsage && (
                <div className="font-mono text-[9.5px] text-[#7D8796]">
                  Used ~{directorUsage.totalEstTokens.toLocaleString()} est. tokens ({directorUsage.catalogCardsShortlisted}/{directorUsage.catalogCardsTotal} cards shortlisted · {directorUsage.srtCuesSent}/{directorUsage.srtCuesTotal} cues)
                </div>
              )}

              <button
                type="button"
                data-testid="ai-director-apply-edl-btn"
                onClick={handleCommitEdl}
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-[#2E6E46] bg-[#142B1E] px-3 text-[11px] font-semibold text-[#9CE3B8] hover:bg-[#1A3927]"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Apply Full EDL to Preview &amp; One-Go Render</span>
              </button>

              {activeDisplayEdl.preflight.warnings.length > 0 && (
                <ul className="space-y-0.5 rounded border border-[#544026] bg-[#211A10] px-2 py-1.5 text-[9.5px] text-[#F6B86B]">
                  {activeDisplayEdl.preflight.warnings.map((w, i) => (
                    <li key={i}>• {w}</li>
                  ))}
                </ul>
              )}

              {/* Compact executable track rows */}
              <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                {activeDisplayEdl.themeScenes.map((sc) => (
                  <div key={sc.id} className="rounded border border-[#272D37] bg-[#14171D] px-2 py-1.5 text-[10px]">
                    <div className="flex items-center justify-between font-mono text-[9.5px]">
                      <button type="button" onClick={() => onSeek(sc.startSec)} className="text-[#7CC4FA] hover:underline">
                        {formatMarkerTime(sc.startSec)}–{formatMarkerTime(sc.endSec)}
                      </button>
                      <span className="text-[#F6B86B]">
                        THEME: {sc.themeId}
                        {sc.genre ? <span className="ml-1 text-[#C692F2]">[{sc.genre}]</span> : null}
                      </span>
                    </div>
                    <div className="text-[#9AA2AE]">{sc.reason}</div>
                  </div>
                ))}
                {activeDisplayEdl.transitions.map((tr) => (
                  <div key={tr.id} className="rounded border border-[#272D37] bg-[#14171D] px-2 py-1.5 text-[10px]">
                    <div className="flex items-center justify-between font-mono text-[9.5px]">
                      <button type="button" onClick={() => onSeek(tr.timeSec)} className="inline-flex items-center gap-1 text-[#7CC4FA] hover:underline">
                        <Play className="h-2.5 w-2.5" />
                        {formatMarkerTime(tr.timeSec)}
                      </button>
                      <span className="text-[#9CE3B8]">{tr.tag} ({tr.durationSec}s)</span>
                    </div>
                    <div className="text-[#9AA2AE]">{tr.reason}</div>
                  </div>
                ))}
                {activeDisplayEdl.zooms.map((zm) => (
                  <div key={zm.id} className="rounded border border-[#272D37] bg-[#14171D] px-2 py-1.5 text-[10px]">
                    <div className="flex items-center justify-between font-mono text-[9.5px]">
                      <button type="button" onClick={() => onSeek(zm.startSec)} className="text-[#7CC4FA] hover:underline">
                        {formatMarkerTime(zm.startSec)}–{formatMarkerTime(zm.endSec)}
                      </button>
                      <span className="inline-flex items-center gap-1 text-[#8CCBF5]">
                        <ZoomIn className="h-2.5 w-2.5" />
                        {zm.targetZoom.toFixed(2)}× · {zm.speed}
                      </span>
                    </div>
                    <div className="text-[#9AA2AE]">{zm.reason}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Optional rating strip for generated items */}
          {suggestions.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="text-[10px] font-semibold text-[#8B939E]">Rate edits to train Memory</div>
              {suggestions.slice(0, 6).map((s) => {
                const rating = ratingsMap[s.id];
                return (
                  <div key={s.id} className="flex items-center justify-between gap-2 rounded border border-[#252A33] bg-[#101318] px-2 py-1 text-[10px]">
                    <span className="truncate text-[#CBD2DC]">{s.title}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setAppliedIds((p) => ({ ...p, [s.id]: true }));
                          if (s.category === 'transition') onApplyTransition(s.timeSec, s.transitionTag || '#Bokeh', s.title);
                          else if (s.category === 'zoom' && s.zoomTarget) onApplyZoom(s.zoomTarget, s.timeSec);
                        }}
                        className="rounded border border-[#2F353F] px-1.5 py-0.5 text-[9px] text-[#F6B86B]"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRate(s, 'good')}
                        className={`rounded p-0.5 ${rating === 'good' ? 'text-[#9CE3B8]' : 'text-[#6E7785]'}`}
                      >
                        <ThumbsUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRate(s, 'bad')}
                        className={`rounded p-0.5 ${rating === 'bad' ? 'text-[#F4A6A3]' : 'text-[#6E7785]'}`}
                      >
                        <ThumbsDown className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* AI LIBRARY TAB */}
      {subTab === 'library' && (
        <div className="p-3.5 space-y-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#E6E9ED]">
              <span>Root GitHub-Synced AI Library</span>
              <span className="font-mono text-[9.5px] text-[#9CE3B8]">~{catalogTokens} tok</span>
            </div>
            <p className="text-[10px] leading-relaxed text-[#8B939E]">
              Stored in <span className="font-mono text-[#CBD2DC]">ai_library/ai_index.json</span> with bundled local media folders inside <span className="font-mono text-[#CBD2DC]">ai_library/media/</span>.
            </p>
          </div>

          <button
            type="button"
            data-testid="ai-library-copy-template-btn"
            onClick={() => void handleCopyExternalTemplate()}
            className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-[#2D4B63] bg-[#14232E] px-2.5 text-[10.5px] font-semibold text-[#8CCBF5] hover:bg-[#1B2F3D]"
          >
            {copiedTemplate ? <Check className="h-3.5 w-3.5 text-[#9CE3B8]" /> : <FileJson className="h-3.5 w-3.5" />}
            <span>Copy Skeleton + Prompt for External AI</span>
          </button>

          {libraryErr && (
            <div className="rounded border border-[#6E2D2C] bg-[#2B1718] px-2.5 py-1.5 text-[10px] text-[#F4A6A3]">
              {libraryErr}
            </div>
          )}
          {libraryMsg && (
            <div className="rounded border border-[#2E543D] bg-[#12241A] px-2.5 py-1.5 text-[10px] text-[#9CE3B8]">
              {libraryMsg}
            </div>
          )}

          {/* Generate AI Card with Gemini */}
          <div className="space-y-2 rounded-md border border-[#2B313B] bg-[#111419] p-2.5">
            <div className="text-[10.5px] font-semibold text-[#E6E9ED]">Generate AI Card (Low Quota)</div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                placeholder="Asset / theme name"
                value={genName}
                onChange={(e) => setGenName(e.target.value)}
                className="h-7 rounded border border-[#2C333F] bg-[#0C0E12] px-2 text-[10px] text-[#E6E9ED]"
              />
              <select
                value={genKind}
                onChange={(e) => setGenKind(e.target.value as AiCardKind)}
                className="h-7 rounded border border-[#2C333F] bg-[#0C0E12] px-1.5 text-[10px] text-[#E6E9ED]"
              >
                {AI_CARD_KINDS.map((k) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                placeholder="#Tag (optional)"
                value={genTag}
                onChange={(e) => setGenTag(e.target.value)}
                className="h-7 rounded border border-[#2C333F] bg-[#0C0E12] px-2 text-[10px] text-[#E6E9ED]"
              />
              <input
                type="text"
                placeholder="ai_library/media/..."
                value={genMediaPath}
                onChange={(e) => setGenMediaPath(e.target.value)}
                className="h-7 rounded border border-[#2C333F] bg-[#0C0E12] px-2 text-[10px] text-[#E6E9ED]"
              />
            </div>
            <textarea
              rows={2}
              placeholder="Short description of when to use it…"
              value={genNotes}
              onChange={(e) => setGenNotes(e.target.value)}
              className="w-full rounded border border-[#2C333F] bg-[#0C0E12] p-2 text-[10px] text-[#E6E9ED]"
            />
            <button
              type="button"
              disabled={libraryBusy}
              onClick={() => void handleGenerateCard()}
              className="inline-flex h-7 w-full items-center justify-center gap-1 rounded bg-[#E86A33] text-[10.5px] font-semibold text-[#111315] hover:bg-[#F07A46] disabled:opacity-50"
            >
              {libraryBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
              <span>Generate &amp; Save Card</span>
            </button>
          </div>

          {/* Paste & Validate JSON from External AI */}
          <div className="space-y-2 rounded-md border border-[#2B313B] bg-[#111419] p-2.5">
            <div className="text-[10.5px] font-semibold text-[#E6E9ED]">Paste &amp; Validate Card JSON</div>
            <textarea
              rows={3}
              placeholder='Paste single { ... } or array [ ... ] filled by an external AI…'
              value={pasteJson}
              onChange={(e) => setPasteJson(e.target.value)}
              className="w-full rounded border border-[#2C333F] bg-[#0C0E12] p-2 font-mono text-[9.5px] text-[#CBD2DC]"
            />
            <button
              type="button"
              disabled={libraryBusy || !pasteJson.trim()}
              onClick={() => void handleSavePastedCards()}
              className="inline-flex h-7 w-full items-center justify-center gap-1 rounded border border-[#2E6E46] bg-[#142B1E] text-[10.5px] font-semibold text-[#9CE3B8] disabled:opacity-50"
            >
              <Check className="h-3 w-3" />
              <span>Validate &amp; Save to ai_library/</span>
            </button>
          </div>

          {/* Existing cards grouped by kind */}
          <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
            {Object.entries(groupedCards).map(([kind, items]) => (
              <div key={kind} className="space-y-1">
                <div className="font-mono text-[9.5px] uppercase text-[#8B939E]">
                  {kind} ({items.length})
                </div>
                {items.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-start justify-between gap-2 rounded border border-[#252A33] bg-[#101318] px-2 py-1.5 text-[10px]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-semibold text-[#E6E9ED]">{c.name}</span>
                        {c.tag && <span className="font-mono text-[9px] text-[#F6B86B]">{c.tag}</span>}
                      </div>
                      <div className="text-[9.5px] text-[#8B939E]">{c.when}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCard(c.id)}
                      aria-label={`Delete ${c.id}`}
                      className="shrink-0 rounded p-0.5 text-[#6E7785] hover:text-[#F4A6A3]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MEMORY TAB */}
      {subTab === 'memory' && (
        <div className="p-3.5 space-y-2.5">
          <button
            type="button"
            data-testid="ai-editor-memory-toggle"
            onClick={() => setShowMemoryDrawer((v) => !v)}
            className="flex w-full items-center justify-between gap-2 text-left"
          >
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[#E6E9ED]">
              <Brain className="h-3.5 w-3.5 text-[#C692F2]" aria-hidden="true" />
              <span>Learning Memory Bank</span>
            </span>
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-[#9AA2AE]">
              {summary.total > 0 ? `${summary.approvalRate}% liked` : 'Empty'}
              {showMemoryDrawer ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </span>
          </button>

          <div className="grid grid-cols-3 gap-1.5 text-center font-mono text-[10px]">
            <div className="rounded border border-[#252A33] bg-[#101318] py-1.5">
              <div className="font-semibold text-[#9CE3B8]">{summary.goodCount}</div>
              <div className="text-[9px] text-[#7D8796]">GOOD</div>
            </div>
            <div className="rounded border border-[#252A33] bg-[#101318] py-1.5">
              <div className="font-semibold text-[#F4A6A3]">{summary.badCount}</div>
              <div className="text-[9px] text-[#7D8796]">BAD</div>
            </div>
            <div className="rounded border border-[#252A33] bg-[#101318] py-1.5">
              <div className="font-semibold text-[#F6B86B]">{summary.appliedCount}</div>
              <div className="text-[9px] text-[#7D8796]">APPLIED</div>
            </div>
          </div>

          {summary.learnedRules.length > 0 && (
            <ul className="space-y-1 rounded-md border border-[#2B2636] bg-[#15121B] p-2.5 text-[10px] leading-snug text-[#D8C5EC]">
              {summary.learnedRules.map((rule, i) => (
                <li key={i}>• {rule}</li>
              ))}
            </ul>
          )}

          {memoryStore.entries.length === 0 ? (
            <p className="text-[10px] text-[#7D8796]">
              Rate Director edits Good or Bad to store preferences in{' '}
              <span className="font-mono text-[#CBD2DC]">styles/ai_editor_memory.json</span>.
            </p>
          ) : (
            <div className="space-y-2">
              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {memoryStore.entries.slice(0, 20).map((entry: AiEditorFeedbackEntry) => (
                  <div
                    key={entry.id}
                    className="flex items-start justify-between gap-2 rounded border border-[#252A33] bg-[#101318] px-2 py-1.5 text-[10px]"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className={`font-semibold uppercase ${entry.rating === 'good' ? 'text-[#9CE3B8]' : 'text-[#F4A6A3]'}`}>
                          {entry.rating}
                        </span>
                        <span className="font-mono text-[#7D8796]">
                          {entry.suggestion.category} @ {entry.suggestion.timeSec.toFixed(1)}s
                        </span>
                      </div>
                      <div className="truncate text-[#E6E9ED]">{entry.suggestion.title}</div>
                      {entry.note && <div className="text-[9.5px] italic text-[#9AA2AE]">&ldquo;{entry.note}&rdquo;</div>}
                    </div>
                    <button
                      type="button"
                      aria-label="Delete feedback entry"
                      onClick={() => onDeleteFeedbackEntry(entry.id)}
                      className="shrink-0 rounded p-1 text-[#7D8796] hover:text-[#F4A6A3]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
              <button type="button" onClick={onClearMemory} className="text-[10px] text-[#F4A6A3] hover:underline">
                Clear learning memory
              </button>
            </div>
          )}
          <textarea
            rows={1}
            placeholder="Optional note for your next rating…"
            value={feedbackDraftNotes.__default || ''}
            onChange={(e) => setFeedbackDraftNotes((p) => ({ ...p, __default: e.target.value }))}
            className="hidden"
          />
        </div>
      )}
    </div>
  );
}
