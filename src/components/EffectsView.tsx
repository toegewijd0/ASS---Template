import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  Layers,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { EqualizerConfig, SpectrumFrame, ThemePreset } from '../types/equalizer';
import { THEME_PRESETS } from '../types/equalizer';
import { drawEqualizerAtOrigin } from '../utils/eqDraw';
import type { EffectCategory, SavedTransitionPreset } from '../types/transitions';
import {
  extractGoogleDriveFileId,
  inferPreviewType,
  normalizeTransitionTag,
} from '../utils/transitionsBank';

type EffectsSubTab = EffectCategory | 'equalizer';

interface EffectsViewProps {
  effects: SavedTransitionPreset[];
  onAddEffect: (preset: SavedTransitionPreset) => void;
  onUpdateEffect: (id: string, patch: Partial<SavedTransitionPreset>) => void;
  onDeleteEffect: (id: string) => void;
  eqConfig: EqualizerConfig;
  onSelectEqTheme: (theme: ThemePreset) => void;
  onOpenPreview?: () => void;
}

function buildPreviewFrame(bandCount: number, seed: number): SpectrumFrame {
  const n = Math.max(8, bandCount);
  const values: number[] = [];
  const peaks: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / Math.max(1, n - 1);
    const bell = Math.sin(t * Math.PI);
    const wave =
      0.52 * Math.abs(Math.sin(t * 7.2 + seed * 1.1)) +
      0.32 * Math.abs(Math.cos(t * 13.7 + seed * 2.3)) +
      0.16;
    const val = Math.max(0.08, Math.min(0.96, wave * (0.45 + 0.65 * bell)));
    values.push(val);
    peaks.push(Math.min(1, val + 0.14 + 0.08 * Math.abs(Math.sin(i * 1.7 + seed))));
  }
  return { time: 0, values, peaks };
}

function EqPresetPreviewCanvas({
  preset,
  baseConfig,
  seed,
}: {
  preset: ThemePreset;
  baseConfig: EqualizerConfig;
  seed: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = 440;
    const h = 152;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Dark matte stage background with subtle vignette
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0D1014');
    bg.addColorStop(0.55, '#12161C');
    bg.addColorStop(1, '#0B0D11');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle hairline horizon guide
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(16, h / 2);
    ctx.lineTo(w - 16, h / 2);
    ctx.stroke();

    const merged: EqualizerConfig = { ...baseConfig, ...preset.patch };
    const isCircular =
      merged.style === 'radial' || merged.style === 'pulse-ring' || merged.style === 'arc';
    const previewBands = isCircular ? Math.min(36, merged.bandCount) : Math.min(44, merged.bandCount);
    const frame = buildPreviewFrame(previewBands, seed);
    const totalW =
      previewBands * Math.max(2, merged.barWidth) +
      Math.max(0, previewBands - 1) * Math.max(0, merged.barGap);

    let scale = 0.5;
    let cy = h / 2;
    if (merged.style === 'radial' || merged.style === 'pulse-ring') {
      const approxDiam = (Math.max(36, merged.radialInnerRadius) + merged.maxHeight * 0.65) * 2;
      scale = Math.min(1, (h - 24) / Math.max(120, approxDiam));
      cy = h / 2;
    } else if (merged.style === 'arc') {
      scale = Math.min(0.62, (w - 60) / Math.max(280, merged.radialInnerRadius * 1.9));
      cy = h * 0.66;
    } else {
      const widthScale = (w - 48) / Math.max(160, totalW);
      const heightScale = (h - 46) / Math.max(60, merged.maxHeight);
      scale = Math.min(1.05, Math.min(widthScale, heightScale));
      cy = merged.style === 'horizon' ? h * 0.72 : h * 0.52;
    }

    ctx.save();
    ctx.translate(w / 2, cy);
    ctx.scale(scale, scale);
    drawEqualizerAtOrigin(ctx, merged, frame);
    ctx.restore();
  }, [preset, baseConfig, seed]);

  return (
    <canvas
      ref={canvasRef}
      className="h-[116px] w-full block bg-[#0D1014]"
      aria-label={`${preset.name} equalizer preview`}
    />
  );
}

export function EffectsView({
  effects,
  onAddEffect,
  onUpdateEffect,
  onDeleteEffect,
  eqConfig,
  onSelectEqTheme,
  onOpenPreview,
}: EffectsViewProps) {
  const [subTab, setSubTab] = useState<EffectsSubTab>('transition');
  const [eqCategory, setEqCategory] = useState<string>('All');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [revealedAiIds, setRevealedAiIds] = useState<Record<string, boolean>>({});
  const [describingId, setDescribingId] = useState<string | null>(null);
  const [describeError, setDescribeError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [tag, setTag] = useState('#');
  const [durationSec, setDurationSec] = useState(1.2);
  const [description, setDescription] = useState('');
  const [asset1Url, setAsset1Url] = useState('');
  const [asset2Url, setAsset2Url] = useState('');
  const [previewUrlInput, setPreviewUrlInput] = useState('');
  const [editingPreviewId, setEditingPreviewId] = useState<string | null>(null);
  const [editingPreviewUrl, setEditingPreviewUrl] = useState('');
  const [blendMode, setBlendMode] = useState<'screen' | 'add' | 'normal'>('screen');
  const [formError, setFormError] = useState<string | null>(null);

  const transitions = effects.filter((e) => (e.effectKind ?? 'transition') === 'transition');
  const overlays = effects.filter((e) => e.effectKind === 'overlay');
  const activeList = subTab === 'transition' ? transitions : overlays;

  const eqCategories = useMemo(
    () => ['All', ...Array.from(new Set(THEME_PRESETS.map((t) => t.category)))],
    [],
  );
  const filteredEqPresets = useMemo(
    () =>
      eqCategory === 'All'
        ? THEME_PRESETS
        : THEME_PRESETS.filter((t) => t.category === eqCategory),
    [eqCategory],
  );

  const handleCopyTag = async (preset: SavedTransitionPreset) => {
    try {
      await navigator.clipboard.writeText(preset.tag);
    } catch {
      const el = document.createElement('textarea');
      el.value = preset.tag;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      el.remove();
    }
    setCopiedId(preset.id);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === preset.id ? null : cur));
    }, 1500);
  };

  const handleGenerateAiDescription = async (preset: SavedTransitionPreset) => {
    setDescribingId(preset.id);
    setDescribeError(null);
    try {
      const resp = await fetch('/api/effects/describe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ effect: preset }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        error?: string;
        aiDescription?: string;
        updatedAt?: string;
      };
      if (!resp.ok || !data.aiDescription) {
        throw new Error(data.error || `Failed to generate AI description (HTTP ${resp.status}).`);
      }
      onUpdateEffect(preset.id, {
        aiDescription: data.aiDescription,
        aiDescriptionUpdatedAt: data.updatedAt || new Date().toISOString(),
      });
    } catch (err) {
      setDescribeError(err instanceof Error ? err.message : 'AI description generation failed.');
    } finally {
      setDescribingId(null);
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanTag = normalizeTransitionTag(tag);
    if (subTab === 'equalizer') return;
    if (!cleanName) {
      setFormError(`Enter ${subTab === 'overlay' ? 'an overlay' : 'a transition'} name.`);
      return;
    }
    if (!cleanTag) {
      setFormError('Enter a tag like #Flash or #LightLeak.');
      return;
    }
    setFormError(null);

    const assets: SavedTransitionPreset['assets'] = [];
    if (asset1Url.trim()) {
      assets.push({
        id: 'asset-1',
        label: subTab === 'overlay' ? 'Overlay footage' : 'Overlay 1',
        url: asset1Url.trim(),
        driveFileId: extractGoogleDriveFileId(asset1Url.trim()),
        blendMode,
        opacityStart: 100,
        opacityEnd: 100,
        role: 'overlay',
      });
    }
    if (asset2Url.trim()) {
      assets.push({
        id: 'asset-2',
        label: subTab === 'overlay' ? 'Secondary footage' : 'Overlay 2',
        url: asset2Url.trim(),
        driveFileId: extractGoogleDriveFileId(asset2Url.trim()),
        blendMode,
        opacityStart: 0,
        opacityEnd: 100,
        fadeInFrames: 15,
        role: 'overlay',
      });
    }

    const dur = Math.max(0.1, Number(durationSec) || (subTab === 'overlay' ? 4 : 1.2));
    const cleanPreviewUrl = previewUrlInput.trim() || undefined;
    onAddEffect({
      id: `${subTab === 'overlay' ? 'ovl' : 'tr'}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      tag: cleanTag,
      effectKind: subTab,
      kind: subTab === 'overlay' ? 'overlay-footage' : 'custom',
      description:
        description.trim() ||
        `Custom ${subTab} preset tagged ${cleanTag}.`,
      previewUrl: cleanPreviewUrl,
      previewType: cleanPreviewUrl ? inferPreviewType(cleanPreviewUrl) : undefined,
      durationSec: dur,
      cutOffsetSec: subTab === 'overlay' ? 0 : Number((dur / 2).toFixed(2)),
      assets,
      builtIn: false,
      createdAt: new Date().toISOString(),
    });

    setName('');
    setTag('#');
    setDurationSec(subTab === 'overlay' ? 4 : 1.2);
    setDescription('');
    setAsset1Url('');
    setAsset2Url('');
    setPreviewUrlInput('');
    setShowAddForm(false);
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#262A30] pb-5">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[#E86A33]" aria-hidden="true" />
            <h1 className="text-xl font-semibold tracking-tight text-[#E6E9ED]">
              Effects Library
            </h1>
            <span className="rounded bg-[#1F242C] px-2 py-0.5 font-mono text-[11px] text-[#9AA2AE]">
              {effects.length + THEME_PRESETS.length} total
            </span>
          </div>
          <p className="max-w-2xl text-sm text-[#8B939E]">
            Universal bank of <strong className="text-[#CBD2DC]">Transitions</strong>,{' '}
            <strong className="text-[#CBD2DC]">Overlays</strong>, and{' '}
            <strong className="text-[#CBD2DC]">Equalizers</strong>. Pick an active equalizer preset
            here with live canvas previews, or manage reusable transition specs for Gemini.
          </p>
        </div>

        {subTab !== 'equalizer' && (
          <button
            type="button"
            data-testid="effects-new-btn"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#E86A33] px-3.5 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>
              {showAddForm
                ? 'Close form'
                : subTab === 'overlay'
                  ? 'Save New Overlay'
                  : 'Save New Transition'}
            </span>
          </button>
        )}
      </div>

      {/* Effects sub-tabs */}
      <div
        role="tablist"
        aria-label="Effects categories"
        className="mt-5 flex items-center gap-2 border-b border-[#262A30] overflow-x-auto"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'transition'}
          onClick={() => {
            setSubTab('transition');
            setShowAddForm(false);
          }}
          className={`relative flex shrink-0 items-center gap-2 px-4 py-2.5 text-sm font-medium transition-colors ${
            subTab === 'transition' ? 'text-[#E6E9ED]' : 'text-[#8B939E] hover:text-[#CBD2DC]'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5 text-[#E86A33]" aria-hidden="true" />
          <span>Transitions</span>
          <span className="font-mono text-[11px] text-[#8B939E]">{transitions.length}</span>
          {subTab === 'transition' && (
            <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E86A33]" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'overlay'}
          onClick={() => {
            setSubTab('overlay');
            setShowAddForm(false);
          }}
          className={`relative flex shrink-0 items-center gap-2 px-4 py-2.5 text-sm font-medium transition-colors ${
            subTab === 'overlay' ? 'text-[#E6E9ED]' : 'text-[#8B939E] hover:text-[#CBD2DC]'
          }`}
        >
          <Film className="h-3.5 w-3.5 text-[#7CC4FA]" aria-hidden="true" />
          <span>Overlays</span>
          <span className="font-mono text-[11px] text-[#8B939E]">{overlays.length}</span>
          {subTab === 'overlay' && (
            <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#7CC4FA]" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          role="tab"
          data-testid="effects-equalizers-tab"
          aria-selected={subTab === 'equalizer'}
          onClick={() => {
            setSubTab('equalizer');
            setShowAddForm(false);
          }}
          className={`relative flex shrink-0 items-center gap-2 px-4 py-2.5 text-sm font-medium transition-colors ${
            subTab === 'equalizer' ? 'text-[#E6E9ED]' : 'text-[#8B939E] hover:text-[#CBD2DC]'
          }`}
        >
          <AudioLines className="h-3.5 w-3.5 text-[#2DD4BF]" aria-hidden="true" />
          <span>Equalizers</span>
          <span className="font-mono text-[11px] text-[#8B939E]">{THEME_PRESETS.length}</span>
          {subTab === 'equalizer' && (
            <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#2DD4BF]" aria-hidden="true" />
          )}
        </button>
      </div>

      {describeError && (
        <div className="mt-4 rounded-md border border-[#6E2D2C] bg-[#2B1718] px-3 py-2 text-xs text-[#F4A6A3]">
          {describeError}
        </div>
      )}

      {showAddForm && (
        <form
          onSubmit={handleCreate}
          className="mt-5 rounded-lg border border-[#2E343D] bg-[#16191F] p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-[#E6E9ED]">
            Add {subTab === 'overlay' ? 'overlay footage' : 'transition'} to library
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <label className="space-y-1 text-xs text-[#9AA2AE]">
              <span>Name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={subTab === 'overlay' ? 'Warm Film Burn' : 'Warm Flash Reveal'}
                className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-3 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs text-[#9AA2AE]">
              <span>Tag</span>
              <input
                type="text"
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                placeholder={subTab === 'overlay' ? '#FilmBurn' : '#Flash'}
                className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-3 font-mono text-xs text-[#F6B86B] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs text-[#9AA2AE]">
              <span>Duration (s)</span>
              <input
                type="number"
                min={0.1}
                max={60}
                step={0.1}
                value={durationSec}
                onChange={(e) => setDurationSec(Number(e.target.value) || 1.2)}
                className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-3 font-mono text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs text-[#9AA2AE]">
              <span>Blend mode</span>
              <select
                value={blendMode}
                onChange={(e) => setBlendMode(e.target.value as 'screen' | 'add' | 'normal')}
                className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              >
                <option value="screen">Screen</option>
                <option value="add">Add (Linear Dodge)</option>
                <option value="normal">Normal</option>
              </select>
            </label>
          </div>
          <label className="block space-y-1 text-xs text-[#9AA2AE]">
            <span>Notes / recipe</span>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short note about footage look, blend mode, or cut behavior..."
              className="w-full rounded-md border border-[#2F353F] bg-[#111315] p-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs text-[#9AA2AE]">
              <span>Footage / Asset 1 URL (Google Drive or direct URL)</span>
              <input
                type="url"
                value={asset1Url}
                onChange={(e) => setAsset1Url(e.target.value)}
                placeholder="https://drive.google.com/file/d/..."
                className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-3 font-mono text-[11px] text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs text-[#9AA2AE]">
              <span>Asset 2 URL (optional)</span>
              <input
                type="url"
                value={asset2Url}
                onChange={(e) => setAsset2Url(e.target.value)}
                placeholder="https://drive.google.com/file/d/..."
                className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-3 font-mono text-[11px] text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
          </div>
          <label className="block space-y-1 text-xs text-[#9AA2AE]">
            <span>Preview Video / Image URL (optional — shown on gallery card)</span>
            <input
              type="url"
              value={previewUrlInput}
              onChange={(e) => setPreviewUrlInput(e.target.value)}
              placeholder="https://assets.mixkit.co/video-templates/471/mixkit-471-360.mp4"
              className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-3 font-mono text-[11px] text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
            />
          </label>
          {formError && (
            <div className="rounded border border-[#6E2D2C] bg-[#2B1718] px-3 py-1.5 text-xs text-[#F4A6A3]">
              {formError}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="h-8 rounded-md border border-[#323842] px-3 text-xs text-[#CBD2DC] hover:bg-[#22262C]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-8 rounded-md bg-[#E86A33] px-4 text-xs font-semibold text-[#111315] hover:bg-[#F07A46]"
            >
              Save to {subTab === 'overlay' ? 'Overlays' : 'Transitions'}
            </button>
          </div>
        </form>
      )}

      {/* Equalizers Gallery */}
      {subTab === 'equalizer' ? (
        <div className="mt-5 space-y-5" data-testid="effects-equalizers-panel">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {eqCategories.map((cat) => {
                const isSelected = eqCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setEqCategory(cat)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      isSelected
                        ? 'border-[#2DD4BF]/70 bg-[#2DD4BF]/15 text-[#99F6E4]'
                        : 'border-[#2A2F38] bg-[#15181E] text-[#8B939E] hover:text-[#E6E9ED]'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
            <div className="text-xs text-[#8B939E]">
              Active:{' '}
              <span className="font-medium text-[#E6E9ED]">
                {THEME_PRESETS.find((t) => t.id === eqConfig.activeThemeId)?.name ?? eqConfig.style}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredEqPresets.map((preset, idx) => {
              const isActive = eqConfig.activeThemeId === preset.id;
              return (
                <article
                  key={preset.id}
                  data-testid={`eq-preset-card-${preset.id}`}
                  className={`flex flex-col overflow-hidden rounded-lg border transition-colors ${
                    isActive
                      ? 'border-[#2DD4BF]/80 bg-[#141D1D]'
                      : 'border-[#2A2F38] bg-[#15181E] hover:border-[#3A414E]'
                  }`}
                >
                  <div className="relative border-b border-[#232830]">
                    <EqPresetPreviewCanvas
                      preset={preset}
                      baseConfig={eqConfig}
                      seed={idx + 1}
                    />
                    <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5">
                      <span className="rounded bg-[#111315]/85 px-1.5 py-0.5 font-mono text-[10px] text-[#CBD2DC]">
                        {preset.patch.style}
                      </span>
                      <span className="rounded bg-[#111315]/85 px-1.5 py-0.5 text-[10px] text-[#8B939E]">
                        {preset.category}
                      </span>
                    </div>
                    {isActive && (
                      <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded bg-[#2DD4BF] px-1.5 py-0.5 text-[10px] font-semibold text-[#0B1212]">
                        <Check className="h-3 w-3" aria-hidden="true" />
                        Active
                      </span>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col gap-2.5 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-semibold text-[#E6E9ED]">{preset.name}</h2>
                        <p className="mt-0.5 text-xs leading-relaxed text-[#8B939E]">
                          {preset.description}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1 pt-0.5" aria-hidden="true">
                        <span
                          className="h-3.5 w-3.5 rounded-full border border-white/20"
                          style={{ backgroundColor: preset.swatchPrimary }}
                        />
                        <span
                          className="h-3.5 w-3.5 rounded-full border border-white/20"
                          style={{ backgroundColor: preset.swatchSecondary }}
                        />
                      </div>
                    </div>

                    <div className="mt-auto flex items-center gap-2 pt-2 border-t border-[#222730]">
                      <button
                        type="button"
                        onClick={() => onSelectEqTheme(preset)}
                        className={`inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors ${
                          isActive
                            ? 'bg-[#2DD4BF]/20 text-[#99F6E4] border border-[#2DD4BF]/50'
                            : 'bg-[#E86A33] text-[#111315] hover:bg-[#F07A46]'
                        }`}
                      >
                        {isActive ? (
                          <>
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Selected</span>
                          </>
                        ) : (
                          <span>Use Equalizer</span>
                        )}
                      </button>
                      {onOpenPreview && (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectEqTheme(preset);
                            onOpenPreview();
                          }}
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-[#323842] bg-[#111315] px-2.5 text-xs font-medium text-[#CBD2DC] hover:border-[#2DD4BF]/60 hover:text-[#E6E9ED]"
                        >
                          <Play className="h-3 w-3" aria-hidden="true" />
                          <span>Preview</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      ) : activeList.length === 0 ? (
        <div className="mt-6 rounded-lg border border-dashed border-[#323842] bg-[#14171D] p-10 text-center space-y-2">
          <Film className="mx-auto h-7 w-7 text-[#6E7785]" aria-hidden="true" />
          <div className="text-sm font-medium text-[#CBD2DC]">No overlays saved yet</div>
          <p className="text-xs text-[#8B939E]">
            Click <strong className="text-[#E6E9ED]">Save New Overlay</strong> above to store light leaks, grain, smoke, or dust footage for Gemini and your timeline.
          </p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {activeList.map((preset) => {
            const isAiShown = Boolean(revealedAiIds[preset.id]);
            const isBusyDescribe = describingId === preset.id;
            const gradientClass =
              preset.kind === 'glitch-procedural'
                ? 'from-[#161E2C] via-[#221426] to-[#12161E]'
                : preset.kind === 'strobe-procedural'
                  ? 'from-[#1F242B] via-[#1B1D24] to-[#0E1014]'
                  : preset.effectKind === 'overlay'
                    ? 'from-[#15242B] via-[#131921] to-[#0F1216]'
                    : 'from-[#2B1D14] via-[#1C1622] to-[#0E1116]';
            return (
              <article
                key={preset.id}
                data-testid={`effect-card-${preset.id}`}
                className="flex flex-col overflow-hidden rounded-lg border border-[#2A2F38] bg-[#15181E]"
              >
                <div className={`relative flex h-24 items-end justify-between overflow-hidden border-b border-[#262A30] bg-gradient-to-br ${gradientClass} p-3.5`}>
                  <div className="relative z-10 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded border border-[#E86A33]/60 bg-[#2A1B14]/90 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#F6B86B]">
                        {preset.tag}
                      </span>
                      {preset.builtIn && (
                        <span className="rounded bg-[#1E242D]/90 px-1.5 py-0.5 text-[10px] font-medium text-[#9AA2AE]">
                          Built-in
                        </span>
                      )}
                      {preset.aiDescription && (
                        <span className="rounded bg-[#14271D]/90 px-1.5 py-0.5 font-mono text-[9.5px] text-[#9CE3B8]">
                          AI indexed
                        </span>
                      )}
                    </div>
                    <h2 className="text-sm font-semibold text-[#E6E9ED]">
                      {preset.name}
                    </h2>
                  </div>

                  <div className="relative z-10 flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isBusyDescribe}
                      onClick={() => void handleGenerateAiDescription(preset)}
                      title="Scan this item with Gemini and write a hidden machine-optimized description for AI editing"
                      className="inline-flex h-7 items-center gap-1 rounded border border-[#3B4252] bg-[#131820]/95 px-2 text-[10.5px] font-medium text-[#C692F2] hover:border-[#C692F2] disabled:opacity-50"
                    >
                      {isBusyDescribe ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Wand2 className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>{preset.aiDescription ? 'Re-scan AI' : 'Generate desc'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (editingPreviewId === preset.id) {
                          setEditingPreviewId(null);
                        } else {
                          setEditingPreviewId(preset.id);
                          setEditingPreviewUrl(preset.previewUrl || '');
                        }
                      }}
                      title="Add or edit preview video/image URL"
                      className="inline-flex h-7 items-center gap-1 rounded border border-[#3B4252] bg-[#111315]/90 px-2 text-[10.5px] font-medium text-[#8CCBF5] hover:border-[#7CC4FA]"
                    >
                      <Film className="h-3 w-3" aria-hidden="true" />
                      <span>{preset.previewUrl ? 'Preview URL' : '+ Preview'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopyTag(preset)}
                      className="inline-flex h-7 items-center gap-1 rounded border border-[#3B4252] bg-[#111315]/90 px-2 text-[10.5px] font-medium text-[#E6E9ED] hover:border-[#E86A33]"
                    >
                      {copiedId === preset.id ? (
                        <>
                          <Check className="h-3 w-3 text-[#9CE3B8]" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" aria-hidden="true" />
                          <span>Tag</span>
                        </>
                      )}
                    </button>

                    {!preset.builtIn && (
                      <button
                        type="button"
                        aria-label={`Delete ${preset.name}`}
                        onClick={() => onDeleteEffect(preset.id)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#4D2C2C] bg-[#241517]/90 text-[#F4A6A3] hover:bg-[#331B1E]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Live video / image preview slot */}
                {preset.previewUrl && (
                  <div className="relative overflow-hidden border-b border-[#252A33] bg-[#0B0D11]">
                    {(preset.previewType ?? inferPreviewType(preset.previewUrl)) === 'image' ? (
                      <img
                        src={preset.previewUrl}
                        alt={`${preset.name} preview`}
                        loading="lazy"
                        className="h-44 w-full object-cover"
                      />
                    ) : (
                      <video
                        src={preset.previewUrl}
                        controls
                        muted
                        loop
                        playsInline
                        preload="metadata"
                        className="h-44 w-full bg-[#0B0D11] object-cover"
                      />
                    )}
                  </div>
                )}

                {editingPreviewId === preset.id && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const cleaned = editingPreviewUrl.trim();
                      onUpdateEffect(preset.id, {
                        previewUrl: cleaned || undefined,
                        previewType: cleaned ? inferPreviewType(cleaned) : undefined,
                      });
                      setEditingPreviewId(null);
                    }}
                    className="flex flex-wrap items-center gap-2 border-b border-[#252A33] bg-[#101318] px-3.5 py-2"
                  >
                    <input
                      type="url"
                      value={editingPreviewUrl}
                      onChange={(e) => setEditingPreviewUrl(e.target.value)}
                      placeholder="https://... (mp4, webm, png, jpg, gif, webp)"
                      className="h-7 min-w-[200px] flex-1 rounded border border-[#2F353F] bg-[#15181E] px-2 font-mono text-[10.5px] text-[#E6E9ED] focus:border-[#7CC4FA] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="h-7 rounded bg-[#7CC4FA] px-2.5 text-[10.5px] font-semibold text-[#111315] hover:bg-[#9BD3FC]"
                    >
                      Save Preview
                    </button>
                    {preset.previewUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateEffect(preset.id, { previewUrl: undefined, previewType: undefined });
                          setEditingPreviewId(null);
                        }}
                        className="h-7 rounded border border-[#4D2C2C] bg-[#241517] px-2 text-[10.5px] text-[#F4A6A3]"
                      >
                        Clear
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditingPreviewId(null)}
                      className="h-7 rounded border border-[#323842] px-2 text-[10.5px] text-[#9AA2AE]"
                    >
                      Cancel
                    </button>
                  </form>
                )}

                <div className="flex flex-1 flex-col gap-3 p-3.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10.5px] text-[#9AA2AE]">
                    <span>Duration: {preset.durationSec.toFixed(2)}s</span>
                    {preset.effectKind !== 'overlay' && (
                      <span>Cut @ +{preset.cutOffsetSec.toFixed(2)}s</span>
                    )}
                    {preset.sourceFile && <span>Source: {preset.sourceFile}</span>}
                  </div>

                  <p className="text-xs leading-relaxed text-[#CBD2DC]">
                    {preset.description}
                  </p>

                  {preset.effectChain && preset.effectChain.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {preset.effectChain.map((fx, i) => (
                        <span
                          key={`${preset.id}-fx-${i}`}
                          className="rounded border border-[#282E38] bg-[#101318] px-1.5 py-0.5 font-mono text-[9.5px] text-[#9AA2AE]"
                        >
                          {fx}
                        </span>
                      ))}
                    </div>
                  )}

                  {preset.params && (
                    <div className="rounded-md border border-[#252A33] bg-[#101318] p-2.5 space-y-1">
                      <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-[#E6E9ED]">
                        <Layers className="h-3 w-3 text-[#72B7D9]" aria-hidden="true" />
                        <span>V2 Adjustment Keyframes</span>
                      </div>
                      <div className="grid grid-cols-2 gap-1 text-[10px] text-[#9AA2AE]">
                        <div>Brightness: <span className="font-mono text-[#E6E9ED]">0→{preset.params.brightnessPeak}→0</span></div>
                        <div>Contrast: <span className="font-mono text-[#E6E9ED]">{preset.params.contrast}</span></div>
                        <div>Blur: <span className="font-mono text-[#E6E9ED]">0→{preset.params.blurPeak}→{preset.params.blurEnd}</span></div>
                        <div>Repeat Edge: <span className="font-mono text-[#E6E9ED]">{preset.params.repeatEdgePixels ? 'ON' : 'OFF'}</span></div>
                      </div>
                    </div>
                  )}

                  {preset.assets.length > 0 && (
                    <div className="space-y-1">
                      {preset.assets.map((asset) => (
                        <div
                          key={asset.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#252A33] bg-[#101318] px-2.5 py-1.5 text-[10.5px]"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-[#E6E9ED]">{asset.label}</span>
                            <span className="ml-2 font-mono text-[9.5px] text-[#8B939E]">
                              {asset.blendMode.toUpperCase()} · {asset.opacityStart}%
                              {asset.opacityEnd !== asset.opacityStart ? `→${asset.opacityEnd}%` : ''}
                            </span>
                          </div>
                          <a
                            href={asset.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-[#323842] bg-[#181C22] px-2 text-[10px] font-medium text-[#7CC4FA] hover:border-[#7CC4FA]"
                          >
                            <span>Drive file</span>
                            <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                          </a>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Hidden AI-only description zone (collapsed by default) */}
                  <div className="mt-auto border-t border-[#222730] pt-2">
                    <button
                      type="button"
                      onClick={() =>
                        setRevealedAiIds((prev) => ({
                          ...prev,
                          [preset.id]: !prev[preset.id],
                        }))
                      }
                      className="inline-flex items-center gap-1.5 text-[10px] text-[#7D8796] hover:text-[#CBD2DC]"
                    >
                      {isAiShown ? (
                        <EyeOff className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <Eye className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>
                        {isAiShown
                          ? 'Hide Gemini description'
                          : preset.aiDescription
                            ? 'AI description stored (hidden · click to inspect)'
                            : 'No AI description yet (hidden zone for Gemini)'}
                      </span>
                    </button>
                    {isAiShown && (
                      <div className="mt-1.5 rounded border border-[#2C2538] bg-[#121018] p-2 font-mono text-[10px] leading-relaxed text-[#D8C5EC] whitespace-pre-wrap">
                        {preset.aiDescription ||
                          'Click "Generate desc" above so Gemini writes a machine-optimized spec for this item.'}
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
