import { encodeAnimatedGifDataUrl } from './gifEncoder';

export type BuiltInMotionBgStyle =
  | 'ambient-pillar'
  | 'aurora-silk'
  | 'floating-bokeh'
  | 'liquid-mesh'
  | 'starfield-drift'
  | 'rain-glass'
  | 'geometric-rings'
  | 'silver-mist'
  | 'ember-rise'
  | 'synth-horizon';

export type MotionBgStyle = BuiltInMotionBgStyle | (string & {});

export interface MotionBgPreset {
  id: MotionBgStyle;
  name: string;
  mood: string;
  defaultBaseColor: string;
  defaultAccentColor: string;
  isCustom?: boolean;
  thumbGifDataUrl?: string;
  jsSnippet?: string;
  pySnippet?: string;
}

export interface CustomMotionBgStyle {
  id: string;
  name: string;
  mood: string;
  baseColor: string;
  accentColor: string;
  jsSnippet: string;
  pySnippet?: string;
  thumbGifDataUrl?: string;
  createdAt: number;
}

export const MOTION_THUMB_WIDTH = 140;
export const MOTION_THUMB_HEIGHT = 64;
export const MOTION_THUMB_FRAMES = 14;
export const MOTION_THUMB_DURATION_SEC = 2.4;

export const CUSTOM_MOTION_STYLES_STORAGE_KEY = 'ass_eq_custom_motion_styles_v1';

export const CUSTOM_STYLE_EXAMPLE_JS = `// Available: ctx, w, h, t, base, accent, bright, deep, inten, pulse, rgba, mixRgb, hash01
for (let i = 0; i < 6; i++) {
  const y = h * (0.14 + i * 0.14) + Math.sin(t * 1.1 + i * 0.9) * h * 0.05;
  const g = ctx.createLinearGradient(0, y - h * 0.08, 0, y + h * 0.14);
  g.addColorStop(0, rgba(bright, (0.24 + pulse * 0.12) * inten));
  g.addColorStop(1, rgba(deep, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let s = 0; s <= 24; s++) {
    const x = (s / 24) * w;
    const wave = Math.sin((s / 24) * Math.PI * 2 + t * 0.9 + i * 1.3) * h * 0.04;
    ctx.lineTo(x, y + wave);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
}`;

export const CUSTOM_STYLE_EXAMPLE_PY = `# Optional Python/NumPy frame body (modifies 'rgb' float32 array in range 0..255)
# Available: rgb, xn, yn, t, inten, base, accent, bright, deep
for i in range(4):
    y0 = 0.22 + i * 0.18 + np.sin(xn * 6.28 + t * 0.9 + i * 1.3) * 0.04
    mask = np.clip(1.0 - np.abs(yn - y0) / 0.14, 0.0, 1.0) ** 2
    rgb = rgb + mask[..., None] * accent * (0.28 * inten)`;

export const MOTION_BG_PRESETS: MotionBgPreset[] = [
  {
    id: 'ambient-pillar',
    name: 'Golden Pillar',
    mood: 'Warm Cinema',
    defaultBaseColor: '#0F161D',
    defaultAccentColor: '#E8C290',
  },
  {
    id: 'aurora-silk',
    name: 'Aurora Silk',
    mood: 'Flowing Glow',
    defaultBaseColor: '#07131A',
    defaultAccentColor: '#5EEAD4',
  },
  {
    id: 'silver-mist',
    name: 'Silverish Mist',
    mood: 'Cool Silver-Blue',
    defaultBaseColor: '#0B1220',
    defaultAccentColor: '#B8D0EC',
  },
  {
    id: 'floating-bokeh',
    name: 'Bokeh Drift',
    mood: 'Soft Luxury',
    defaultBaseColor: '#121016',
    defaultAccentColor: '#F2C58A',
  },
  {
    id: 'liquid-mesh',
    name: 'Liquid Mesh',
    mood: 'Modern Glass',
    defaultBaseColor: '#0D1124',
    defaultAccentColor: '#8B9CFF',
  },
  {
    id: 'starfield-drift',
    name: 'Mystical Stars',
    mood: 'Cosmic Night',
    defaultBaseColor: '#060714',
    defaultAccentColor: '#C4B5FD',
  },
  {
    id: 'rain-glass',
    name: 'Midnight Rain',
    mood: 'Atmospheric',
    defaultBaseColor: '#0A1017',
    defaultAccentColor: '#90B8DC',
  },
  {
    id: 'geometric-rings',
    name: 'Pulse Rings',
    mood: 'Audio Reactive',
    defaultBaseColor: '#0E1015',
    defaultAccentColor: '#E86A33',
  },
  {
    id: 'ember-rise',
    name: 'Cinema Embers',
    mood: 'Dramatic Warm',
    defaultBaseColor: '#120C0A',
    defaultAccentColor: '#FF9A4D',
  },
  {
    id: 'synth-horizon',
    name: 'Editorial Grid',
    mood: 'Sleek Modern',
    defaultBaseColor: '#0B0E14',
    defaultAccentColor: '#9EB8D8',
  },
];

export interface MotionBgOptions {
  style: MotionBgStyle;
  baseColor: string;
  accentColor: string;
  speed: number; // 0.2..2.5
  intensity: number; // 0.2..1.5
  audioEnergy?: number; // 0..1 optional bass/energy pulse
  customStyles?: CustomMotionBgStyle[];
}

export function slugifyMotionStyleId(name: string): string {
  const clean = (name || 'custom-style')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `custom-${clean || 'style'}`;
}

export interface CustomStyleHelpers {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  t: number;
  base: [number, number, number];
  accent: [number, number, number];
  bright: [number, number, number];
  deep: [number, number, number];
  inten: number;
  pulse: number;
  rgba: (rgb: [number, number, number], a: number) => string;
  mixRgb: (a: [number, number, number], b: [number, number, number], k: number) => [number, number, number];
  hash01: (seed: number) => number;
}

type CompiledCustomDraw = (helpers: CustomStyleHelpers) => void;
const customDrawCache = new Map<string, CompiledCustomDraw>();
const runtimeCustomStyles = new Map<string, CustomMotionBgStyle>();

export function registerCustomMotionStyles(styles: CustomMotionBgStyle[]): void {
  runtimeCustomStyles.clear();
  for (const s of styles) {
    runtimeCustomStyles.set(s.id, s);
  }
}

export function loadCustomMotionStyles(): CustomMotionBgStyle[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_MOTION_STYLES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CustomMotionBgStyle[];
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter((s) => s && typeof s.id === 'string' && typeof s.jsSnippet === 'string');
    registerCustomMotionStyles(valid);
    return valid;
  } catch {
    return [];
  }
}

export function saveCustomMotionStyles(styles: CustomMotionBgStyle[]): void {
  registerCustomMotionStyles(styles);
  try {
    window.localStorage.setItem(CUSTOM_MOTION_STYLES_STORAGE_KEY, JSON.stringify(styles));
  } catch {
    // ignore localStorage quota errors
  }
}

/**
 * Parses either a JSON preset object or raw Canvas 2D snippet body.
 */
export function parseCustomStyleInput(rawInput: string): {
  name?: string;
  mood?: string;
  baseColor?: string;
  accentColor?: string;
  jsSnippet: string;
  pySnippet?: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Paste a Canvas 2D style snippet or JSON style preset first.');
  }
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (typeof obj.jsSnippet === 'string' || typeof obj.draw === 'string') {
        return {
          name: typeof obj.name === 'string' ? obj.name : undefined,
          mood: typeof obj.mood === 'string' ? obj.mood : undefined,
          baseColor: typeof obj.baseColor === 'string' ? obj.baseColor : undefined,
          accentColor: typeof obj.accentColor === 'string' ? obj.accentColor : undefined,
          jsSnippet: String(obj.jsSnippet ?? obj.draw ?? '').trim(),
          pySnippet: typeof obj.pySnippet === 'string' ? obj.pySnippet.trim() : undefined,
        };
      }
    } catch {
      // Not JSON — treat as raw JS snippet below
    }
  }
  // If user pasted a named function `function draw(ctx, ...) { ... }`, extract body cleanly
  const fnMatch = trimmed.match(/^(?:export\s+)?function\s+\w*\s*\([^)]*\)\s*\{([\s\S]*)\}\s*;?$/);
  return {
    jsSnippet: fnMatch ? fnMatch[1].trim() : trimmed,
  };
}

export function compileCustomMotionSnippet(jsSnippet: string): CompiledCustomDraw {
  const cached = customDrawCache.get(jsSnippet);
  if (cached) return cached;

  const fn = new Function(
    'h',
    `const { ctx, w, h: height, t, base, accent, bright, deep, inten, pulse, rgba, mixRgb, hash01 } = h;\nconst _h = height;\nreturn (function(ctx, w, h, t, base, accent, bright, deep, inten, pulse, rgba, mixRgb, hash01) {\n${jsSnippet}\n})(ctx, w, _h, t, base, accent, bright, deep, inten, pulse, rgba, mixRgb, hash01);`,
  ) as CompiledCustomDraw;

  customDrawCache.set(jsSnippet, fn);
  return fn;
}

/**
 * Generates an animated looping GIF thumbnail (`140×64`, `2.4s`) directly from any built-in or custom motion style.
 */
export function generateMotionStyleGifDataUrl(
  opts: MotionBgOptions,
  width = MOTION_THUMB_WIDTH,
  height = MOTION_THUMB_HEIGHT,
  frameCount = MOTION_THUMB_FRAMES,
  durationSec = MOTION_THUMB_DURATION_SEC,
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not create 2D canvas context for GIF thumbnail.');
  }
  const frames: Uint8ClampedArray[] = [];
  for (let i = 0; i < frameCount; i++) {
    const timeSec = (i / frameCount) * durationSec;
    ctx.clearRect(0, 0, width, height);
    drawMotionBackground(ctx, width, height, timeSec, {
      ...opts,
      audioEnergy: 0.3 + 0.2 * Math.sin((i / frameCount) * Math.PI * 2),
    });
    frames.push(new Uint8ClampedArray(ctx.getImageData(0, 0, width, height).data));
  }
  const delayCs = Math.max(4, Math.round((durationSec * 100) / frameCount));
  return encodeAnimatedGifDataUrl(frames, width, height, delayCs);
}

/**
 * Compiles, validates with a test frame, and builds an animated GIF thumbnail for a new custom style.
 */
export function validateAndBuildCustomStyle(params: {
  rawSnippet: string;
  name: string;
  mood: string;
  baseColor: string;
  accentColor: string;
  pySnippet?: string;
}): CustomMotionBgStyle {
  const parsed = parseCustomStyleInput(params.rawSnippet);
  const name = (params.name.trim() || parsed.name || 'Custom Style').slice(0, 32);
  const mood = (params.mood.trim() || parsed.mood || 'Custom Snippet').slice(0, 28);
  const baseColor = /^#[0-9a-fA-F]{6}$/.test(params.baseColor)
    ? params.baseColor
    : parsed.baseColor && /^#[0-9a-fA-F]{6}$/.test(parsed.baseColor)
      ? parsed.baseColor
      : '#0B1220';
  const accentColor = /^#[0-9a-fA-F]{6}$/.test(params.accentColor)
    ? params.accentColor
    : parsed.accentColor && /^#[0-9a-fA-F]{6}$/.test(parsed.accentColor)
      ? parsed.accentColor
      : '#7DD3FC';

  const drawFn = compileCustomMotionSnippet(parsed.jsSnippet);

  // Dry-run one test frame so syntax/runtime bugs surface immediately with a friendly message
  const testCanvas = document.createElement('canvas');
  testCanvas.width = MOTION_THUMB_WIDTH;
  testCanvas.height = MOTION_THUMB_HEIGHT;
  const testCtx = testCanvas.getContext('2d');
  if (!testCtx) throw new Error('Canvas 2D is not available.');
  const base = hexToRgb(baseColor);
  const accent = hexToRgb(accentColor);
  drawFn({
    ctx: testCtx,
    w: MOTION_THUMB_WIDTH,
    h: MOTION_THUMB_HEIGHT,
    t: 1.0,
    base,
    accent,
    bright: mixRgb(accent, [255, 255, 255], 0.35),
    deep: mixRgb(base, [0, 0, 0], 0.35),
    inten: 1,
    pulse: 0.3,
    rgba,
    mixRgb,
    hash01,
  });

  const uniqueId = `${slugifyMotionStyleId(name)}-${Date.now().toString(36).slice(-4)}`;
  const styleObj: CustomMotionBgStyle = {
    id: uniqueId,
    name,
    mood,
    baseColor,
    accentColor,
    jsSnippet: parsed.jsSnippet,
    pySnippet: (params.pySnippet || parsed.pySnippet || '').trim() || undefined,
    createdAt: Date.now(),
  };

  styleObj.thumbGifDataUrl = generateMotionStyleGifDataUrl({
    style: uniqueId,
    baseColor,
    accentColor,
    speed: 1,
    intensity: 1.05,
    customStyles: [styleObj],
  });

  return styleObj;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#FFFFFF').trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  return [
    parseInt(full.slice(0, 2), 16) || 0,
    parseInt(full.slice(2, 4), 16) || 0,
    parseInt(full.slice(4, 6), 16) || 0,
  ];
}

function rgba(rgb: [number, number, number], a: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

// Deterministic pseudo-random helper so frames never strobe between renders
function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * Pure Canvas 2D procedural motion graphics renderer.
 * Draws atmospheric, loop-friendly vertical/horizontal backgrounds with zero external assets.
 */
export function drawMotionBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  timeSec: number,
  opts: MotionBgOptions,
): void {
  const t = timeSec * Math.max(0.15, Math.min(3, opts.speed || 1));
  const inten = Math.max(0.2, Math.min(1.6, opts.intensity ?? 1));
  const pulse = Math.max(0, Math.min(1, opts.audioEnergy ?? 0));
  const base = hexToRgb(opts.baseColor || '#0F161D');
  const accent = hexToRgb(opts.accentColor || '#E8C290');
  const deep = mixRgb(base, [0, 0, 0], 0.35);
  const bright = mixRgb(accent, [255, 255, 255], 0.35);

  // Base vertical gradient
  const bg = ctx.createLinearGradient(0, 0, w * 0.6, h);
  bg.addColorStop(0, rgba(deep, 1));
  bg.addColorStop(0.55, rgba(base, 1));
  bg.addColorStop(1, rgba(mixRgb(base, accent, 0.14), 1));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  switch (opts.style) {
    case 'ambient-pillar': {
      const sway = Math.sin(t * 0.45) * w * 0.08;
      const beam = ctx.createLinearGradient(w * 0.18 + sway, 0, w * 0.92 + sway, 0);
      beam.addColorStop(0, rgba(accent, 0));
      beam.addColorStop(0.42, rgba(accent, (0.18 + pulse * 0.08) * inten));
      beam.addColorStop(0.62, rgba(bright, (0.34 + pulse * 0.12) * inten));
      beam.addColorStop(0.82, rgba(accent, 0.12 * inten));
      beam.addColorStop(1, rgba(accent, 0));
      ctx.fillStyle = beam;
      ctx.fillRect(0, 0, w, h);

      // Subtle rising glow from lower third
      const floor = ctx.createRadialGradient(
        w * (0.52 + Math.sin(t * 0.3) * 0.06),
        h * 0.86,
        w * 0.04,
        w * 0.52,
        h * 0.84,
        w * 0.78,
      );
      floor.addColorStop(0, rgba(bright, (0.32 + pulse * 0.12) * inten));
      floor.addColorStop(0.55, rgba(accent, 0.14 * inten));
      floor.addColorStop(1, rgba(deep, 0));
      ctx.fillStyle = floor;
      ctx.fillRect(0, 0, w, h);
      break;
    }

    case 'aurora-silk': {
      const secondary = mixRgb(accent, [96, 130, 255], 0.52);
      for (let band = 0; band < 4; band++) {
        const yBase = h * (0.16 + band * 0.21);
        const phase = t * (0.55 + band * 0.12) + band * 1.9;
        const amp = h * (0.045 + band * 0.012);
        const bandColor = band % 2 === 0 ? accent : secondary;

        ctx.beginPath();
        ctx.moveTo(0, h);
        const steps = 28;
        for (let i = 0; i <= steps; i++) {
          const x = (i / steps) * w;
          const wave =
            Math.sin((i / steps) * Math.PI * 2.2 + phase) * amp +
            Math.cos((i / steps) * Math.PI * 1.4 - phase * 0.7) * (amp * 0.45);
          ctx.lineTo(x, yBase + wave);
        }
        ctx.lineTo(w, h);
        ctx.closePath();

        const g = ctx.createLinearGradient(0, yBase - amp, 0, Math.min(h, yBase + h * 0.35));
        g.addColorStop(0, rgba(bandColor, (0.28 + pulse * 0.1) * inten));
        g.addColorStop(0.35, rgba(bandColor, 0.08 * inten));
        g.addColorStop(1, rgba(deep, 0));
        ctx.fillStyle = g;
        ctx.fill();
      }
      break;
    }

    case 'silver-mist': {
      const coolWhite = mixRgb(accent, [240, 248, 255], 0.45);
      // Diagonal metallic sheen
      const sheenX = ((t * 0.18) % 1.8) - 0.4;
      const sheen = ctx.createLinearGradient(w * (sheenX - 0.3), 0, w * (sheenX + 0.5), h);
      sheen.addColorStop(0, rgba(coolWhite, 0));
      sheen.addColorStop(0.5, rgba(coolWhite, (0.18 + pulse * 0.06) * inten));
      sheen.addColorStop(1, rgba(coolWhite, 0));
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, w, h);

      // Soft layered horizon mist waves
      for (let i = 0; i < 5; i++) {
        const y0 = h * (0.25 + i * 0.15);
        ctx.beginPath();
        ctx.moveTo(0, h);
        for (let s = 0; s <= 24; s++) {
          const x = (s / 24) * w;
          const dy = Math.sin((s / 24) * Math.PI * 2 + t * (0.4 + i * 0.1) + i * 1.4) * h * 0.032;
          ctx.lineTo(x, y0 + dy);
        }
        ctx.lineTo(w, h);
        ctx.closePath();
        const mg = ctx.createLinearGradient(0, y0 - 40, 0, h);
        mg.addColorStop(0, rgba(coolWhite, (0.14 - i * 0.015) * inten));
        mg.addColorStop(1, rgba(deep, 0));
        ctx.fillStyle = mg;
        ctx.fill();
      }
      // Subtle icy specks
      for (let i = 0; i < 28; i++) {
        const px = ((hash01(i * 3.1) + t * 0.015 * (0.4 + hash01(i * 9.3))) % 1) * w;
        const py = hash01(i * 5.7) * h;
        const r = Math.max(1, (1 + hash01(i * 11.2) * 2.2) * (w / 1080));
        const a = (0.18 + 0.25 * Math.abs(Math.sin(t * 1.1 + i))) * inten;
        ctx.fillStyle = rgba(coolWhite, a);
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'floating-bokeh': {
      for (let i = 0; i < 18; i++) {
        const seed = i + 1;
        const r = (0.045 + hash01(seed * 7.3) * 0.14) * w;
        const driftX = Math.sin(t * (0.28 + hash01(seed * 3.7) * 0.35) + seed * 2.1) * w * 0.09;
        const baseX = hash01(seed * 13.1) * w;
        const yRaw = hash01(seed * 17.9) * (h + r * 2) - t * (16 + hash01(seed * 5.1) * 26) * (h / 1920);
        const y = ((yRaw % (h + r * 2)) + (h + r * 2)) % (h + r * 2) - r;
        const alpha = (0.08 + hash01(seed * 23.3) * 0.16) * (0.85 + 0.25 * Math.sin(t * 1.3 + seed)) * inten;
        const orbColor = i % 3 === 0 ? bright : accent;

        const g = ctx.createRadialGradient(baseX + driftX, y, 0, baseX + driftX, y, r);
        g.addColorStop(0, rgba(orbColor, alpha * 1.25));
        g.addColorStop(0.55, rgba(orbColor, alpha * 0.45));
        g.addColorStop(1, rgba(orbColor, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(baseX + driftX, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'liquid-mesh': {
      const c2 = mixRgb(accent, [232, 106, 51], 0.45);
      const c3 = mixRgb(accent, [56, 189, 248], 0.55);
      const blobs: Array<{ x: number; y: number; r: number; col: [number, number, number] }> = [
        { x: 0.28 + Math.sin(t * 0.45) * 0.22, y: 0.26 + Math.cos(t * 0.37) * 0.16, r: 0.72, col: accent },
        { x: 0.74 + Math.cos(t * 0.41) * 0.2, y: 0.62 + Math.sin(t * 0.48) * 0.18, r: 0.68, col: c2 },
        { x: 0.35 + Math.cos(t * 0.32) * 0.24, y: 0.8 + Math.sin(t * 0.29) * 0.12, r: 0.66, col: c3 },
        { x: 0.7 + Math.sin(t * 0.53) * 0.18, y: 0.22 + Math.cos(t * 0.39) * 0.14, r: 0.52, col: bright },
      ];
      for (const b of blobs) {
        const cx = b.x * w;
        const cy = b.y * h;
        const rad = b.r * Math.max(w, h) * 0.58 * (1 + pulse * 0.08);
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
        g.addColorStop(0, rgba(b.col, 0.36 * inten));
        g.addColorStop(0.55, rgba(b.col, 0.12 * inten));
        g.addColorStop(1, rgba(deep, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
      break;
    }

    case 'starfield-drift': {
      // Soft nebula washes
      for (let n = 0; n < 3; n++) {
        const nx = w * (0.25 + n * 0.27 + Math.sin(t * 0.2 + n * 2.1) * 0.08);
        const ny = h * (0.22 + n * 0.28 + Math.cos(t * 0.24 + n) * 0.06);
        const nr = w * 0.72;
        const nc = n === 1 ? mixRgb(accent, [96, 165, 250], 0.5) : accent;
        const ng = ctx.createRadialGradient(nx, ny, 0, nx, ny, nr);
        ng.addColorStop(0, rgba(nc, 0.18 * inten));
        ng.addColorStop(1, rgba(deep, 0));
        ctx.fillStyle = ng;
        ctx.fillRect(0, 0, w, h);
      }
      // Parallax stars
      const count = 88;
      for (let i = 0; i < count; i++) {
        const layer = 0.35 + hash01(i * 3.3) * 0.9;
        const sx = hash01(i * 9.1) * w;
        const syRaw = hash01(i * 15.7) * h - t * 20 * layer * (h / 1920);
        const sy = ((syRaw % h) + h) % h;
        const sr = Math.max(0.9, (0.9 + hash01(i * 21.4) * 2.4) * layer * (w / 1080));
        const twinkle = 0.4 + 0.6 * Math.abs(Math.sin(t * (1.2 + hash01(i * 4.9) * 2.4) + i));
        ctx.fillStyle = rgba(bright, twinkle * 0.85 * inten);
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'rain-glass': {
      // Soft window ambient light pools behind rain
      const pool = ctx.createRadialGradient(w * 0.5, h * 0.38, 0, w * 0.5, h * 0.38, w * 0.85);
      pool.addColorStop(0, rgba(accent, 0.2 * inten));
      pool.addColorStop(1, rgba(deep, 0));
      ctx.fillStyle = pool;
      ctx.fillRect(0, 0, w, h);

      ctx.lineCap = 'round';
      for (let i = 0; i < 42; i++) {
        const sx = hash01(i * 6.7) * w;
        const speedMul = 0.65 + hash01(i * 11.9) * 0.95;
        const len = (0.045 + hash01(i * 14.3) * 0.095) * h;
        const yRaw = hash01(i * 2.9) * (h + len) + t * (190 * speedMul) * (h / 1920);
        const sy = (yRaw % (h + len)) - len;
        const a = (0.12 + hash01(i * 19.1) * 0.28) * inten;

        const lg = ctx.createLinearGradient(sx, sy, sx, sy + len);
        lg.addColorStop(0, rgba(bright, 0));
        lg.addColorStop(0.7, rgba(bright, a));
        lg.addColorStop(1, rgba(bright, a * 1.4));
        ctx.strokeStyle = lg;
        ctx.lineWidth = Math.max(1, (1.2 + hash01(i * 8.1) * 2.2) * (w / 1080));
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx, sy + len);
        ctx.stroke();
      }
      break;
    }

    case 'geometric-rings': {
      const cx = w * 0.5;
      const cy = h * 0.43;
      const maxR = Math.hypot(w, h) * 0.62;
      const ringCount = 9;
      for (let i = 0; i < ringCount; i++) {
        const phase = ((i / ringCount) + t * 0.14) % 1;
        const rad = phase * maxR * (1 + pulse * 0.06);
        const fade = Math.sin(phase * Math.PI);
        ctx.strokeStyle = rgba(i % 2 === 0 ? accent : bright, fade * (0.28 + pulse * 0.14) * inten);
        ctx.lineWidth = Math.max(1.2, (2.2 + pulse * 2.4) * (w / 1080));
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(4, rad), 0, Math.PI * 2);
        ctx.stroke();
      }
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, w * 0.45);
      core.addColorStop(0, rgba(accent, (0.22 + pulse * 0.16) * inten));
      core.addColorStop(1, rgba(deep, 0));
      ctx.fillStyle = core;
      ctx.fillRect(0, 0, w, h);
      break;
    }

    case 'ember-rise': {
      // Warm glowing forge floor
      const heat = ctx.createRadialGradient(w * 0.5, h * 1.02, w * 0.04, w * 0.5, h * 0.92, w * 0.95);
      heat.addColorStop(0, rgba(accent, (0.48 + pulse * 0.14) * inten));
      heat.addColorStop(0.45, rgba(mixRgb(accent, [180, 40, 20], 0.5), 0.18 * inten));
      heat.addColorStop(1, rgba(deep, 0));
      ctx.fillStyle = heat;
      ctx.fillRect(0, 0, w, h);

      for (let i = 0; i < 46; i++) {
        const seed = i + 3;
        const speedMul = 0.55 + hash01(seed * 7.7) * 0.9;
        const yRaw = h - ((hash01(seed * 12.3) * h + t * 110 * speedMul * (h / 1920)) % (h * 1.1));
        const progress = Math.max(0, Math.min(1, 1 - yRaw / h));
        const xBase = hash01(seed * 5.9) * w;
        const sway = Math.sin(t * (1.2 + hash01(seed * 2.1) * 1.4) + seed) * w * 0.06;
        const r = Math.max(1.2, (1.5 + hash01(seed * 9.8) * 3.8) * (1 - progress * 0.45) * (w / 1080));
        const a = Math.sin(progress * Math.PI) * 0.9 * inten;
        const col = i % 2 === 0 ? bright : accent;
        ctx.fillStyle = rgba(col, a);
        ctx.beginPath();
        ctx.arc(xBase + sway, yRaw, r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'synth-horizon': {
      const horizonY = h * 0.58;
      // Glowing horizon aura
      const sun = ctx.createRadialGradient(w * 0.5, horizonY, 0, w * 0.5, horizonY, w * 0.72);
      sun.addColorStop(0, rgba(bright, (0.28 + pulse * 0.12) * inten));
      sun.addColorStop(0.5, rgba(accent, 0.1 * inten));
      sun.addColorStop(1, rgba(deep, 0));
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = rgba(accent, 0.24 * inten);
      ctx.lineWidth = Math.max(1, 1.4 * (w / 1080));
      // Perspective vertical rays
      for (let i = -7; i <= 7; i++) {
        ctx.beginPath();
        ctx.moveTo(w * 0.5 + i * w * 0.032, horizonY);
        ctx.lineTo(w * 0.5 + i * w * 0.24, h);
        ctx.stroke();
      }
      // Scrolling horizontal depth lines
      const rows = 11;
      for (let r = 0; r < rows; r++) {
        const p = ((r / rows) + (t * 0.25)) % 1;
        const y = horizonY + Math.pow(p, 2.2) * (h - horizonY);
        ctx.strokeStyle = rgba(accent, (0.08 + p * 0.26) * inten);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      break;
    }
    default: {
      const custom =
        opts.customStyles?.find((s) => s.id === opts.style) || runtimeCustomStyles.get(opts.style);
      if (custom) {
        try {
          const drawFn = compileCustomMotionSnippet(custom.jsSnippet);
          ctx.save();
          drawFn({ ctx, w, h, t, base, accent, bright, deep, inten, pulse, rgba, mixRgb, hash01 });
          ctx.restore();
        } catch {
          // Graceful fallback so a faulty custom snippet never crashes the live canvas
          const fallback = ctx.createRadialGradient(w * 0.5, h * 0.5, 0, w * 0.5, h * 0.5, w * 0.7);
          fallback.addColorStop(0, rgba(accent, 0.28 * inten));
          fallback.addColorStop(1, rgba(deep, 0));
          ctx.fillStyle = fallback;
          ctx.fillRect(0, 0, w, h);
        }
      }
      break;
    }
  }
}
