import { THEME_PRESETS, type ThemePreset } from '../types/equalizer';

interface ThemeGalleryProps {
  activeThemeId: string;
  onSelectTheme: (theme: ThemePreset) => void;
}

function MiniThemeGlyph({ theme }: { theme: ThemePreset }) {
  const style = theme.patch.style;
  const primary = theme.swatchPrimary;
  const secondary = theme.swatchSecondary;

  if (style === 'horizon') {
    const heights = [4, 7, 11, 8, 5, 10, 14, 9, 6, 12, 8, 5, 7, 4];
    return (
      <svg viewBox="0 0 88 26" className="h-6 w-20 shrink-0" aria-hidden="true">
        {heights.map((h, i) => (
          <rect
            key={i}
            x={8 + i * 5.2}
            y={17 - h}
            width={2.8}
            height={Math.max(2.8, h)}
            rx={1.4}
            fill={primary}
          />
        ))}
        <path d="M4 21 Q44 19 84 21 Q44 23 4 21 Z" fill={secondary} opacity={0.9} />
      </svg>
    );
  }
  if (style === 'diamonds') {
    const heights = [5, 9, 13, 8, 12, 10, 7, 11, 6, 8];
    return (
      <svg viewBox="0 0 88 26" className="h-6 w-20 shrink-0" aria-hidden="true">
        <path d="M6 13 Q44 12 82 13 Q44 14 6 13 Z" fill={secondary} opacity={0.65} />
        {heights.map((h, i) => {
          const cx = 12 + i * 7.1;
          return (
            <polygon
              key={i}
              points={`${cx},${13 - h / 2} ${cx + 2.6},13 ${cx},${13 + h / 2} ${cx - 2.6},13`}
              fill={primary}
            />
          );
        })}
      </svg>
    );
  }
  if (style === 'waveform') {
    return (
      <svg viewBox="0 0 88 26" className="h-6 w-20 shrink-0" aria-hidden="true">
        <path
          d="M4 22 L12 16 L22 9 L32 14 L42 6 L54 13 L64 8 L74 15 L84 22 Z"
          fill={primary}
          opacity={0.75}
        />
        <path
          d="M4 22 L12 16 L22 9 L32 14 L42 6 L54 13 L64 8 L74 15 L84 22"
          fill="none"
          stroke={secondary}
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (style === 'radial') {
    return (
      <svg viewBox="0 0 88 26" className="h-6 w-20 shrink-0" aria-hidden="true">
        {Array.from({ length: 12 }).map((_, i) => {
          const a = (i / 12) * Math.PI * 2;
          const len = 4 + ((i * 5) % 4) * 1.4;
          const x1 = 44 + Math.cos(a) * 6;
          const y1 = 13 + Math.sin(a) * 6;
          const x2 = 44 + Math.cos(a) * (6 + len);
          const y2 = 13 + Math.sin(a) * (6 + len);
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={primary} strokeWidth={2} strokeLinecap="round" />;
        })}
        <circle cx={44} cy={13} r={2} fill={secondary} opacity={0.4} />
      </svg>
    );
  }
  if (style === 'arc') {
    return (
      <svg viewBox="0 0 88 26" className="h-6 w-20 shrink-0" aria-hidden="true">
        {Array.from({ length: 11 }).map((_, i) => {
          const a = -Math.PI * 0.8 + (i / 10) * Math.PI * 0.6;
          const len = 5 + ((i * 3) % 5) * 1.6;
          const x1 = 44 + Math.cos(a) * 20;
          const y1 = 31 + Math.sin(a) * 20;
          const x2 = 44 + Math.cos(a) * (20 + len);
          const y2 = 31 + Math.sin(a) * (20 + len);
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={primary} strokeWidth={2.2} />;
        })}
      </svg>
    );
  }
  const bars = [6, 12, 18, 10, 16, 20, 14, 8, 15, 11, 7];
  return (
    <svg viewBox="0 0 88 26" className="h-6 w-20 shrink-0" aria-hidden="true">
      {bars.map((h, i) => (
        <g key={i}>
          <rect
            x={10 + i * 6.3}
            y={style === 'mirror' ? 13 - h / 2 : 22 - h}
            width={3.6}
            height={h}
            fill={primary}
          />
          <rect
            x={10 + i * 6.3}
            y={style === 'mirror' ? 13 - h / 2 - 2.5 : 22 - h - 2.8}
            width={3.6}
            height={1.6}
            fill={secondary}
          />
        </g>
      ))}
    </svg>
  );
}

export function ThemeGallery({ activeThemeId, onSelectTheme }: ThemeGalleryProps) {
  return (
    <section
      aria-label="Theme presets"
      className="rounded-lg border border-[#262A30] bg-[#181B1F] p-3.5"
    >
      <div className="mb-2.5 flex items-baseline justify-between gap-2">
        <h2 className="text-xs font-semibold text-[#E6E9ED]">Theme presets</h2>
        <span className="text-[11px] text-[#8B939E]">
          Click a theme to apply style, palette, and glow
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-3">
        {THEME_PRESETS.map((theme) => {
          const active = activeThemeId === theme.id;
          return (
            <button
              key={theme.id}
              type="button"
              onClick={() => onSelectTheme(theme)}
              aria-pressed={active}
              className={`group flex items-center gap-2.5 rounded-md border px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E86A33] ${
                active
                  ? 'border-[#E86A33] bg-[#22262C]'
                  : 'border-[#2A3038] bg-[#121417] hover:border-[#414956] hover:bg-[#1C2026]'
              }`}
            >
              <MiniThemeGlyph theme={theme} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium text-[#E6E9ED]">{theme.name}</div>
                <div className="truncate text-[11px] text-[#8B939E]">{theme.category}</div>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
