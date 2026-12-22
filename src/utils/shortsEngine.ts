import type { EqualizerConfig } from '../types/equalizer';
import {
  computeShortsCardLayout,
  type ShortsTemplateConfig,
  X264_PRESETS,
} from '../types/template';
import { buildBlueprintFfmpegFilters } from '../types/videoStyle';
import type { ShortsExportMeta } from './shortsExport';

export const GITHUB_REPO_URL = 'https://github.com/toegewijd0/ASS---Template';
export const DEFAULT_WINDOWS_PY_FILENAME = 'render_shorts.py';
export const DEFAULT_WINDOWS_BAT_FILENAME = 'run_shorts_render.bat';

/**
 * Generates a Windows .bat launcher that finds and runs the downloaded Python render script
 * anchored at the ASS EQ Studio app root (checking next to the .bat, app root, and Downloads).
 */
export function generateWindowsLauncherBat(
  pyFilename = DEFAULT_WINDOWS_PY_FILENAME,
  appRoot = '',
): string {
  const safePy = pyFilename.trim() || DEFAULT_WINDOWS_PY_FILENAME;
  const cleanRoot = appRoot.trim().replace(/\//g, '\\').replace(/\\+$/, '');
  const lines = [
    '@echo off',
    'chcp 65001 >nul',
    'setlocal EnableExtensions',
    'title ASS EQ Studio - Shorts Renderer',
    '',
    `set "PY_FILE=${safePy}"`,
    `set "APP_ROOT=${cleanRoot || '%~dp0'}"`,
    'if "%APP_ROOT:~-1%"=="\\" set "APP_ROOT=%APP_ROOT:~0,-1%"',
    '',
    'set "SCRIPT_PATH="',
    'if exist "%~dp0%PY_FILE%" set "SCRIPT_PATH=%~dp0%PY_FILE%"',
    'if not defined SCRIPT_PATH if exist "%APP_ROOT%\\%PY_FILE%" set "SCRIPT_PATH=%APP_ROOT%\\%PY_FILE%"',
    'if not defined SCRIPT_PATH if exist "%USERPROFILE%\\Downloads\\%PY_FILE%" set "SCRIPT_PATH=%USERPROFILE%\\Downloads\\%PY_FILE%"',
    '',
    'if not defined SCRIPT_PATH (',
    '  echo [ERROR] Could not find %PY_FILE%.',
    '  echo Looked in:',
    '  echo   - %~dp0%PY_FILE%',
    '  echo   - %APP_ROOT%\\%PY_FILE%',
    '  echo   - %USERPROFILE%\\Downloads\\%PY_FILE%',
    '  echo Download %PY_FILE% from "Generate the render code zone" and run this .bat again.',
    '  pause',
    '  exit /b 1',
    ')',
    '',
    'set "PY_CMD="',
    'where python >nul 2>nul && set "PY_CMD=python"',
    'if not defined PY_CMD where py >nul 2>nul && set "PY_CMD=py -3"',
    'if not defined PY_CMD (',
    '  echo [ERROR] Python is not installed or not on PATH.',
    '  pause',
    '  exit /b 1',
    ')',
    '',
    'echo Running: %SCRIPT_PATH%',
    'echo App root: %APP_ROOT%',
    'if exist "%APP_ROOT%" cd /d "%APP_ROOT%"',
    '%PY_CMD% "%SCRIPT_PATH%"',
    'set "EXIT_CODE=%ERRORLEVEL%"',
    'echo.',
    'if "%EXIT_CODE%"=="0" (',
    '  echo [DONE] Render finished successfully.',
    ') else (',
    '  echo [FAILED] Render exited with code %EXIT_CODE%.',
    ')',
    'pause',
    'exit /b %EXIT_CODE%',
    '',
  ];
  return lines.join('\r\n');
}

/**
 * Deterministic short hash (FNV-1a 32-bit) matching Python's hashlib/string key
 * so identical style+adjustment configs reuse the same cached style MP4.
 */
function fnv1aHex8(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Builds a readable, deterministic filename for a rendered procedural motion-graphic
 * style clip inside `style_cache/`. Changing ANY visual or encode parameter produces
 * a new filename automatically so nothing is accidentally overwritten or wrongly reused.
 */
export function buildStyleCacheFilename(
  tpl: ShortsTemplateConfig,
  effectiveDurationSec: number,
): string {
  const styleId = tpl.bgMode === 'default' ? 'ambient-pillar' : tpl.motionBgStyle;
  const baseHex = tpl.motionBgBaseColor.replace('#', '').toUpperCase();
  const accHex = tpl.motionBgAccentColor.replace('#', '').toUpperCase();
  const sp = Math.round(tpl.motionBgSpeed * 100);
  const inten = Math.round(tpl.motionBgIntensity * 100);
  const dim = Math.round(tpl.bgDim * 100);
  const dur = Number(Math.max(0.5, tpl.styleDurationSec > 0 ? tpl.styleDurationSec : effectiveDurationSec).toFixed(2));
  const sig = [
    styleId,
    `${tpl.width}x${tpl.height}`,
    `${tpl.fps}fps`,
    baseHex,
    accHex,
    `sp${sp}`,
    `in${inten}`,
    `d${dim}`,
    `t${dur}`,
    tpl.stylePreset,
    `crf${Math.round(tpl.styleCrf)}`,
  ].join('|');
  const tag = fnv1aHex8(sig);
  const durToken = String(dur).replace('.', 'p');
  return `${styleId}_${tpl.width}x${tpl.height}_${tpl.fps}fps_${baseHex}_${accHex}_sp${sp}_in${inten}_d${dim}_t${durToken}s_${tpl.stylePreset}_crf${Math.round(tpl.styleCrf)}_${tag}.mp4`;
}

const SHARED_PYTHON_ENGINE_BODY = String.raw`
import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
from pathlib import Path

try:
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    print("Installing pillow and numpy...")
    subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "pillow", "numpy"])
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont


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


def _find_font(size, serif=False):
    """Finds a real scalable TrueType font on Windows, macOS, or Linux (never falls back to tiny 10px bitmap when available)."""
    win_fonts = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
    candidates = (
        [
            win_fonts / "georgia.ttf",
            win_fonts / "georgiab.ttf",
            win_fonts / "times.ttf",
            Path("/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf"),
            Path("/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf"),
            Path("/System/Library/Fonts/Supplemental/Georgia.ttf"),
            "georgia.ttf",
            "DejaVuSerif.ttf",
        ]
        if serif
        else [
            win_fonts / "segoeui.ttf",
            win_fonts / "arial.ttf",
            win_fonts / "calibri.ttf",
            Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
            Path("/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"),
            Path("/System/Library/Fonts/Supplemental/Arial.ttf"),
            "arial.ttf",
            "DejaVuSans.ttf",
        ]
    )
    for cand in candidates:
        try:
            return ImageFont.truetype(str(cand), max(12, int(size)))
        except Exception:
            continue
    try:
        return ImageFont.load_default(size=max(12, int(size)))
    except Exception:
        return ImageFont.load_default()


def _fnv1a_hex8(text):
    h = 0x811C9DC5
    for ch in text:
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xFFFFFFFF
    return f"{h:08x}"


def resolve_app_root(cfg):
    """Anchors style_cache/ and temp_audio/ to the ASS EQ Studio app root, never a random cwd."""
    configured = str(cfg.get("app_root") or "").strip()
    if configured:
        p = Path(configured).expanduser()
        if p.exists() and p.is_dir():
            return p.resolve()
    script_dir = Path(__file__).resolve().parent if "__file__" in globals() else Path.cwd()
    for cand in (script_dir, script_dir.parent):
        if (cand / "run_pc.bat").exists() or (cand / "package.json").exists() or (cand / "temp_audio").exists() or (cand / "style_cache").exists():
            return cand.resolve()
    return script_dir.resolve()


def resolve_media_path(raw_path, app_root, work_dir):
    """Finds an input file across absolute path, app_root, temp_audio/, script dir, cwd, Downloads, and Desktop."""
    if not raw_path:
        return ""
    s = str(raw_path).strip().strip('"')
    if not s:
        return ""
    p = Path(s).expanduser()
    if p.exists():
        return str(p.resolve())
    name = p.name
    script_dir = Path(__file__).resolve().parent if "__file__" in globals() else Path.cwd()
    home = Path.home()
    candidates = [
        app_root / s,
        work_dir / s,
        work_dir / name,
        app_root / name,
        script_dir / s,
        script_dir / name,
        Path.cwd() / s,
        Path.cwd() / name,
        home / "Downloads" / name,
        home / "Desktop" / name,
    ]
    for cand in candidates:
        try:
            if cand.exists() and cand.is_file():
                return str(cand.resolve())
        except Exception:
            continue
    return str(p)


def get_style_cache_path(cfg, effective_dur, app_root=None):
    """Returns a deterministic path inside <APP_ROOT>/style_cache/ keyed by every style + encode parameter."""
    root = Path(app_root) if app_root is not None else resolve_app_root(cfg)
    raw_cache = str(cfg.get("style_cache_dir") or "style_cache").strip()
    cache_dir = Path(raw_cache) if Path(raw_cache).is_absolute() else (root / raw_cache)
    cache_dir.mkdir(parents=True, exist_ok=True)
    style_id = "ambient-pillar" if cfg.get("bg_mode") == "default" else cfg.get("motion_bg_style", "ambient-pillar")
    w, h, fps = int(cfg["width"]), int(cfg["height"]), int(cfg["fps"])
    base_hex = (cfg.get("motion_bg_base_color") or "#0F161D").replace("#", "").upper()
    acc_hex = (cfg.get("motion_bg_accent_color") or "#E8C290").replace("#", "").upper()
    sp = int(round(float(cfg.get("motion_bg_speed", 1.0)) * 100))
    inten = int(round(float(cfg.get("motion_bg_intensity", 1.0)) * 100))
    dim = int(round(float(cfg.get("bg_dim", 0.0)) * 100))
    raw_t = float(cfg.get("style_duration_t", 0.0) or 0.0)
    dur = round(max(0.5, raw_t if raw_t > 0 else effective_dur), 2)
    preset = str(cfg.get("style_preset", "veryslow"))
    crf = int(round(float(cfg.get("style_crf", 30))))
    sig = "|".join([style_id, f"{w}x{h}", f"{fps}fps", base_hex, acc_hex, f"sp{sp}", f"in{inten}", f"d{dim}", f"t{dur}", preset, f"crf{crf}"])
    tag = _fnv1a_hex8(sig)
    dur_tok = str(dur).replace(".", "p")
    fname = f"{style_id}_{w}x{h}_{fps}fps_{base_hex}_{acc_hex}_sp{sp}_in{inten}_d{dim}_t{dur_tok}s_{preset}_crf{crf}_{tag}.mp4"
    return str(cache_dir / fname), dur


def extract_audio_to_temp(video_or_audio_path, temp_dir="temp_audio"):
    """Runs ffmpeg -vn -c:a copy to save the audio track into temp_audio/ with zero re-encoding."""
    src = Path(video_or_audio_path)
    if not src.exists():
        return None
    out_dir = Path(temp_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    video_exts = {".mp4", ".mkv", ".mov", ".webm", ".avi", ".flv", ".wmv", ".m4v", ".ts", ".mts", ".m2ts", ".mpg", ".mpeg"}
    if src.suffix.lower() not in video_exts:
        return str(src)

    codec = "aac"
    if shutil.which("ffprobe"):
        pr = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "a:0",
             "-show_entries", "stream=codec_name",
             "-of", "default=noprint_wrappers=1:nokey=1", str(src)],
            capture_output=True, text=True,
        )
        found = (pr.stdout.strip().splitlines() or [""])[0].strip().lower()
        if found:
            codec = found

    ext_map = {"aac": ".m4a", "alac": ".m4a", "mp3": ".mp3", "opus": ".opus", "vorbis": ".ogg", "flac": ".flac"}
    ext = ext_map.get(codec, ".mka")
    out_audio = out_dir / f"{src.stem}_audio{ext}"
    cmd = ["ffmpeg", "-y", "-i", str(src), "-vn", "-map", "0:a:0", "-c:a", "copy", str(out_audio)]
    print("Running audio extract:", " ".join(cmd))
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        out_audio = out_dir / f"{src.stem}_audio.mka"
        subprocess.run(["ffmpeg", "-y", "-i", str(src), "-vn", "-map", "0:a:0", "-c:a", "copy", str(out_audio)], check=True)
    print(f"Saved extracted audio -> {out_audio}")
    return str(out_audio)


def _extract_ass_sections(text):
    styles, events = [], []
    sec = ""
    for raw in text.lstrip("\ufeff").splitlines():
        line = raw.strip()
        low = line.lower()
        if low in ("[v4+ styles]", "[v4 styles]"):
            sec = "styles"
            continue
        if low == "[events]":
            sec = "events"
            continue
        if line.startswith("[") and line.endswith("]"):
            sec = "other"
            continue
        if sec == "styles" and low.startswith("style:"):
            styles.append(line)
        elif sec == "events" and (low.startswith("dialogue:") or low.startswith("comment:")):
            events.append(line)
    return styles, events


def merge_ass_files(eq_path, sub_path, out_path, w, h):
    """Combines EQ .ass + Subtitle .ass into a single resolution-locked .ass file for reliable FFmpeg libass rendering."""
    eq_styles, eq_events = _extract_ass_sections(Path(eq_path).read_text(encoding="utf-8", errors="ignore")) if eq_path and os.path.exists(eq_path) else ([], [])
    sub_styles, sub_events = _extract_ass_sections(Path(sub_path).read_text(encoding="utf-8", errors="ignore")) if sub_path and os.path.exists(sub_path) else ([], [])
    if not eq_events and not sub_events:
        return None
    seen = set()
    styles = []
    for ln in eq_styles + sub_styles:
        nm = ln.split(":", 1)[1].split(",", 1)[0].strip().lower() if ":" in ln else ln.lower()
        if nm not in seen:
            seen.add(nm)
            styles.append(ln)
    header = [
        "[Script Info]",
        "; Merged EQ + Subtitles by ASS EQ Studio",
        "ScriptType: v4.00+",
        f"PlayResX: {int(w)}",
        f"PlayResY: {int(h)}",
        f"LayoutResX: {int(w)}",
        f"LayoutResY: {int(h)}",
        "WrapStyle: 0",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        *styles,
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    Path(out_path).write_text("\n".join(header + eq_events + sub_events) + "\n", encoding="utf-8")
    return out_path


def render_motion_bg_frame(w, h, time_sec, cfg):
    """Procedural motion graphics generator mirroring ASS EQ Studio's 10 styles."""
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
        hy = 0.58
        sg = np.exp(-((yn - hy) / 0.09) ** 2) * (0.30 * inten)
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
            print(f"[WARNING] Custom motion Python snippet failed ({_custom_err}); using base glow.")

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


def _draw_airplay_waves(draw, cx, cy, r, ccol, cop):
    a_col = (*ccol, int(cop * 0.85 * 255))
    lw = max(2, int(round(r * 0.14)))
    for frac in (0.95, 0.62):
        rr = r * frac
        draw.arc([cx - rr, cy - rr, cx + rr, cy + rr], start=138, end=42, fill=a_col, width=lw)
    dr = max(3, int(round(r * 0.15)))
    draw.ellipse([cx - dr, cy - dr, cx + dr, cy + dr], fill=a_col)
    ty = cy + r * 0.34
    tw = r * 0.55
    th = r * 0.45
    draw.polygon([(cx, ty), (cx - tw, ty + th), (cx + tw, ty + th)], fill=a_col)


def _draw_speaker(draw, cx, cy, size, high, ccol, cop):
    col = (*ccol, int(cop * 0.72 * 255))
    bw = size * 0.34
    bh = size * 0.42
    draw.polygon([
        (cx - bw * 0.9, cy - bh * 0.45),
        (cx - bw * 0.2, cy - bh * 0.45),
        (cx + bw * 0.45, cy - bh * 1.0),
        (cx + bw * 0.45, cy + bh * 1.0),
        (cx - bw * 0.2, cy + bh * 0.45),
        (cx - bw * 0.9, cy + bh * 0.45),
    ], fill=col)
    lw = max(2, int(round(size * 0.09)))
    waves = (0.34, 0.62) if high else (0.34,)
    for wf in waves:
        wr = size * wf
        draw.arc([cx + size * 0.08 - wr, cy - wr, cx + size * 0.08 + wr, cy + wr], start=-48, end=48, fill=col, width=lw)


def build_card_overlay_png(out_path, cfg):
    """Generates a crisp transparent overlay PNG with Windows/Linux font discovery and full player icons."""
    w, h = int(cfg["width"]), int(cfg["height"])
    cx, cy, cw, ch = cfg["card_rect"]
    vx, vy, vw, vh = cfg["video_rect"]
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img, "RGBA")

    tint = _hex_rgb(cfg.get("card_tint", "#7A756E"))
    card_alpha = int(round(max(0.05, min(0.95, float(cfg.get("card_opacity", 0.38)))) * 255))
    draw.rounded_rectangle([cx, cy, cx + cw, cy + ch], radius=int(cfg.get("card_radius", 48)), fill=(*tint, card_alpha))

    rim_op = float(cfg.get("card_border_opacity", 0.16))
    if rim_op > 0:
        draw.rounded_rectangle([cx, cy, cx + cw, cy + ch], radius=int(cfg.get("card_radius", 48)),
                               outline=(255, 255, 255, int(round(rim_op * 255))), width=2)

    mask = Image.new("L", (w, h), 255)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([vx, vy, vx + vw, vy + vh], radius=int(cfg.get("video_radius", 4)), fill=0)
    alpha = img.getchannel("A")
    alpha = Image.fromarray(np.minimum(np.array(alpha), np.array(mask)), mode="L")
    img.putalpha(alpha)

    draw = ImageDraw.Draw(img, "RGBA")
    ccol = _hex_rgb(cfg.get("control_color", "#FFFFFF"))
    cop = float(cfg.get("control_opacity", 0.86))

    if cfg.get("show_player_controls", True):
        ctrl_x, ctrl_y, ctrl_w, ctrl_h = cfg["controls_rect"]
        font_lbl = _find_font(max(16, int(ch * 0.044)), serif=False)
        label = (cfg.get("device_label") or "").strip()
        if label:
            draw.text((ctrl_x, ctrl_y + int(ctrl_h * 0.04)), label, fill=(*ccol, int(cop * 0.72 * 255)), font=font_lbl)
        if cfg.get("show_airplay_icon", True) and "airplay_center" in cfg:
            ax, ay, ar = cfg["airplay_center"]
            _draw_airplay_waves(draw, ax, ay, ar, ccol, cop)
        if cfg.get("show_progress_bar", True):
            px, py, pw, ph = cfg["progress_rect"]
            draw.rounded_rectangle([px, py, px + pw, py + ph], radius=max(2, ph // 2), fill=(*ccol, int(cop * 0.36 * 255)))
            draw.rounded_rectangle([px, py, px + max(ph, int(pw * 0.32)), py + ph], radius=max(2, ph // 2), fill=(*ccol, int(cop * 0.92 * 255)))
        if cfg.get("show_transport_buttons", True):
            pcx, pcy = cfg["play_center"]
            sz = int(ch * 0.105)
            # Center pause/play icon
            bw, bh, gap = max(6, int(sz * 0.28)), int(sz * 1.12), max(6, int(sz * 0.24))
            if cfg.get("is_paused_icon", True):
                draw.rounded_rectangle([pcx - gap // 2 - bw, pcy - bh // 2, pcx - gap // 2, pcy + bh // 2], radius=4, fill=(*ccol, int(cop * 0.88 * 255)))
                draw.rounded_rectangle([pcx + gap // 2, pcy - bh // 2, pcx + gap // 2 + bw, pcy + bh // 2], radius=4, fill=(*ccol, int(cop * 0.88 * 255)))
            else:
                draw.polygon([(pcx - sz * 0.38, pcy - bh // 2), (pcx - sz * 0.38, pcy + bh // 2), (pcx + sz * 0.56, pcy)], fill=(*ccol, int(cop * 0.88 * 255)))
            # Prev / Next double triangles
            spread = int(ctrl_w * 0.29)
            s2 = sz * 0.78
            col_side = (*ccol, int(cop * 0.65 * 255))
            lx = pcx - spread
            draw.polygon([(lx, pcy - s2 * 0.45), (lx, pcy + s2 * 0.45), (lx - s2 * 0.62, pcy)], fill=col_side)
            draw.polygon([(lx + s2 * 0.52, pcy - s2 * 0.45), (lx + s2 * 0.52, pcy + s2 * 0.45), (lx - s2 * 0.1, pcy)], fill=col_side)
            rx = pcx + spread
            draw.polygon([(rx, pcy - s2 * 0.45), (rx, pcy + s2 * 0.45), (rx + s2 * 0.62, pcy)], fill=col_side)
            draw.polygon([(rx - s2 * 0.52, pcy - s2 * 0.45), (rx - s2 * 0.52, pcy + s2 * 0.45), (rx + s2 * 0.1, pcy)], fill=col_side)
        if cfg.get("show_volume_slider", True):
            tx, ty, tw, th = cfg["volume_rect"]
            lvl = max(0.0, min(1.0, float(cfg.get("volume_level", 0.72))))
            kx = tx + int(tw * lvl)
            kr = max(8, int(ch * 0.03))
            draw.rounded_rectangle([tx, ty, tx + tw, ty + th], radius=max(2, th // 2), fill=(*ccol, int(cop * 0.34 * 255)))
            draw.rounded_rectangle([tx, ty, kx, ty + th], radius=max(2, th // 2), fill=(*ccol, int(cop * 0.88 * 255)))
            draw.ellipse([kx - kr, ty + th // 2 - kr, kx + kr, ty + th // 2 + kr], fill=(*ccol, int(min(1.0, cop + 0.1) * 255)))
            if "vol_icon_xs" in cfg:
                lx, rx_v = cfg["vol_icon_xs"]
                _draw_speaker(draw, lx, ty + th // 2, int(ch * 0.044), False, ccol, cop)
                _draw_speaker(draw, rx_v, ty + th // 2, int(ch * 0.044), True, ccol, cop)

    if cfg.get("show_handle", True) and (cfg.get("handle_text") or "").strip():
        txt = cfg["handle_text"].strip()
        hsize = int(cfg.get("handle_size", 32))
        hfont = _find_font(hsize, serif=True)
        hc = _hex_rgb(cfg.get("handle_color", "#EDE3CD"))
        ha = int(max(0.1, min(1.0, float(cfg.get("handle_opacity", 0.78)))) * 255)
        sp = int(cfg.get("handle_spacing", 4))
        total = sum(draw.textlength(ch_i, font=hfont) for ch_i in txt) + sp * max(0, len(txt) - 1)
        cursor = w / 2.0 - total / 2.0
        hy = int(cfg.get("handle_y", 1474)) - hsize // 2
        for ch_i in txt:
            draw.text((cursor, hy), ch_i, fill=(*hc, ha), font=hfont)
            cursor += draw.textlength(ch_i, font=hfont) + sp

    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "PNG")
    return out_path


def _parse_face_targets(json_path):
    if not json_path or not os.path.exists(json_path):
        return []
    with open(json_path, "r", encoding="utf-8") as f:
        root = json.load(f)
    items = root if isinstance(root, list) else (
        root.get("scenes") or root.get("shots") or root.get("segments") or root.get("frames") or root.get("data") or []
    )
    rw = float((root.get("width") or root.get("video_width") or 1920) if isinstance(root, dict) else 1920)
    rh = float((root.get("height") or root.get("video_height") or 1080) if isinstance(root, dict) else 1080)
    out = []
    for it in items:
        if not isinstance(it, dict):
            continue
        box = it.get("speaker_box") or it.get("best_face") or it.get("bbox") or it.get("box") or it
        cx, cy, fh = None, None, None
        if isinstance(box, dict):
            if "cx" in box and "cy" in box:
                cx, cy = float(box["cx"]), float(box["cy"])
                if cx > 1.2 or cy > 1.2:
                    cx, cy = cx / rw, cy / rh
                raw_fh = box.get("h") or box.get("height")
                if raw_fh is not None:
                    fh_v = float(raw_fh)
                    fh = fh_v / rh if fh_v > 1.2 else fh_v
            elif "x1" in box and "x2" in box:
                x1, y1, x2, y2 = float(box["x1"]), float(box["y1"]), float(box["x2"]), float(box["y2"])
                cx, cy = (x1 + x2) / 2.0, (y1 + y2) / 2.0
                bh = abs(y2 - y1)
                if max(abs(x1), abs(y1), abs(x2), abs(y2)) > 1.2:
                    cx, cy, fh = cx / rw, cy / rh, bh / rh
                else:
                    fh = bh
            elif "x" in box and ("w" in box or "width" in box):
                bw = float(box.get("w") or box.get("width"))
                bh = float(box.get("h") or box.get("height"))
                cx, cy = float(box["x"]) + bw / 2.0, float(box["y"]) + bh / 2.0
                if cx > 1.2 or cy > 1.2 or bw > 1.2 or bh > 1.2:
                    cx, cy, fh = cx / rw, cy / rh, bh / rh
                else:
                    fh = bh
        elif isinstance(box, list) and len(box) >= 4:
            a, b, c, d = [float(v) for v in box[:4]]
            looks_norm = max(a, b, c, d) <= 1.2
            if c > a and d > b and (not looks_norm or (a > 0 and b > 0)):
                cx, cy, bh = (a + c) / 2.0, (b + d) / 2.0, (d - b)
            else:
                cx, cy, bh = a + c / 2.0, b + d / 2.0, d
            if not looks_norm:
                cx, cy, fh = cx / rw, cy / rh, bh / rh
            else:
                fh = bh
        if cx is None or cy is None:
            continue
        if fh is not None:
            fh = max(0.02, min(1.0, float(fh)))
        st = float(it.get("start") or it.get("start_time") or it.get("startTime") or (out[-1]["end"] if out else 0.0))
        en = float(it.get("end") or it.get("end_time") or it.get("endTime") or (st + 3.0))
        out.append({"start": max(0.0, st), "end": max(st + 0.05, en), "cx": max(0.0, min(1.0, cx)), "cy": max(0.0, min(1.0, cy)), "fh": fh})
    return out


def _compute_adaptive_zoom(target, baseline_fh, cfg):
    base_z = max(1.0, min(6.0, float(cfg.get("video_zoom", 1.0))))
    min_z = max(1.0, min(5.0, float(cfg.get("face_min_zoom", 1.0))))
    max_z = max(min_z, min(6.0, float(cfg.get("face_max_zoom", 3.5))))
    if target.get("adaptiveZoom"):
        return max(min_z, min(max_z, float(target["adaptiveZoom"])))
    if not bool(cfg.get("auto_face_scale_match", True)):
        return max(min_z, min(max_z, base_z))
    fh = target.get("fh")
    if not fh or float(fh) <= 0.02:
        return max(min_z, min(max_z, base_z))
    mode = str(cfg.get("face_scale_mode") or "auto-first")
    target_fh = float(cfg.get("face_target_height_ratio", 0.28)) if mode == "manual-ratio" else (baseline_fh or float(fh))
    sens = max(0.0, min(1.5, float(cfg.get("face_scale_sensitivity", 1.0))))
    mult = (max(0.02, target_fh) / max(0.02, float(fh))) ** sens
    return max(min_z, min(max_z, base_z * mult))


def render_motion_bg_video(out_mp4, w, h, fps, dur, cfg):
    """Pipes animated procedural motion-graphics RGB frames into FFmpeg using style_preset & style_crf."""
    total = max(1, int(round(dur * fps)))
    preset = str(cfg.get("style_preset", "veryslow"))
    crf = str(int(round(float(cfg.get("style_crf", 30)))))
    cmd = [
        "ffmpeg", "-y",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(fps), "-i", "-",
        "-c:v", "libx264", "-preset", preset, "-crf", crf,
        "-t", f"{dur:.2f}", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out_mp4,
    ]
    print(f"Rendering style video ({preset}, CRF {crf}, -t {dur:.2f}s, {total} frames) -> {out_mp4}")
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None
    try:
        for i in range(total):
            frame = render_motion_bg_frame(w, h, i / float(fps), cfg)
            proc.stdin.write(frame.tobytes())
    finally:
        proc.stdin.close()
        proc.wait()
    if proc.returncode != 0:
        raise RuntimeError("Style motion graphics FFmpeg encode failed.")
    return out_mp4


def escape_ass_filter_path(p):
    return str(p).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


def run_shorts_render(cfg):
    if not shutil.which("ffmpeg"):
        raise RuntimeError("FFmpeg not found on PATH. Install FFmpeg first (Windows: winget install Gyan.FFmpeg).")

    app_root = resolve_app_root(cfg)
    raw_work = str(cfg.get("work_dir") or "temp_audio").strip()
    work = Path(raw_work) if Path(raw_work).is_absolute() else (app_root / raw_work)
    work.mkdir(parents=True, exist_ok=True)
    raw_cache = str(cfg.get("style_cache_dir") or "style_cache").strip()
    cache_root = Path(raw_cache) if Path(raw_cache).is_absolute() else (app_root / raw_cache)
    cache_root.mkdir(parents=True, exist_ok=True)
    raw_fonts = str(cfg.get("fonts_dir") or "fonts").strip()
    fonts_dir = Path(raw_fonts) if Path(raw_fonts).is_absolute() else (app_root / raw_fonts)
    fonts_dir.mkdir(parents=True, exist_ok=True)

    print("=" * 64)
    print(f"APP_ROOT        -> {app_root}")
    print(f"STYLE_CACHE_DIR -> {cache_root}")
    print(f"TEMP_AUDIO_DIR  -> {work}")
    print(f"FONTS_DIR       -> {fonts_dir}")
    print("=" * 64)

    w, h, fps = int(cfg["width"]), int(cfg["height"]), int(cfg["fps"])
    raw_main_t = float(cfg.get("main_duration_t", 0.0) or 0.0)
    dur = max(0.5, raw_main_t if raw_main_t > 0 else float(cfg.get("duration_sec", 12)))

    # Resolve all input media cleanly against app_root / temp_audio / Downloads
    raw_main = str(cfg.get("main_video_path") or "").strip()
    main_path = resolve_media_path(raw_main, app_root, work) if raw_main else ""
    has_main = bool(main_path and os.path.exists(main_path))
    main_is_video = has_main and Path(main_path).suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".flv", ".wmv", ".ts"}
    if has_main:
        print(f"[MAIN VIDEO] Using -> {main_path}")
    elif raw_main:
        print(f"[WARNING] Main video NOT found: '{raw_main}'. Place it inside {work} or set CONFIG['main_video_path'] to its full path!")

    raw_audio = str(cfg.get("audio_or_video_path") or "").strip()
    audio_src = resolve_media_path(raw_audio, app_root, work) if raw_audio else (main_path if has_main else "")
    extracted_audio = extract_audio_to_temp(audio_src, temp_dir=str(work)) if audio_src and os.path.exists(audio_src) else None

    raw_ov = str(cfg.get("overlay_png_path") or "temp_audio/shorts_card_overlay_transparent.png").strip()
    overlay_png = resolve_media_path(raw_ov, app_root, work)
    if not overlay_png or not os.path.exists(overlay_png):
        overlay_png = str(work / "shorts_card_overlay_transparent.png")
        build_card_overlay_png(overlay_png, cfg)
    print(f"[OVERLAY PNG] Using -> {overlay_png}")

    # Separate reusable style render cache inside <APP_ROOT>/style_cache/
    bg_mode = cfg.get("bg_mode", "motion")
    raw_bg = str(cfg.get("custom_bg_path") or "").strip()
    custom_bg = resolve_media_path(raw_bg, app_root, work) if raw_bg else ""
    bg_is_video = False
    if bg_mode == "custom" and custom_bg and os.path.exists(custom_bg):
        bg_path = custom_bg
        bg_is_video = Path(custom_bg).suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}
        print(f"[BACKGROUND] Using custom media -> {bg_path}")
    else:
        if bg_mode == "custom" and raw_bg:
            print(f"[WARNING] Custom background NOT found: '{raw_bg}'. Falling back to motion background.")
        bg_cfg = dict(cfg)
        if bg_mode == "default":
            bg_cfg["motion_bg_style"] = "ambient-pillar"
        cached_style_mp4, style_dur = get_style_cache_path(bg_cfg, dur, app_root=app_root)
        if os.path.exists(cached_style_mp4) and os.path.getsize(cached_style_mp4) > 1024:
            print(f"[CACHE HIT] Reusing saved style render -> {cached_style_mp4}")
        else:
            render_motion_bg_video(cached_style_mp4, w, h, fps, style_dur, bg_cfg)
        bg_path = cached_style_mp4
        bg_is_video = True

    ff_args = ["ffmpeg", "-y"]
    if bg_is_video:
        ff_args += ["-stream_loop", "-1", "-i", bg_path]
    else:
        ff_args += ["-loop", "1", "-t", f"{dur:.2f}", "-i", bg_path]
    ov_idx = 1
    ff_args += ["-loop", "1", "-t", f"{dur:.2f}", "-i", overlay_png]

    main_idx = None
    if has_main:
        main_idx = 2
        if main_is_video:
            ff_args += ["-i", main_path]
        else:
            ff_args += ["-loop", "1", "-t", f"{dur:.2f}", "-i", main_path]

    filters = []
    bg_fit = cfg.get("bg_fit", "cover")
    bg_scale = (f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:black"
                if bg_fit == "contain"
                else f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}")
    bg_ex = []
    if float(cfg.get("bg_blur", 0)) > 0 and bg_mode == "custom":
        bg_ex.append(f"gblur=sigma={max(1, round(float(cfg['bg_blur']) * 0.7))}")
    if float(cfg.get("bg_dim", 0)) > 0 and bg_mode == "custom":
        bg_ex.append(f"drawbox=x=0:y=0:w=iw:h=ih:color=black@{float(cfg['bg_dim']):.2f}:t=fill")
    filters.append(f"[0:v]{bg_scale},fps={fps},setsar=1" + ("," + ",".join(bg_ex) if bg_ex else "") + ",format=rgba[bgraw]")

    cx, cy, cw, ch = cfg["card_rect"]
    if float(cfg.get("card_blur", 0)) > 0:
        sigma = max(1, round(float(cfg["card_blur"]) * 0.65))
        filters += [
            "[bgraw]split=2[bgbase][bgforblur]",
            f"[bgforblur]crop={cw}:{ch}:{cx}:{cy},gblur=sigma={sigma}[bgblur]",
            f"[bgbase][bgblur]overlay={cx}:{cy}:shortest=1[stage0]",
        ]
    else:
        filters.append("[bgraw]copy[stage0]")

    vx, vy, vw, vh = cfg["video_rect"]
    ratio = vw / max(1, vh)
    zoom = max(1.0, min(5.0, float(cfg.get("video_zoom", 1.0))))
    if has_main:
        recorded_kfs = [
            {
                "start": float(k["startTime"]),
                "end": float(k["endTime"]),
                "cx": float(k["cx"]),
                "cy": float(k["cy"]),
                "fh": k.get("fh"),
                "adaptiveZoom": float(k.get("adaptiveZoom") or zoom),
                "headroomBias": float(k.get("headroomBias") or cfg.get("face_headroom_bias", 0.38)),
                "scaleRatio": float(k.get("scaleRatio") or 1.0),
                "note": str(k.get("note") or ""),
            }
            for k in (cfg.get("recorded_face_keyframes") or [])
            if float(k.get("startTime", 0)) < dur
        ]
        raw_json = str(cfg.get("general_data_json_path") or "").strip()
        json_path = resolve_media_path(raw_json, app_root, work) if raw_json else ""
        if cfg.get("video_frame_mode") == "auto-face":
            targets = recorded_kfs if recorded_kfs else _parse_face_targets(json_path)
        else:
            targets = []
        targets = [t for t in targets if t["start"] < dur][:36]
        baseline_fh = next((float(t["fh"]) for t in targets if t.get("fh") and float(t["fh"]) > 0.02), None)
        transition_mode = str(cfg.get("face_transition_mode") or "cut")
        if cfg.get("video_fit") == "contain":
            filters.append(f"[{main_idx}:v]scale={vw}:{vh}:force_original_aspect_ratio=decrease,pad={vw}:{vh}:(ow-iw)/2:(oh-ih)/2:black,fps={fps},setsar=1,format=rgba[mainclip]")
        elif targets and main_is_video:
            segs, labels = [], []
            prev_cx, prev_cy = None, None
            print(f"[AUTO-FACE SCALE TRACK] {len(targets)} scenes | scale_match={cfg.get('auto_face_scale_match', True)} | mode={transition_mode} | baseline_fh={f'{baseline_fh*100:.1f}%' if baseline_fh else 'n/a'}")
            for i, t in enumerate(targets):
                st, en = max(0.0, t["start"]), min(dur, t["end"])
                seg_dur = en - st
                if seg_dur <= 0.02:
                    continue
                seg_zoom = _compute_adaptive_zoom(t, baseline_fh, cfg)
                headroom = float(t.get("headroomBias") or cfg.get("face_headroom_bias", 0.38))
                lbl = f"fseg{i}"
                labels.append(f"[{lbl}]")
                cw_e = f"min(iw\\,ih*{ratio:.4f}/{seg_zoom:.3f})"
                ch_e = f"min(ih\\,iw/{ratio:.4f}/{seg_zoom:.3f})"
                if transition_mode == "smooth" and prev_cx is not None and prev_cy is not None:
                    ramp = min(0.35, max(0.08, seg_dur * 0.45))
                    p_e = f"min(1\\,t/{ramp:.3f})"
                    ease = f"({p_e})*(2-({p_e}))"
                    cx_e = f"({prev_cx:.4f}+({t['cx']:.4f}-{prev_cx:.4f})*{ease})"
                    cy_e = f"({prev_cy:.4f}+({t['cy']:.4f}-{prev_cy:.4f})*{ease})"
                    x_e = f"max(0\\,min(iw-ow\\,iw*{cx_e}-ow/2))"
                    y_e = f"max(0\\,min(ih-oh\\,ih*{cy_e}-oh*{headroom:.2f}))"
                else:
                    x_e = f"max(0\\,min(iw-ow\\,iw*{t['cx']:.4f}-ow/2))"
                    y_e = f"max(0\\,min(ih-oh\\,ih*{t['cy']:.4f}-oh*{headroom:.2f}))"
                prev_cx, prev_cy = t["cx"], t["cy"]
                fh_str = f"{float(t['fh'])*100:.1f}%" if t.get("fh") else "n/a"
                print(f"  Scene {i+1}: {st:.2f}s-{en:.2f}s | fh={fh_str} | zoom={seg_zoom:.2f}x | {t.get('note', '')}")
                segs.append(f"[{main_idx}:v]trim=start={st:.2f}:end={en:.2f},setpts=PTS-STARTPTS,crop=w='{cw_e}':h='{ch_e}':x='{x_e}':y='{y_e}',scale={vw}:{vh},fps={fps},setsar=1,format=rgba[{lbl}]")
            if labels:
                filters.append(";".join(segs) + ";" + "".join(labels) + f"concat=n={len(labels)}:v=1:a=0[mainclip]")
            else:
                filters.append(f"[{main_idx}:v]scale={vw}:{vh}:force_original_aspect_ratio=increase,crop={vw}:{vh},fps={fps},setsar=1,format=rgba[mainclip]")
        else:
            ox = (max(-100, min(100, float(cfg.get("video_offset_x", 0)))) + 100.0) / 200.0
            oy = (max(-100, min(100, float(cfg.get("video_offset_y", 0)))) + 100.0) / 200.0
            cw_e = f"if(gt(iw/ih\\,{ratio:.4f})\\,ih*{ratio:.4f}/{zoom:.2f}\\,iw/{zoom:.2f})"
            ch_e = f"if(gt(iw/ih\\,{ratio:.4f})\\,ih/{zoom:.2f}\\,iw/{ratio:.4f}/{zoom:.2f})"
            filters.append(f"[{main_idx}:v]crop=w='{cw_e}':h='{ch_e}':x='(iw-ow)*{ox:.3f}':y='(ih-oh)*{oy:.3f}',scale={vw}:{vh},fps={fps},setsar=1,format=rgba[mainclip]")
        filters.append(f"[stage0][mainclip]overlay={vx}:{vy}:eof_action=repeat[stage1]")
    else:
        filters.append("[stage0]copy[stage1]")

    # Honor explicit EQ & Subtitle burn flags strictly!
    want_eq = bool(cfg.get("burn_eq_ass", cfg.get("include_ass", True)))
    want_sub = bool(cfg.get("burn_subtitles", cfg.get("include_subtitles", False)))
    raw_eq_ass = str(cfg.get("eq_ass_path") or "").strip() if want_eq else ""
    raw_sub_ass = str(cfg.get("subtitle_ass_path") or "").strip() if want_sub else ""
    raw_merged_ass = str(cfg.get("merged_ass_path") or "temp_audio/merged_eq_and_subs.ass").strip()

    eq_ass = resolve_media_path(raw_eq_ass, app_root, work) if raw_eq_ass else ""
    sub_ass = resolve_media_path(raw_sub_ass, app_root, work) if raw_sub_ass else ""
    merged_ass = str(Path(raw_merged_ass) if Path(raw_merged_ass).is_absolute() else (app_root / raw_merged_ass))

    use_eq = bool(want_eq and eq_ass and os.path.exists(eq_ass))
    use_sub = bool(want_sub and sub_ass and os.path.exists(sub_ass))

    burn_ass = ""
    if use_eq and use_sub:
        burn_ass = merge_ass_files(eq_ass, sub_ass, merged_ass, w, h) or ""
        print(f"[ASS BURN: EQ + SUBS] Merged -> {burn_ass}")
    elif use_eq:
        burn_ass = eq_ass
        print(f"[ASS BURN: EQ ONLY] -> {burn_ass}")
    elif use_sub:
        burn_ass = sub_ass
        print(f"[ASS BURN: SUBS ONLY] -> {burn_ass}")
    else:
        print(f"[ASS BURN: OFF] (burn_eq_ass={want_eq}, burn_subtitles={want_sub})")
        if want_eq and raw_eq_ass and not os.path.exists(eq_ass):
            print(f"[WARNING] EQ .ass requested but not found at '{eq_ass}'.")
        if want_sub and raw_sub_ass and not os.path.exists(sub_ass):
            print(f"[WARNING] Subtitle .ass requested but not found at '{sub_ass}'. Click 'Finalize & save subtitle' in the app first.")

    vhs_extras = []
    if str(cfg.get("video_style_renderer") or "") == "vhs-grunge":
        for gf in (cfg.get("vhs_grade_filters") or []):
            vhs_extras.append(str(gf))
        sc_flt = str(cfg.get("vhs_scanline_filter") or "").strip()
        if sc_flt:
            vhs_extras.append(sc_flt)
        bh = int(cfg.get("film_strip_border_h") or 0)
        if bh > 0:
            bcol = str(cfg.get("film_strip_border_color") or "#1a0d0a").replace("#", "0x")
            vhs_extras.append(f"drawbox=x=0:y=0:w=iw:h={bh}:color={bcol}:t=fill")
            vhs_extras.append(f"drawbox=x=0:y=ih-{bh}:w=iw:h={bh}:color={bcol}:t=fill")
    vhs_part = ("," + ",".join(vhs_extras)) if vhs_extras else ""

    fonts_part = f":fontsdir='{escape_ass_filter_path(fonts_dir)}'" if fonts_dir.exists() else ""
    ass_part = f",ass='{escape_ass_filter_path(burn_ass)}'{fonts_part}" if burn_ass else ""
    if burn_ass and fonts_part:
        print(f"[FONTS] Using custom fontsdir -> {fonts_dir}")
    filters.append(f"[stage1][{ov_idx}:v]overlay=0:0:shortest=1{vhs_part}{ass_part},format=yuv420p[vout]")

    audio_input_idx = None
    if extracted_audio and os.path.exists(extracted_audio) and not (has_main and main_is_video):
        audio_input_idx = len([x for x in ff_args if x == "-i"])
        ff_args += ["-i", extracted_audio]

    main_preset = str(cfg.get("main_preset", "veryslow"))
    main_crf = str(int(round(float(cfg.get("main_crf", 30)))))
    raw_out = str(cfg.get("output_mp4") or "shorts_final_render.mp4").strip()
    out_mp4 = str(Path(raw_out) if Path(raw_out).is_absolute() else (app_root / raw_out))
    ff_args += ["-filter_complex", ";".join(filters), "-map", "[vout]"]
    if has_main and main_is_video:
        ff_args += ["-map", f"{main_idx}:a?"]
    elif audio_input_idx is not None:
        ff_args += ["-map", f"{audio_input_idx}:a?"]
    ff_args += [
        "-c:v", "libx264", "-preset", main_preset, "-crf", main_crf,
        "-c:a", "aac", "-b:a", "192k",
        "-t", f"{dur:.2f}", "-movflags", "+faststart", out_mp4,
    ]
    print(f"Rendering final MP4 ({main_preset}, CRF {main_crf}, -t {dur:.2f}s) -> {out_mp4}")
    subprocess.check_call(ff_args)
    print(f"DONE -> {out_mp4}")
    return out_mp4
`;

function buildPythonConfigDict(
  eq: EqualizerConfig,
  tpl: ShortsTemplateConfig,
  meta: ShortsExportMeta,
): Record<string, unknown> {
  const layout = computeShortsCardLayout(tpl);
  const slug = tpl.width > tpl.height ? 'youtube' : 'shorts';
  const assName = meta.assFilename || `${slug}_${tpl.width}x${tpl.height}_equalizer.ass`;
  const subName = meta.subtitleAssFilename || 'subtitle.ass';
  const mergedName = meta.mergedAssFilename || 'merged_eq_and_subs.ass';
  const burnEq = Boolean(tpl.showEqualizer && meta.includeAssInRender !== false);
  const burnSub = Boolean(meta.includeSubtitlesInRender);
  const burnMode = burnEq && burnSub ? 'merged' : burnEq ? 'eq-only' : burnSub ? 'subs-only' : 'none';
  const mainPath = meta.savedMainPath || meta.mainFilename || '';
  const bgPath = meta.savedBgPath || meta.bgFilename || '';
  const isVhs = meta.videoStyle?.rendererKind === 'vhs-grunge';
  const vhsFx = isVhs ? buildBlueprintFfmpegFilters(meta.videoStyle, tpl.width, tpl.height) : null;
  return {
    app_root: meta.appRoot || '',
    video_style_id: meta.videoStyle?.id || tpl.videoStyleId || 'music_player_eq_card',
    video_style_renderer: meta.videoStyle?.rendererKind || 'glass-card',
    vhs_grade_filters: vhsFx ? vhsFx.gradeFilters : [],
    vhs_scanline_filter: vhsFx?.scanlineFilter || '',
    film_strip_border_h: vhsFx?.filmBorderHeightPx || 0,
    film_strip_border_color: vhsFx?.filmBorderColor || '#1a0d0a',
    film_strip_sprockets: vhsFx?.sprocketCount || 0,
    outro_speaker: tpl.outroSpeaker || '',
    outro_title: tpl.outroTitle || '',
    outro_highlight: tpl.outroHighlight || '',
    outro_date: tpl.outroDate || '',
    width: tpl.width,
    height: tpl.height,
    fps: tpl.fps,
    duration_sec: Math.max(1, Number((meta.durationSec ?? 15).toFixed(2))),
    style_preset: tpl.stylePreset,
    style_crf: Math.round(tpl.styleCrf),
    style_duration_t: Number(tpl.styleDurationSec.toFixed(2)),
    main_preset: tpl.mainPreset,
    main_crf: Math.round(tpl.mainCrf),
    main_duration_t: Number(tpl.mainDurationSec.toFixed(2)),
    bg_mode: tpl.bgMode,
    motion_bg_style: tpl.motionBgStyle,
    motion_bg_base_color: tpl.motionBgBaseColor,
    motion_bg_accent_color: tpl.motionBgAccentColor,
    motion_bg_speed: Number(tpl.motionBgSpeed.toFixed(2)),
    motion_bg_intensity: Number(tpl.motionBgIntensity.toFixed(2)),
    custom_motion_py_snippet: meta.customMotionPySnippet || '',
    bg_fit: tpl.bgFit,
    bg_blur: tpl.bgBlur,
    bg_dim: Number(tpl.bgDim.toFixed(2)),
    card_rect: [layout.card.x, layout.card.y, layout.card.w, layout.card.h],
    card_radius: tpl.cardRadius,
    card_tint: tpl.cardTint,
    card_opacity: Number(tpl.cardOpacity.toFixed(2)),
    card_blur: tpl.cardBlur,
    card_border_opacity: Number(tpl.cardBorderOpacity.toFixed(2)),
    video_rect: [layout.video.x, layout.video.y, layout.video.w, layout.video.h],
    video_radius: tpl.videoRadius,
    video_fit: tpl.videoFit,
    video_frame_mode: tpl.videoFrameMode,
    video_zoom: Number(tpl.videoZoom.toFixed(2)),
    video_offset_x: tpl.videoOffsetX,
    video_offset_y: tpl.videoOffsetY,
    face_headroom_bias: Number(tpl.faceHeadroomBias.toFixed(2)),
    auto_face_scale_match: tpl.autoFaceScaleMatch,
    face_scale_mode: tpl.faceScaleMode,
    face_target_height_ratio: Number(tpl.faceTargetHeightRatio.toFixed(3)),
    face_min_zoom: Number(tpl.faceMinZoom.toFixed(2)),
    face_max_zoom: Number(tpl.faceMaxZoom.toFixed(2)),
    face_scale_sensitivity: Number(tpl.faceScaleSensitivity.toFixed(2)),
    face_transition_mode: tpl.faceTransitionMode,
    recorded_face_keyframes: meta.recordedFaceTrack?.keyframes ?? [],
    show_player_controls: tpl.showPlayerControls,
    device_label: tpl.deviceLabel,
    show_airplay_icon: tpl.showAirplayIcon,
    airplay_center: [layout.airplayCenter.x, layout.airplayCenter.y, layout.airplayCenter.r],
    controls_rect: [layout.controls.x, layout.controls.y, layout.controls.w, layout.controls.h],
    show_progress_bar: tpl.showProgressBar,
    progress_rect: [layout.progressBar.x, layout.progressBar.y, layout.progressBar.w, layout.progressBar.h],
    show_transport_buttons: tpl.showTransportButtons,
    is_paused_icon: tpl.isPausedIcon,
    play_center: [layout.playPauseCenter.x, layout.playPauseCenter.y],
    show_volume_slider: tpl.showVolumeSlider,
    volume_rect: [layout.volTrack.x, layout.volTrack.y, layout.volTrack.w, layout.volTrack.h],
    vol_icon_xs: [layout.volLowIconX, layout.volHighIconX],
    volume_level: Number(tpl.volumeLevel.toFixed(2)),
    control_color: tpl.controlColor,
    control_opacity: Number(tpl.controlOpacity.toFixed(2)),
    show_handle: tpl.showHandle,
    handle_text: tpl.handleText,
    handle_y: tpl.handleY,
    handle_size: tpl.handleSize,
    handle_spacing: tpl.handleSpacing,
    handle_color: tpl.handleColor,
    handle_opacity: Number(tpl.handleOpacity.toFixed(2)),
    eq_style: eq.style,
    eq_x_offset: Math.round(tpl.eqXOffset ?? 0),
    eq_center_x: Math.round(tpl.width / 2 + (tpl.eqXOffset ?? 0)),
    eq_y: Math.round(tpl.eqY),
    eq_scale: Number(tpl.eqScale.toFixed(2)),
    include_ass: burnEq,
    burn_eq_ass: burnEq,
    include_subtitles: burnSub,
    burn_subtitles: burnSub,
    ass_burn_mode: burnMode,
    audio_or_video_path: mainPath || meta.audioFilename || '',
    custom_bg_path: bgPath,
    main_video_path: mainPath,
    general_data_json_path: meta.faceJsonFilename || '',
    overlay_png_path: `temp_audio/${meta.overlayFilename || `${slug}_card_overlay_transparent.png`}`,
    eq_ass_path: burnEq ? `temp_audio/${assName}` : '',
    subtitle_ass_path: burnSub ? `temp_audio/${subName}` : '',
    merged_ass_path: burnEq && burnSub ? `temp_audio/${mergedName}` : '',
    output_mp4: meta.outputFilename || `${slug}_final_render.mp4`,
    work_dir: 'temp_audio',
    style_cache_dir: 'style_cache',
    fonts_dir: meta.fontsDir || 'fonts',
  };
}

function toPythonLiteral(obj: Record<string, unknown>): string {
  return JSON.stringify(obj, null, 2)
    .replace(/\btrue\b/g, 'True')
    .replace(/\bfalse\b/g, 'False')
    .replace(/\bnull\b/g, 'None');
}

/**
 * Generates the Windows PC Python render engine (`render_shorts.py`).
 */
export function generateWindowsRenderEngine(
  eq: EqualizerConfig,
  tpl: ShortsTemplateConfig,
  meta: ShortsExportMeta = {},
): string {
  const cfg = buildPythonConfigDict(eq, tpl, meta);
  const cacheName = buildStyleCacheFilename(tpl, meta.durationSec ?? 15);
  const burnEq = Boolean(cfg.burn_eq_ass);
  const burnSub = Boolean(cfg.burn_subtitles);
  const burnSummary =
    burnEq && burnSub
      ? `EQ + Subtitles (merged -> temp_audio/${meta.mergedAssFilename || 'merged_eq_and_subs.ass'})`
      : burnEq
        ? `EQ ONLY (-> temp_audio/${meta.assFilename || 'shorts_1080x1920_equalizer.ass'})`
        : burnSub
          ? `Subtitles ONLY (-> temp_audio/${meta.subtitleAssFilename || 'subtitle.ass'})`
          : 'NONE (both EQ & Subtitle burn turned OFF)';
  return `#!/usr/bin/env python3
"""
ASS EQ Studio — Windows PC Render Engine (${DEFAULT_WINDOWS_PY_FILENAME})
Synced automatically to your adjusted template settings.

Features:
  - App root anchored: style_cache/ and temp_audio/ ALWAYS resolve inside APP_ROOT (${meta.appRoot || 'folder containing run_pc.bat / this script'})
  - Reusable style cache key: style_cache/${cacheName}
  - Separate preset, CRF (default 30), and -t duration for Style and Main renders (default veryslow)
  - Main input video: ${cfg.main_video_path || '(none selected yet)'}
  - ASS burn mode: ${burnSummary}
  - Auto-extracts audio into temp_audio/ using ffmpeg -vn -c:a copy
  - Windows font loader + full AirPlay / Prev / Next / Volume icons
"""

# ── ADJUSTED SETTINGS TEMPLATE (auto-filled by ASS EQ Studio) ────────────────
CONFIG = ${toPythonLiteral(cfg)}

# ── UNIFIED RENDER ENGINE ────────────────────────────────────────────────────
${SHARED_PYTHON_ENGINE_BODY}

if __name__ == "__main__":
    out_file = run_shorts_render(CONFIG)
    print(f"Finished Windows render: {os.path.abspath(out_file)}")
`;
}

/**
 * Generates the Google Colab #@param render engine cell with full parity
 * (style cache, veryslow/CRF 30 defaults, -t timings, subtitle merging, GitHub clone).
 */
export function generateColabRenderEngine(
  eq: EqualizerConfig,
  tpl: ShortsTemplateConfig,
  meta: ShortsExportMeta = {},
): string {
  const cfg = buildPythonConfigDict(eq, tpl, meta);
  const motionStyles = [
    'ambient-pillar',
    'aurora-silk',
    'silver-mist',
    'floating-bokeh',
    'liquid-mesh',
    'starfield-drift',
    'rain-glass',
    'geometric-rings',
    'ember-rise',
    'synth-horizon',
  ];

  return `#@title ASS EQ Studio — Shorts Template Render Engine (Colab) { display-mode: "form" }
# Paste this single cell into Google Colab. Every input, cache, encode, and subtitle control is below.

#@markdown ### 1. GitHub Repo & Input Paths
clone_github_repo = False #@param {type:"boolean"}
github_repo_url = ${JSON.stringify(GITHUB_REPO_URL)} #@param {type:"string"}
main_video_path = ${JSON.stringify(meta.mainFilename || '')} #@param {type:"string"}
audio_or_video_path = ${JSON.stringify(meta.audioFilename || meta.mainFilename || '')} #@param {type:"string"}
custom_bg_path = ${JSON.stringify(meta.bgFilename || '')} #@param {type:"string"}
overlay_png_path = ${JSON.stringify(`temp_audio/${meta.overlayFilename || 'shorts_card_overlay_transparent.png'}`)} #@param {type:"string"}
eq_ass_path = ${JSON.stringify(tpl.showEqualizer && meta.includeAssInRender !== false ? `temp_audio/${meta.assFilename || 'shorts_1080x1920_equalizer.ass'}` : '')} #@param {type:"string"}
subtitle_ass_path = ${JSON.stringify(meta.includeSubtitlesInRender ? `temp_audio/${meta.subtitleAssFilename || 'subtitle.ass'}` : '')} #@param {type:"string"}
general_data_json_path = ${JSON.stringify(meta.faceJsonFilename || '')} #@param {type:"string"}
output_mp4 = ${JSON.stringify(meta.outputFilename || 'shorts_final_render.mp4')} #@param {type:"string"}
duration_sec = ${Math.max(1, Number((meta.durationSec ?? 15).toFixed(1)))} #@param {type:"number"}
fps = ${tpl.fps} #@param {type:"integer"}

#@markdown ### 2. Style Background Render (Cached in style_cache/ — reused if unchanged)
style_preset = ${JSON.stringify(tpl.stylePreset)} #@param ${JSON.stringify(X264_PRESETS)}
style_crf = ${Math.round(tpl.styleCrf)} #@param {type:"slider", min:0, max:51, step:1}
style_duration_t = ${Number(tpl.styleDurationSec.toFixed(2))} #@param {type:"number"}

#@markdown ### 3. Main Final Video Render
main_preset = ${JSON.stringify(tpl.mainPreset)} #@param ${JSON.stringify(X264_PRESETS)}
main_crf = ${Math.round(tpl.mainCrf)} #@param {type:"slider", min:0, max:51, step:1}
main_duration_t = ${Number(tpl.mainDurationSec.toFixed(2))} #@param {type:"number"}

#@markdown ### 4. Background Mode & Procedural Motion Graphics
bg_mode = ${JSON.stringify(tpl.bgMode)} #@param ["default", "motion", "custom"]
motion_bg_style = ${JSON.stringify(tpl.motionBgStyle)} #@param ${JSON.stringify(motionStyles)}
motion_bg_base_color = ${JSON.stringify(tpl.motionBgBaseColor)} #@param {type:"string"}
motion_bg_accent_color = ${JSON.stringify(tpl.motionBgAccentColor)} #@param {type:"string"}
motion_bg_speed = ${tpl.motionBgSpeed.toFixed(2)} #@param {type:"slider", min:0.2, max:2.5, step:0.05}
motion_bg_intensity = ${tpl.motionBgIntensity.toFixed(2)} #@param {type:"slider", min:0.2, max:1.5, step:0.05}
bg_blur = ${tpl.bgBlur} #@param {type:"slider", min:0, max:30, step:1}
bg_dim = ${tpl.bgDim.toFixed(2)} #@param {type:"slider", min:0, max:0.85, step:0.02}

#@markdown ### 5. Main Video Framing (Manual 1x-5x Zoom or Auto-Face JSON)
video_frame_mode = ${JSON.stringify(tpl.videoFrameMode)} #@param ["manual", "auto-face"]
video_fit = ${JSON.stringify(tpl.videoFit)} #@param ["cover", "contain"]
video_zoom = ${tpl.videoZoom.toFixed(2)} #@param {type:"slider", min:1.0, max:5.0, step:0.05}
video_offset_x = ${tpl.videoOffsetX} #@param {type:"slider", min:-100, max:100, step:2}
video_offset_y = ${tpl.videoOffsetY} #@param {type:"slider", min:-100, max:100, step:2}
face_headroom_bias = ${tpl.faceHeadroomBias.toFixed(2)} #@param {type:"slider", min:0.2, max:0.55, step:0.02}

#@markdown ### 6. Glass Card, Controls, EQ, Subtitles & Handle
card_opacity = ${tpl.cardOpacity.toFixed(2)} #@param {type:"slider", min:0.05, max:0.95, step:0.02}
card_blur = ${tpl.cardBlur} #@param {type:"slider", min:0, max:45, step:1}
card_tint = ${JSON.stringify(tpl.cardTint)} #@param {type:"string"}
device_label = ${JSON.stringify(tpl.deviceLabel)} #@param {type:"string"}
handle_text = ${JSON.stringify(tpl.handleText)} #@param {type:"string"}
include_ass = ${tpl.showEqualizer && meta.includeAssInRender !== false ? 'True' : 'False'} #@param {type:"boolean"}
include_subtitles = ${meta.includeSubtitlesInRender ? 'True' : 'False'} #@param {type:"boolean"}
show_preview_image = True #@param {type:"boolean"}
auto_download_mp4 = False #@param {type:"boolean"}

# ── UNIFIED RENDER ENGINE ────────────────────────────────────────────────────
${SHARED_PYTHON_ENGINE_BODY}

if clone_github_repo:
    repo_dir = Path("ASS---Template")
    if not repo_dir.exists():
        print(f"Cloning {github_repo_url} ...")
        subprocess.check_call(["git", "clone", "--depth", "1", github_repo_url, str(repo_dir)])
    else:
        print(f"Using existing clone at {repo_dir}")
    if not overlay_png_path or not os.path.exists(overlay_png_path):
        for candidate in repo_dir.rglob("*.png"):
            if "overlay" in candidate.name.lower():
                overlay_png_path = str(candidate)
                print(f"Found overlay PNG in repo: {overlay_png_path}")
                break

CONFIG = ${toPythonLiteral({ ...cfg, app_root: '' })}
CONFIG.update({
    "app_root": "",
    "main_video_path": main_video_path,
    "audio_or_video_path": audio_or_video_path,
    "custom_bg_path": custom_bg_path,
    "overlay_png_path": overlay_png_path,
    "eq_ass_path": eq_ass_path,
    "subtitle_ass_path": subtitle_ass_path,
    "burn_eq_ass": bool(include_ass),
    "burn_subtitles": bool(include_subtitles),
    "general_data_json_path": general_data_json_path,
    "output_mp4": output_mp4,
    "duration_sec": float(duration_sec),
    "fps": int(fps),
    "style_preset": style_preset,
    "style_crf": int(style_crf),
    "style_duration_t": float(style_duration_t),
    "main_preset": main_preset,
    "main_crf": int(main_crf),
    "main_duration_t": float(main_duration_t),
    "bg_mode": bg_mode,
    "motion_bg_style": motion_bg_style,
    "motion_bg_base_color": motion_bg_base_color,
    "motion_bg_accent_color": motion_bg_accent_color,
    "motion_bg_speed": float(motion_bg_speed),
    "motion_bg_intensity": float(motion_bg_intensity),
    "bg_blur": int(bg_blur),
    "bg_dim": float(bg_dim),
    "video_frame_mode": video_frame_mode,
    "video_fit": video_fit,
    "video_zoom": float(video_zoom),
    "video_offset_x": int(video_offset_x),
    "video_offset_y": int(video_offset_y),
    "face_headroom_bias": float(face_headroom_bias),
    "card_opacity": float(card_opacity),
    "card_blur": int(card_blur),
    "card_tint": card_tint,
    "device_label": device_label,
    "handle_text": handle_text,
    "include_ass": bool(include_ass),
    "include_subtitles": bool(include_subtitles),
})

if show_preview_image:
    try:
        from IPython.display import Image as IPyImage, display
        prev_bg = render_motion_bg_frame(CONFIG["width"], CONFIG["height"], 1.5, CONFIG).convert("RGBA")
        ov_tmp = Path("temp_audio/colab_preview_overlay.png")
        ov_tmp.parent.mkdir(parents=True, exist_ok=True)
        ov_use = CONFIG["overlay_png_path"] if CONFIG["overlay_png_path"] and os.path.exists(CONFIG["overlay_png_path"]) else build_card_overlay_png(str(ov_tmp), CONFIG)
        ov_img = Image.open(ov_use).convert("RGBA")
        comp = Image.alpha_composite(prev_bg, ov_img)
        comp_path = "temp_audio/colab_template_preview.png"
        comp.save(comp_path, "PNG")
        display(IPyImage(filename=comp_path, width=320))
    except Exception as _e:
        print("Preview skipped:", _e)

final_mp4 = run_shorts_render(CONFIG)
if auto_download_mp4:
    try:
        from google.colab import files
        files.download(final_mp4)
    except Exception as _e:
        print("Auto-download skipped:", _e)
`;
}
