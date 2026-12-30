import { useMemo, useState } from 'react';
import {
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  FileText,
  Loader2,
  Play,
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

interface AiEditorUsageInfo {
  mode: 'text' | 'vision';
  model: string;
  imageAttached: boolean;
  promptChars: number;
  estInputTokens: number;
  srtCuesTotal: number;
  srtCuesSent: number;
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
  themeProfile?: AiEditorThemeProfile;
  videoZoom: number;
  bgMusicName?: string | null;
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

const PRIORITY_BADGE: Record<AiEditorSuggestion['priority'], string> = {
  high: 'border-[#E86A33]/60 bg-[#2E1B13] text-[#F6B86B]',
  medium: 'border-[#3B5568] bg-[#142029] text-[#8CCBF5]',
  low: 'border-[#323842] bg-[#1A1E24] text-[#9AA2AE]',
};

export function AiEditorPanel({
  memoryStore,
  transitions,
  transitionMarkers,
  currentTime,
  durationSec,
  srtText,
  faceCutTimes,
  styleName,
  themeProfile,
  videoZoom,
  bgMusicName,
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
  const [analysisMode, setAnalysisMode] = useState<'text' | 'vision'>(() => {
    try {
      return window.localStorage.getItem('ass_eq_ai_editor_mode_v1') === 'vision' ? 'vision' : 'text';
    } catch {
      return 'text';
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
  const [goalPrompt, setGoalPrompt] = useState(
    'Suggest where to add transitions (e.g. #Bokeh, #Glitch01, #Strobe01), overlays, smooth or snappy speaker face zooms, pacing cuts, and audio polish.',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editorSummary, setEditorSummary] = useState('');
  const [lastUsage, setLastUsage] = useState<AiEditorUsageInfo | null>(null);
  const [copiedPack, setCopiedPack] = useState(false);
  const [suggestions, setSuggestions] = useState<AiEditorSuggestion[]>([]);
  const [appliedIds, setAppliedIds] = useState<Record<string, boolean>>({});
  const [feedbackDraftNotes, setFeedbackDraftNotes] = useState<Record<string, string>>({});
  const [ratingsMap, setRatingsMap] = useState<Record<string, 'good' | 'bad'>>({});
  const [showMemoryDrawer, setShowMemoryDrawer] = useState(false);

  const summary = useMemo(() => computeMemorySummary(memoryStore), [memoryStore]);

  const estTokensPreview = useMemo(() => {
    const srtBudget = analysisMode === 'text' ? 9500 : 12000;
    const srtCompactEst = Math.min(srtBudget, Math.round(srtText.trim().length * 0.55));
    const vfxChars = (themeProfile?.vfxPalette?.length || 0) * 90 + transitions.length * 90;
    const baseTextTokens = Math.ceil((srtCompactEst + vfxChars + 900) / 4);
    return baseTextTokens + (analysisMode === 'vision' ? 1100 : 0);
  }, [analysisMode, srtText, themeProfile, transitions.length]);

  const buildDataPackText = () => {
    const lines = [
      'ASS EQ STUDIO — AI-EDITOR TEXT DATA PACK',
      `Duration: ${durationSec.toFixed(2)}s | Playhead: ${currentTime.toFixed(2)}s | Zoom: ${videoZoom.toFixed(2)}x`,
      `Style: ${styleName}${themeProfile?.rendererKind ? ` (${themeProfile.rendererKind})` : ''}`,
      `Background music: ${bgMusicName || 'None'}`,
      `Face-track cuts (s): ${faceCutTimes.slice(0, 250).map((t) => t.toFixed(2)).join(', ') || 'None'}`,
      `Existing markers: ${transitionMarkers.map((m) => `${m.tag}@${m.timeSec.toFixed(1)}s`).join(', ') || 'None'}`,
      themeProfile?.vfxPalette?.length
        ? `Theme VFX: ${themeProfile.vfxPalette.map((v) => `${v.id}${v.timing ? `[${v.timing}]` : ''}: ${v.description || ''}`).join(' | ')}`
        : '',
      transitions.length
        ? `Effects Library: ${transitions.map((t) => `${t.tag} (${t.name}, ${t.durationSec}s) - ${t.aiDescription || t.description}`).join(' ; ')}`
        : '',
      '',
      `Goal: ${goalPrompt.trim()}`,
      '',
      'SRT:',
      srtText.trim().slice(0, 40000) || '(empty)',
    ].filter((l) => l !== '');
    return lines.join('\n');
  };

  const handleCopyDataPack = async () => {
    try {
      await navigator.clipboard.writeText(buildDataPackText());
      setCopiedPack(true);
      window.setTimeout(() => setCopiedPack(false), 1800);
    } catch {
      setError('Could not copy to clipboard in this browser.');
    }
  };

  const handleAnalyze = async (overrideMode?: 'text' | 'vision') => {
    const activeMode = overrideMode ?? analysisMode;
    setBusy(true);
    setError(null);
    try {
      const previewImageDataUrl =
        activeMode === 'vision' && capturePreviewFrame ? capturePreviewFrame() : null;
      const memoryPrompt = buildMemoryPromptContext(memoryStore);
      const resp = await fetch('/api/ai/editor-suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          analysisMode: activeMode,
          previewImageDataUrl,
          goalPrompt: goalPrompt.trim(),
          memoryPrompt,
          context: {
            durationSec,
            currentTime,
            styleName,
            themeProfile,
            videoZoom,
            bgMusicName: bgMusicName || '',
            srtText: srtText.slice(0, 80000),
            faceCutTimes: faceCutTimes.slice(0, 250),
            existingMarkers: transitionMarkers.map((m) => ({
              timeSec: m.timeSec,
              tag: m.tag,
            })),
            availableTransitions: transitions.map((t) => ({
              name: t.name,
              tag: t.tag,
              effectKind: t.effectKind || 'transition',
              durationSec: t.durationSec,
              description: t.description.slice(0, 200),
              aiDescription: t.aiDescription || '',
            })),
          },
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        error?: string;
        editorSummary?: string;
        suggestions?: AiEditorSuggestion[];
        usage?: AiEditorUsageInfo;
      };
      if (!resp.ok) {
        throw new Error(data.error || `Request failed (${resp.status}).`);
      }
      setEditorSummary(data.editorSummary || '');
      setLastUsage(data.usage || null);
      setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
      setRatingsMap({});
      setAppliedIds({});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ai-Editor failed to analyze preview.');
    } finally {
      setBusy(false);
    }
  };

  const handleApply = (s: AiEditorSuggestion) => {
    onSeek(s.timeSec);
    if (s.category === 'transition') {
      const fallbackTag = transitions[0]?.tag || '#Bokeh';
      onApplyTransition(s.timeSec, s.transitionTag || fallbackTag, s.title);
    } else if (s.category === 'zoom' && s.zoomTarget && s.zoomTarget >= 1) {
      onApplyZoom(s.zoomTarget, s.timeSec);
    }
    setAppliedIds((prev) => ({ ...prev, [s.id]: true }));
  };

  const transitionSuggestions = useMemo(
    () => suggestions.filter((s) => s.category === 'transition'),
    [suggestions],
  );

  const handleApplyAllTransitions = () => {
    const fallbackTag = transitions[0]?.tag || '#Bokeh';
    const nextApplied: Record<string, boolean> = {};
    for (const s of transitionSuggestions) {
      if (appliedIds[s.id]) continue;
      onApplyTransition(s.timeSec, s.transitionTag || fallbackTag, s.title);
      nextApplied[s.id] = true;
    }
    if (Object.keys(nextApplied).length > 0) {
      setAppliedIds((prev) => ({ ...prev, ...nextApplied }));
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
              Ai-Editor is disabled. Everything runs cleanly as usual with zero background analysis or requests. Turn it on whenever you want Gemini to inspect your preview and suggest edits.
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
      {/* Header & Analyze trigger */}
      <div className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 text-xs font-semibold text-[#E6E9ED]">
              <Wand2 className="h-3.5 w-3.5 text-[#E86A33]" aria-hidden="true" />
              <span>Ai-Editor</span>
              <span className="rounded bg-[#14271D] px-1.5 py-0.5 font-mono text-[9px] text-[#9CE3B8]">
                ON
              </span>
            </h2>
            <p className="mt-0.5 text-[10px] leading-relaxed text-[#8B939E]">
              Watches your live preview, timeline, subtitles, face cuts, and Effects library (including hidden AI descriptions) + DeepLearning.json.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <span className="rounded border border-[#2E343D] bg-[#14171D] px-1.5 py-0.5 font-mono text-[9.5px] text-[#9CE3B8]">
              {summary.total} rated
            </span>
            <button
              type="button"
              data-testid="ai-editor-enable-toggle"
              onClick={toggleEnabled}
              title="Disable Ai-Editor"
              className="rounded border border-[#323842] bg-[#16191F] px-1.5 py-0.5 font-mono text-[9.5px] text-[#9AA2AE] hover:border-[#F4A6A3] hover:text-[#F4A6A3]"
            >
              Disable
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              data-testid="ai-editor-mode-text"
              onClick={() => selectMode('text')}
              className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md border px-2 text-[10.5px] font-semibold transition-colors ${
                analysisMode === 'text'
                  ? 'border-[#E86A33] bg-[#2A1B14] text-[#F6B86B]'
                  : 'border-[#2F353F] bg-[#14171D] text-[#9AA2AE] hover:border-[#434B59] hover:text-[#CBD2DC]'
              }`}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Text Data Only</span>
            </button>
            <button
              type="button"
              data-testid="ai-editor-mode-vision"
              onClick={() => selectMode('vision')}
              className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md border px-2 text-[10.5px] font-semibold transition-colors ${
                analysisMode === 'vision'
                  ? 'border-[#E86A33] bg-[#2A1B14] text-[#F6B86B]'
                  : 'border-[#2F353F] bg-[#14171D] text-[#9AA2AE] hover:border-[#434B59] hover:text-[#CBD2DC]'
              }`}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Vision + Text</span>
            </button>
          </div>
          <p className="text-[10px] text-[#8B939E]">
            {analysisMode === 'text'
              ? `Est. ~${estTokensPreview.toLocaleString()} input tokens · compact SRT + theme VFX · no image (lowest quota)`
              : `Est. ~${estTokensPreview.toLocaleString()} input tokens · includes preview frame image`}
          </p>
        </div>

        <label className="block space-y-1 text-[10.5px] text-[#9AA2AE]">
          <span>Editing focus</span>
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
            onClick={() => void handleAnalyze()}
            className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md bg-[#E86A33] px-3 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46] disabled:opacity-50"
          >
            {busy ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>
                  {analysisMode === 'text'
                    ? 'Reading data & planning edits…'
                    : 'Watching preview & planning edits…'}
                </span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {analysisMode === 'text'
                    ? 'Suggest Edits from Text Data'
                    : 'Watch Preview & Suggest Edits'}
                </span>
              </>
            )}
          </button>
          <button
            type="button"
            data-testid="ai-editor-copy-pack-btn"
            onClick={() => void handleCopyDataPack()}
            title="Copy compact SRT + theme VFX + timeline data as plain text (zero quota)"
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-md border border-[#2F353F] bg-[#14171D] px-2.5 text-[10.5px] font-medium text-[#CBD2DC] hover:border-[#495262] hover:bg-[#1C212A]"
          >
            {copiedPack ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#9CE3B8]" aria-hidden="true" />
                <span className="text-[#9CE3B8]">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy Data</span>
              </>
            )}
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="space-y-1.5 rounded border border-[#6E2D2C] bg-[#2B1718] px-2.5 py-1.5 text-[10.5px] leading-relaxed text-[#F4A6A3]"
          >
            <div>{error}</div>
            {analysisMode === 'vision' && /quota/i.test(error) && (
              <button
                type="button"
                onClick={() => {
                  selectMode('text');
                  void handleAnalyze('text');
                }}
                className="inline-flex h-6 items-center gap-1 rounded border border-[#E86A33]/70 bg-[#2A1B14] px-2 text-[10px] font-semibold text-[#F6B86B] hover:bg-[#3A241A]"
              >
                <FileText className="h-3 w-3" aria-hidden="true" />
                <span>Retry with Text Data Only</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Suggestions list */}
      {(editorSummary || suggestions.length > 0) && (
        <div className="p-4 space-y-3">
          {editorSummary && (
            <div className="space-y-1.5 rounded-md border border-[#2C333F] bg-[#14171D] p-2.5 text-[10.5px] leading-relaxed text-[#CBD2DC]">
              <div>{editorSummary}</div>
              {lastUsage && (
                <div className="font-mono text-[9.5px] text-[#7D8796]">
                  {lastUsage.mode === 'text' ? 'Text-only' : 'Vision + Text'} · ~{lastUsage.estInputTokens.toLocaleString()} est. input tokens · {lastUsage.srtCuesSent}/{lastUsage.srtCuesTotal} SRT cues
                </div>
              )}
            </div>
          )}

          {transitionSuggestions.length > 0 && (
            <button
              type="button"
              onClick={handleApplyAllTransitions}
              disabled={transitionSuggestions.every((s) => appliedIds[s.id])}
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-[#2D4B63] bg-[#14232E] px-3 text-[11px] font-semibold text-[#8CCBF5] hover:bg-[#1B2F3D] disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {transitionSuggestions.every((s) => appliedIds[s.id])
                  ? `All ${transitionSuggestions.length} transition marker(s) applied`
                  : `Apply all ${transitionSuggestions.length} transition marker(s) to timeline`}
              </span>
            </button>
          )}

          <div className="space-y-2.5">
            {suggestions.map((s) => {
              const rating = ratingsMap[s.id];
              const isApplied = Boolean(appliedIds[s.id]);
              return (
                <div
                  key={s.id}
                  data-testid={`ai-editor-suggestion-${s.id}`}
                  className="rounded-md border border-[#2B313B] bg-[#12151A] p-2.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSeek(s.timeSec)}
                          className="inline-flex items-center gap-1 rounded bg-[#1E232B] px-1.5 py-0.5 font-mono text-[9.5px] text-[#7CC4FA] hover:bg-[#27303C]"
                        >
                          <Play className="h-2.5 w-2.5" aria-hidden="true" />
                          <span>{formatMarkerTime(s.timeSec)}</span>
                        </button>
                        <span className="rounded bg-[#1B1F26] px-1.5 py-0.5 font-mono text-[9.5px] uppercase text-[#CBD2DC]">
                          {s.category}
                        </span>
                        <span className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase ${PRIORITY_BADGE[s.priority]}`}>
                          {s.priority}
                        </span>
                      </div>
                      <h3 className="text-[11px] font-semibold text-[#E6E9ED]">{s.title}</h3>
                    </div>
                  </div>

                  <p className="text-[10.5px] leading-snug text-[#CBD2DC]">{s.action}</p>
                  <p className="text-[10px] leading-snug text-[#8B939E]">{s.reason}</p>

                  {(s.transitionTag || s.zoomTarget || s.zoomSpeed) && (
                    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[9.5px]">
                      {s.transitionTag && (
                        <span className="rounded bg-[#2A1B14] px-1.5 py-0.5 text-[#F6B86B]">
                          {s.transitionTag}
                        </span>
                      )}
                      {s.zoomTarget && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-[#1B2430] px-1.5 py-0.5 text-[#8CCBF5]">
                          <ZoomIn className="h-2.5 w-2.5" aria-hidden="true" />
                          {s.zoomTarget.toFixed(2)}×
                        </span>
                      )}
                      {s.zoomSpeed && (
                        <span className="rounded bg-[#1B1F26] px-1.5 py-0.5 text-[#9AA2AE]">
                          speed: {s.zoomSpeed}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="space-y-1.5 border-t border-[#222730] pt-2">
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleApply(s)}
                        className={`inline-flex h-6 items-center gap-1 rounded border px-2 text-[10px] font-semibold ${
                          isApplied
                            ? 'border-[#2E4D3B] bg-[#14231A] text-[#9CE3B8]'
                            : 'border-[#E86A33]/70 bg-[#2A1B14] text-[#F6B86B] hover:bg-[#3A241A]'
                        }`}
                      >
                        <Check className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {isApplied
                            ? 'Applied'
                            : s.category === 'transition'
                              ? 'Add marker'
                              : s.category === 'zoom' && s.zoomTarget
                                ? 'Apply zoom'
                                : 'Jump here'}
                        </span>
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Rate "${s.title}" as good`}
                          onClick={() => handleRate(s, 'good')}
                          className={`inline-flex h-6 items-center gap-1 rounded border px-2 text-[10px] font-medium ${
                            rating === 'good'
                              ? 'border-[#2E6E46] bg-[#163122] text-[#9CE3B8]'
                              : 'border-[#2F353F] bg-[#171B22] text-[#9AA2AE] hover:text-[#9CE3B8]'
                          }`}
                        >
                          <ThumbsUp className="h-3 w-3" aria-hidden="true" />
                          <span>Good</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Rate "${s.title}" as bad`}
                          onClick={() => handleRate(s, 'bad')}
                          className={`inline-flex h-6 items-center gap-1 rounded border px-2 text-[10px] font-medium ${
                            rating === 'bad'
                              ? 'border-[#7D3232] bg-[#311819] text-[#F4A6A3]'
                              : 'border-[#2F353F] bg-[#171B22] text-[#9AA2AE] hover:text-[#F4A6A3]'
                          }`}
                        >
                          <ThumbsDown className="h-3 w-3" aria-hidden="true" />
                          <span>Bad</span>
                        </button>
                      </div>
                    </div>

                    <input
                      type="text"
                      placeholder="Optional feedback note (helps Ai-Editor learn)…"
                      value={feedbackDraftNotes[s.id] || ''}
                      onChange={(e) =>
                        setFeedbackDraftNotes((prev) => ({
                          ...prev,
                          [s.id]: e.target.value,
                        }))
                      }
                      className="h-6 w-full rounded border border-[#262B34] bg-[#0E1014] px-2 text-[10px] text-[#CBD2DC] placeholder-[#5D6572] focus:border-[#E86A33] focus:outline-none"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Learned Feedback Memory Bank */}
      <div className="p-4 space-y-2.5">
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
            {showMemoryDrawer ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </span>
        </button>

        <div className="grid grid-cols-3 gap-1.5 text-center font-mono text-[10px]">
          <div className="rounded border border-[#252A33] bg-[#101318] py-1.5">
            <div className="text-[#9CE3B8] font-semibold">{summary.goodCount}</div>
            <div className="text-[9px] text-[#7D8796]">GOOD</div>
          </div>
          <div className="rounded border border-[#252A33] bg-[#101318] py-1.5">
            <div className="text-[#F4A6A3] font-semibold">{summary.badCount}</div>
            <div className="text-[9px] text-[#7D8796]">BAD</div>
          </div>
          <div className="rounded border border-[#252A33] bg-[#101318] py-1.5">
            <div className="text-[#F6B86B] font-semibold">{summary.appliedCount}</div>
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

        {showMemoryDrawer && (
          <div className="space-y-2 pt-1">
            {memoryStore.entries.length === 0 ? (
              <p className="text-[10px] text-[#7D8796]">
                Rate suggestions Good or Bad above. Ratings are stored universally in{' '}
                <span className="font-mono text-[#CBD2DC]">styles/ai_editor_memory.json</span> and fed back into Gemini on every future run.
              </p>
            ) : (
              <>
                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                  {memoryStore.entries.slice(0, 20).map((entry: AiEditorFeedbackEntry) => (
                    <div
                      key={entry.id}
                      className="flex items-start justify-between gap-2 rounded border border-[#252A33] bg-[#101318] px-2 py-1.5 text-[10px]"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`font-semibold uppercase ${
                              entry.rating === 'good' ? 'text-[#9CE3B8]' : 'text-[#F4A6A3]'
                            }`}
                          >
                            {entry.rating}
                          </span>
                          <span className="font-mono text-[#7D8796]">
                            {entry.suggestion.category} @ {entry.suggestion.timeSec.toFixed(1)}s
                          </span>
                        </div>
                        <div className="truncate text-[#E6E9ED]">{entry.suggestion.title}</div>
                        {entry.note && (
                          <div className="text-[9.5px] italic text-[#9AA2AE]">&ldquo;{entry.note}&rdquo;</div>
                        )}
                      </div>
                      <button
                        type="button"
                        aria-label="Delete feedback entry"
                        onClick={() => onDeleteFeedbackEntry(entry.id)}
                        className="shrink-0 rounded p-1 text-[#7D8796] hover:bg-[#241819] hover:text-[#F4A6A3]"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={onClearMemory}
                  className="text-[10px] text-[#F4A6A3] hover:underline"
                >
                  Clear learning memory
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
