import { useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Layers,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { SavedTransitionPreset } from '../types/transitions';
import {
  extractGoogleDriveFileId,
  normalizeTransitionTag,
} from '../utils/transitionsBank';

interface TransitionsViewProps {
  transitions: SavedTransitionPreset[];
  onAddTransition: (preset: SavedTransitionPreset) => void;
  onDeleteTransition: (id: string) => void;
}

export function TransitionsView({
  transitions,
  onAddTransition,
  onDeleteTransition,
}: TransitionsViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [tag, setTag] = useState('#');
  const [durationSec, setDurationSec] = useState(1.2);
  const [description, setDescription] = useState('');
  const [asset1Url, setAsset1Url] = useState('');
  const [asset2Url, setAsset2Url] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const handleCopyTag = async (preset: SavedTransitionPreset) => {
    try {
      await navigator.clipboard.writeText(preset.tag);
    } catch {
      // Clipboard fallback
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

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanTag = normalizeTransitionTag(tag);
    if (!cleanName) {
      setFormError('Enter a transition name.');
      return;
    }
    if (!cleanTag) {
      setFormError('Enter a tag like #Flash or #Zoom.');
      return;
    }
    setFormError(null);

    const assets: SavedTransitionPreset['assets'] = [];
    if (asset1Url.trim()) {
      assets.push({
        id: 'asset-1',
        label: 'Overlay 1',
        url: asset1Url.trim(),
        driveFileId: extractGoogleDriveFileId(asset1Url.trim()),
        blendMode: 'screen',
        opacityStart: 100,
        opacityEnd: 100,
        role: 'overlay',
      });
    }
    if (asset2Url.trim()) {
      assets.push({
        id: 'asset-2',
        label: 'Overlay 2',
        url: asset2Url.trim(),
        driveFileId: extractGoogleDriveFileId(asset2Url.trim()),
        blendMode: 'screen',
        opacityStart: 0,
        opacityEnd: 100,
        fadeInFrames: 15,
        role: 'overlay',
      });
    }

    const dur = Math.max(0.1, Number(durationSec) || 1.2);
    onAddTransition({
      id: `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      tag: cleanTag,
      kind: 'custom',
      description: description.trim() || `Custom transition preset tagged ${cleanTag}.`,
      durationSec: dur,
      cutOffsetSec: Number((dur / 2).toFixed(2)),
      assets,
      builtIn: false,
      createdAt: new Date().toISOString(),
    });

    setName('');
    setTag('#');
    setDurationSec(1.2);
    setDescription('');
    setAsset1Url('');
    setAsset2Url('');
    setShowAddForm(false);
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#262A30] pb-6">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[#E86A33]" aria-hidden="true" />
            <h1 className="text-xl font-semibold tracking-tight text-[#E6E9ED]">
              Transitions Bank
            </h1>
            <span className="rounded bg-[#1F242C] px-2 py-0.5 font-mono text-[11px] text-[#9AA2AE]">
              {transitions.length} saved
            </span>
          </div>
          <p className="max-w-2xl text-sm text-[#8B939E]">
            Saved transitions stored universally in <span className="font-mono text-[#CBD2DC]">styles/transitions.json</span>.
            Use each transition&apos;s tag (for example <span className="font-mono text-[#F6B86B]">#Bokeh</span>) with{' '}
            <strong className="text-[#CBD2DC]">Add Transition</strong> on the sequence timeline to place markers at exact cuts.
          </p>
        </div>

        <button
          type="button"
          data-testid="transitions-new-btn"
          onClick={() => setShowAddForm((v) => !v)}
          className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#E86A33] px-3.5 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{showAddForm ? 'Close form' : 'Save New Transition'}</span>
        </button>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleCreate}
          className="mt-6 rounded-lg border border-[#2E343D] bg-[#16191F] p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-[#E6E9ED]">Add transition to bank</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs text-[#9AA2AE]">
              <span>Name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Warm Flash Reveal"
                className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-3 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs text-[#9AA2AE]">
              <span>Tag</span>
              <input
                type="text"
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                placeholder="#Flash"
                className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-3 font-mono text-xs text-[#F6B86B] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs text-[#9AA2AE]">
              <span>Duration (s)</span>
              <input
                type="number"
                min={0.1}
                max={10}
                step={0.1}
                value={durationSec}
                onChange={(e) => setDurationSec(Number(e.target.value) || 1.2)}
                className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-3 font-mono text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
          </div>
          <label className="block space-y-1 text-xs text-[#9AA2AE]">
            <span>Notes / effect recipe</span>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe blend mode, blur/brightness ramp, or cut behavior..."
              className="w-full rounded-md border border-[#2F353F] bg-[#111315] p-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs text-[#9AA2AE]">
              <span>Asset 1 URL (optional Google Drive link)</span>
              <input
                type="url"
                value={asset1Url}
                onChange={(e) => setAsset1Url(e.target.value)}
                placeholder="https://drive.google.com/file/d/..."
                className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-3 font-mono text-[11px] text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs text-[#9AA2AE]">
              <span>Asset 2 URL (optional Google Drive link)</span>
              <input
                type="url"
                value={asset2Url}
                onChange={(e) => setAsset2Url(e.target.value)}
                placeholder="https://drive.google.com/file/d/..."
                className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-3 font-mono text-[11px] text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
          </div>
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
              Save to bank
            </button>
          </div>
        </form>
      )}

      {/* Gallery Grid */}
      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-2">
        {transitions.map((preset) => (
          <article
            key={preset.id}
            data-testid={`transition-card-${preset.id}`}
            className="flex flex-col overflow-hidden rounded-lg border border-[#2A2F38] bg-[#15181E]"
          >
            {/* Visual swatch banner */}
            <div className="relative flex h-32 items-end justify-between overflow-hidden border-b border-[#262A30] bg-gradient-to-br from-[#2B1D14] via-[#1C1622] to-[#0E1116] p-4">
              {preset.kind === 'bokeh-overlay' && (
                <>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-6 left-10 h-28 w-28 rounded-full bg-[#F6B86B]/25 blur-2xl"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute right-14 top-2 h-24 w-24 rounded-full bg-[#FFE3B3]/20 blur-xl"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 left-1/2 h-20 w-40 -translate-x-1/2 rounded-full bg-[#E86A33]/25 blur-2xl"
                  />
                </>
              )}
              <div className="relative z-10 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="rounded border border-[#E86A33]/60 bg-[#2A1B14]/90 px-2 py-0.5 font-mono text-xs font-semibold text-[#F6B86B]">
                    {preset.tag}
                  </span>
                  {preset.builtIn && (
                    <span className="rounded bg-[#1E242D]/90 px-1.5 py-0.5 text-[10px] font-medium text-[#9AA2AE]">
                      Built-in
                    </span>
                  )}
                </div>
                <h2 className="text-base font-semibold text-[#E6E9ED]">
                  {preset.name}
                </h2>
              </div>

              <div className="relative z-10 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyTag(preset)}
                  className="inline-flex h-7 items-center gap-1 rounded border border-[#3B4252] bg-[#111315]/90 px-2.5 text-[11px] font-medium text-[#E6E9ED] hover:border-[#E86A33]"
                >
                  {copiedId === preset.id ? (
                    <>
                      <Check className="h-3 w-3 text-[#9CE3B8]" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      <span>Copy tag</span>
                    </>
                  )}
                </button>
                {!preset.builtIn && (
                  <button
                    type="button"
                    aria-label={`Delete ${preset.name}`}
                    onClick={() => onDeleteTransition(preset.id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#4D2C2C] bg-[#241517]/90 text-[#F4A6A3] hover:bg-[#331B1E]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-1 flex-col gap-4 p-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-[#9AA2AE]">
                <span>Duration: {preset.durationSec.toFixed(2)}s</span>
                <span>Cut @ +{preset.cutOffsetSec.toFixed(2)}s</span>
                {preset.sourceFile && <span>Source: {preset.sourceFile}</span>}
                {preset.params?.fps && <span>{preset.params.fps} fps</span>}
              </div>

              <p className="text-xs leading-relaxed text-[#CBD2DC]">
                {preset.description}
              </p>

              {preset.params && (
                <div className="rounded-md border border-[#252A33] bg-[#101318] p-3 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#E6E9ED]">
                    <Layers className="h-3.5 w-3.5 text-[#72B7D9]" aria-hidden="true" />
                    <span>V2 Adjustment Layer Keyframes</span>
                  </div>
                  <div className="grid grid-cols-1 gap-1 text-[11px] text-[#9AA2AE] sm:grid-cols-2">
                    <div>
                      Brightness: <span className="font-mono text-[#E6E9ED]">0 → {preset.params.brightnessPeak} → 0</span> (±{preset.params.brightnessHalfFrames}f)
                    </div>
                    <div>
                      Contrast: <span className="font-mono text-[#E6E9ED]">{preset.params.contrast}</span> (fixed)
                    </div>
                    <div>
                      Gaussian Blur: <span className="font-mono text-[#E6E9ED]">0 → {preset.params.blurPeak} → {preset.params.blurEnd}</span> (±{preset.params.blurHalfFrames}f)
                    </div>
                    <div>
                      Repeat Edge Pixels: <span className="font-mono text-[#E6E9ED]">{preset.params.repeatEdgePixels ? 'ON' : 'OFF'}</span>
                    </div>
                  </div>
                </div>
              )}

              {preset.assets.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold text-[#E6E9ED]">
                    Linked Footage Assets ({preset.assets.length})
                  </div>
                  <div className="space-y-1.5">
                    {preset.assets.map((asset) => (
                      <div
                        key={asset.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#252A33] bg-[#101318] px-3 py-2 text-[11px]"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-medium text-[#E6E9ED]">{asset.label}</div>
                          <div className="font-mono text-[10px] text-[#8B939E]">
                            Blend: {asset.blendMode.toUpperCase()}
                            {asset.blendModeCode !== undefined ? ` (${asset.blendModeCode})` : ''}
                            {' · '}Opacity: {asset.opacityStart}%
                            {asset.opacityEnd !== asset.opacityStart
                              ? ` → ${asset.opacityEnd}% (${asset.fadeInFrames ?? 15}f fade-in)`
                              : ' (constant)'}
                          </div>
                        </div>
                        <a
                          href={asset.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-[#323842] bg-[#181C22] px-2 text-[10.5px] font-medium text-[#7CC4FA] hover:border-[#7CC4FA]"
                        >
                          <span>Drive file</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
