import { buildStyleCacheFilename } from './shortsEngine';
import type { ShortsTemplateConfig, X264Preset } from '../types/template';
import type { CustomMotionBgStyle } from './motionBackgrounds';
import { MOTION_BG_PRESETS } from './motionBackgrounds';

export interface BatchBgPrerenderOptions {
  styleIds: string[];
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  preset: X264Preset;
  crf: number;
  baseColor: string;
  accentColor: string;
  speed: number;
  intensity: number;
  bgDim: number;
  appRoot?: string;
  skipIfCached?: boolean;
  filenamePrefix?: string;
  customStyles?: CustomMotionBgStyle[];
  mode?: 'pc' | 'colab';
}

export interface BatchBgStyleEntry {
  styleId: string;
  label: string;
  cacheFilename: string;
  outputFilename: string;
  isCustom: boolean;
  pySnippet: string;
}

/**
 * Resolves exact deterministic cache filenames matching `render_shorts.py` so any
 * pre-rendered clip placed in `APP_ROOT/style_cache/` is immediately reused without re-rendering.
 */
export function buildBatchBgStyleEntries(
  baseTpl: ShortsTemplateConfig,
  opts: BatchBgPrerenderOptions,
): BatchBgStyleEntry[] {
  const customMap = new Map<string, CustomMotionBgStyle>();
  for (const c of opts.customStyles ?? []) {
    customMap.set(c.id, c);
  }
  const builtInMap = new Map(MOTION_BG_PRESETS.map((p) => [p.id, p]));
  const uniqueIds = Array.from(new Set(opts.styleIds.filter(Boolean)));
  const cleanPrefix = (opts.filenamePrefix ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');

  return uniqueIds.map((styleId) => {
    const custom = customMap.get(styleId);
    const builtIn = builtInMap.get(styleId as typeof MOTION_BG_PRESETS[number]['id']);
    const virtualTpl: ShortsTemplateConfig = {
      ...baseTpl,
      bgMode: 'motion',
      motionBgStyle: styleId,
      width: Math.max(240, Math.round(opts.width)),
      height: Math.max(240, Math.round(opts.height)),
      fps: Math.max(12, Math.round(opts.fps)),
      styleDurationSec: Math.max(0.5, Number(opts.durationSec.toFixed(2))),
      stylePreset: opts.preset,
      styleCrf: Math.max(0, Math.min(51, Math.round(opts.crf))),
      motionBgBaseColor: opts.baseColor,
      motionBgAccentColor: opts.accentColor,
      motionBgSpeed: opts.speed,
      motionBgIntensity: opts.intensity,
      bgDim: opts.bgDim,
    };
    const cacheFilename = buildStyleCacheFilename(virtualTpl, opts.durationSec);
    const outputFilename = cleanPrefix ? `${cleanPrefix}_${cacheFilename}` : cacheFilename;
    return {
      styleId,
      label: custom?.name || builtIn?.name || styleId,
      cacheFilename,
      outputFilename,
      isCustom: Boolean(custom),
      pySnippet: custom?.pySnippet || '',
    };
  });
}

function pyLit(v: unknown): string {
  return JSON.stringify(v)
    .replace(/\btrue\b/g, 'True')
    .replace(/\bfalse\b/g, 'False')
    .replace(/\bnull\b/g, 'None');
}

const SHARED_BATCH_RENDER_HELPERS = String.raw`
import math
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

try:
    import numpy as np
    from PIL import Image, ImageDraw
except ImportError:
    print("Installing pillow and numpy...")
    subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "pillow", "numpy"])
    import numpy as np
    from PIL import Image, ImageDraw


def _hex_rgb(h):
    s = (h or "#FFFFFF").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    s = s.ljust(6, "0")[:6]
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))


def _mix_rgb(a, b, k):
    k = max(0.0, min(1.0, k))
    return tuple(int(round(a[i] + (b[i] - a[i]) * k)) for i in range(3))


def _hash01(seed):
    x = math.sin(seed * 127.1 + 311.7) * 43758.5453123
    return x - math.floor(x)


def resolve_app_root(configured_root: str) -> Path:
    """Anchors style_cache/ strictly to APP_ROOT (matching render_shorts.py)."""
    raw = (configured_root or "").strip()
    if raw:
        p = Path(raw)
        if p.exists():
            return p
    if "__file__" in globals():
        return Path(__file__).resolve().parent
    return Path.cwd()


def render_motion_bg_frame(w, h, time_sec, cfg):
    style = cfg.get("motion_bg_style", "ambient-pillar")
    t = time_sec * max(0.15, min(3.0, float(cfg.get("motion_bg_speed", 1.0))))
    inten = max(0.2, min(1.6, float(cfg.get("motion_bg_intensity", 1.0))))
    base = np.array(_hex_rgb(cfg.get("motion_bg_base_color", "#0F161D")), dtype=np.float32)
    accent = np.array(_hex_rgb(cfg.get("motion_bg_accent_color", "#E8C290")), dtype=np.float32)
    deep = base * 0.65
    bright = accent * 0.65 + np.array([255.0, 255.0, 255.0], dtype=np.float32) * 0.35

    rw = max(180, w // 2)
    rh = max(320, h // 2)
    yy, xx = np.mgrid[0:rh, 0:rw].astype(np.float32)
    xn = xx / max(1, rw - 1)
    yn = yy / max(1, rh - 1)

    grad_t = np.clip(0.35 * xn + 0.65 * yn, 0.0, 1.0)[..., None]
    rgb = deep * (1.0 - grad_t) + (base * 0.86 + accent * 0.14) * grad_t

    if style == "ambient-pillar":
        sway = math.sin(t * 0.45) * 0.08
        beam = np.exp(-((xn - (0.60 + sway)) / 0.22) ** 2) * (0.38 * inten)
        floor = np.exp(-(((xn - 0.52) / 0.46) ** 2 + ((yn - 0.86) / 0.28) ** 2)) * (0.34 * inten)
        rgb = rgb + beam[..., None] * bright + floor[..., None] * accent
    elif style == "aurora-silk":
        sec = np.array(_mix_rgb(tuple(accent.astype(int)), (96, 130, 255), 0.52), dtype=np.float32)
        for band in range(4):
            y0 = 0.16 + band * 0.21
            wave = y0 + np.sin(xn * 6.9 + t * (0.55 + band * 0.12) + band * 1.9) * (0.045 + band * 0.012)
            mask = np.clip(1.0 - np.abs(yn - wave) / 0.16, 0.0, 1.0) ** 2
            col = accent if band % 2 == 0 else sec
            rgb = rgb + mask[..., None] * col * (0.28 * inten)
    elif style == "silver-mist":
        cool = np.array(_mix_rgb(tuple(accent.astype(int)), (240, 248, 255), 0.45), dtype=np.float32)
        sheen_pos = ((t * 0.18) % 1.8) - 0.4
        sheen = np.exp(-(((xn * 0.7 + yn * 0.3) - sheen_pos) / 0.26) ** 2) * (0.18 * inten)
        rgb = rgb + sheen[..., None] * cool
        for i in range(5):
            y0 = 0.25 + i * 0.15 + np.sin(xn * 6.28 + t * (0.4 + i * 0.1) + i * 1.4) * 0.032
            mask = np.where(yn > y0, np.exp(-((yn - y0) / 0.22) ** 2), 0.0)
            rgb = rgb + mask[..., None] * (accent if i % 2 == 0 else cool) * (0.13 * inten)
    elif style == "liquid-mesh":
        p2 = np.array(_mix_rgb(tuple(accent.astype(int)), (236, 72, 153), 0.48), dtype=np.float32)
        p3 = np.array(_mix_rgb(tuple(accent.astype(int)), (56, 189, 248), 0.50), dtype=np.float32)
        blobs = [
            (0.28 + math.sin(t * 0.52) * 0.18, 0.24 + math.cos(t * 0.41) * 0.12, accent),
            (0.75 + math.cos(t * 0.44) * 0.17, 0.42 + math.sin(t * 0.37) * 0.16, p2),
            (0.46 + math.sin(t * 0.33 + 1.5) * 0.22, 0.76 + math.cos(t * 0.47) * 0.14, p3),
        ]
        for bx, by, col in blobs:
            g = np.exp(-(((xn - bx) / 0.36) ** 2 + ((yn - by) / 0.26) ** 2))
            rgb = rgb + g[..., None] * col * (0.42 * inten)
    elif style == "floating-bokeh":
        for i in range(18):
            s = i + 1
            spd = 0.22 + _hash01(s * 9.1) * 0.42
            bx = _hash01(s * 4.7) + math.sin(t * 0.45 * spd + s) * 0.07
            by = ((_hash01(s * 8.3) - t * 0.045 * spd) % 1.2) - 0.1
            rad = 0.04 + _hash01(s * 13.7) * 0.12
            g = np.exp(-(((xn - bx) / (rad * 1.15)) ** 2 + ((yn - by) / (rad * 0.65)) ** 2))
            rgb = rgb + g[..., None] * (bright if i % 3 == 0 else accent) * (0.20 * inten)
    elif style == "ember-rise":
        glow = np.exp(-((yn - 1.0) / 0.35) ** 2) * (0.26 * inten)
        rgb = rgb + glow[..., None] * accent
    elif style == "synth-horizon":
        sg = np.exp(-((yn - 0.58) / 0.09) ** 2) * (0.30 * inten)
        rgb = rgb + sg[..., None] * accent
    elif style == "geometric-rings":
        rg = np.exp(-(((xn - 0.5) / 0.42) ** 2 + ((yn - 0.43) / 0.26) ** 2)) * (0.18 * inten)
        rgb = rgb + rg[..., None] * accent
    elif str(cfg.get("custom_motion_py_snippet") or "").strip():
        try:
            ns = {"np": np, "math": math, "rgb": rgb, "xn": xn, "yn": yn, "t": t, "inten": inten, "base": base, "accent": accent, "bright": bright, "deep": deep}
            exec(str(cfg["custom_motion_py_snippet"]), ns)
            rgb = ns.get("rgb", rgb)
        except Exception as _custom_err:
            print(f"[WARNING] Custom snippet failed ({_custom_err}); using base glow.")

    rgb_u8 = np.clip(rgb, 0, 255).astype(np.uint8)
    img = Image.fromarray(rgb_u8, mode="RGB").resize((w, h), resample=Image.BILINEAR)
    draw = ImageDraw.Draw(img, "RGBA")
    ac_t = tuple(int(v) for v in np.clip(accent, 0, 255))
    br_t = tuple(int(v) for v in np.clip(bright, 0, 255))

    if style == "starfield-drift":
        for i in range(95):
            px = (_hash01(i * 3.1) * w + t * 8.0 * _hash01(i * 5.3)) % w
            py = (_hash01(i * 7.3) * h - t * (10.0 + _hash01(i * 2.1) * 18.0)) % h
            tw = 0.35 + 0.65 * (0.5 + 0.5 * math.sin(t * 2.2 + i * 1.7))
            a = int(tw * 230 * min(1.0, inten))
            r = max(1, int(round((1.0 + _hash01(i * 11.7) * 2.4) * (w / 1080.0))))
            draw.ellipse([px - r, py - r, px + r, py + r], fill=(*(br_t if i % 4 == 0 else (255, 255, 255)), a))
    elif style == "rain-glass":
        for i in range(52):
            sx = _hash01(i * 6.7) * w
            spd = 0.65 + _hash01(i * 11.9) * 0.95
            ln = (0.045 + _hash01(i * 14.3) * 0.095) * h
            sy = ((_hash01(i * 2.9) * (h + ln) + t * 190.0 * spd * (h / 1920.0)) % (h + ln)) - ln
            a = int((0.12 + _hash01(i * 19.1) * 0.28) * 255 * min(1.0, inten))
            draw.line([(sx, sy), (sx, sy + ln)], fill=(*br_t, a), width=max(1, int(2 * w / 1080)))
    elif style == "geometric-rings":
        cx, cy = w * 0.5, h * 0.43
        max_r = math.hypot(w, h) * 0.62
        for i in range(9):
            ph = ((i / 9.0) + t * 0.14) % 1.0
            rad = max(6, ph * max_r)
            a = int(math.sin(ph * math.pi) * 78 * min(1.0, inten))
            col = ac_t if i % 2 == 0 else br_t
            draw.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], outline=(*col, a), width=max(1, int(2.4 * w / 1080)))
    elif style == "ember-rise":
        for i in range(44):
            s = i + 3
            spd = 0.55 + _hash01(s * 7.7) * 0.9
            yy_e = h - ((_hash01(s * 12.3) * h + t * 110.0 * spd * (h / 1920.0)) % (h * 1.1))
            pr = max(0.0, min(1.0, 1.0 - yy_e / h))
            xx_e = _hash01(s * 5.9) * w + math.sin(t * 1.5 + s) * w * 0.06
            rr = max(1, int(round((1.5 + _hash01(s * 9.8) * 3.8) * (1.0 - pr * 0.45) * (w / 1080.0))))
            a = int(math.sin(pr * math.pi) * 225 * min(1.0, inten))
            draw.ellipse([xx_e - rr, yy_e - rr, xx_e + rr, yy_e + rr], fill=(*(br_t if i % 2 == 0 else ac_t), a))
    elif style == "synth-horizon":
        hy = h * 0.58
        a_line = int(65 * min(1.0, inten))
        for i in range(-7, 8):
            draw.line([(w * 0.5 + i * w * 0.032, hy), (w * 0.5 + i * w * 0.24, h)], fill=(*ac_t, a_line), width=max(1, int(1.5 * w / 1080)))
        for r in range(11):
            p = ((r / 11.0) + t * 0.25) % 1.0
            ly = hy + (p ** 2.2) * (h - hy)
            draw.line([(0, ly), (w, ly)], fill=(*ac_t, int((0.08 + p * 0.26) * 255 * min(1.0, inten))), width=max(1, int(1.5 * w / 1080)))

    dim = float(cfg.get("bg_dim", 0.0))
    if dim > 0:
        overlay = Image.new("RGBA", (w, h), (0, 0, 0, int(min(0.85, dim) * 255)))
        img = Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")
    return img


def render_single_bg_style(job: dict, cache_dir: Path, skip_if_cached: bool, results: list):
    out_mp4 = cache_dir / job["output_filename"]
    if skip_if_cached and out_mp4.exists() and out_mp4.stat().st_size > 1024:
        print(f"[CACHED] Skipping '{job['label']}' -> {out_mp4}")
        results.append({"style": job["style_id"], "status": "cached", "path": str(out_mp4), "sec": 0.0})
        return
    if not shutil.which("ffmpeg"):
        raise RuntimeError("ffmpeg not found on PATH. Install FFmpeg first.")
    w, h = int(job["width"]), int(job["height"])
    fps = int(job["fps"])
    dur = float(job["duration_sec"])
    preset = str(job["preset"])
    crf = str(int(job["crf"]))
    total = max(1, int(round(dur * fps)))
    cmd = [
        "ffmpeg", "-y",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(fps), "-i", "-",
        "-c:v", "libx264", "-preset", preset, "-crf", crf,
        "-t", f"{dur:.2f}", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out_mp4),
    ]
    t0 = time.time()
    print(f"[RENDER] '{job['label']}' ({w}x{h} @ {fps}fps, {dur:.2f}s, {preset}, CRF {crf}, {total} frames) -> {out_mp4}")
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None
    try:
        for i in range(total):
            frame = render_motion_bg_frame(w, h, i / float(fps), job)
            proc.stdin.write(frame.tobytes())
    finally:
        proc.stdin.close()
        proc.wait()
    if proc.returncode != 0:
        raise RuntimeError(f"FFmpeg encode failed for style '{job['style_id']}'")
    elapsed = time.time() - t0
    print(f"[DONE]   '{job['label']}' in {elapsed:.1f}s -> {out_mp4}")
    results.append({"style": job["style_id"], "status": "rendered", "path": str(out_mp4), "sec": round(elapsed, 2)})
`;

/**
 * Generates a single runnable Python/Colab batch pre-render cell containing a
 * SEPARATE self-contained snippet block for each selected background motion style,
 * running sequentially one after another into `APP_ROOT/style_cache/`.
 */
export function generateBatchBgPrerenderScript(
  baseTpl: ShortsTemplateConfig,
  opts: BatchBgPrerenderOptions,
): string {
  const entries = buildBatchBgStyleEntries(baseTpl, opts);
  const mode = opts.mode ?? 'pc';
  const appRoot = (opts.appRoot ?? '').trim();
  const skip = opts.skipIfCached !== false;
  const header =
    mode === 'colab'
      ? `#@title ASS EQ Studio — Batch Pre-Render Background Motion Styles (${entries.length} selected) { display-mode: "form" }
APP_ROOT = ${pyLit(appRoot)} #@param {type:"string"}
SKIP_IF_CACHED = ${skip ? 'True' : 'False'} #@param {type:"boolean"}`
      : `#!/usr/bin/env python3
"""
ASS EQ Studio — Batch Pre-Render Background Motion Styles (${entries.length} selected)
Each selected style has its own self-contained snippet section below and runs sequentially.
Outputs are saved to APP_ROOT/style_cache/ with deterministic filenames so render_shorts.py
reuses them automatically without re-rendering.
"""

APP_ROOT = ${pyLit(appRoot)}
SKIP_IF_CACHED = ${skip ? 'True' : 'False'}`;

  const styleSections = entries.map((entry, idx) => {
    const jobDict = {
      style_id: entry.styleId,
      label: entry.label,
      motion_bg_style: entry.styleId,
      output_filename: entry.outputFilename,
      width: Math.max(240, Math.round(opts.width)),
      height: Math.max(240, Math.round(opts.height)),
      fps: Math.max(12, Math.round(opts.fps)),
      duration_sec: Math.max(0.5, Number(opts.durationSec.toFixed(2))),
      preset: opts.preset,
      crf: Math.max(0, Math.min(51, Math.round(opts.crf))),
      motion_bg_base_color: opts.baseColor,
      motion_bg_accent_color: opts.accentColor,
      motion_bg_speed: Number(opts.speed.toFixed(2)),
      motion_bg_intensity: Number(opts.intensity.toFixed(2)),
      bg_dim: Number(opts.bgDim.toFixed(2)),
      custom_motion_py_snippet: entry.pySnippet,
    };
    const varName = `STYLE_JOB_${idx + 1}`;
    return `# ════════════════════════════════════════════════════════════════════════════
# [${idx + 1}/${entries.length}] BG STYLE: ${entry.label} (${entry.styleId})${entry.isCustom ? ' [CUSTOM]' : ''}
# Cache file: style_cache/${entry.outputFilename}
# ════════════════════════════════════════════════════════════════════════════
${varName} = ${JSON.stringify(jobDict, null, 4)
      .replace(/\btrue\b/g, 'True')
      .replace(/\bfalse\b/g, 'False')
      .replace(/\bnull\b/g, 'None')}
render_single_bg_style(${varName}, STYLE_CACHE_DIR, SKIP_IF_CACHED, BATCH_RESULTS)`;
  });

  const emptyNotice =
    entries.length === 0
      ? `# No background motion styles selected yet. Check one or more styles above to generate snippets.\nprint("No styles selected.")`
      : styleSections.join('\n\n');

  return `${header}
${SHARED_BATCH_RENDER_HELPERS}
RESOLVED_ROOT = resolve_app_root(APP_ROOT)
STYLE_CACHE_DIR = RESOLVED_ROOT / "style_cache"
STYLE_CACHE_DIR.mkdir(parents=True, exist_ok=True)
BATCH_RESULTS = []

print("=" * 72)
print(f"Batch pre-rendering ${entries.length} background style(s) -> {STYLE_CACHE_DIR}")
print("=" * 72)

${emptyNotice}

print("\\n" + "=" * 72)
print(f"BATCH COMPLETE ({len(BATCH_RESULTS)} style(s)):")
for _r in BATCH_RESULTS:
    print(f"  [{_r['status'].upper():8}] {_r['style']} -> {_r['path']} ({_r['sec']}s)")
print("=" * 72)
`;
}
