import type { MediaFitMode, ShortsTemplateConfig } from '../types/template';
import type { ParsedFaceTrack } from '../utils/faceFraming';

interface ShortsTemplateInspectorProps {
  template: ShortsTemplateConfig;
  faceTrack: ParsedFaceTrack | null;
  onChange: (patch: Partial<ShortsTemplateConfig>) => void;
  onReset: () => void;
  onUploadFaceJson: () => void;
}

export function ShortsTemplateInspector({
  template,
  faceTrack,
  onChange,
  onReset,
  onUploadFaceJson,
}: ShortsTemplateInspectorProps) {
  return (
    <aside
      aria-label="Shorts template settings"
      className="rounded-lg border border-[#262A30] bg-[#181B1F]"
    >
      {/* Section 1: Frosted Glass Card */}
      <div className="border-b border-[#262A30] p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-[#E6E9ED]">Frosted glass card</h2>
          <button
            type="button"
            onClick={onReset}
            className="text-[11px] font-medium text-[#8B939E] transition-colors hover:text-[#E86A33]"
          >
            Reset defaults
          </button>
        </div>

        <div className="mt-3 space-y-3">
          <SliderRow
            id="tpl-card-y"
            label="Card Y position"
            value={template.cardY}
            min={360}
            max={1420}
            step={4}
            display={`${template.cardY} px`}
            onChange={(v) => onChange({ cardY: v })}
          />
          <SliderRow
            id="tpl-card-w"
            label="Card width"
            value={template.cardWidth}
            min={640}
            max={1050}
            step={4}
            display={`${template.cardWidth} px`}
            onChange={(v) => onChange({ cardWidth: v })}
          />
          <SliderRow
            id="tpl-card-h"
            label="Card height"
            value={template.cardHeight}
            min={340}
            max={780}
            step={4}
            display={`${template.cardHeight} px`}
            onChange={(v) => onChange({ cardHeight: v })}
          />
          <SliderRow
            id="tpl-card-radius"
            label="Corner radius"
            value={template.cardRadius}
            min={0}
            max={88}
            step={2}
            display={`${template.cardRadius} px`}
            onChange={(v) => onChange({ cardRadius: v })}
          />
          <SliderRow
            id="tpl-card-opacity"
            label="Glass opacity"
            value={template.cardOpacity}
            min={0.05}
            max={0.92}
            step={0.02}
            display={`${Math.round(template.cardOpacity * 100)}%`}
            onChange={(v) => onChange({ cardOpacity: v })}
          />
          <SliderRow
            id="tpl-card-blur"
            label="Backdrop blur"
            value={template.cardBlur}
            min={0}
            max={45}
            step={1}
            display={`${template.cardBlur} px`}
            onChange={(v) => onChange({ cardBlur: v })}
          />
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="tpl-card-tint" className="text-xs text-[#9AA2AE]">
              Glass tint
            </label>
            <input
              id="tpl-card-tint"
              type="color"
              value={template.cardTint}
              onChange={(e) => onChange({ cardTint: e.target.value })}
              className="h-7 w-9 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5"
            />
          </div>
          <SliderRow
            id="tpl-card-border"
            label="Rim border opacity"
            value={template.cardBorderOpacity}
            min={0}
            max={0.6}
            step={0.02}
            display={`${Math.round(template.cardBorderOpacity * 100)}%`}
            onChange={(v) => onChange({ cardBorderOpacity: v })}
          />
        </div>
      </div>

      {/* Section 2: Main Video Frame */}
      <div className="border-b border-[#262A30] p-4">
        <h2 className="text-xs font-semibold text-[#E6E9ED]">Main video rectangle</h2>
        <div className="mt-3 space-y-3">
          <SliderRow
            id="tpl-vid-pad"
            label="Inner padding"
            value={template.videoPadding}
            min={16}
            max={72}
            step={2}
            display={`${template.videoPadding} px`}
            onChange={(v) => onChange({ videoPadding: v })}
          />
          <SliderRow
            id="tpl-vid-ratio"
            label="Width share"
            value={template.videoWidthRatio}
            min={0.34}
            max={0.58}
            step={0.01}
            display={`${Math.round(template.videoWidthRatio * 100)}%`}
            onChange={(v) => onChange({ videoWidthRatio: v })}
          />
          <SliderRow
            id="tpl-vid-radius"
            label="Frame corner radius"
            value={template.videoRadius}
            min={0}
            max={36}
            step={2}
            display={`${template.videoRadius} px`}
            onChange={(v) => onChange({ videoRadius: v })}
          />
          <div className="flex items-center justify-between gap-2 text-xs text-[#9AA2AE]">
            <span>Video fit</span>
            <FitToggle
              value={template.videoFit}
              onChange={(videoFit) => onChange({ videoFit })}
            />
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

            <SliderRow
              id="tpl-vid-zoom"
              label="Video zoom"
              value={template.videoZoom}
              min={1}
              max={2.5}
              step={0.05}
              display={`${template.videoZoom.toFixed(2)}×`}
              onChange={(v) => onChange({ videoZoom: v })}
            />

            {template.videoFrameMode === 'manual' ? (
              <>
                <SliderRow
                  id="tpl-vid-ox"
                  label="Manual pan X"
                  value={template.videoOffsetX}
                  min={-100}
                  max={100}
                  step={2}
                  display={`${template.videoOffsetX}%`}
                  onChange={(v) => onChange({ videoOffsetX: v })}
                />
                <SliderRow
                  id="tpl-vid-oy"
                  label="Manual pan Y"
                  value={template.videoOffsetY}
                  min={-100}
                  max={100}
                  step={2}
                  display={`${template.videoOffsetY}%`}
                  onChange={(v) => onChange({ videoOffsetY: v })}
                />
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
                  <button
                    type="button"
                    onClick={onUploadFaceJson}
                    className="shrink-0 rounded border border-[#323842] bg-[#1A1E24] px-2 py-1 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#242A32]"
                  >
                    {faceTrack ? 'Replace' : 'Upload JSON'}
                  </button>
                </div>
                <SliderRow
                  id="tpl-headroom"
                  label="Face vertical headroom"
                  value={template.faceHeadroomBias}
                  min={0.2}
                  max={0.55}
                  step={0.02}
                  display={`${Math.round(template.faceHeadroomBias * 100)}%`}
                  onChange={(v) => onChange({ faceHeadroomBias: v })}
                />
                <label className="flex cursor-pointer items-center justify-between text-[11px] text-[#9AA2AE]">
                  <span>Show face target marker</span>
                  <input
                    type="checkbox"
                    checked={template.showFaceGuide}
                    onChange={(e) => onChange({ showFaceGuide: e.target.checked })}
                    className="h-3.5 w-3.5 accent-[#E86A33]"
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Section 3: Now-Playing Player Controls */}
      <div className="border-b border-[#262A30] p-4">
        <label className="flex cursor-pointer items-center justify-between text-xs font-semibold text-[#E6E9ED]">
          <span>Now-playing player UI</span>
          <input
            type="checkbox"
            checked={template.showPlayerControls}
            onChange={(e) => onChange({ showPlayerControls: e.target.checked })}
            className="h-4 w-4 accent-[#E86A33]"
          />
        </label>

        {template.showPlayerControls && (
          <div className="mt-3 space-y-3">
            <label className="block text-xs text-[#9AA2AE]">
              <span className="mb-1 block">Device label</span>
              <input
                type="text"
                value={template.deviceLabel}
                onChange={(e) => onChange({ deviceLabel: e.target.value })}
                placeholder="AirPods"
                className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
              />
            </label>
            <div className="grid grid-cols-2 gap-2 text-xs text-[#9AA2AE]">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={template.showAirplayIcon}
                  onChange={(e) => onChange({ showAirplayIcon: e.target.checked })}
                  className="h-3.5 w-3.5 accent-[#E86A33]"
                />
                <span>AirPlay icon</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={template.showProgressBar}
                  onChange={(e) => onChange({ showProgressBar: e.target.checked })}
                  className="h-3.5 w-3.5 accent-[#E86A33]"
                />
                <span>Progress bar</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={template.showTransportButtons}
                  onChange={(e) => onChange({ showTransportButtons: e.target.checked })}
                  className="h-3.5 w-3.5 accent-[#E86A33]"
                />
                <span>Transport icons</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={template.showVolumeSlider}
                  onChange={(e) => onChange({ showVolumeSlider: e.target.checked })}
                  className="h-3.5 w-3.5 accent-[#E86A33]"
                />
                <span>Volume slider</span>
              </label>
            </div>
            <SliderRow
              id="tpl-vol-level"
              label="Volume knob position"
              value={template.volumeLevel}
              min={0}
              max={1}
              step={0.02}
              display={`${Math.round(template.volumeLevel * 100)}%`}
              onChange={(v) => onChange({ volumeLevel: v })}
            />
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="tpl-ctrl-color" className="text-xs text-[#9AA2AE]">
                Controls color
              </label>
              <input
                id="tpl-ctrl-color"
                type="color"
                value={template.controlColor}
                onChange={(e) => onChange({ controlColor: e.target.value })}
                className="h-7 w-9 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5"
              />
            </div>
            <SliderRow
              id="tpl-ctrl-opacity"
              label="Controls opacity"
              value={template.controlOpacity}
              min={0.2}
              max={1}
              step={0.04}
              display={`${Math.round(template.controlOpacity * 100)}%`}
              onChange={(v) => onChange({ controlOpacity: v })}
            />
          </div>
        )}
      </div>

      {/* Section 4: Equalizer & Subtitle Slot */}
      <div className="border-b border-[#262A30] p-4">
        <h2 className="text-xs font-semibold text-[#E6E9ED]">Equalizer &amp; subtitle zone</h2>
        <div className="mt-3 space-y-3">
          <label className="flex cursor-pointer items-center justify-between text-xs text-[#9AA2AE]">
            <span>Show live equalizer</span>
            <input
              type="checkbox"
              checked={template.showEqualizer}
              onChange={(e) => onChange({ showEqualizer: e.target.checked })}
              className="h-4 w-4 accent-[#E86A33]"
            />
          </label>
          <SliderRow
            id="tpl-eq-y"
            label="Equalizer Y"
            value={template.eqY}
            min={980}
            max={1720}
            step={4}
            display={`${template.eqY} px`}
            onChange={(v) => onChange({ eqY: v })}
          />
          <SliderRow
            id="tpl-eq-scale"
            label="Equalizer scale"
            value={template.eqScale}
            min={0.35}
            max={1.35}
            step={0.03}
            display={`${Math.round(template.eqScale * 100)}%`}
            onChange={(v) => onChange({ eqScale: v })}
          />
          <label className="flex cursor-pointer items-center justify-between text-xs text-[#9AA2AE]">
            <span>Show subtitle slot guide</span>
            <input
              type="checkbox"
              checked={template.showSubtitleGuide}
              onChange={(e) => onChange({ showSubtitleGuide: e.target.checked })}
              className="h-4 w-4 accent-[#E86A33]"
            />
          </label>
        </div>
      </div>

      {/* Section 5: Handle / Watermark & Background */}
      <div className="p-4">
        <h2 className="text-xs font-semibold text-[#E6E9ED]">Handle &amp; background</h2>
        <div className="mt-3 space-y-3">
          <label className="flex cursor-pointer items-center justify-between text-xs text-[#9AA2AE]">
            <span>Show handle below EQ</span>
            <input
              type="checkbox"
              checked={template.showHandle}
              onChange={(e) => onChange({ showHandle: e.target.checked })}
              className="h-4 w-4 accent-[#E86A33]"
            />
          </label>
          {template.showHandle && (
            <>
              <label className="block text-xs text-[#9AA2AE]">
                <span className="mb-1 block">Channel / handle text</span>
                <input
                  type="text"
                  value={template.handleText}
                  onChange={(e) => onChange({ handleText: e.target.value })}
                  placeholder="YOURCHANNEL"
                  className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                />
              </label>
              <SliderRow
                id="tpl-handle-y"
                label="Handle Y"
                value={template.handleY}
                min={1120}
                max={1840}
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
                <label htmlFor="tpl-handle-color" className="text-xs text-[#9AA2AE]">
                  Handle color
                </label>
                <input
                  id="tpl-handle-color"
                  type="color"
                  value={template.handleColor}
                  onChange={(e) => onChange({ handleColor: e.target.value })}
                  className="h-7 w-9 cursor-pointer rounded border border-[#2F353F] bg-[#111315] p-0.5"
                />
              </div>
            </>
          )}

          <div className="border-t border-[#262A30] pt-3 space-y-3">
            <SliderRow
              id="tpl-bg-dim"
              label="Background dim"
              value={template.bgDim}
              min={0}
              max={0.8}
              step={0.02}
              display={`${Math.round(template.bgDim * 100)}%`}
              onChange={(v) => onChange({ bgDim: v })}
            />
            <SliderRow
              id="tpl-bg-blur"
              label="Background blur"
              value={template.bgBlur}
              min={0}
              max={24}
              step={1}
              display={`${template.bgBlur} px`}
              onChange={(v) => onChange({ bgBlur: v })}
            />
            <div className="flex items-center justify-between gap-2 text-xs text-[#9AA2AE]">
              <span>Background fit</span>
              <FitToggle value={template.bgFit} onChange={(bgFit) => onChange({ bgFit })} />
            </div>
          </div>
        </div>
      </div>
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
