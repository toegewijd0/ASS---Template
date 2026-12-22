import {
  AlignPreset,
  EqualizerConfig,
  EqualizerStyle,
  FPS_PRESETS,
  RESOLUTION_PRESETS,
} from '../types/equalizer';
import { hexToAssColor } from '../utils/assGenerator';

interface InspectorPanelProps {
  config: EqualizerConfig;
  onChange: (patch: Partial<EqualizerConfig>) => void;
}

const STYLE_OPTIONS: Array<{ id: EqualizerStyle; label: string }> = [
  { id: 'horizon', label: 'Horizon' },
  { id: 'mirror', label: 'Mirror' },
  { id: 'bars', label: 'Bars' },
  { id: 'peaks', label: 'Peaks' },
  { id: 'waveform', label: 'Wave' },
  { id: 'radial', label: 'Radial' },
  { id: 'diamonds', label: 'Diamonds' },
  { id: 'arc', label: 'Arc' },
];

export function InspectorPanel({ config, onChange }: InspectorPanelProps) {
  const applyResolutionPreset = (value: string) => {
    const preset = RESOLUTION_PRESETS.find((p) => `${p.width}x${p.height}` === value);
    if (!preset) return;
    const isPortrait = preset.height > preset.width;
    onChange({
      playResX: preset.width,
      playResY: preset.height,
      posX: Math.round(preset.width / 2),
      posY: isPortrait
        ? Math.round(preset.height * 0.62)
        : Math.round(preset.height * (config.style === 'radial' ? 0.45 : 0.75)),
    });
  };

  const applyAlign = (preset: AlignPreset) => {
    const yRatio = preset === 'top' ? 0.2 : preset === 'center' ? 0.5 : 0.75;
    onChange({
      posX: Math.round(config.playResX / 2),
      posY: Math.round(config.playResY * yRatio),
    });
  };

  const resValue = `${config.playResX}x${config.playResY}`;
  const isCustomRes = !RESOLUTION_PRESETS.some((p) => `${p.width}x${p.height}` === resValue);

  return (
    <aside
      aria-label="Equalizer settings"
      className="rounded-lg border border-[#262A30] bg-[#181B1F]"
    >
      {/* Section 1: Style & Geometry */}
      <div className="border-b border-[#262A30] p-4">
        <h2 className="text-xs font-semibold text-[#E6E9ED]">Visualizer style</h2>
        <div
          role="radiogroup"
          aria-label="Visualizer style"
          className="mt-3 grid grid-cols-4 gap-1.5"
        >
          {STYLE_OPTIONS.map((opt) => {
            const active = config.style === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  const patch: Partial<EqualizerConfig> = { style: opt.id };
                  if (opt.id === 'radial' && config.posY > config.playResY * 0.6) {
                    patch.posY = Math.round(config.playResY * 0.45);
                  } else if (opt.id === 'arc') {
                    patch.posY = Math.round(config.playResY * 0.65);
                  } else if (opt.id !== 'radial' && config.style === 'radial') {
                    patch.posY = Math.round(config.playResY * 0.75);
                  }
                  onChange(patch);
                }}
                className={`h-8 rounded-md border px-1.5 text-[11px] font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E86A33] ${
                  active
                    ? 'border-[#E86A33] bg-[#E86A33]/15 text-[#F6B86B]'
                    : 'border-[#2E343D] bg-[#121417] text-[#9AA2AE] hover:border-[#414956] hover:text-[#E6E9ED]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {(config.style === 'horizon' ||
          config.style === 'mirror' ||
          config.style === 'bars' ||
          config.style === 'peaks' ||
          config.style === 'diamonds') && (
          <label className="mt-3 flex cursor-pointer items-center justify-between text-xs text-[#9AA2AE]">
            <span>Tapered glowing horizon line</span>
            <input
              type="checkbox"
              checked={config.showHorizonLine}
              onChange={(e) => onChange({ showHorizonLine: e.target.checked })}
              className="h-4 w-4 accent-[#E86A33]"
            />
          </label>
        )}

        <div className="mt-4 space-y-3">
          <SliderRow
            id="eq-bands"
            label="Bands"
            value={config.bandCount}
            min={8}
            max={64}
            step={2}
            display={`${config.bandCount}`}
            onChange={(v) => onChange({ bandCount: v })}
          />
          <SliderRow
            id="eq-bar-width"
            label={config.style === 'radial' || config.style === 'arc' ? 'Ray width' : 'Bar width'}
            value={config.barWidth}
            min={4}
            max={48}
            step={1}
            display={`${config.barWidth} px`}
            onChange={(v) => onChange({ barWidth: v })}
          />
          {config.style !== 'radial' && config.style !== 'arc' && (
            <SliderRow
              id="eq-bar-gap"
              label="Gap"
              value={config.barGap}
              min={0}
              max={24}
              step={1}
              display={`${config.barGap} px`}
              onChange={(v) => onChange({ barGap: v })}
            />
          )}
          <SliderRow
            id="eq-max-height"
            label="Max height"
            value={config.maxHeight}
            min={40}
            max={540}
            step={10}
            display={`${config.maxHeight} px`}
            onChange={(v) => onChange({ maxHeight: v })}
          />
          {config.style === 'radial' || config.style === 'arc' ? (
            <SliderRow
              id="eq-inner-radius"
              label={config.style === 'arc' ? 'Arc radius' : 'Inner radius'}
              value={config.radialInnerRadius}
              min={config.style === 'arc' ? 140 : 50}
              max={config.style === 'arc' ? 600 : 340}
              step={10}
              display={`${config.radialInnerRadius} px`}
              onChange={(v) => onChange({ radialInnerRadius: v })}
            />
          ) : (
            config.style !== 'waveform' &&
            config.style !== 'diamonds' && (
              <SliderRow
                id="eq-corner-radius"
                label="Corner round"
                value={config.cornerRadius}
                min={0}
                max={12}
                step={1}
                display={`${config.cornerRadius} px`}
                onChange={(v) => onChange({ cornerRadius: v })}
              />
            )
          )}
        </div>
      </div>

      {/* Section 2: Video & Position */}
      <div className="border-b border-[#262A30] p-4">
        <h2 className="text-xs font-semibold text-[#E6E9ED]">Video frame &amp; position</h2>
        <div className="mt-3 space-y-3">
          <div>
            <label htmlFor="eq-resolution" className="mb-1 block text-xs text-[#9AA2AE]">
              PlayRes (video resolution)
            </label>
            <select
              id="eq-resolution"
              value={isCustomRes ? 'custom' : resValue}
              onChange={(e) => applyResolutionPreset(e.target.value)}
              className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
            >
              {RESOLUTION_PRESETS.map((p) => (
                <option key={p.label} value={`${p.width}x${p.height}`}>
                  {p.label}
                </option>
              ))}
              {isCustomRes && (
                <option value="custom">
                  Custom ({config.playResX} × {config.playResY})
                </option>
              )}
            </select>
          </div>

          <div>
            <label htmlFor="eq-fps" className="mb-1 block text-xs text-[#9AA2AE]">
              Frame rate (line precision)
            </label>
            <select
              id="eq-fps"
              value={config.fps}
              onChange={(e) => onChange({ fps: Number(e.target.value) })}
              className="h-9 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
            >
              {FPS_PRESETS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Pos X</span>
              <input
                type="number"
                value={config.posX}
                onChange={(e) => onChange({ posX: Math.round(Number(e.target.value) || 0) })}
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2 font-mono text-xs text-[#E6E9ED] tabular-nums focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <label className="text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Pos Y</span>
              <input
                type="number"
                value={config.posY}
                onChange={(e) => onChange({ posY: Math.round(Number(e.target.value) || 0) })}
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2 font-mono text-xs text-[#E6E9ED] tabular-nums focus:border-[#E86A33] focus:outline-none"
              />
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            {(['top', 'center', 'bottom'] as const).map((pos) => (
              <button
                key={pos}
                type="button"
                onClick={() => applyAlign(pos)}
                className="h-7 flex-1 rounded border border-[#2E343D] bg-[#121417] text-[11px] font-medium capitalize text-[#AEB6C2] transition-colors hover:border-[#414956] hover:text-[#E6E9ED]"
              >
                {pos}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <label className="flex cursor-pointer items-center justify-between text-xs text-[#9AA2AE]">
              <span>Show sample subtitle above EQ</span>
              <input
                type="checkbox"
                checked={config.showSampleSubtitle}
                onChange={(e) => onChange({ showSampleSubtitle: e.target.checked })}
                className="h-4 w-4 accent-[#E86A33]"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between text-xs text-[#9AA2AE]">
              <span>Show safe-area guides</span>
              <input
                type="checkbox"
                checked={config.showSafeGuides}
                onChange={(e) => onChange({ showSafeGuides: e.target.checked })}
                className="h-4 w-4 accent-[#E86A33]"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Section 3: Color & Appearance */}
      <div className="border-b border-[#262A30] p-4">
        <h2 className="text-xs font-semibold text-[#E6E9ED]">Color &amp; appearance</h2>
        <div className="mt-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="eq-primary-color" className="text-xs text-[#9AA2AE]">
              Primary color
            </label>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] text-[#8B939E] tabular-nums">
                {hexToAssColor(config.primaryColor)}
              </span>
              <input
                id="eq-primary-color"
                type="color"
                value={config.primaryColor}
                onChange={(e) => onChange({ primaryColor: e.target.value })}
                className="h-7 w-9 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#9AA2AE]">
              <input
                type="checkbox"
                checked={config.useSecondaryColor}
                onChange={(e) => onChange({ useSecondaryColor: e.target.checked })}
                className="h-3.5 w-3.5 accent-[#E86A33]"
              />
              <span>Peak / accent layer</span>
            </label>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] text-[#8B939E] tabular-nums">
                {hexToAssColor(config.secondaryColor)}
              </span>
              <input
                aria-label="Peak accent color"
                type="color"
                value={config.secondaryColor}
                disabled={!config.useSecondaryColor}
                onChange={(e) => onChange({ secondaryColor: e.target.value })}
                className="h-7 w-9 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5 disabled:opacity-35"
              />
            </div>
          </div>

          <SliderRow
            id="eq-opacity"
            label="Opacity"
            value={config.opacity}
            min={20}
            max={100}
            step={5}
            display={`${config.opacity}%`}
            onChange={(v) => onChange({ opacity: v })}
          />
          <SliderRow
            id="eq-blur"
            label="Soft blur (\blur)"
            value={config.blur}
            min={0}
            max={6}
            step={0.2}
            display={config.blur.toFixed(1)}
            onChange={(v) => onChange({ blur: v })}
          />
          <SliderRow
            id="eq-border"
            label="Outline (\bord)"
            value={config.borderWidth}
            min={0}
            max={4}
            step={0.5}
            display={config.borderWidth.toFixed(1)}
            onChange={(v) => onChange({ borderWidth: v })}
          />
        </div>
      </div>

      {/* Section 4: Audio Response */}
      <div className="border-b border-[#262A30] p-4">
        <h2 className="text-xs font-semibold text-[#E6E9ED]">Audio response</h2>
        <div className="mt-3 space-y-3">
          <SliderRow
            id="eq-sensitivity"
            label="Gain / sensitivity"
            value={config.sensitivity}
            min={0.5}
            max={2.4}
            step={0.05}
            display={`${config.sensitivity.toFixed(2)}×`}
            onChange={(v) => onChange({ sensitivity: v })}
          />
          <SliderRow
            id="eq-release"
            label="Fall speed"
            value={config.release}
            min={0.08}
            max={0.9}
            step={0.02}
            display={`${Math.round(config.release * 100)}%`}
            onChange={(v) => onChange({ release: v })}
          />
          <SliderRow
            id="eq-gate"
            label="Noise gate"
            value={config.noiseGate}
            min={0}
            max={0.28}
            step={0.01}
            display={`${Math.round(config.noiseGate * 100)}%`}
            onChange={(v) => onChange({ noiseGate: v })}
          />
          <div className="grid grid-cols-2 gap-2.5">
            <label className="text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Min Hz</span>
              <input
                type="number"
                min={20}
                max={4000}
                step={5}
                value={config.minFreq}
                onChange={(e) => onChange({ minFreq: Math.max(20, Number(e.target.value) || 45) })}
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2 font-mono text-xs text-[#E6E9ED] tabular-nums focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <label className="text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Max Hz</span>
              <input
                type="number"
                min={1000}
                max={20000}
                step={250}
                value={config.maxFreq}
                onChange={(e) =>
                  onChange({ maxFreq: Math.max(config.minFreq + 200, Number(e.target.value) || 14000) })
                }
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2 font-mono text-xs text-[#E6E9ED] tabular-nums focus:border-[#E86A33] focus:outline-none"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Section 5: Export & Aegisub Layer */}
      <div className="p-4">
        <h2 className="text-xs font-semibold text-[#E6E9ED]">Aegisub export options</h2>
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <label className="text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Style name</span>
              <input
                type="text"
                value={config.styleName}
                onChange={(e) => onChange({ styleName: e.target.value })}
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2 font-mono text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <label className="text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Layer</span>
              <input
                type="number"
                min={0}
                max={99}
                value={config.layer}
                onChange={(e) => onChange({ layer: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2 font-mono text-xs text-[#E6E9ED] tabular-nums focus:border-[#E86A33] focus:outline-none"
              />
            </label>
          </div>

          <label className="block text-xs text-[#9AA2AE]">
            <span className="mb-1 block">Shift output timestamps (seconds)</span>
            <input
              type="number"
              min={0}
              step={0.5}
              value={config.timeOffset}
              onChange={(e) => onChange({ timeOffset: Math.max(0, Number(e.target.value) || 0) })}
              className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2 font-mono text-xs text-[#E6E9ED] tabular-nums focus:border-[#E86A33] focus:outline-none"
            />
          </label>

          <div>
            <span className="mb-1.5 block text-xs text-[#9AA2AE]">Line structure</span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onChange({ exportMode: 'compact' })}
                className={`h-8 rounded-md border px-2 text-xs font-medium transition-colors ${
                  config.exportMode === 'compact'
                    ? 'border-[#E86A33] bg-[#E86A33]/15 text-[#F6B86B]'
                    : 'border-[#2E343D] bg-[#121417] text-[#9AA2AE] hover:text-[#E6E9ED]'
                }`}
              >
                Compact (1/frame)
              </button>
              <button
                type="button"
                onClick={() => onChange({ exportMode: 'per-bar' })}
                className={`h-8 rounded-md border px-2 text-xs font-medium transition-colors ${
                  config.exportMode === 'per-bar'
                    ? 'border-[#E86A33] bg-[#E86A33]/15 text-[#F6B86B]'
                    : 'border-[#2E343D] bg-[#121417] text-[#9AA2AE] hover:text-[#E6E9ED]'
                }`}
              >
                Per-bar lines
              </button>
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between text-xs text-[#9AA2AE]">
            <span>Merge identical silent frames</span>
            <input
              type="checkbox"
              checked={config.mergeIdentical}
              disabled={config.exportMode === 'per-bar'}
              onChange={(e) => onChange({ mergeIdentical: e.target.checked })}
              className="h-4 w-4 accent-[#E86A33] disabled:opacity-40"
            />
          </label>
        </div>
      </div>
    </aside>
  );
}

interface SliderRowProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}

function SliderRow({ id, label, value, min, max, step, display, onChange }: SliderRowProps) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <label htmlFor={id} className="text-[#9AA2AE]">
          {label}
        </label>
        <span className="font-mono text-[11px] text-[#E6E9ED] tabular-nums">{display}</span>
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
