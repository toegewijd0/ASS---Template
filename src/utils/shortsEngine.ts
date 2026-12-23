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
import random
import re
import shutil
import subprocess
import sys
import wave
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


def _ffprobe_duration(path):
    """Returns media duration in seconds via ffprobe, or 0.0 when unavailable."""
    try:
        if not path or not os.path.exists(path) or not shutil.which("ffprobe"):
            return 0.0
        pr = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
            capture_output=True, text=True,
        )
        return max(0.0, float(pr.stdout.strip().splitlines()[0]))
    except Exception:
        return 0.0


def _ffprobe_dims(path):
    """Returns (width, height) of a media file via ffprobe, or (0, 0)."""
    try:
        if not path or not os.path.exists(path) or not shutil.which("ffprobe"):
            return (0, 0)
        pr = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=width,height",
             "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
            capture_output=True, text=True,
        )
        vals = [ln.strip() for ln in pr.stdout.strip().splitlines() if ln.strip()]
        if len(vals) >= 2:
            return (int(float(vals[0])), int(float(vals[1])))
    except Exception:
        pass
    return (0, 0)


def _has_audio_stream(path):
    try:
        if not path or not os.path.exists(path) or not shutil.which("ffprobe"):
            return False
        pr = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "a",
             "-show_entries", "stream=index", "-of", "csv=p=0", str(path)],
            capture_output=True, text=True,
        )
        return bool(pr.stdout.strip())
    except Exception:
        return False


def _smoothstep_seg(t0, t1):
    """Smoothstep easing factor between two keyframe times (Premiere-style ease)."""
    span = max(1e-6, float(t1) - float(t0))
    k = f"clip((t-{float(t0):.6f})/{span:.6f},0,1)"
    return f"({k})^2*(3-2*({k}))"


def _build_keyframe_zoompan_exprs(kfs, transition_mode):
    """Builds piecewise zoom/cx/cy/headroom expressions over time.

    Every scene keyframe (time, zoom, face center, headroom) is interpolated
    toward the next one with a smoothstep ease (or stepped instantly for
    'cut' mode) - the same Premiere Pro keyframed Motion model used by the
    app preview, so the rendered framing matches the preview exactly.
    """
    n = len(kfs)
    if n == 0:
        return "1.0", "0.5", "0.5", "0.38"

    def lerp(getter, i):
        a = float(getter(kfs[i]))
        b = float(getter(kfs[i + 1]))
        if transition_mode == "smooth" and abs(b - a) > 1e-9:
            s = _smoothstep_seg(kfs[i]["t"], kfs[i + 1]["t"])
            return f"{a:.6f}+({b:.6f}-{a:.6f})*({s})"
        return f"{a:.6f}"

    def build(getter):
        expr = f"{float(getter(kfs[-1])):.6f}"
        for i in range(n - 2, -1, -1):
            expr = f"if(lt(t,{float(kfs[i + 1]['t']):.6f}),{lerp(getter, i)},{expr})"
        return expr

    return (
        build(lambda k: k["zoom"]),
        build(lambda k: k["cx"]),
        build(lambda k: k["cy"]),
        build(lambda k: k.get("headroom", 0.38)),
    )


def _subst_time_var(expr, fps):
    """Replaces the bare 't' variable with zoompan's (on/fps) frame clock."""
    return re.sub(r"\bt\b", f"(on/{max(1, int(fps))})", expr)


def _evaluate_keyframe_at_time(kfs, time_sec, transition_mode):
    """Evaluates (zoom, cx, cy, headroom) at a single timestamp matching _build_keyframe_zoompan_exprs."""
    if not kfs:
        return 1.0, 0.5, 0.5, 0.38
    t = float(time_sec)
    if t <= float(kfs[0]["t"]):
        k0 = kfs[0]
        return float(k0["zoom"]), float(k0["cx"]), float(k0["cy"]), float(k0.get("headroom", 0.38))
    for i in range(len(kfs) - 1):
        t0, t1 = float(kfs[i]["t"]), float(kfs[i + 1]["t"])
        if t < t1:
            a, b = kfs[i], kfs[i + 1]
            if transition_mode == "smooth" and t1 > t0:
                u = max(0.0, min(1.0, (t - t0) / (t1 - t0)))
                s = u * u * (3.0 - 2.0 * u)
                def _lr(key, default=0.0):
                    va, vb = float(a.get(key, default)), float(b.get(key, default))
                    return va + (vb - va) * s
                return _lr("zoom", 1.0), _lr("cx", 0.5), _lr("cy", 0.5), _lr("headroom", 0.38)
            return float(a["zoom"]), float(a["cx"]), float(a["cy"]), float(a.get("headroom", 0.38))
    kl = kfs[-1]
    return float(kl["zoom"]), float(kl["cx"]), float(kl["cy"]), float(kl.get("headroom", 0.38))


def _derive_project_id_from_main_video(main_video_path, fallback="default"):
    """Derives the temp project folder name from the directory containing the main video file."""
    raw = str(main_video_path or "").strip().replace("\\", "/")
    if raw and "/" in raw:
        parts = [pt for pt in raw.split("/") if pt]
        if len(parts) >= 2:
            parent = parts[-2]
            if parent and not re.match(r"^[A-Za-z]:$", parent) and parent not in (".", ".."):
                cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", parent).replace("..", "_").strip("._-")[:96]
                if cleaned:
                    return cleaned
    return re.sub(r"[^A-Za-z0-9._-]+", "_", str(fallback or "default")).replace("..", "_").strip("._-")[:96] or "default"


def _find_auto_json_path(search_dirs):
    """Finds a .json face-tracking file inside the given directories. Picks randomly if more than one exists."""
    seen = set()
    for d in search_dirs:
        if not d:
            continue
        p = Path(d)
        try:
            key = str(p.resolve())
        except Exception:
            key = str(p)
        if key in seen or not p.exists() or not p.is_dir():
            continue
        seen.add(key)
        candidates = sorted(
            [f for f in p.iterdir() if f.is_file() and f.suffix.lower() == ".json"],
            key=lambda x: x.name.lower(),
        )
        if not candidates:
            continue
        if len(candidates) == 1:
            print(f"[AUTO-JSON] Found 1 json file in {p} -> {candidates[0].name}")
            return str(candidates[0].resolve())
        picked = random.choice(candidates)
        print(f"[AUTO-JSON] Found {len(candidates)} json files in {p} -> randomly selected: {picked.name}")
        return str(picked.resolve())
    return ""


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

    if not _has_audio_stream(src):
        print(f"[AUDIO] Source has no audio stream -> skipping audio extract ({src.name})")
        return None

    ext_map = {"aac": ".m4a", "alac": ".m4a", "mp3": ".mp3", "opus": ".opus", "vorbis": ".ogg", "flac": ".flac"}
    ext = ext_map.get(codec, ".mka")
    out_audio = out_dir / f"{src.stem}_audio{ext}"
    cmd = ["ffmpeg", "-y", "-i", str(src), "-vn", "-map", "0:a:0", "-c:a", "copy", str(out_audio)]
    print("Running audio extract:", " ".join(cmd))
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        out_audio = out_dir / f"{src.stem}_audio.mka"
        fb = subprocess.run(["ffmpeg", "-y", "-i", str(src), "-vn", "-map", "0:a:0", "-c:a", "copy", str(out_audio)], capture_output=True, text=True)
        if fb.returncode != 0:
            print(f"[WARNING] Audio extract failed: {fb.stderr[-400:]}")
            return None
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


def _fmt_ass_time(sec):
    s = max(0.0, float(sec))
    cs = int(round(s * 100))
    hrs, rem = divmod(cs, 360000)
    mins, rem = divmod(rem, 6000)
    secs, csec = divmod(rem, 100)
    return f"{hrs}:{mins:02d}:{secs:02d}.{csec:02d}"


def _hex_to_ass_color(hex_str, opacity=1.0):
    r, g, b = _hex_rgb(hex_str or "#FFFFFF")
    alpha = max(0, min(255, int(round((1.0 - max(0.0, min(1.0, float(opacity)))) * 255))))
    return f"&H{alpha:02X}{b:02X}{g:02X}{r:02X}"


def apply_channel_handle_to_eq_ass(src_path, out_path, cfg, dur):
    """Writes/updates the Channel handle line inside an .ass file BEFORE merging.

    When cfg['show_handle'] is True -> active 'Dialogue:' line.
    When cfg['show_handle'] is False -> falls under 'Comment:' so it stays inside the .ass file.
    """
    if not src_path or not os.path.exists(src_path):
        return src_path
    txt = str(cfg.get("handle_text") or "").strip().replace("\r\n", "\\N").replace("\n", "\\N")
    if not txt:
        return src_path
    show = bool(cfg.get("show_handle", True))
    w = int(cfg.get("width", 1080))
    px = int(round(float(cfg.get("handle_x", w / 2.0))))
    py = int(round(float(cfg.get("handle_y", 1660))))
    end_str = _fmt_ass_time(max(0.5, float(dur or 90)))
    font = str(cfg.get("handle_font") or "Terminal Greek 737 (437G)").split(",")[0].strip().strip("'\"") or "Terminal Greek 737 (437G)"
    size = max(8, int(round(float(cfg.get("handle_size", 67)))))
    bold_flag = -1 if bool(cfg.get("handle_bold", True)) else 0
    spacing = round(float(cfg.get("handle_spacing", 0)), 1)
    primary_col = _hex_to_ass_color(cfg.get("handle_color", "#FFFFFF"), float(cfg.get("handle_opacity", 1.0)))
    style_line = f"Style: Channel,{font},{size},{primary_col},&H000000FF,&H00000000,&H00000000,{bold_flag},0,0,0,100,100,{spacing},0,1,2,2,2,10,10,10,1"
    ev_kind = "Dialogue" if show else "Comment"
    event_line = f"{ev_kind}: 0,0:00:00.00,{end_str},Channel,,0,0,0,,{{\\pos({px},{py})}}{txt}"

    raw_lines = Path(src_path).read_text(encoding="utf-8", errors="ignore").lstrip("\ufeff").replace("\r\n", "\n").split("\n")
    out = []
    sec = "none"
    inserted_style = False
    inserted_ev = False
    for raw in raw_lines:
        trimmed = raw.strip()
        low = trimmed.lower()
        if low in ("[v4+ styles]", "[v4 styles]"):
            sec = "styles"
            out.append(raw)
            continue
        if low == "[events]":
            if not inserted_style:
                out.append(style_line)
                out.append("")
                inserted_style = True
            sec = "events"
            out.append(raw)
            continue
        if trimmed.startswith("[") and trimmed.endswith("]"):
            sec = "other"
            out.append(raw)
            continue
        if sec == "styles" and re.match(r"^style:\s*channel\s*,", trimmed, re.I):
            if not inserted_style:
                out.append(style_line)
                inserted_style = True
            continue
        if sec == "events" and re.match(r"^(?:dialogue|comment):\s*\d+,[^,]*,[^,]*,channel\s*,", trimmed, re.I):
            if not inserted_ev:
                out.append(event_line)
                inserted_ev = True
            continue
        out.append(raw)
        if sec == "events" and low.startswith("format:") and not inserted_ev:
            out.append(event_line)
            inserted_ev = True

    if not inserted_style:
        ev_idx = next((i for i, ln in enumerate(out) if ln.strip().lower() == "[events]"), -1)
        if ev_idx >= 0:
            out.insert(ev_idx, "")
            out.insert(ev_idx, style_line)
        else:
            out.extend(["[V4+ Styles]", style_line])
    if not inserted_ev:
        out.append(event_line)

    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    Path(out_path).write_text("\n".join(out).rstrip("\n") + "\n", encoding="utf-8")
    print(f"[CHANNEL HANDLE] {'ACTIVE Dialogue' if show else 'DISABLED Comment'} -> '{txt}' at ({px},{py}) in {out_path}")
    return str(out_path)


def _extract_ass_playres(text, fallback_w, fallback_h):
    mx = re.search(r"^PlayResX:\s*(\d+)", text, re.M | re.I)
    my = re.search(r"^PlayResY:\s*(\d+)", text, re.M | re.I)
    px = max(1, int(mx.group(1))) if mx else int(fallback_w)
    py = max(1, int(my.group(1))) if my else int(fallback_h)
    return px, py


def _rescale_ass_pos_tags(event_line, sx, sy):
    if abs(sx - 1.0) <= 0.001 and abs(sy - 1.0) <= 0.001:
        return event_line
    def _repl_pos(m):
        return f"\\pos({float(m.group(1)) * sx:.1f},{float(m.group(2)) * sy:.1f})"
    def _repl_move(m):
        x1, y1, x2, y2 = float(m.group(1)) * sx, float(m.group(2)) * sy, float(m.group(3)) * sx, float(m.group(4)) * sy
        rest = m.group(5) or ""
        return f"\\move({x1:.1f},{y1:.1f},{x2:.1f},{y2:.1f}{rest})"
    s = re.sub(r"\\pos\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)", _repl_pos, event_line)
    s = re.sub(r"\\move\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(,[^)]*)?\)", _repl_move, s)
    return s


def _count_ass_events_by_kind(events):
    eq_n = ch_n = sub_n = 0
    for ln in events:
        if not ln.lower().startswith("dialogue:"):
            continue
        parts = ln.split(",", 9)
        if len(parts) < 10:
            continue
        st = parts[3].strip().lower()
        body = parts[9]
        if st == "channel":
            ch_n += 1
        elif r"\p1" in body or "audioeq" in st or st.startswith("eq"):
            eq_n += 1
        else:
            sub_n += 1
    return eq_n, ch_n, sub_n


def merge_ass_files(eq_path, sub_path, out_path, w, h):
    """Combines EQ .ass + Subtitle .ass into a single resolution-locked .ass file for reliable FFmpeg libass rendering.
    Automatically rescales Style definitions and \\pos/\\move tags when an input file uses a different PlayRes.
    """
    tw, th = max(1, int(w)), max(1, int(h))
    eq_raw = Path(eq_path).read_text(encoding="utf-8", errors="ignore") if eq_path and os.path.exists(eq_path) else ""
    sub_raw = Path(sub_path).read_text(encoding="utf-8", errors="ignore") if sub_path and os.path.exists(sub_path) else ""
    eq_px, eq_py = _extract_ass_playres(eq_raw, tw, th) if eq_raw else (tw, th)
    sub_px, sub_py = _extract_ass_playres(sub_raw, tw, th) if sub_raw else (tw, th)
    eq_styles, eq_events = _extract_ass_sections(eq_raw) if eq_raw else ([], [])
    sub_styles, sub_events = _extract_ass_sections(sub_raw) if sub_raw else ([], [])
    if not eq_events and not sub_events:
        print(f"[MERGE .ASS] Warning: both inputs have 0 events (eq='{eq_path}', sub='{sub_path}').")
        return None
    eq_sx, eq_sy = tw / float(eq_px), th / float(eq_py)
    sub_sx, sub_sy = tw / float(sub_px), th / float(sub_py)
    eq_styles = [_rescale_ass_style_line(ln, eq_sx, eq_sy) for ln in eq_styles]
    sub_styles = [_rescale_ass_style_line(ln, sub_sx, sub_sy) for ln in sub_styles]
    eq_events = [_rescale_ass_pos_tags(ln, eq_sx, eq_sy) for ln in eq_events]
    sub_events = [_rescale_ass_pos_tags(ln, sub_sx, sub_sy) for ln in sub_events]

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
        f"PlayResX: {tw}",
        f"PlayResY: {th}",
        f"LayoutResX: {tw}",
        f"LayoutResY: {th}",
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
    n_eq, n_ch, n_sub = _count_ass_events_by_kind(eq_events + sub_events)
    scale_note = ""
    if (eq_px, eq_py) != (tw, th) or (sub_px, sub_py) != (tw, th):
        scale_note = f" [rescaled eq {eq_px}x{eq_py}, sub {sub_px}x{sub_py} -> {tw}x{th}]"
    print(f"[MERGE .ASS] EQ={n_eq} | Channel={n_ch} | SUB={n_sub} active Dialogue(s){scale_note} -> {out_path}")
    return out_path


_ASS_DRAW_CMD_RE = re.compile(r"([a-zA-Z]+|-?\d+(?:\.\d+)?)")


def _shift_ass_drawing_payload(payload, dx, dy):
    """Shifts every (x, y) coordinate pair inside an ASS \\p1 vector path by (+dx, +dy)."""
    tokens = _ASS_DRAW_CMD_RE.findall(payload)
    out = []
    cmd = ""
    nums = []

    def _flush():
        if not cmd:
            return
        if not nums:
            out.append(cmd)
            return
        if cmd.lower() in ("m", "n", "l", "b", "s"):
            shifted = []
            for idx, val in enumerate(nums):
                v = float(val) + (dx if idx % 2 == 0 else dy)
                iv = int(round(v))
                shifted.append(str(iv) if abs(v - iv) < 1e-4 else f"{v:.1f}")
            out.append(cmd + " " + " ".join(shifted))
        else:
            out.append(cmd + " " + " ".join(nums))
        nums.clear()

    for tok in tokens:
        if tok[0].isalpha():
            _flush()
            cmd = tok
        else:
            nums.append(tok)
    _flush()
    return " ".join(out)


def normalize_eq_ass_an5_to_an7(src_path, out_path):
    """Rewrites legacy \\an5\\pos(X,Y)\\p1 vector drawing lines (which Linux libass shifts left
    when coordinates are negative) into \\an7\\pos(0,0)\\p1 with absolute positive coordinates.
    Already-normalized \\an7\\pos(0,0) files are left completely untouched.
    """
    if not src_path or not os.path.exists(src_path):
        return src_path
    text = Path(src_path).read_text(encoding="utf-8", errors="ignore")
    lines = text.replace("\r\n", "\n").split("\n")
    converted = 0
    out_lines = []
    for ln in lines:
        if not ln.startswith(("Dialogue:", "Comment:")) or r"\p1" not in ln or r"\an5" not in ln:
            out_lines.append(ln)
            continue
        parts = ln.split(",", 9)
        if len(parts) < 10:
            out_lines.append(ln)
            continue
        body = parts[9]
        m_pos = re.search(r"\\pos\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)", body)
        if not m_pos:
            out_lines.append(ln)
            continue
        dx, dy = float(m_pos.group(1)), float(m_pos.group(2))
        segments = re.split(r"(\{[^}]*\})", body)
        in_draw = False
        changed_line = False
        new_segs = []
        for seg in segments:
            if seg.startswith("{") and seg.endswith("}"):
                s2 = seg
                if r"\an5" in s2:
                    s2 = s2.replace(r"\an5", r"\an7")
                    changed_line = True
                if re.search(r"\\pos\(", s2):
                    s2 = re.sub(r"\\pos\([^)]*\)", r"\\pos(0,0)", s2)
                    changed_line = True
                if re.search(r"\\p[1-9]\d*", s2):
                    in_draw = True
                elif re.search(r"\\p0\b", s2):
                    in_draw = False
                new_segs.append(s2)
            else:
                if in_draw and seg.strip():
                    new_segs.append(_shift_ass_drawing_payload(seg, dx, dy))
                    changed_line = True
                else:
                    new_segs.append(seg)
        if changed_line:
            parts[9] = "".join(new_segs)
            out_lines.append(",".join(parts))
            converted += 1
        else:
            out_lines.append(ln)

    if converted == 0:
        if os.path.abspath(str(src_path)) != os.path.abspath(str(out_path)):
            Path(out_path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(str(src_path), str(out_path))
            return str(out_path)
        return str(src_path)

    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    Path(out_path).write_text("\n".join(out_lines), encoding="utf-8")
    print(f"[EQ LIBASS FIX] Normalized {converted} \\an5\\pos(x,y) vector line(s) -> \\an7\\pos(0,0) absolute coords -> {out_path}")
    return str(out_path)


def _resolve_fonts_dir(cfg, app_root):
    raw_fonts = str(cfg.get("fonts_dir") or "fonts").strip()
    if os.name != "nt" and re.match(r"^[a-zA-Z]:[\\/]", raw_fonts):
        cand = app_root / "fonts"
        cand.mkdir(parents=True, exist_ok=True)
        return cand
    p = Path(raw_fonts) if Path(raw_fonts).is_absolute() else (app_root / raw_fonts)
    p.mkdir(parents=True, exist_ok=True)
    return p


# ── SUBS & EQ PIPELINE (EQ .ass + Gemini SRT + JSON->SRT + subtitle.ass + Merge) ──

BUILT_IN_SUBTITLE_STYLES_PY = {
    "Shorts Bold White": {
        "style_name": "ShortsSub",
        "play_res_x": 1080,
        "play_res_y": 1920,
        "style_lines": [
            "Style: ShortsSub,Arial,62,&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,2,60,60,640,1"
        ],
    },
    "Editorial Gold": {
        "style_name": "EditorialGold",
        "play_res_x": 1080,
        "play_res_y": 1920,
        "style_lines": [
            "Style: EditorialGold,Georgia,56,&H00CDE3ED,&H006BB8F6,&H00121010,&H90000000,0,0,0,0,100,100,1.5,0,1,3,2,2,68,68,645,1"
        ],
    },
}


def _hex_ass_bgr(h):
    r, g, b = _hex_rgb(h)
    return f"&H{b:02X}{g:02X}{r:02X}&"


def _hex_ass_style_col(h, op_pct):
    r, g, b = _hex_rgb(h)
    a = int(round(((100.0 - max(0.0, min(100.0, float(op_pct)))) / 100.0) * 255.0))
    return f"&H{a:02X}{b:02X}{g:02X}{r:02X}"


def _q_step(v, step):
    s = max(1, int(step))
    return int(round(v / s) * s)


def _fmt_srt_time(seconds):
    total_ms = max(0, int(round(float(seconds) * 1000.0)))
    s, ms = divmod(total_ms, 1000)
    m, s = divmod(s, 60)
    h, m = divmod(m, 60)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def _rect_path_ass(x, y, w, h, r):
    r = max(0, min(int(r), min(int(w), int(h)) // 2))
    x2, y2 = x + w, y + h
    if r <= 1:
        return f"m {x} {y} l {x2} {y} {x2} {y2} {x} {y2}"
    k = max(1, int(round(r * 0.45)))
    return (
        f"m {x+r} {y} l {x2-r} {y} b {x2-k} {y} {x2} {y+k} {x2} {y+r} "
        f"l {x2} {y2-r} b {x2} {y2-k} {x2-k} {y2} {x2-r} {y2} "
        f"l {x+r} {y2} b {x+k} {y2} {x} {y2-k} {x} {y2-r} "
        f"l {x} {y+r} b {x} {y+k} {x+k} {y} {x+r} {y}"
    )


def _horizon_line_ass(ox, half_span, cy, half_thick, step):
    xl, xr = _q_step(ox - half_span, step), _q_step(ox + half_span, step)
    ml, mr = _q_step(ox - half_span * 0.42, step), _q_step(ox + half_span * 0.42, step)
    yt, yb, yc = _q_step(cy - half_thick, step), _q_step(cy + half_thick, step), _q_step(cy, step)
    return f"m {xl} {yc} b {ml} {yt} {mr} {yt} {xr} {yc} b {mr} {yb} {ml} {yb} {xl} {yc}"


def generate_eq_ass_from_audio(audio_src, out_ass_path, cfg, dur_hint=0.0):
    """Analyzes audio via FFmpeg + NumPy FFT and writes a resolution-locked EQ .ass file
    (plus the Channel handle line as Dialogue or Comment based on show_handle).
    """
    if not audio_src or not os.path.exists(audio_src):
        print("[EQ GEN] No audio/video source found — skipping EQ .ass generation.")
        return ""
    if not _has_audio_stream(audio_src):
        print(f"[EQ GEN] Source has no audio stream ({audio_src}) — skipping EQ .ass generation.")
        return ""

    out_p = Path(out_ass_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)
    wav_path = out_p.parent / "_eq_analysis.wav"
    sr = 44100
    subprocess.check_call(
        ["ffmpeg", "-y", "-i", str(audio_src), "-vn", "-ac", "1", "-ar", str(sr), "-f", "wav", str(wav_path)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    with wave.open(str(wav_path), "rb") as wf:
        samples = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
        sr = wf.getframerate()

    if len(samples) == 0:
        print("[EQ GEN] Decoded audio is empty.")
        return ""

    total_dur = len(samples) / float(sr)
    cap_dur = float(dur_hint) if dur_hint and float(dur_hint) > 0.2 else total_dur
    t0 = max(0.0, min(total_dur, float(cfg.get("eq_trim_start", 0.0) or 0.0)))
    raw_end = float(cfg.get("eq_trim_end", 0.0) or 0.0)
    full_end = min(total_dur, cap_dur)
    if raw_end > 0 and (bool(cfg.get("eq_respect_trim_end", False)) or raw_end >= full_end - 0.5):
        t1 = max(t0 + 0.2, min(total_dur, raw_end))
    else:
        if raw_end > 0 and raw_end < full_end - 0.5:
            print(f"[EQ GEN] Ignoring short eq_trim_end={raw_end:.2f}s (< video dur {full_end:.2f}s) so EQ spans the full video. Set eq_respect_trim_end=True to trim early.")
        t1 = max(t0 + 0.2, full_end)

    eq_fps = max(5.0, float(cfg.get("eq_fps", 20) or 20))
    band_count = max(8, min(64, int(cfg.get("eq_band_count", 52) or 52)))
    min_freq = max(20.0, float(cfg.get("eq_min_freq", 60) or 60))
    max_freq = min(sr * 0.49, max(min_freq + 200.0, float(cfg.get("eq_max_freq", 14000) or 14000)))
    sensitivity = max(0.1, float(cfg.get("eq_sensitivity", 1.25) or 1.25))
    noise_gate = max(0.0, min(0.9, float(cfg.get("eq_noise_gate", 0.04) or 0.0)))
    attack = max(0.05, min(1.0, float(cfg.get("eq_attack", 0.65) or 0.65)))
    release = max(0.05, min(1.0, float(cfg.get("eq_release", 0.22) or 0.22)))

    fft_size = 2048
    win = np.hanning(fft_size).astype(np.float32)
    n_frames = max(1, int(math.floor((t1 - t0) * eq_fps)))
    edges = np.geomspace(min_freq, max_freq, band_count + 1)
    prev = np.zeros(band_count, dtype=np.float32)
    peaks = np.zeros(band_count, dtype=np.float32)
    frames = []
    for fi in range(n_frames):
        cur_t = t0 + fi / eq_fps
        center = int(cur_t * sr)
        start = center - fft_size // 2
        chunk = np.zeros(fft_size, dtype=np.float32)
        s0, s1 = max(0, start), min(len(samples), start + fft_size)
        if s1 > s0:
            chunk[s0 - start : s1 - start] = samples[s0:s1]
        spec = np.abs(np.fft.rfft(chunk * win)) / (fft_size * 0.25)
        vals = np.zeros(band_count, dtype=np.float32)
        for b in range(band_count):
            lo = max(1, int(edges[b] * fft_size / sr))
            hi = max(lo + 1, min(len(spec), int(math.ceil(edges[b + 1] * fft_size / sr))))
            raw_v = float(np.sqrt(np.mean(spec[lo:hi] ** 2)))
            norm_b = b / max(1, band_count - 1)
            tilt = 1.0 + (norm_b ** 1.1) * 4.6
            v = raw_v * tilt * sensitivity
            v = max(0.0, min(1.0, (v - noise_gate) / max(0.01, 1.0 - noise_gate)))
            smooth = v * attack + prev[b] * (1.0 - attack) if v >= prev[b] else v * (1.0 - release) + prev[b] * release
            prev[b] = smooth
            peaks[b] = max(smooth, peaks[b] - 0.025)
            vals[b] = smooth
        frames.append((cur_t, vals.copy(), peaks.copy()))

    w, h = int(cfg["width"]), int(cfg["height"])
    scale_factor = max(0.25, float(cfg.get("eq_scale", 0.68) or 0.68))
    target_x = int(round(w / 2.0 + float(cfg.get("eq_x_offset", 0) or 0)))
    target_y = int(round(float(cfg.get("eq_y", int(h * 0.72)) or int(h * 0.72))))
    qstep = max(1, int(cfg.get("eq_quantize_step", 2) or 2))
    bw = max(2, _q_step(float(cfg.get("eq_bar_width", 8) or 8) * scale_factor, qstep))
    gap = max(0, _q_step(float(cfg.get("eq_bar_gap", 5) or 5) * scale_factor, qstep))
    mxh = max(10, int(round(float(cfg.get("eq_max_height", 140) or 140) * scale_factor)))
    mnh = max(2, int(round(float(cfg.get("eq_min_height", 8) or 8) * scale_factor)))
    corner_radius = max(0, int(cfg.get("eq_corner_radius", 4) or 0))
    radial_inner_r = float(cfg.get("eq_radial_inner_radius", 180) or 180)
    eq_style = str(cfg.get("eq_style", "horizon") or "horizon")
    show_horizon = bool(cfg.get("eq_show_horizon_line", True))
    use_secondary = bool(cfg.get("eq_use_secondary_color", True))
    primary_color = str(cfg.get("eq_primary_color", "#FFFFFF") or "#FFFFFF")
    secondary_color = str(cfg.get("eq_secondary_color", "#F6B86B") or "#F6B86B")
    border_color = str(cfg.get("eq_border_color", "#000000") or "#000000")
    border_width = float(cfg.get("eq_border_width", 0.0) or 0.0)
    blur_amount = float(cfg.get("eq_blur", 0.6) or 0.0)
    opacity_pct = float(cfg.get("eq_opacity", 100) or 100)
    style_name = "".join(c for c in str(cfg.get("eq_style_name", "AudioEQ") or "AudioEQ") if c.isalnum() or c in "_-") or "AudioEQ"
    ass_layer = int(cfg.get("eq_layer", 0) or 0)
    export_mode = str(cfg.get("eq_export_mode", "compact") or "compact")
    merge_identical = bool(cfg.get("eq_merge_identical", True))
    time_offset = float(cfg.get("eq_time_offset", 0.0) or 0.0)

    total_w = band_count * bw + max(0, band_count - 1) * gap
    ox, oy = target_x, target_y
    left0 = -total_w / 2.0
    p_ass, s_ass, b_ass = _hex_ass_bgr(primary_color), _hex_ass_bgr(secondary_color), _hex_ass_bgr(border_color)
    alpha_int = int(round(((100.0 - max(0.0, min(100.0, opacity_pct))) / 100.0) * 255.0))
    alpha_tag = f"\\1a&H{alpha_int:02X}&" if alpha_int > 0 else ""
    blur_tag = f"\\blur{blur_amount:.1f}" if blur_amount > 0 else ""
    sec_blur = f"\\blur{max(1.2, blur_amount * 1.6):.1f}" if eq_style == "horizon" else blur_tag
    bc_tag = f"\\3c{b_ass}" if border_width > 0 else ""
    # Use \an7\pos(0,0) with absolute positive coordinates (identical to Studio App)
    # so Linux libass never shifts bounding boxes left!
    base_tags = f"\\an7\\pos(0,0)\\bord{border_width}{bc_tag}{blur_tag}{alpha_tag}\\shad0"
    sec_tags = f"\\an7\\pos(0,0)\\bord{border_width}{bc_tag}{sec_blur}{alpha_tag}\\shad0"
    style_line = f"Style: {style_name},Arial,20,{_hex_ass_style_col(primary_color, opacity_pct)},&H000000FF,{_hex_ass_style_col(border_color, opacity_pct)},&H00000000,0,0,0,0,100,100,0,0,1,{border_width},0,7,0,0,0,1"

    header = [
        "[Script Info]",
        "; Generated by ASS EQ Studio (Colab EQ .ass Engine)",
        "ScriptType: v4.00+",
        f"PlayResX: {w}",
        f"PlayResY: {h}",
        f"LayoutResX: {w}",
        f"LayoutResY: {h}",
        "WrapStyle: 0",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        style_line,
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]

    fd = 1.0 / eq_fps
    t_base = frames[0][0] if frames else 0.0
    entries = []
    for t_cur, vals, pks in frames:
        prim, sec = [], []
        if eq_style == "horizon":
            pr = max(corner_radius, bw // 2)
            base_y = _q_step(-6 * scale_factor, qstep)
            for i in range(band_count):
                bh = max(bw, _q_step(mnh + vals[i] * (mxh - mnh), qstep))
                bx = _q_step(ox + left0 + i * (bw + gap), qstep)
                by = _q_step(oy + base_y - bh, qstep)
                prim.append(_rect_path_ass(bx, by, bw, bh, pr))
            if show_horizon:
                sec.append(_horizon_line_ass(ox, total_w * 0.56, _q_step(oy + 14 * scale_factor, qstep), max(1.5, 3.5 * scale_factor), qstep))
        elif eq_style in ("bars", "peaks"):
            by = mxh // 2
            for i in range(band_count):
                bh = max(mnh, _q_step(mnh + vals[i] * (mxh - mnh), qstep))
                bx = _q_step(ox + left0 + i * (bw + gap), qstep)
                prim.append(_rect_path_ass(bx, _q_step(oy + by - bh, qstep), bw, bh, corner_radius))
                if eq_style == "peaks" and use_secondary:
                    ch_p = max(3, min(8, int(round(bw * 0.32))))
                    py = _q_step(oy + by - max(mnh, pks[i] * mxh) - ch_p - 4, qstep)
                    sec.append(_rect_path_ass(bx, py, bw, ch_p, min(2, corner_radius)))
            if show_horizon:
                sec.append(_horizon_line_ass(ox, total_w * 0.54, oy + by + 12, 2.5, qstep))
        elif eq_style == "mirror":
            for i in range(band_count):
                bh = max(mnh, _q_step(mnh + vals[i] * (mxh - mnh), qstep))
                hh = max(2, bh // 2)
                bx = _q_step(ox + left0 + i * (bw + gap), qstep)
                prim.append(_rect_path_ass(bx, _q_step(oy - hh, qstep), bw, hh * 2, corner_radius))
                if use_secondary:
                    ch_p = max(2, min(6, int(round(bw * 0.25))))
                    ph = max(hh, _q_step(pks[i] * (mxh / 2.0), qstep))
                    sec.append(_rect_path_ass(bx, oy - ph - ch_p - 3, bw, ch_p, 1))
                    sec.append(_rect_path_ass(bx, oy + ph + 3, bw, ch_p, 1))
            if show_horizon:
                sec.append(_horizon_line_ass(ox, total_w * 0.54, oy, 2, qstep))
        elif eq_style == "diamonds":
            for i in range(band_count):
                cx_d = _q_step(ox + left0 + i * (bw + gap) + bw / 2.0, qstep)
                hh = max(mnh // 2, _q_step((mnh + vals[i] * (mxh - mnh)) / 2.0, qstep))
                hw = max(3, _q_step(bw * 0.65, qstep))
                prim.append(f"m {cx_d} {oy - hh} l {cx_d + hw} {oy} {cx_d} {oy + hh} {cx_d - hw} {oy}")
                if use_secondary:
                    dr = 3
                    py_d = _q_step(pks[i] * (mxh / 2.0) + 10, qstep)
                    sec.append(f"m {cx_d} {oy - py_d - dr} l {cx_d + dr} {oy - py_d} {cx_d} {oy - py_d + dr} {cx_d - dr} {oy - py_d}")
                    sec.append(f"m {cx_d} {oy + py_d - dr} l {cx_d + dr} {oy + py_d} {cx_d} {oy + py_d + dr} {cx_d - dr} {oy + py_d}")
            if show_horizon:
                sec.append(_horizon_line_ass(ox, total_w * 0.55, oy, 2, qstep))
        elif eq_style == "waveform":
            by = oy + mxh // 2
            pts = [
                (_q_step(ox + left0 + (0 if band_count <= 1 else i / float(band_count - 1) * total_w), qstep),
                 _q_step(by - max(mnh, mnh + vals[i] * (mxh - mnh)), qstep))
                for i in range(band_count)
            ]
            if len(pts) >= 2:
                prim.append(" ".join([f"m {pts[0][0]} {_q_step(by, qstep)}"] + [f"l {px} {py}" for px, py in pts] + [f"l {pts[-1][0]} {_q_step(by, qstep)}"]))
                if use_secondary:
                    st_r = 3
                    rib = [f"m {pts[0][0]} {pts[0][1] - st_r}"] + [f"l {px} {py - st_r}" for px, py in pts] + [f"l {px} {py + st_r}" for px, py in reversed(pts)]
                    sec.append(" ".join(rib))
        else:
            ir = max(120 if eq_style == "arc" else 30, int(round(radial_inner_r * scale_factor)))
            hw = max(1.5, bw * (0.45 if eq_style == "arc" else 0.42))
            for i in range(band_count):
                ang = (
                    (-math.pi / 2 - math.pi * 0.34 + i / max(1, band_count - 1) * math.pi * 0.68)
                    if eq_style == "arc"
                    else (i / max(1, band_count) * math.pi * 2 - math.pi / 2)
                )
                cs, sn = math.cos(ang), math.sin(ang)
                px_r, py_r = -sn * hw, cs * hw
                sy_r = ir * 0.72 if eq_style == "arc" else 0
                out_r = ir + max(mnh, mnh + vals[i] * mxh * (0.78 if eq_style == "arc" else 0.65))
                prim.append(
                    f"m {_q_step(ox + cs*ir+px_r, qstep)} {_q_step(oy + sn*ir+py_r+sy_r, qstep)} "
                    f"l {_q_step(ox + cs*out_r+px_r, qstep)} {_q_step(oy + sn*out_r+py_r+sy_r, qstep)} "
                    f"{_q_step(ox + cs*out_r-px_r, qstep)} {_q_step(oy + sn*out_r-py_r+sy_r, qstep)} "
                    f"{_q_step(ox + cs*ir-px_r, qstep)} {_q_step(oy + sn*ir-py_r+sy_r, qstep)}"
                )
        p_str, s_str = " ".join(prim), " ".join(sec)
        st_sec = time_offset + (t_cur - t_base)
        en_sec = st_sec + fd
        if export_mode == "compact" and merge_identical and entries and entries[-1][2] == p_str and entries[-1][3] == s_str:
            entries[-1][1] = en_sec
        else:
            entries.append([st_sec, en_sec, p_str, s_str])

    events = []
    for st_s, en_s, p_str, s_str in entries:
        ss, es = _fmt_ass_time(st_s), _fmt_ass_time(en_s)
        events.append(f"Dialogue: {ass_layer},{ss},{es},{style_name},,0,0,0,eq-main,{{{base_tags}\\1c{p_ass}\\p1}}{p_str}{{\\p0}}")
        if s_str:
            events.append(f"Dialogue: {ass_layer+1},{ss},{es},{style_name},,0,0,0,eq-peak,{{{sec_tags}\\1c{s_ass}\\p1}}{s_str}{{\\p0}}")

    out_p.write_text("\n".join(header + events) + "\n", encoding="utf-8")
    try:
        wav_path.unlink(missing_ok=True)
    except Exception:
        pass
    apply_channel_handle_to_eq_ass(str(out_p), str(out_p), cfg, max(cap_dur, t1))
    print(f"[EQ GEN] Generated {len(events)} EQ events ({eq_style}, {band_count} bands, \\an7\\pos(0,0) center=({ox},{oy}), scale={scale_factor:.2f}) -> {out_p}")
    return str(out_p)


def _cues_to_srt_text(cues):
    blocks = []
    for idx, c in enumerate(cues, start=1):
        blocks.append(f"{idx}\n{_fmt_srt_time(c['start_sec'])} --> {_fmt_srt_time(c['end_sec'])}\n{c['text']}")
    return "\n\n".join(blocks) + ("\n" if blocks else "")


def _normalize_gemini_segments_to_srt(raw_json_text, max_duration_sec=None):
    """Exact Python port of normalizeGeminiSegmentsToSrt from geminiSrtHelpers.ts."""
    cleaned = str(raw_json_text or "").strip()
    cleaned = re.sub(r"^\x60{3}(?:json)?\s*", "", cleaned, flags=re.I)
    cleaned = re.sub(r"\s*\x60{3}$", "", cleaned).strip()
    if not cleaned:
        return [], "", 0
    try:
        parsed = json.loads(cleaned)
    except Exception:
        raise ValueError("Gemini returned malformed JSON for subtitle timings. Please try again.")
    if isinstance(parsed, list):
        items = parsed
    elif isinstance(parsed, dict) and isinstance(parsed.get("segments"), list):
        items = parsed["segments"]
    else:
        items = []

    cap = float(max_duration_sec) if max_duration_sec and float(max_duration_sec) > 0 else None
    valid = []
    for item in items:
        if not isinstance(item, dict):
            continue
        text = re.sub(r"\s+", " ", str(item.get("text") or "")).strip()
        try:
            st = float(item.get("start_sec", item.get("start")))
            en = float(item.get("end_sec", item.get("end")))
        except Exception:
            continue
        if not text or not math.isfinite(st) or not math.isfinite(en):
            continue
        st = max(0.0, st)
        en = max(st + 0.15, en)
        if cap is not None:
            if st >= cap:
                continue
            en = min(cap, en)
            if en - st < 0.08:
                continue
        valid.append({"start_sec": st, "end_sec": en, "text": text})

    valid.sort(key=lambda x: x["start_sec"])
    cues = []
    for c in valid:
        if cues:
            prev = cues[-1]
            if c["start_sec"] < prev["end_sec"]:
                if c["start_sec"] > prev["start_sec"] + 0.15:
                    prev["end_sec"] = round(c["start_sec"] - 0.02, 3)
                else:
                    c["start_sec"] = round(prev["end_sec"] + 0.02, 3)
                    c["end_sec"] = max(c["start_sec"] + 0.15, c["end_sec"])
        if cap is not None and c["start_sec"] >= cap:
            continue
        cues.append({
            "start_sec": round(c["start_sec"], 3),
            "end_sec": round(min(cap, c["end_sec"]) if cap is not None else c["end_sec"], 3),
            "text": c["text"],
        })
    return cues, _cues_to_srt_text(cues), len(cues)


def _get_colab_gemini_api_key():
    key = (os.environ.get("GEMINI_API_KEY") or "").strip()
    if key:
        return key
    try:
        from google.colab import userdata
        val = userdata.get("GEMINI_API_KEY")
        if val and str(val).strip():
            return str(val).strip()
    except Exception:
        pass
    return ""


def generate_srt_via_gemini(media_path, out_srt_path, language="auto", model_name="gemini-2.5-flash"):
    """Mirrors the app's /api/generate-srt-gemini endpoint inside Colab:
    1. Extracts compact 16 kHz mono 48 kbps MP3 via FFmpeg.
    2. Reads GEMINI_API_KEY from env or Colab Secrets (userdata).
    3. Calls Gemini via google-genai SDK with structured JSON schema.
    4. Normalizes cues to monotonic, non-overlapping SRT and saves to work_dir/subtitle.srt.
    """
    if not media_path or not os.path.exists(media_path):
        raise FileNotFoundError(f"Media file not found for Gemini SRT generation: {media_path}")

    api_key = _get_colab_gemini_api_key()
    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY not found. In Google Colab, click the key icon (Secrets) on the left sidebar, "
            "add a secret named GEMINI_API_KEY (free key from Google AI Studio), enable notebook access, and re-run."
        )

    out_p = Path(out_srt_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)
    dur = _ffprobe_duration(media_path) or None
    tmp_mp3 = out_p.parent / "_gemini_srt_audio.mp3"
    conv = subprocess.run(
        ["ffmpeg", "-y", "-i", str(media_path), "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", "-f", "mp3", str(tmp_mp3)],
        capture_output=True, text=True,
    )
    if conv.returncode != 0 or not tmp_mp3.exists() or tmp_mp3.stat().st_size == 0:
        raise RuntimeError("Could not extract audio track from media for Gemini transcription.")

    max_bytes = 18 * 1024 * 1024
    if tmp_mp3.stat().st_size > max_bytes:
        tmp_mp3.unlink(missing_ok=True)
        raise RuntimeError("Audio exceeds 18 MB limit for single-shot Gemini transcription. Trim the clip shorter.")

    audio_bytes = tmp_mp3.read_bytes()
    try:
        tmp_mp3.unlink(missing_ok=True)
    except Exception:
        pass

    try:
        from google import genai
        from google.genai import types as gtypes
    except ImportError:
        print("[GEMINI SRT] Installing google-genai SDK...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "google-genai"])
        from google import genai
        from google.genai import types as gtypes

    safe_lang = re.sub(r"[^a-zA-Z0-9\s\-()]", "", str(language or "auto")).strip()[:40]
    dur_note = f" Total audio duration is {dur:.2f} seconds." if dur else ""
    lang_note = (
        f" Expected primary spoken language: {safe_lang}. Keep transcript in that language."
        if safe_lang and safe_lang.lower() != "auto"
        else " Transcribe verbatim in the original spoken language(s)."
    )
    prompt_text = (
        "Transcribe all spoken dialogue in this audio into subtitle segments with accurate start_sec and end_sec timestamps in seconds."
        f"{dur_note}{lang_note} "
        "Break lines into short readable subtitle cues (roughly 2 to 6 seconds each, natural phrase breaks). "
        "Skip pure silence or instrumental music with no speech. If there is no speech at all, return []."
    )

    print(f"[GEMINI SRT] Transcribing {Path(media_path).name} ({model_name}, lang={safe_lang or 'auto'})...")
    client = genai.Client(api_key=api_key)
    resp = client.models.generate_content(
        model=model_name,
        contents=[
            gtypes.Part.from_bytes(data=audio_bytes, mime_type="audio/mp3"),
            prompt_text,
        ],
        config=gtypes.GenerateContentConfig(
            system_instruction=(
                "You are a precise audio subtitle transcriber. Return ONLY a JSON array of subtitle segments "
                "with accurate monotonic numeric timestamps start_sec and end_sec (in seconds) and verbatim text. "
                "Never hallucinate words during silence."
            ),
            response_mime_type="application/json",
            response_schema={
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "start_sec": {"type": "NUMBER"},
                        "end_sec": {"type": "NUMBER"},
                        "text": {"type": "STRING"},
                    },
                    "required": ["start_sec", "end_sec", "text"],
                },
            },
        ),
    )

    raw_text = getattr(resp, "text", None) or "[]"
    cues, srt_text, count = _normalize_gemini_segments_to_srt(raw_text, dur)
    if count == 0 or not srt_text:
        print("[GEMINI SRT] No spoken dialogue detected in media.")
        return "", 0
    out_p.write_text(srt_text, encoding="utf-8")
    print(f"[GEMINI SRT] Saved {count} cues -> {out_p}")
    return str(out_p), count


def extract_srt_from_json_file(json_path, out_srt_path=None):
    """Python port of jsonSrtExtractor.ts: extracts raw SRT or Whisper segments/subtitles/cues/words from JSON."""
    if not json_path or not os.path.exists(json_path):
        return "", 0, ""
    try:
        data = json.loads(Path(json_path).read_text(encoding="utf-8", errors="ignore"))
    except Exception:
        return "", 0, ""

    srt_keys = {"srt", "srt_text", "srttext", "subtitle_srt", "subtitles_srt", "transcript_srt", "captions_srt", "srt_content", "raw_srt"}
    seg_keys = ("segments", "subtitles", "cues", "captions", "utterances")

    def _find_srt(node, path="root"):
        if isinstance(node, str) and "-->" in node:
            return node.replace("\r\n", "\n").strip(), path, "raw-srt"
        if isinstance(node, dict):
            for k, v in node.items():
                if k.lower() in srt_keys and isinstance(v, str) and "-->" in v:
                    return v.replace("\r\n", "\n").strip(), f"{path}.{k}", "raw-srt"
            for sk in seg_keys:
                if sk in node and isinstance(node[sk], list) and node[sk]:
                    cues = []
                    for item in node[sk]:
                        if not isinstance(item, dict):
                            continue
                        txt = str(item.get("text") or item.get("line") or item.get("caption") or "").strip()
                        try:
                            st = float(item.get("start", item.get("start_sec", item.get("startTime"))))
                            en = float(item.get("end", item.get("end_sec", item.get("endTime"))))
                        except Exception:
                            continue
                        if txt and en > st:
                            cues.append({"start_sec": max(0.0, st), "end_sec": en, "text": txt})
                    if cues:
                        return _cues_to_srt_text(cues), f"{path}.{sk}", "segments"
            if "words" in node and isinstance(node["words"], list) and node["words"]:
                words = []
                for w_it in node["words"]:
                    if not isinstance(w_it, dict):
                        continue
                    wt = str(w_it.get("word") or w_it.get("text") or "").strip()
                    try:
                        ws = float(w_it.get("start", w_it.get("start_sec")))
                        we = float(w_it.get("end", w_it.get("end_sec")))
                    except Exception:
                        continue
                    if wt:
                        words.append((ws, we, wt))
                if words:
                    cues = []
                    grp = []
                    for w_tup in words:
                        grp.append(w_tup)
                        if len(grp) >= 6 or (grp[-1][1] - grp[0][0]) >= 3.2 or grp[-1][2].endswith((".", "?", "!", "؟")):
                            cues.append({"start_sec": grp[0][0], "end_sec": max(grp[0][0] + 0.3, grp[-1][1]), "text": " ".join(x[2] for x in grp)})
                            grp = []
                    if grp:
                        cues.append({"start_sec": grp[0][0], "end_sec": max(grp[0][0] + 0.3, grp[-1][1]), "text": " ".join(x[2] for x in grp)})
                    return _cues_to_srt_text(cues), f"{path}.words", "words"
        return "", "", ""

    srt_txt, src_field, fmt = _find_srt(data)
    if not srt_txt:
        return "", 0, ""
    cues = _parse_srt_text(srt_txt)
    if not cues:
        return "", 0, ""
    if out_srt_path:
        Path(out_srt_path).parent.mkdir(parents=True, exist_ok=True)
        Path(out_srt_path).write_text(srt_txt.strip() + "\n", encoding="utf-8")
        print(f"[JSON->SRT] Extracted {len(cues)} cues from {src_field} ({fmt}) -> {out_srt_path}")
    return srt_txt, len(cues), src_field


def _parse_srt_ts(raw):
    m = re.match(r"^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$", str(raw or "").strip())
    if not m:
        return None
    h, mn, s = int(m.group(1)), int(m.group(2)), int(m.group(3))
    ms = int(m.group(4).ljust(3, "0")[:3])
    return h * 3600 + mn * 60 + s + ms / 1000.0


def _parse_srt_text(srt_text):
    norm = str(srt_text or "").lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not norm:
        return []
    blocks = re.split(r"\n{2,}", norm)
    cues = []
    for blk in blocks:
        lines = [ln.rstrip() for ln in blk.split("\n")]
        if len(lines) < 2:
            continue
        t_idx = 1 if re.match(r"^\d+$", lines[0].strip()) else 0
        if t_idx >= len(lines):
            continue
        m = re.search(r"(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})", lines[t_idx])
        if not m:
            continue
        st, en = _parse_srt_ts(m.group(1)), _parse_srt_ts(m.group(2))
        if st is None or en is None:
            continue
        body = [ln.strip() for ln in lines[t_idx + 1:] if ln.strip()]
        if not body:
            continue
        cues.append({"start_sec": st, "end_sec": max(st + 0.05, en), "text": r"\N".join(body)})
    return cues


def _srt_inline_to_ass(text):
    s = re.sub(r"<i>", r"{\\i1}", text, flags=re.I)
    s = re.sub(r"</i>", r"{\\i0}", s, flags=re.I)
    s = re.sub(r"<b>", r"{\\b1}", s, flags=re.I)
    s = re.sub(r"</b>", r"{\\b0}", s, flags=re.I)
    s = re.sub(r"<u>", r"{\\u1}", s, flags=re.I)
    s = re.sub(r"</u>", r"{\\u0}", s, flags=re.I)
    s = re.sub(r"</?font[^>]*>", "", s, flags=re.I)
    return s


def _rescale_ass_style_line(style_line, sx, sy):
    if abs(sx - 1.0) <= 0.001 and abs(sy - 1.0) <= 0.001:
        return style_line
    if not style_line.lower().startswith("style:"):
        return style_line
    prefix, body = style_line.split(":", 1)
    parts = [p.strip() for p in body.split(",")]
    if len(parts) < 23:
        return style_line
    try:
        parts[2] = str(max(8, int(round(float(parts[2]) * sy))))  # Fontsize
        parts[13] = f"{float(parts[13]) * sx:.1f}"  # Spacing
        parts[16] = f"{float(parts[16]) * sy:.1f}"  # Outline
        parts[17] = f"{float(parts[17]) * sy:.1f}"  # Shadow
        parts[19] = str(max(0, int(round(float(parts[19]) * sx))))  # MarginL
        parts[20] = str(max(0, int(round(float(parts[20]) * sx))))  # MarginR
        parts[21] = str(max(0, int(round(float(parts[21]) * sy))))  # MarginV
    except Exception:
        return style_line
    return f"{prefix}: {','.join(parts)}"


_ARABIC_PERSIAN_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]")


def _warn_missing_ass_fonts(style_lines, fonts_dir, event_lines=None):
    req = set()
    for ln in style_lines:
        if ln.lower().startswith("style:"):
            parts = ln.split(":", 1)[1].split(",")
            if len(parts) >= 2 and parts[1].strip():
                req.add(parts[1].strip())
    fd = Path(fonts_dir) if fonts_dir else None
    avail_files = []
    avail = set()
    if fd and fd.exists():
        for f in fd.iterdir():
            if f.is_file() and f.suffix.lower() in {".ttf", ".otf", ".ttc", ".woff", ".woff2"}:
                avail_files.append(f.name)
                avail.add(re.sub(r"[^a-z0-9]", "", f.stem.lower()))
    missing = []
    for nm in sorted(req):
        key = re.sub(r"[^a-z0-9]", "", nm.lower())
        if any(key and (key in a or a in key) for a in avail):
            continue
        if shutil.which("fc-list"):
            try:
                res = subprocess.run(["fc-list", nm], capture_output=True, text=True, timeout=3)
                if res.returncode == 0 and res.stdout.strip():
                    continue
            except Exception:
                pass
        missing.append(nm)
    if missing:
        print(f"[FONTS WARNING] Missing font(s) on this machine & in '{fd or 'fonts'}': {', '.join(missing)}.")
        print("                Linux/Colab will substitute a fallback font (which can change style/weight/case or hide Persian/Arabic glyphs).")
        print("                Upload matching .ttf/.otf font files (including Bold/Black weights) into your repo/Drive 'fonts/' folder to render identically to Studio.")

    if event_lines:
        has_rtl = any(
            ln.lower().startswith("dialogue:") and _ARABIC_PERSIAN_RE.search(ln.split(",", 9)[-1])
            for ln in event_lines
        )
        if has_rtl and not avail_files and shutil.which("fc-list"):
            try:
                res_fa = subprocess.run(["fc-list", ":lang=fa"], capture_output=True, text=True, timeout=3)
                res_ar = subprocess.run(["fc-list", ":lang=ar"], capture_output=True, text=True, timeout=3)
                if not res_fa.stdout.strip() and not res_ar.stdout.strip():
                    print("[CRITICAL SUBTITLE FONT ERROR] Subtitle .ass contains Persian/Arabic text, NO font files were found in")
                    print(f"                                '{fd or 'fonts'}', and Linux has NO Persian/Arabic fallback font installed!")
                    print("                                Subtitles WILL render completely INVISIBLE until you upload your font")
                    print("                                (e.g. Morabba-Bold.ttf) into 'fonts/' or install fonts-noto-core / fonts-vazirmatn.")
            except Exception:
                pass


def build_subtitle_ass_from_srt(srt_text, out_ass_path, cfg, custom_style_ass_path=""):
    """Converts SRT cues into resolution-locked subtitle.ass using the selected style
    (active app style, Shorts Bold White, Editorial Gold, or custom .ass file).
    """
    cues = _parse_srt_text(srt_text)
    if not cues:
        print("[SUBTITLE.ASS] No valid SRT cues to convert.")
        return "", 0

    w, h = int(cfg["width"]), int(cfg["height"])
    preset = str(cfg.get("subtitle_style_preset") or "active_app_style").strip()
    style_name = "ShortsSub"
    src_x, src_y = w, h
    style_lines = []

    if preset == "custom_ass_file" or (custom_style_ass_path and os.path.exists(custom_style_ass_path)):
        if custom_style_ass_path and os.path.exists(custom_style_ass_path):
            raw = Path(custom_style_ass_path).read_text(encoding="utf-8", errors="ignore").lstrip("\ufeff")
            mx = re.search(r"^PlayResX:\s*(\d+)", raw, re.M | re.I)
            my = re.search(r"^PlayResY:\s*(\d+)", raw, re.M | re.I)
            if mx:
                src_x = max(1, int(mx.group(1)))
            if my:
                src_y = max(1, int(my.group(1)))
            st_sec, _ = _extract_ass_sections(raw)
            if st_sec:
                style_lines = st_sec
                style_name = st_sec[0].split(":", 1)[1].split(",", 1)[0].strip() or "Default"
                print(f"[SUBTITLE STYLE] Loaded custom .ass style '{style_name}' ({src_x}x{src_y}) from {custom_style_ass_path}")

    if not style_lines and preset == "active_app_style":
        app_lines = list(cfg.get("active_subtitle_style_lines") or [])
        if app_lines:
            style_lines = app_lines
            style_name = str(cfg.get("active_subtitle_style_name") or style_lines[0].split(":", 1)[1].split(",", 1)[0]).strip()
            src_x = max(1, int(cfg.get("active_subtitle_style_playres_x") or w))
            src_y = max(1, int(cfg.get("active_subtitle_style_playres_y") or h))

    if not style_lines:
        fallback_key = preset if preset in BUILT_IN_SUBTITLE_STYLES_PY else "Shorts Bold White"
        bi = BUILT_IN_SUBTITLE_STYLES_PY[fallback_key]
        style_lines = list(bi["style_lines"])
        style_name = bi["style_name"]
        src_x, src_y = bi["play_res_x"], bi["play_res_y"]

    sx, sy = w / float(max(1, src_x)), h / float(max(1, src_y))
    needs_rescale = abs(sx - 1.0) > 0.001 or abs(sy - 1.0) > 0.001
    out_styles = [_rescale_ass_style_line(ln, sx, sy) for ln in style_lines]
    layer = int(cfg.get("eq_layer", 0) or 0) + 10
    note = f" · matched {src_x}x{src_y} -> {w}x{h}" if needs_rescale else ""

    header = [
        "[Script Info]",
        f"; Generated by ASS EQ Studio (Subtitle Template + SRT{note})",
        "ScriptType: v4.00+",
        f"PlayResX: {w}",
        f"PlayResY: {h}",
        f"LayoutResX: {w}",
        f"LayoutResY: {h}",
        "WrapStyle: 0",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        *out_styles,
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    dialogues = [
        f"Dialogue: {layer},{_fmt_ass_time(c['start_sec'])},{_fmt_ass_time(c['end_sec'])},{style_name},,0,0,0,,{_srt_inline_to_ass(c['text'])}"
        for c in cues
    ]
    out_p = Path(out_ass_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)
    out_p.write_text("\n".join(header + dialogues) + "\n", encoding="utf-8")
    _warn_missing_ass_fonts(out_styles, cfg.get("fonts_dir"))
    print(f"[SUBTITLE.ASS] Generated {len(dialogues)} cues (style={style_name}{note}) -> {out_p}")
    return str(out_p), len(dialogues)


def run_subs_and_eq_pipeline(cfg):
    """Runs the EXACT Subs & EQ tab workflow before preview or final render, with smart cache/skip:
    - Temp folder is named after the folder containing main_video_path.
    - Before generating EQ .ass / subtitle.srt / subtitle.ass / merged_eq_and_subs.ass:
      1) If a direct path is provided and exists -> SKIP generation and reuse it.
      2) Else if the artifact already exists inside work_dir -> CACHE HIT, skip generation and reuse it.
      3) Only generate when missing.
    - Also normalizes legacy \\an5\\pos(x,y) EQ drawings to \\an7\\pos(0,0) for Linux libass.
    """
    app_root = resolve_app_root(cfg)
    raw_work = str(cfg.get("work_dir") or "temp_audio").strip()
    work = Path(raw_work) if Path(raw_work).is_absolute() else (app_root / raw_work)
    work.mkdir(parents=True, exist_ok=True)
    fonts_dir = _resolve_fonts_dir(cfg, app_root)
    cfg["fonts_dir"] = str(fonts_dir)
    w, h = int(cfg["width"]), int(cfg["height"])

    raw_main = str(cfg.get("main_video_path") or "").strip()
    main_path = resolve_media_path(raw_main, app_root, work) if raw_main else ""
    raw_audio = str(cfg.get("audio_or_video_path") or "").strip()
    audio_src = resolve_media_path(raw_audio, app_root, work) if raw_audio else main_path
    if (not audio_src or not os.path.exists(audio_src)) and main_path and os.path.exists(main_path):
        audio_src = main_path

    raw_main_t = float(cfg.get("main_duration_t", 0.0) or 0.0)
    probed_dur = _ffprobe_duration(main_path) if (main_path and os.path.exists(main_path)) else 0.0
    eff_dur = max(0.5, raw_main_t if raw_main_t > 0 else (probed_dur if probed_dur > 0.2 else float(cfg.get("duration_sec", 15))))

    burn_mode = str(cfg.get("ass_burn_mode") or "merged")
    want_eq = burn_mode in ("merged", "eq")
    want_sub = burn_mode in ("merged", "subs")

    def _non_empty(p):
        try:
            return bool(p and os.path.exists(p) and os.path.getsize(p) > 0)
        except Exception:
            return False

    # Step 1: EQ .ass (direct path -> cached in work_dir -> generate fresh)
    eq_out = ""
    eq_was_generated = False
    raw_eq = str(cfg.get("eq_ass_path") or "").strip()
    direct_eq = resolve_media_path(raw_eq, app_root, work) if raw_eq else ""
    target_eq_name = Path(raw_eq).name if raw_eq else f"{'youtube' if w > h else 'shorts'}_{w}x{h}_equalizer.ass"
    cached_eq = work / target_eq_name
    if not _non_empty(cached_eq):
        other_eqs = sorted(
            f for f in work.glob("*_equalizer.ass")
            if f.is_file() and f.stat().st_size > 0 and not f.name.startswith("_")
        )
        if other_eqs:
            cached_eq = other_eqs[0]

    if want_eq:
        if _non_empty(direct_eq):
            print(f"[SKIP EQ GEN] Direct EQ .ass exists -> {direct_eq}")
            eq_norm = normalize_eq_ass_an5_to_an7(direct_eq, str(work / f"_eq_norm_{Path(direct_eq).name}"))
            eq_out = apply_channel_handle_to_eq_ass(eq_norm, str(work / f"_eq_handled_{Path(direct_eq).name}"), cfg, eff_dur)
            cfg["eq_ass_path"] = eq_out
        elif _non_empty(cached_eq):
            print(f"[CACHE HIT EQ] Reusing existing EQ .ass in project temp folder -> {cached_eq}")
            eq_norm = normalize_eq_ass_an5_to_an7(str(cached_eq), str(work / f"_eq_norm_{cached_eq.name}"))
            eq_out = apply_channel_handle_to_eq_ass(eq_norm, str(work / f"_eq_handled_{cached_eq.name}"), cfg, eff_dur)
            cfg["eq_ass_path"] = eq_out
        elif bool(cfg.get("generate_eq_ass", False)):
            eq_out = generate_eq_ass_from_audio(audio_src, str(work / target_eq_name), cfg, eff_dur)
            if eq_out:
                eq_was_generated = True
                cfg["eq_ass_path"] = eq_out

    # Step 2: SRT acquisition (direct srt_path -> cached work_dir/subtitle.srt -> JSON -> Gemini)
    srt_text = ""
    srt_was_updated = False
    cached_srt = work / "subtitle.srt"
    raw_srt = str(cfg.get("srt_path") or "").strip()
    raw_sub_json = str(cfg.get("subtitle_json_path") or "").strip()
    cand_srt = resolve_media_path(raw_srt, app_root, work) if raw_srt else ""

    if raw_srt and _non_empty(cand_srt):
        srt_text = Path(cand_srt).read_text(encoding="utf-8", errors="ignore")
        prev_txt = cached_srt.read_text(encoding="utf-8", errors="ignore") if _non_empty(cached_srt) else None
        if prev_txt != srt_text:
            cached_srt.write_text(srt_text, encoding="utf-8")
            srt_was_updated = True
        print(f"[SKIP SRT GEN] Direct srt_path exists -> {cand_srt}")
    elif _non_empty(cached_srt):
        srt_text = cached_srt.read_text(encoding="utf-8", errors="ignore")
        print(f"[CACHE HIT SRT] Reusing existing subtitle.srt in project temp folder -> {cached_srt}")
    elif raw_sub_json:
        cand_json = resolve_media_path(raw_sub_json, app_root, work)
        if _non_empty(cand_json):
            srt_text, _cnt, _fld = extract_srt_from_json_file(cand_json, str(cached_srt))
            if srt_text:
                srt_was_updated = True
        else:
            print(f"[JSON->SRT] Warning: subtitle_json_path not found -> {cand_json}")
    elif bool(cfg.get("generate_srt_with_gemini", False)):
        if audio_src and os.path.exists(audio_src):
            srt_saved_path, _cnt = generate_srt_via_gemini(
                audio_src,
                str(cached_srt),
                language=str(cfg.get("gemini_language") or "auto"),
                model_name=str(cfg.get("gemini_model") or "gemini-2.5-flash"),
            )
            if srt_saved_path and _non_empty(srt_saved_path):
                srt_text = Path(srt_saved_path).read_text(encoding="utf-8", errors="ignore")
                srt_was_updated = True
        else:
            print("[GEMINI SRT] Warning: no audio/video file found to transcribe.")
    elif raw_srt:
        print(f"[SRT INPUT] Warning: srt_path not found -> {cand_srt}")

    # Step 3: subtitle.ass (direct subtitle_ass_path -> cached work_dir/subtitle.ass -> convert from SRT)
    sub_out = ""
    sub_was_generated = False
    raw_sub = str(cfg.get("subtitle_ass_path") or "").strip()
    direct_sub = resolve_media_path(raw_sub, app_root, work) if raw_sub else ""
    cached_sub = work / "subtitle.ass"
    custom_style = resolve_media_path(str(cfg.get("subtitle_style_ass_path") or "").strip(), app_root, work) if str(cfg.get("subtitle_style_ass_path") or "").strip() else ""

    if want_sub or srt_text:
        if _non_empty(direct_sub) and not srt_was_updated:
            print(f"[SKIP SUB.ASS GEN] Direct subtitle_ass_path exists -> {direct_sub}")
            sub_out = direct_sub
            cfg["subtitle_ass_path"] = sub_out
        elif _non_empty(cached_sub) and not srt_was_updated:
            print(f"[CACHE HIT SUB.ASS] Reusing existing subtitle.ass in project temp folder -> {cached_sub}")
            sub_out = str(cached_sub)
            cfg["subtitle_ass_path"] = sub_out
        elif srt_text:
            sub_out, _n_cues = build_subtitle_ass_from_srt(srt_text, str(cached_sub), cfg, custom_style)
            if sub_out:
                sub_was_generated = True
                cfg["subtitle_ass_path"] = sub_out

    # Step 4: Merge EQ .ass + subtitle.ass (direct merged_ass_path -> cached work_dir/merged_eq_and_subs.ass -> merge)
    raw_merged = str(cfg.get("merged_ass_path") or "").strip()
    direct_merged = resolve_media_path(raw_merged, app_root, work) if raw_merged else ""
    cached_merged = work / "merged_eq_and_subs.ass"
    if not eq_was_generated and not sub_was_generated:
        if _non_empty(direct_merged):
            print(f"[SKIP MERGE] Direct merged_ass_path exists -> {direct_merged}")
            m_norm = normalize_eq_ass_an5_to_an7(direct_merged, str(work / "_merged_norm.ass"))
            cfg["merged_ass_path"] = apply_channel_handle_to_eq_ass(m_norm, str(work / "_merged_handled.ass"), cfg, eff_dur)
            cfg["_merged_ass_is_ready"] = True
        elif _non_empty(cached_merged):
            print(f"[CACHE HIT MERGED] Reusing existing merged_eq_and_subs.ass in project temp folder -> {cached_merged}")
            m_norm = normalize_eq_ass_an5_to_an7(str(cached_merged), str(work / "_merged_norm.ass"))
            cfg["merged_ass_path"] = apply_channel_handle_to_eq_ass(m_norm, str(work / "_merged_handled.ass"), cfg, eff_dur)
            cfg["_merged_ass_is_ready"] = True
        elif eq_out and sub_out and _non_empty(eq_out) and _non_empty(sub_out):
            merged_path = merge_ass_files(eq_out, sub_out, str(cached_merged), w, h)
            if merged_path:
                cfg["merged_ass_path"] = merged_path
                cfg["_merged_ass_is_ready"] = True
                print(f"[MERGE .ASS] Combined EQ + Channel handle + Subtitles -> {merged_path}")
    elif eq_out and sub_out and _non_empty(eq_out) and _non_empty(sub_out):
        merged_path = merge_ass_files(eq_out, sub_out, str(cached_merged), w, h)
        if merged_path:
            cfg["merged_ass_path"] = merged_path
            cfg["_merged_ass_is_ready"] = True
            print(f"[MERGE .ASS] Combined EQ + Channel handle + Subtitles -> {merged_path}")

    # Warn if Channel handle or subtitle fonts (or Persian/Arabic glyph fonts) are unavailable on Linux/Colab
    check_ass = str(cfg.get("merged_ass_path") or cfg.get("subtitle_ass_path") or cfg.get("eq_ass_path") or "")
    if check_ass and os.path.exists(check_ass):
        st_lines, ev_lines = _extract_ass_sections(Path(check_ass).read_text(encoding="utf-8", errors="ignore"))
        _warn_missing_ass_fonts(st_lines, fonts_dir, ev_lines)
    return cfg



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

    # Channel handle now lives as its own Style+Dialogue line inside the EQ .ass
    # (no longer baked into the overlay PNG). Opt-in flag kept for legacy configs.
    if cfg.get("handle_in_overlay", False) and cfg.get("show_handle", True) and (cfg.get("handle_text") or "").strip():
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


def _parse_face_box_norm(raw_box, rw, rh):
    def _f(v):
        try:
            fv = float(v)
            return fv if math.isfinite(fv) else None
        except Exception:
            return None

    if isinstance(raw_box, list) and len(raw_box) >= 4:
        nums = [_f(v) for v in raw_box[:4]]
        if any(v is None for v in nums):
            return None
        a, b, c, d = nums
        looks_norm = max(abs(a), abs(b), abs(c), abs(d)) <= 1.2
        looks_xyxy = c > a and d > b and (not looks_norm or (a > 0 and b > 0))
        x, y, bw, bh = (a, b, c - a, d - b) if looks_xyxy else (a, b, c, d)
        if bw <= 0 or bh <= 0:
            return None
        if looks_norm:
            return max(0.0, min(1.0, x + bw / 2.0)), max(0.0, min(1.0, y + bh / 2.0)), min(1.0, bh), bw * bh
        return max(0.0, min(1.0, (x + bw / 2.0) / rw)), max(0.0, min(1.0, (y + bh / 2.0) / rh)), min(1.0, bh / rh), (bw * bh) / (rw * rh)

    if isinstance(raw_box, dict):
        cx_r = _f(raw_box.get("cx", raw_box.get("center_x", raw_box.get("centerX", raw_box.get("x_center")))))
        cy_r = _f(raw_box.get("cy", raw_box.get("center_y", raw_box.get("centerY", raw_box.get("y_center")))))
        if cx_r is not None and cy_r is not None:
            is_norm = cx_r <= 1.2 and cy_r <= 1.2
            fx, fy = (cx_r, cy_r) if is_norm else (cx_r / rw, cy_r / rh)
            fw_r = _f(raw_box.get("w", raw_box.get("width")))
            fh_r = _f(raw_box.get("h", raw_box.get("height")))
            fh_n = (fh_r if is_norm else fh_r / rh) if (fh_r is not None and fh_r > 0) else None
            fw_n = (fw_r if is_norm else fw_r / rw) if (fw_r is not None and fw_r > 0) else None
            area = (fw_n or 0.2) * (fh_n or 0.2)
            return max(0.0, min(1.0, fx)), max(0.0, min(1.0, fy)), (min(1.0, fh_n) if fh_n is not None else None), area

        x1 = _f(raw_box.get("x1", raw_box.get("left", raw_box.get("xmin"))))
        y1 = _f(raw_box.get("y1", raw_box.get("top", raw_box.get("ymin"))))
        x2 = _f(raw_box.get("x2", raw_box.get("right", raw_box.get("xmax"))))
        y2 = _f(raw_box.get("y2", raw_box.get("bottom", raw_box.get("ymax"))))
        if None not in (x1, y1, x2, y2) and x2 > x1 and y2 > y1:
            is_norm = x2 <= 1.2 and y2 <= 1.2
            rx, ry = (1.0, 1.0) if is_norm else (rw, rh)
            w_n, h_n = (x2 - x1) / rx, (y2 - y1) / ry
            return max(0.0, min(1.0, (x1 + x2) / (2.0 * rx))), max(0.0, min(1.0, (y1 + y2) / (2.0 * ry))), min(1.0, h_n), w_n * h_n

        x = _f(raw_box.get("x"))
        y = _f(raw_box.get("y"))
        bw = _f(raw_box.get("w", raw_box.get("width")))
        bh = _f(raw_box.get("h", raw_box.get("height")))
        if None not in (x, y, bw, bh) and bw > 0 and bh > 0:
            is_norm = max(abs(x), abs(y), abs(bw), abs(bh)) <= 1.2
            rx, ry = (1.0, 1.0) if is_norm else (rw, rh)
            w_n, h_n = bw / rx, bh / ry
            return max(0.0, min(1.0, (x + bw / 2.0) / rx)), max(0.0, min(1.0, (y + bh / 2.0) / ry)), min(1.0, h_n), w_n * h_n

    return None


def _parse_face_targets(json_path):
    """Parses general_data.json / face-tracking JSON mirroring faceFraming.ts parseGeneralDataJson."""
    if not json_path or not os.path.exists(json_path):
        return []
    try:
        with open(json_path, "r", encoding="utf-8") as f:
            root = json.load(f)
    except Exception as _err:
        print(f"[AUTO-FACE JSON] Failed to parse {json_path}: {_err}")
        return []

    rw, rh, fps = 1920.0, 1080.0, 30.0
    items = []
    if isinstance(root, list):
        items = root
    elif isinstance(root, dict):
        rw = float(root.get("width") or root.get("video_width") or root.get("videoWidth") or root.get("frame_width") or 1920)
        rh = float(root.get("height") or root.get("video_height") or root.get("videoHeight") or root.get("frame_height") or 1080)
        fps = max(1.0, float(root.get("fps") or root.get("frame_rate") or 30))
        for k in ("scenes", "shots", "segments", "frames", "tracks", "data", "crops", "results"):
            if isinstance(root.get(k), list):
                items = root[k]
                break

    out = []
    for idx, it in enumerate(items):
        if not isinstance(it, dict):
            continue
        parsed = None
        for key in ("speaker_box", "speaker", "best_face", "crop", "target_box", "face", "bbox", "box"):
            if key in it:
                parsed = _parse_face_box_norm(it[key], rw, rh)
                if parsed:
                    break
        if not parsed:
            parsed = _parse_face_box_norm(it, rw, rh)
        if not parsed:
            for lkey in ("faces", "detections", "speakers", "tracks", "objects"):
                lst = it.get(lkey)
                if not isinstance(lst, list) or not lst:
                    continue
                best = None
                for cand in lst:
                    if not isinstance(cand, dict):
                        p = _parse_face_box_norm(cand, rw, rh)
                        if p and (best is None or p[3] > best[4]):
                            best = (*p, p[3])
                        continue
                    box_c = cand.get("bbox") or cand.get("box") or cand.get("rect") or cand
                    p = _parse_face_box_norm(box_c, rw, rh)
                    if not p:
                        continue
                    is_spk = cand.get("is_speaker") is True or cand.get("active") is True or cand.get("speaking") is True
                    conf = float(cand.get("score") or cand.get("confidence") or cand.get("weight") or 1.0)
                    rank = (10.0 if is_spk else 0.0) + p[3] * max(0.2, conf)
                    if best is None or rank > best[4]:
                        best = (*p, rank)
                if best:
                    parsed = best[:4]
                    break
        if not parsed:
            continue
        cx, cy, fh, _area = parsed
        if fh is not None:
            fh = max(0.02, min(1.0, float(fh)))
        st_raw = it.get("start", it.get("start_time", it.get("startTime", it.get("t_start"))))
        en_raw = it.get("end", it.get("end_time", it.get("endTime", it.get("t_end"))))
        if st_raw is None:
            fr_raw = it.get("frame", it.get("frame_index"))
            st = float(fr_raw) / fps if fr_raw is not None else (out[-1]["end"] if out else 0.0)
        else:
            st = float(st_raw)
        if en_raw is None:
            t_raw = it.get("time", it.get("t"))
            if t_raw is not None and st_raw is None:
                st = float(t_raw)
            en = st + (1.0 / fps if it.get("frame") is not None or it.get("frame_index") is not None else 3.0)
        else:
            en = float(en_raw)
        out.append({
            "start": max(0.0, st),
            "end": max(st + 0.05, en),
            "cx": max(0.0, min(1.0, cx)),
            "cy": max(0.0, min(1.0, cy)),
            "fh": fh,
            "note": str(it.get("note") or f"JSON scene {idx + 1}"),
        })
    return out


def _select_face_targets(cfg, json_path, dur, zoom):
    """Selects face targets for auto-face mode.
    Never lets a truncated recorded_face_keyframes array (e.g. from a short test duration_sec)
    override a fuller general_data_json_path!
    """
    if cfg.get("video_frame_mode") != "auto-face":
        return []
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
    json_targets = _parse_face_targets(json_path) if json_path else []
    if json_targets and recorded_kfs:
        rec_end = max(float(k["end"]) for k in recorded_kfs)
        js_end = max(float(t["end"]) for t in json_targets)
        if len(json_targets) > len(recorded_kfs) or (rec_end < dur * 0.85 and js_end > rec_end + 0.5):
            print(
                f"[FACE TRACK] Ignoring truncated recorded_face_keyframes ({len(recorded_kfs)} scene(s), end={rec_end:.2f}s) "
                f"-> using full JSON track ({len(json_targets)} scene(s), end={js_end:.2f}s) from {json_path}"
            )
            return json_targets
    if recorded_kfs:
        return recorded_kfs
    if json_targets:
        print(f"[AUTO-FACE JSON] Loaded {len(json_targets)} scene(s) from {json_path}")
    return json_targets


def _compute_exact_scene_crop(cx, cy, zoom, headroom, src_w, src_h, dst_w, dst_h):
    """Exact even-aligned integer crop rectangle inside the FULL (src_w, src_h) source frame.
    Mirrors faceFraming.ts compute_scene_crop 1:1 — zero pre-center-crop distortion!
    """
    z = max(1.0, min(6.0, float(zoom or 1.0)))
    dst_ratio = dst_w / max(1.0, float(dst_h))
    src_ratio = src_w / max(1.0, float(src_h))
    if src_ratio > dst_ratio:
        base_w, base_h = src_h * dst_ratio, float(src_h)
    else:
        base_w, base_h = float(src_w), src_w / dst_ratio
    sw = max(16.0, base_w / z)
    sh = max(16.0, base_h / z)
    sw_i = max(2, int(round(sw / 2.0)) * 2)
    sh_i = max(2, int(round(sh / 2.0)) * 2)
    sw_i = min(sw_i, src_w - (src_w % 2))
    sh_i = min(sh_i, src_h - (src_h % 2))
    raw_sx = float(cx) * src_w - sw_i / 2.0
    raw_sy = float(cy) * src_h - sh_i * float(headroom)
    sx_i = int(round(max(0.0, min(max(0.0, src_w - sw_i), raw_sx))))
    sy_i = int(round(max(0.0, min(max(0.0, src_h - sh_i), raw_sy))))
    return sx_i, sy_i, sw_i, sh_i


def _build_exact_scene_segments(targets, dur, src_w, src_h, dst_w, dst_h, cfg, baseline_fh):
    """Builds contiguous full-frame crop segments covering [0, dur] matching Studio preview math."""
    usable = []
    for idx, tr in enumerate(targets):
        st = max(0.0, float(tr["start"]))
        en = min(dur, float(tr["end"]))
        if en - st <= 0.03:
            continue
        seg_zoom = _compute_adaptive_zoom(tr, baseline_fh, cfg)
        headroom = float(tr.get("headroomBias") or cfg.get("face_headroom_bias", 0.38))
        sx, sy, sw, sh = _compute_exact_scene_crop(tr["cx"], tr["cy"], seg_zoom, headroom, src_w, src_h, dst_w, dst_h)
        usable.append({
            "sceneIndex": idx + 1,
            "st": st,
            "en": en,
            "zoom": float(seg_zoom),
            "cx": float(tr["cx"]),
            "cy": float(tr["cy"]),
            "headroom": headroom,
            "fh": tr.get("fh"),
            "crop": (sx, sy, sw, sh),
            "note": str(tr.get("note") or ""),
        })
    if usable:
        if usable[0]["st"] > 0.05:
            usable[0]["st"] = 0.0
        for i in range(len(usable) - 1):
            if usable[i + 1]["st"] > usable[i]["en"] + 0.02:
                usable[i]["en"] = usable[i + 1]["st"]
        if usable[-1]["en"] < dur - 0.05:
            usable[-1]["en"] = dur
    return usable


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


def _render_framed_main_video(main_path, usable, vw, vh, fps, transition_mode, work):
    """Pre-renders multi-scene auto-face framing SEQUENTIALLY to a lightweight temp MP4.

    Avoids parallel [main:v]trim=... branches into concat (which forces FFmpeg to buffer
    gigabytes of uncompressed 1080p/RGBA frames in RAM and freeze Windows via pagefile
    thrashing, or OOM Google Colab). Each scene seeks directly with -ss/-t, encodes only
    (vw x vh) yuv420p, and is joined via the concat demuxer with -c copy.
    """
    seg_paths = []
    concat_txt = Path(work) / "_face_concat.txt"
    out_framed = Path(work) / "_framed_main.mp4"
    try:
        for i, item in enumerate(usable):
            st, en = float(item["st"]), float(item["en"])
            seg_dur = max(0.05, en - st)
            sx, sy, sw, sh = item["crop"]
            seg_path = Path(work) / f"_face_seg_{i:02d}.mp4"
            if transition_mode == "smooth" and i > 0:
                psx, psy, _psw, _psh = usable[i - 1]["crop"]
                ramp = min(0.35, seg_dur * 0.45)
                p_expr = f"min(1\\,t/{ramp:.3f})"
                ease = f"({p_expr})*(2-({p_expr}))"
                x_expr = f"max(0\\,min(iw-ow\\,{psx}+({sx}-{psx})*{ease}))"
                y_expr = f"max(0\\,min(ih-oh\\,{psy}+({sy}-{psy})*{ease}))"
                vf = (
                    f"setpts=PTS-STARTPTS,"
                    f"crop=w={sw}:h={sh}:x='{x_expr}':y='{y_expr}',"
                    f"scale={vw}:{vh}:flags=lanczos,fps={fps},setsar=1,format=yuv420p"
                )
            else:
                vf = (
                    f"setpts=PTS-STARTPTS,"
                    f"crop=w={sw}:h={sh}:x={sx}:y={sy},"
                    f"scale={vw}:{vh}:flags=lanczos,fps={fps},setsar=1,format=yuv420p"
                )
            seg_cmd = [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-ss", f"{st:.3f}", "-i", main_path, "-t", f"{seg_dur:.3f}",
                "-an", "-vf", vf,
                "-c:v", "libx264", "-preset", "ultrafast", "-crf", "15", "-pix_fmt", "yuv420p",
                str(seg_path),
            ]
            subprocess.check_call(seg_cmd)
            seg_paths.append(seg_path)
        lines = []
        for sp in seg_paths:
            safe_p = str(sp.resolve()).replace("\\", "/").replace("'", "'\\''")
            lines.append(f"file '{safe_p}'")
        concat_txt.write_text("\n".join(lines) + "\n", encoding="utf-8")
        subprocess.check_call([
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "concat", "-safe", "0", "-i", str(concat_txt),
            "-c", "copy", str(out_framed),
        ])
        return str(out_framed)
    except Exception:
        for _p in (out_framed, concat_txt):
            try:
                if _p.exists():
                    _p.unlink()
            except Exception:
                pass
        raise
    finally:
        for sp in seg_paths:
            try:
                if sp.exists():
                    sp.unlink()
            except Exception:
                pass
        try:
            if concat_txt.exists():
                concat_txt.unlink()
        except Exception:
            pass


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
    fonts_dir = _resolve_fonts_dir(cfg, app_root)

    print("=" * 64)
    print(f"APP_ROOT        -> {app_root}")
    print(f"STYLE_CACHE_DIR -> {cache_root}")
    print(f"TEMP_AUDIO_DIR  -> {work}")
    print(f"FONTS_DIR       -> {fonts_dir}")
    print("=" * 64)

    w, h, fps = int(cfg["width"]), int(cfg["height"]), int(cfg["fps"])

    # Resolve the main input FIRST so an empty/0 duration can auto-match the main video.
    raw_main = str(cfg.get("main_video_path") or "").strip()
    main_path = resolve_media_path(raw_main, app_root, work) if raw_main else ""
    has_main = bool(main_path and os.path.exists(main_path))
    main_is_video = has_main and Path(main_path).suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".flv", ".wmv", ".ts"}
    if has_main:
        print(f"[MAIN VIDEO] Using -> {main_path}")
    elif raw_main:
        print(f"[WARNING] Main video NOT found: '{raw_main}'. Place it inside {work} or set CONFIG['main_video_path'] to its full path!")

    raw_main_t = float(cfg.get("main_duration_t", 0.0) or 0.0)
    probed_main_dur = _ffprobe_duration(main_path) if (has_main and main_is_video) else 0.0
    if raw_main_t > 0:
        dur = max(0.5, raw_main_t)
    elif probed_main_dur > 0.2:
        dur = probed_main_dur
        print(f"[DURATION] Main -t duration empty -> auto-matching main video duration ({dur:.2f}s)")
    else:
        dur = max(0.5, float(cfg.get("duration_sec", 12)))

    raw_audio = str(cfg.get("audio_or_video_path") or "").strip()
    audio_src = resolve_media_path(raw_audio, app_root, work) if raw_audio else (main_path if has_main else "")
    if (not audio_src or not os.path.exists(audio_src)) and has_main:
        audio_src = main_path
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

    vx, vy, vw, vh = cfg["video_rect"]
    ratio = vw / max(1, vh)
    zoom = max(1.0, min(5.0, float(cfg.get("video_zoom", 1.0))))
    framed_main_path = None
    single_scene_item = None
    use_external_audio = False

    # Pre-plan face framing BEFORE constructing FFmpeg inputs so multi-scene framing
    # renders sequentially to a lightweight temp MP4 instead of opening parallel
    # [main:v]trim=... branches into concat (which causes RAM/pagefile freezes).
    if has_main and main_is_video and cfg.get("video_fit") != "contain":
        raw_json = str(cfg.get("general_data_json_path") or "").strip()
        json_path = resolve_media_path(raw_json, app_root, work) if raw_json else ""
        if not raw_json or (json_path and not os.path.exists(json_path)):
            auto_dirs = [work] + ([Path(main_path).parent] if has_main else [])
            found_json = _find_auto_json_path(auto_dirs)
            if found_json:
                json_path = found_json
        targets = _select_face_targets(cfg, json_path, dur, zoom)
        targets = [t for t in targets if t["start"] < dur][:64]
        baseline_fh = next((float(t["fh"]) for t in targets if t.get("fh") and float(t["fh"]) > 0.02), None)
        transition_mode = str(cfg.get("face_transition_mode") or "cut")
        if targets:
            # ── Exact Full-Frame Face-Track Crop Engine ────────────────────────────
            # Operates directly on the FULL (src_w, src_h) frame (NO pre-center-crop!)
            # using the exact same even-aligned crop math as faceFraming.ts so off-center
            # speakers are never clipped and rendered scale matches Studio preview 1:1.
            src_w, src_h = _ffprobe_dims(main_path)
            if src_w <= 0 or src_h <= 0:
                src_w, src_h = 1920, 1080
            usable = _build_exact_scene_segments(targets, dur, src_w, src_h, vw, vh, cfg, baseline_fh)
            if usable:
                print(f"[FACE TRACK] {len(usable)} scene(s) | src={src_w}x{src_h} -> dst={vw}x{vh} | mode={transition_mode} | baseline_fh={f'{baseline_fh*100:.1f}%' if baseline_fh else 'auto'}")
                for item in usable:
                    sx, sy, sw, sh = item["crop"]
                    fh_str = f"{float(item['fh'])*100:.1f}%" if item.get("fh") else "n/a"
                    print(f"  Scene {item['sceneIndex']:>2}: {item['st']:>6.2f}s-{item['en']:>6.2f}s | fh={fh_str:>5} | zoom={item['zoom']:.2f}x | pos=({item['cx']:.3f},{item['cy']:.3f}) | crop={sw}x{sh}@{sx},{sy}")
                if len(usable) > 1:
                    print(f"[FACE TRACK] Pre-rendering {len(usable)} scenes sequentially (low RAM mode)...")
                    framed_main_path = _render_framed_main_video(main_path, usable, vw, vh, fps, transition_mode, work)
                    use_external_audio = True
                else:
                    single_scene_item = usable[0]
                    if float(single_scene_item["st"]) > 0.05:
                        use_external_audio = True

    try:
        ff_args = ["ffmpeg", "-y"]
        # Input 0: universal black base layer. When the background is shorter than the
        # main video, the background goes blank (black) after it ends instead of looping.
        ff_args += ["-f", "lavfi", "-t", f"{dur:.2f}", "-i", f"color=c=black:s={w}x{h}:r={fps}"]
        if bg_is_video:
            ff_args += ["-i", bg_path]
            bg_src_dur = _ffprobe_duration(bg_path)
            if 0.2 < bg_src_dur < dur - 0.1:
                print(f"[BACKGROUND] Background ({bg_src_dur:.2f}s) is shorter than the render ({dur:.2f}s) -> it goes blank after it ends (no looping).")
        else:
            ff_args += ["-loop", "1", "-t", f"{dur:.2f}", "-i", bg_path]
        bg_idx = 1
        ov_idx = 2
        ff_args += ["-loop", "1", "-t", f"{dur:.2f}", "-i", overlay_png]

        main_idx = None
        if has_main:
            main_idx = 3
            if framed_main_path:
                ff_args += ["-i", framed_main_path]
            elif main_is_video:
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
        # Keep video compositor streams in yuv420p (only the overlay PNG carries alpha).
        # This uses ~3x less RAM and bandwidth than format=rgba on both PC and Colab.
        filters.append("[0:v]format=yuv420p[blackbase]")
        filters.append(f"[{bg_idx}:v]{bg_scale},fps={fps},setsar=1" + ("," + ",".join(bg_ex) if bg_ex else "") + ",format=yuv420p[bgv]")
        # Background over black base: eof_action=pass drops back to black once the bg ends.
        filters.append("[blackbase][bgv]overlay=0:0:eof_action=pass[bgraw]")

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

        if has_main:
            if framed_main_path:
                filters.append(f"[{main_idx}:v]fps={fps},setsar=1,format=yuv420p[mainclip]")
            elif cfg.get("video_fit") == "contain":
                filters.append(f"[{main_idx}:v]scale={vw}:{vh}:force_original_aspect_ratio=decrease,pad={vw}:{vh}:(ow-iw)/2:(oh-ih)/2:black,fps={fps},setsar=1,format=yuv420p[mainclip]")
            elif single_scene_item is not None:
                st, en = float(single_scene_item["st"]), float(single_scene_item["en"])
                sx, sy, sw, sh = single_scene_item["crop"]
                trim_prefix = f"trim=start={st:.3f}:end={en:.3f},setpts=PTS-STARTPTS," if st > 0.05 else ""
                filters.append(
                    f"[{main_idx}:v]{trim_prefix}crop=w={sw}:h={sh}:x={sx}:y={sy},"
                    f"scale={vw}:{vh}:flags=lanczos,fps={fps},setsar=1,format=yuv420p[mainclip]"
                )
            elif main_is_video and cfg.get("video_frame_mode") == "auto-face":
                filters.append(f"[{main_idx}:v]scale={vw}:{vh}:force_original_aspect_ratio=increase,crop={vw}:{vh},fps={fps},setsar=1,format=yuv420p[mainclip]")
            else:
                ox = (max(-100, min(100, float(cfg.get("video_offset_x", 0)))) + 100.0) / 200.0
                oy = (max(-100, min(100, float(cfg.get("video_offset_y", 0)))) + 100.0) / 200.0
                cw_e = f"if(gt(iw/ih\\,{ratio:.4f})\\,ih*{ratio:.4f}/{zoom:.2f}\\,iw/{zoom:.2f})"
                ch_e = f"if(gt(iw/ih\\,{ratio:.4f})\\,ih/{zoom:.2f}\\,iw/{ratio:.4f}/{zoom:.2f})"
                filters.append(f"[{main_idx}:v]crop=w='{cw_e}':h='{ch_e}':x='(iw-ow)*{ox:.3f}':y='(ih-oh)*{oy:.3f}',scale={vw}:{vh},fps={fps},setsar=1,format=yuv420p[mainclip]")
            filters.append(f"[stage0][mainclip]overlay={vx}:{vy}:eof_action=repeat[stage1]")
        else:
            filters.append("[stage0]copy[stage1]")

        # Honor explicit EQ & Subtitle burn flags strictly!
        # Apply the Channel handle toggle (Dialogue vs Comment) BEFORE creating merged_eq_and_subs.ass.
        want_eq = bool(cfg.get("burn_eq_ass", cfg.get("include_ass", True)))
        want_sub = bool(cfg.get("burn_subtitles", cfg.get("include_subtitles", False)))
        raw_eq_ass = str(cfg.get("eq_ass_path") or "").strip() if want_eq else ""
        raw_sub_ass = str(cfg.get("subtitle_ass_path") or "").strip() if want_sub else ""
        raw_merged_ass = str(cfg.get("merged_ass_path") or "temp_audio/merged_eq_and_subs.ass").strip()

        eq_ass = resolve_media_path(raw_eq_ass, app_root, work) if raw_eq_ass else ""
        sub_ass = resolve_media_path(raw_sub_ass, app_root, work) if raw_sub_ass else ""
        merged_ass = resolve_media_path(raw_merged_ass, app_root, work) if raw_merged_ass else str(work / "merged_eq_and_subs.ass")
        if merged_ass and not Path(merged_ass).is_absolute():
            merged_ass = str(app_root / merged_ass)

        use_eq = bool(want_eq and eq_ass and os.path.exists(eq_ass))
        use_sub = bool(want_sub and sub_ass and os.path.exists(sub_ass))
        use_premerged = bool((want_eq or want_sub) and merged_ass and os.path.exists(merged_ass))
        merged_ready = bool(cfg.get("_merged_ass_is_ready")) and use_premerged

        burn_ass = ""
        if merged_ready and want_eq and want_sub:
            burn_ass = merged_ass
            print(f"[ASS BURN: PRE-MERGED READY] -> {burn_ass}")
        elif use_eq and use_sub:
            eq_norm = normalize_eq_ass_an5_to_an7(eq_ass, str(work / f"_eq_norm_{Path(eq_ass).name}"))
            eq_with_handle = apply_channel_handle_to_eq_ass(eq_norm, str(work / f"_eq_handled_{Path(eq_ass).name}"), cfg, dur)
            merged_out = str(work / "merged_eq_and_subs.ass")
            burn_ass = merge_ass_files(eq_with_handle, sub_ass, merged_out, w, h) or ""
            print(f"[ASS BURN: EQ + SUBS] Merged (with Channel handle toggle) -> {burn_ass}")
        elif use_eq:
            eq_norm = normalize_eq_ass_an5_to_an7(eq_ass, str(work / f"_eq_norm_{Path(eq_ass).name}"))
            burn_ass = apply_channel_handle_to_eq_ass(eq_norm, str(work / f"_eq_handled_{Path(eq_ass).name}"), cfg, dur)
            print(f"[ASS BURN: EQ ONLY] -> {burn_ass}")
        elif use_sub:
            burn_ass = sub_ass
            print(f"[ASS BURN: SUBS ONLY] -> {burn_ass}")
        elif use_premerged:
            m_norm = normalize_eq_ass_an5_to_an7(merged_ass, str(work / "_merged_norm.ass"))
            burn_ass = apply_channel_handle_to_eq_ass(m_norm, str(work / "_merged_handled.ass"), cfg, dur)
            print(f"[ASS BURN: PRE-MERGED] -> {burn_ass}")
        else:
            print(f"[ASS BURN: OFF] (burn_eq_ass={want_eq}, burn_subtitles={want_sub})")
            if want_eq and raw_eq_ass and not os.path.exists(eq_ass):
                print(f"[WARNING] EQ .ass requested but not found at '{eq_ass}'.")
            if want_sub and raw_sub_ass and not os.path.exists(sub_ass):
                print(f"[WARNING] Subtitle .ass requested but not found at '{sub_ass}'. Click 'Finalize & save subtitle' in the app first.")

        if burn_ass and os.path.exists(burn_ass):
            _b_txt = Path(burn_ass).read_text(encoding="utf-8", errors="ignore")
            _b_st, _b_ev = _extract_ass_sections(_b_txt)
            _b_eq, _b_ch, _b_sub = _count_ass_events_by_kind(_b_ev)
            print(f"[ASS STATS] Burning EQ={_b_eq} | Channel={_b_ch} | SUB={_b_sub} active Dialogue(s) from {burn_ass}")
            _warn_missing_ass_fonts(_b_st, fonts_dir, _b_ev)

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

        # ── Audio: main audio (+ optional background music bed) ──────────────────
        audio_input_idx = None
        if use_external_audio or not (has_main and main_is_video):
            if extracted_audio and os.path.exists(extracted_audio):
                audio_input_idx = len([x for x in ff_args if x == "-i"])
                ff_args += ["-i", extracted_audio]
            elif has_main and main_is_video and _has_audio_stream(main_path):
                audio_input_idx = len([x for x in ff_args if x == "-i"])
                ff_args += ["-vn", "-i", main_path]

        raw_music = str(cfg.get("bg_music_path") or "").strip()
        music_path = resolve_media_path(raw_music, app_root, work) if raw_music else ""
        music_idx = None
        if music_path and os.path.exists(music_path):
            music_idx = len([x for x in ff_args if x == "-i"])
            if bool(cfg.get("bg_music_loop", True)):
                ff_args += ["-stream_loop", "-1", "-i", music_path]
            else:
                ff_args += ["-i", music_path]
            print(f"[BG MUSIC] Mixing background music -> {music_path}")

        mapped_audio = False
        main_vol = max(0.0, min(2.0, float(cfg.get("main_audio_volume", 1.0))))
        music_vol = max(0.0, min(1.0, float(cfg.get("bg_music_volume", 0.35))))
        main_audio_ref = None
        if not use_external_audio and has_main and main_is_video and _has_audio_stream(main_path):
            main_audio_ref = f"{main_idx}:a"
        elif audio_input_idx is not None:
            main_audio_ref = f"{audio_input_idx}:a"

        if music_idx is not None and music_vol > 0.001:
            fade_in = max(0.0, float(cfg.get("bg_music_fade_in", 0.5)))
            fade_out = max(0.0, float(cfg.get("bg_music_fade_out", 2.0)))
            music_chain = f"volume={music_vol * 2.0:.4f}"
            if fade_in > 0.01:
                music_chain += f",afade=t=in:st=0:d={fade_in:.2f}"
            if fade_out > 0.01 and dur - fade_out > 0.05:
                music_chain += f",afade=t=out:st={max(0.0, dur - fade_out):.2f}:d={fade_out:.2f}"
            # amix averages its inputs (sum / N), so pre-amplify each side by 2 to keep levels.
            if main_audio_ref is not None:
                filters.append(f"[{main_audio_ref}]volume={main_vol * 2.0:.4f}[amain]")
                filters.append(f"[{music_idx}:a]{music_chain}[amusic]")
                filters.append("[amain][amusic]amix=inputs=2:duration=first[aout]")
            else:
                filters.append(f"[{music_idx}:a]{music_chain}[aout]")
            mapped_audio = True

        main_preset = str(cfg.get("main_preset", "veryslow"))
        main_crf = str(int(round(float(cfg.get("main_crf", 30)))))
        raw_out = str(cfg.get("output_mp4") or "shorts_final_render.mp4").strip()
        # Universal output directory (default "output" inside the app root).
        raw_out_dir = str(cfg.get("output_dir") or "output").strip() or "output"
        out_dir = Path(raw_out_dir) if Path(raw_out_dir).is_absolute() else (app_root / raw_out_dir)
        try:
            out_dir.mkdir(parents=True, exist_ok=True)
        except Exception as _e:
            print(f"[WARNING] Could not create output dir {out_dir}: {_e}")
        if Path(raw_out).is_absolute():
            out_mp4 = str(Path(raw_out))
        else:
            out_mp4 = str(out_dir / Path(raw_out).name)
        ff_args += ["-filter_complex", ";".join(filters), "-map", "[vout]"]
        if mapped_audio:
            ff_args += ["-map", "[aout]"]
        elif not (music_idx is not None and music_vol > 0.001) and main_audio_ref is not None:
            ff_args += ["-map", f"{main_audio_ref}?"]
        ff_args += [
            "-c:v", "libx264", "-preset", main_preset, "-crf", main_crf,
            "-c:a", "aac", "-b:a", "192k",
            "-t", f"{dur:.2f}", "-movflags", "+faststart", out_mp4,
        ]
        print(f"Rendering final MP4 ({main_preset}, CRF {main_crf}, -t {dur:.2f}s) -> {out_mp4}")
        subprocess.check_call(ff_args)
        print(f"DONE -> {out_mp4}")
        return out_mp4
    finally:
        if framed_main_path and os.path.exists(framed_main_path):
            try:
                os.remove(framed_main_path)
            except Exception:
                pass


def render_preview_frame(cfg, preview_time_sec=0.0, out_png=None):
    """Renders ONE exact preview frame (at preview_time_sec) including the REAL main video,
    its framing/auto-face crop, background, glass card blur, overlay PNG, VHS fx, and .ass.
    """
    if not shutil.which("ffmpeg"):
        raise RuntimeError("FFmpeg not found on PATH.")
    app_root = resolve_app_root(cfg)
    raw_work = str(cfg.get("work_dir") or "temp_audio").strip()
    work = Path(raw_work) if Path(raw_work).is_absolute() else (app_root / raw_work)
    work.mkdir(parents=True, exist_ok=True)
    fonts_dir = _resolve_fonts_dir(cfg, app_root)

    w, h = int(cfg["width"]), int(cfg["height"])
    raw_main = str(cfg.get("main_video_path") or "").strip()
    main_path = resolve_media_path(raw_main, app_root, work) if raw_main else ""
    has_main = bool(main_path and os.path.exists(main_path))
    main_is_video = has_main and Path(main_path).suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".flv", ".wmv", ".ts"}

    raw_main_t = float(cfg.get("main_duration_t", 0.0) or 0.0)
    probed_main_dur = _ffprobe_duration(main_path) if (has_main and main_is_video) else 0.0
    if raw_main_t > 0:
        dur = max(0.5, raw_main_t)
    elif probed_main_dur > 0.2:
        dur = probed_main_dur
    else:
        dur = max(0.5, float(cfg.get("duration_sec", 15)))

    t_sec = max(0.0, min(max(0.0, dur - 0.05), float(preview_time_sec or 0.0)))
    print(f"[PREVIEW] Rendering single frame at t={t_sec:.2f}s (total dur={dur:.2f}s)...")

    raw_ov = str(cfg.get("overlay_png_path") or "temp_audio/shorts_card_overlay_transparent.png").strip()
    overlay_png = resolve_media_path(raw_ov, app_root, work)
    if not overlay_png or not os.path.exists(overlay_png):
        overlay_png = str(work / "shorts_card_overlay_transparent.png")
        build_card_overlay_png(overlay_png, cfg)

    bg_mode = cfg.get("bg_mode", "motion")
    raw_bg = str(cfg.get("custom_bg_path") or "").strip()
    custom_bg = resolve_media_path(raw_bg, app_root, work) if raw_bg else ""
    bg_is_video = False
    bg_blank = False
    if bg_mode == "custom" and custom_bg and os.path.exists(custom_bg):
        bg_path = custom_bg
        bg_is_video = Path(custom_bg).suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}
        if bg_is_video:
            bg_src_dur = _ffprobe_duration(bg_path)
            if 0.2 < bg_src_dur <= t_sec:
                bg_blank = True
    else:
        bg_cfg = dict(cfg)
        if bg_mode == "default":
            bg_cfg["motion_bg_style"] = "ambient-pillar"
        tmp_bg_png = str(work / "_preview_bg_frame.png")
        render_motion_bg_frame(w, h, t_sec, bg_cfg).save(tmp_bg_png, "PNG")
        bg_path = tmp_bg_png
        bg_is_video = False

    # Prepare ASS (with Channel handle Dialogue/Comment updated BEFORE merge)
    want_eq = bool(cfg.get("burn_eq_ass", cfg.get("include_ass", True)))
    want_sub = bool(cfg.get("burn_subtitles", cfg.get("include_subtitles", False)))
    raw_eq_ass = str(cfg.get("eq_ass_path") or "").strip() if want_eq else ""
    raw_sub_ass = str(cfg.get("subtitle_ass_path") or "").strip() if want_sub else ""
    raw_merged_ass = str(cfg.get("merged_ass_path") or "temp_audio/merged_eq_and_subs.ass").strip()
    eq_ass = resolve_media_path(raw_eq_ass, app_root, work) if raw_eq_ass else ""
    sub_ass = resolve_media_path(raw_sub_ass, app_root, work) if raw_sub_ass else ""
    merged_ass = resolve_media_path(raw_merged_ass, app_root, work) if raw_merged_ass else str(work / "merged_eq_and_subs.ass")
    if merged_ass and not Path(merged_ass).is_absolute():
        merged_ass = str(app_root / merged_ass)
    use_eq = bool(want_eq and eq_ass and os.path.exists(eq_ass))
    use_sub = bool(want_sub and sub_ass and os.path.exists(sub_ass))
    use_premerged = bool((want_eq or want_sub) and merged_ass and os.path.exists(merged_ass))
    merged_ready = bool(cfg.get("_merged_ass_is_ready")) and use_premerged
    burn_ass = ""
    if merged_ready and want_eq and want_sub:
        burn_ass = merged_ass
    elif use_eq and use_sub:
        eq_norm = normalize_eq_ass_an5_to_an7(eq_ass, str(work / f"_eq_norm_{Path(eq_ass).name}"))
        eq_h = apply_channel_handle_to_eq_ass(eq_norm, str(work / f"_eq_handled_{Path(eq_ass).name}"), cfg, dur)
        burn_ass = merge_ass_files(eq_h, sub_ass, str(work / "merged_eq_and_subs.ass"), w, h) or ""
    elif use_eq:
        eq_norm = normalize_eq_ass_an5_to_an7(eq_ass, str(work / f"_eq_norm_{Path(eq_ass).name}"))
        burn_ass = apply_channel_handle_to_eq_ass(eq_norm, str(work / f"_eq_handled_{Path(eq_ass).name}"), cfg, dur)
    elif use_sub:
        burn_ass = sub_ass
    elif use_premerged:
        m_norm = normalize_eq_ass_an5_to_an7(merged_ass, str(work / "_merged_norm.ass"))
        burn_ass = apply_channel_handle_to_eq_ass(m_norm, str(work / "_merged_handled.ass"), cfg, dur)

    ff_args = ["ffmpeg", "-y"]
    if bg_blank:
        ff_args += ["-f", "lavfi", "-i", f"color=c=black:s={w}x{h}:d=1"]
    elif bg_is_video:
        ff_args += ["-ss", f"{t_sec:.3f}", "-i", bg_path]
    else:
        ff_args += ["-i", bg_path]
    ff_args += ["-i", overlay_png]

    main_idx = None
    if has_main:
        main_idx = 2
        if main_is_video:
            ff_args += ["-ss", f"{t_sec:.3f}", "-i", main_path]
        else:
            ff_args += ["-i", main_path]

    filters = []
    bg_fit = cfg.get("bg_fit", "cover")
    bg_scale = (f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:black"
                if bg_fit == "contain"
                else f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}")
    bg_ex = []
    if not bg_blank and float(cfg.get("bg_blur", 0)) > 0 and bg_mode == "custom":
        bg_ex.append(f"gblur=sigma={max(1, round(float(cfg['bg_blur']) * 0.7))}")
    if not bg_blank and float(cfg.get("bg_dim", 0)) > 0 and bg_mode == "custom":
        bg_ex.append(f"drawbox=x=0:y=0:w=iw:h=ih:color=black@{float(cfg['bg_dim']):.2f}:t=fill")
    filters.append(f"[0:v]{bg_scale},setsar=1" + ("," + ",".join(bg_ex) if bg_ex else "") + ",format=yuv420p[bgraw]")

    cx, cy, cw, ch = cfg["card_rect"]
    if float(cfg.get("card_blur", 0)) > 0:
        sigma = max(1, round(float(cfg["card_blur"]) * 0.65))
        filters += [
            "[bgraw]split=2[bgbase][bgforblur]",
            f"[bgforblur]crop={cw}:{ch}:{cx}:{cy},gblur=sigma={sigma}[bgblur]",
            f"[bgbase][bgblur]overlay={cx}:{cy}[stage0]",
        ]
    else:
        filters.append("[bgraw]copy[stage0]")

    vx, vy, vw, vh = cfg["video_rect"]
    ratio = vw / max(1, vh)
    zoom = max(1.0, min(5.0, float(cfg.get("video_zoom", 1.0))))
    if has_main:
        raw_json = str(cfg.get("general_data_json_path") or "").strip()
        json_path = resolve_media_path(raw_json, app_root, work) if raw_json else ""
        if not raw_json or (json_path and not os.path.exists(json_path)):
            found_json = _find_auto_json_path([work] + ([Path(main_path).parent] if has_main else []))
            if found_json:
                json_path = found_json
        targets = _select_face_targets(cfg, json_path, dur, zoom)
        targets = [t for t in targets if t["start"] < dur][:64]
        baseline_fh = next((float(t["fh"]) for t in targets if t.get("fh") and float(t["fh"]) > 0.02), None)
        transition_mode = str(cfg.get("face_transition_mode") or "cut")

        if cfg.get("video_fit") == "contain":
            filters.append(f"[{main_idx}:v]scale={vw}:{vh}:force_original_aspect_ratio=decrease,pad={vw}:{vh}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,format=yuv420p[mainclip]")
        elif targets:
            kf_list = []
            for tr in targets:
                st, en = max(0.0, tr["start"]), min(dur, tr["end"])
                if en - st <= 0.02:
                    continue
                sz = _compute_adaptive_zoom(tr, baseline_fh, cfg)
                hr = float(tr.get("headroomBias") or cfg.get("face_headroom_bias", 0.38))
                kf_list.append({"t": st, "zoom": float(sz), "cx": float(tr["cx"]), "cy": float(tr["cy"]), "headroom": hr})
            if kf_list:
                tail = dict(kf_list[-1])
                tail["t"] = dur + 2.0
                kf_list.append(tail)
                pz, pcx, pcy, phr = _evaluate_keyframe_at_time(kf_list, t_sec, transition_mode)
                src_w, src_h = _ffprobe_dims(main_path)
                if src_w <= 0 or src_h <= 0:
                    src_w, src_h = 1920, 1080
                cx_p, cy_p, cw_p, ch_p = _compute_exact_scene_crop(pcx, pcy, pz, phr, src_w, src_h, vw, vh)
                print(f"[PREVIEW FRAME] Framing @ t={t_sec:.2f}s | zoom={pz:.2f}x | pos=({pcx:.3f},{pcy:.3f}) | crop={cw_p}x{ch_p}@{cx_p},{cy_p} on {src_w}x{src_h}")
                filters.append(
                    f"[{main_idx}:v]crop={cw_p}:{ch_p}:{cx_p}:{cy_p},scale={vw}:{vh}:flags=lanczos,setsar=1,format=yuv420p[mainclip]"
                )
            else:
                filters.append(f"[{main_idx}:v]scale={vw}:{vh}:force_original_aspect_ratio=increase,crop={vw}:{vh},setsar=1,format=yuv420p[mainclip]")
        else:
            ox = (max(-100, min(100, float(cfg.get("video_offset_x", 0)))) + 100.0) / 200.0
            oy = (max(-100, min(100, float(cfg.get("video_offset_y", 0)))) + 100.0) / 200.0
            cw_e = f"if(gt(iw/ih\\,{ratio:.4f})\\,ih*{ratio:.4f}/{zoom:.2f}\\,iw/{zoom:.2f})"
            ch_e = f"if(gt(iw/ih\\,{ratio:.4f})\\,ih/{zoom:.2f}\\,iw/{ratio:.4f}/{zoom:.2f})"
            filters.append(f"[{main_idx}:v]crop=w='{cw_e}':h='{ch_e}':x='(iw-ow)*{ox:.3f}':y='(ih-oh)*{oy:.3f}',scale={vw}:{vh},setsar=1,format=yuv420p[mainclip]")
        filters.append(f"[stage0][mainclip]overlay={vx}:{vy}[stage1]")
    else:
        print("[PREVIEW] Warning: main_video_path not found — showing background + overlay only.")
        filters.append("[stage0]copy[stage1]")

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
    ass_part = f",setpts=PTS+{t_sec:.3f}/TB,ass='{escape_ass_filter_path(burn_ass)}'{fonts_part}" if burn_ass else ""
    filters.append(f"[stage1][1:v]overlay=0:0{vhs_part}{ass_part},format=rgb24[vout]")

    target_png = str(out_png or (work / "colab_frame_preview.png"))
    Path(target_png).parent.mkdir(parents=True, exist_ok=True)
    ff_args += ["-filter_complex", ";".join(filters), "-map", "[vout]", "-frames:v", "1", target_png]
    subprocess.check_call(ff_args)
    print(f"[PREVIEW] Saved exact frame -> {target_png}")
    return target_png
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
  // Burn mode drives which .ass file is burned in: merged (default), EQ only,
  // subtitles only, or none. Falls back to the legacy boolean flags.
  const legacyBurnEq = Boolean(tpl.showEqualizer && meta.includeAssInRender !== false);
  const legacyBurnSub = Boolean(meta.includeSubtitlesInRender);
  const burnMode: 'merged' | 'eq' | 'subs' | 'none' =
    meta.assBurnMode ??
    (legacyBurnEq && legacyBurnSub ? 'merged' : legacyBurnEq ? 'eq' : legacyBurnSub ? 'subs' : 'none');
  const burnEq = (burnMode === 'merged' || burnMode === 'eq') && Boolean(tpl.showEqualizer);
  const burnSub = (burnMode === 'merged' || burnMode === 'subs') && legacyBurnSub;
  const mainPath = meta.savedMainPath || meta.mainFilename || '';
  const bgPath = meta.savedBgPath || meta.bgFilename || '';
  const isVhs = meta.videoStyle?.rendererKind === 'vhs-grunge';
  const vhsFx = isVhs ? buildBlueprintFfmpegFilters(meta.videoStyle, tpl.width, tpl.height) : null;
  // Temp project folder: generated assets (.ass, overlay, saved media) live in
  // temp_projects/<projectId>/ instead of the shared temp_audio/.
  const projectId = (meta.projectId || '').trim();
  const workDir = projectId ? `temp_projects/${projectId}` : 'temp_audio';
  const outputDir = (meta.outputDir || tpl.outputDir || 'output').trim() || 'output';
  return {
    app_root: meta.appRoot || '',
    project_id: projectId,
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
    // Handle/watermark is written as its own Style+Dialogue/Comment line in the EQ .ass
    // before merge, so the overlay PNG no longer draws it.
    show_handle: Boolean(tpl.showHandle),
    handle_text: tpl.handleText,
    handle_x: Math.round(tpl.width / 2),
    handle_y: Math.round(tpl.handleY),
    handle_font: 'Terminal Greek 737 (437G)',
    handle_size: 67,
    handle_bold: true,
    handle_spacing: 0,
    handle_color: '#FFFFFF',
    handle_opacity: 1.0,
    handle_in_overlay: false,
    eq_style: eq.style,
    eq_fps: Number(eq.fps.toFixed(2)),
    eq_band_count: Math.round(eq.bandCount),
    eq_bar_width: Math.round(eq.barWidth),
    eq_bar_gap: Math.round(eq.barGap),
    eq_max_height: Math.round(eq.maxHeight),
    eq_min_height: Math.round(eq.minHeight),
    eq_corner_radius: Math.round(eq.cornerRadius),
    eq_radial_inner_radius: Math.round(eq.radialInnerRadius),
    eq_show_horizon_line: Boolean(eq.showHorizonLine),
    eq_primary_color: eq.primaryColor,
    eq_secondary_color: eq.secondaryColor,
    eq_use_secondary_color: Boolean(eq.useSecondaryColor),
    eq_opacity: Math.round(eq.opacity),
    eq_blur: Number(eq.blur.toFixed(1)),
    eq_border_width: Number(eq.borderWidth.toFixed(1)),
    eq_border_color: eq.borderColor,
    eq_style_name: eq.styleName,
    eq_layer: Math.round(eq.layer),
    eq_sensitivity: Number(eq.sensitivity.toFixed(2)),
    eq_min_freq: Math.round(eq.minFreq),
    eq_max_freq: Math.round(eq.maxFreq),
    eq_attack: Number(eq.attack.toFixed(2)),
    eq_release: Number(eq.release.toFixed(2)),
    eq_noise_gate: Number(eq.noiseGate.toFixed(2)),
    eq_trim_start: Number(eq.trimStart.toFixed(2)),
    eq_trim_end: Number(eq.trimEnd.toFixed(2)),
    eq_time_offset: Number(eq.timeOffset.toFixed(2)),
    eq_export_mode: eq.exportMode,
    eq_merge_identical: Boolean(eq.mergeIdentical),
    eq_quantize_step: Math.round(eq.quantizeStep),
    eq_x_offset: Math.round(tpl.eqXOffset ?? 0),
    eq_center_x: Math.round(tpl.width / 2 + (tpl.eqXOffset ?? 0)),
    eq_y: Math.round(tpl.eqY),
    eq_scale: Number(tpl.eqScale.toFixed(2)),
    generate_eq_ass: Boolean(tpl.showEqualizer),
    generate_srt_with_gemini: false,
    gemini_language: 'auto',
    gemini_model: 'gemini-2.5-flash',
    srt_path: '',
    subtitle_json_path: '',
    subtitle_style_preset: 'active_app_style',
    subtitle_style_ass_path: '',
    active_subtitle_style_name: meta.activeSubtitleStyle?.styleName || 'ShortsSub',
    active_subtitle_style_lines: meta.activeSubtitleStyle?.styleLines ?? [
      'Style: ShortsSub,Arial,62,&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,2,60,60,640,1',
    ],
    active_subtitle_style_playres_x: meta.activeSubtitleStyle?.playResX ?? 1080,
    active_subtitle_style_playres_y: meta.activeSubtitleStyle?.playResY ?? 1920,
    include_ass: burnEq,
    burn_eq_ass: burnEq,
    include_subtitles: burnSub,
    burn_subtitles: burnSub,
    ass_burn_mode: burnMode,
    audio_or_video_path: mainPath || meta.audioFilename || '',
    custom_bg_path: bgPath,
    main_video_path: mainPath,
    bg_music_path: meta.bgMusicSavedPath || meta.bgMusicFilename || '',
    bg_music_volume: Number(tpl.bgMusicVolume.toFixed(2)),
    main_audio_volume: Number(tpl.mainAudioVolume.toFixed(2)),
    bg_music_fade_in: Number(tpl.bgMusicFadeInSec.toFixed(2)),
    bg_music_fade_out: Number(tpl.bgMusicFadeOutSec.toFixed(2)),
    bg_music_loop: tpl.bgMusicLoop,
    general_data_json_path: meta.faceJsonFilename || '',
    overlay_png_path: `${workDir}/${meta.overlayFilename || `${slug}_card_overlay_transparent.png`}`,
    eq_ass_path: burnEq ? `${workDir}/${assName}` : '',
    subtitle_ass_path: burnSub ? `${workDir}/${subName}` : '',
    merged_ass_path: burnEq && burnSub ? `${workDir}/${mergedName}` : '',
    output_mp4: meta.outputFilename || `${slug}_final_render.mp4`,
    output_dir: outputDir,
    work_dir: workDir,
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
  const burnModeLabel = String(cfg.ass_burn_mode || 'none');
  const burnSummary =
    burnModeLabel === 'merged'
      ? `EQ + Subtitles (merged -> ${cfg.merged_ass_path || 'merged_eq_and_subs.ass'})`
      : burnModeLabel === 'eq'
        ? `EQ ONLY (-> ${cfg.eq_ass_path || 'equalizer.ass'})`
        : burnModeLabel === 'subs'
          ? `Subtitles ONLY (-> ${cfg.subtitle_ass_path || 'subtitle.ass'})`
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
  const projectId = (meta.projectId || '').trim();
  const workDir = projectId ? `temp_projects/${projectId}` : 'temp_audio';
  const overlayName = meta.overlayFilename || 'shorts_card_overlay_transparent.png';
  const eqAssName = meta.assFilename || 'shorts_1080x1920_equalizer.ass';
  const subAssName = meta.subtitleAssFilename || 'subtitle.ass';
  const mergedAssName = meta.mergedAssFilename || 'merged_eq_and_subs.ass';

  const colabAppRoot = '/content/drive/MyDrive/ai/EQ_ASS';
  const rawOut = (meta.outputDir || tpl.outputDir || '').trim();
  const colabOutputDir =
    rawOut && rawOut !== 'output' && rawOut !== './output'
      ? rawOut
      : '/content/drive/MyDrive/ai/EQ_ASS_Output';
  const showFraming = Boolean(meta.includeColabFramingParams);
  const showAudio = Boolean(meta.includeColabAudioParams);
  const sliderMaxDur = Math.max(
    1,
    Number(((tpl.mainDurationSec > 0 ? tpl.mainDurationSec : meta.durationSec) ?? 15).toFixed(1)),
  );

  const framingSection = showFraming
    ? `
#@markdown ### Main Video Framing (Premiere-style keyframes, Manual 1x-5x Zoom, or Auto-Face JSON)
video_frame_mode = ${JSON.stringify(tpl.videoFrameMode)} #@param ["manual", "auto-face"]
video_fit = ${JSON.stringify(tpl.videoFit)} #@param ["cover", "contain"]
video_zoom = ${tpl.videoZoom.toFixed(2)} #@param {type:"slider", min:1.0, max:5.0, step:0.05}
video_offset_x = ${tpl.videoOffsetX} #@param {type:"slider", min:-100, max:100, step:2}
video_offset_y = ${tpl.videoOffsetY} #@param {type:"slider", min:-100, max:100, step:2}
face_headroom_bias = ${tpl.faceHeadroomBias.toFixed(2)} #@param {type:"slider", min:0.2, max:0.55, step:0.02}
face_transition_mode = ${JSON.stringify(tpl.faceTransitionMode)} #@param ["cut", "smooth"]
`
    : `
# Main Video Framing (hidden from #@param — enable in the app to expose; values remain active in CONFIG)
video_frame_mode = ${JSON.stringify(tpl.videoFrameMode)}
video_fit = ${JSON.stringify(tpl.videoFit)}
video_zoom = ${tpl.videoZoom.toFixed(2)}
video_offset_x = ${tpl.videoOffsetX}
video_offset_y = ${tpl.videoOffsetY}
face_headroom_bias = ${tpl.faceHeadroomBias.toFixed(2)}
face_transition_mode = ${JSON.stringify(tpl.faceTransitionMode)}
`;

  const audioSection = showAudio
    ? `
#@markdown ### Audio (background music bed under the main audio)
bg_music_volume = ${tpl.bgMusicVolume.toFixed(2)} #@param {type:"slider", min:0, max:1, step:0.05}
main_audio_volume = ${tpl.mainAudioVolume.toFixed(2)} #@param {type:"slider", min:0, max:1, step:0.05}
bg_music_fade_in = ${tpl.bgMusicFadeInSec.toFixed(2)} #@param {type:"number"}
bg_music_fade_out = ${tpl.bgMusicFadeOutSec.toFixed(2)} #@param {type:"number"}
bg_music_loop = ${tpl.bgMusicLoop ? 'True' : 'False'} #@param {type:"boolean"}
`
    : `
# Audio settings (hidden from #@param — enable in the app to expose; values remain active in CONFIG)
bg_music_volume = ${tpl.bgMusicVolume.toFixed(2)}
main_audio_volume = ${tpl.mainAudioVolume.toFixed(2)}
bg_music_fade_in = ${tpl.bgMusicFadeInSec.toFixed(2)}
bg_music_fade_out = ${tpl.bgMusicFadeOutSec.toFixed(2)}
bg_music_loop = ${tpl.bgMusicLoop ? 'True' : 'False'}
`;

  return `#@title ASS EQ Studio — Shorts Template Render Engine (Colab) { display-mode: "form" }
# Single self-contained Colab cell. Mirrors the Windows render_shorts.py engine 1:1.
# - Repo is cloned & anchored at /content/drive/MyDrive/ai/EQ_ASS (APP_ROOT).
# - Default output directory is /content/drive/MyDrive/ai/EQ_ASS_Output.
# - Temp project folder is auto-named after the folder containing main_video_path.
# - Leaving general_data_json_path empty auto-picks any .json inside that folder (random if >1).
# - Toggling show_handle off writes the Channel handle line as 'Comment:' in EQ.ass before merging.
# - Enabling preview_without_render renders ONE exact frame (with main video + framing + .ass) and stops.

#@markdown ### 1. Drive & Input Paths
mount_google_drive = True #@param {type:"boolean"}
main_video_path = ${JSON.stringify(meta.mainFilename || '')} #@param {type:"string"}
custom_bg_path = ${JSON.stringify(meta.bgFilename || '')} #@param {type:"string"}
bg_music_path = "" #@param {type:"string"}
merged_ass_path = ${JSON.stringify(`${workDir}/${mergedAssName}`)} #@param {type:"string"}
general_data_json_path = ${JSON.stringify(meta.faceJsonFilename || '')} #@param {type:"string"}
overlay_png_path = ${JSON.stringify(`${workDir}/${overlayName}`)} #@param {type:"string"}

# Internal project / repo / path variables (removed from #@param, preserved in code)
project_temp_id = ${JSON.stringify(projectId)}
clone_github_repo = True
github_repo_url = ${JSON.stringify(GITHUB_REPO_URL)}
app_root_dir = ${JSON.stringify(colabAppRoot)}
output_dir = ${JSON.stringify(colabOutputDir)}
style_cache_dir = "style_cache"
audio_or_video_path = ${JSON.stringify(meta.audioFilename || meta.mainFilename || '')}
eq_ass_path = ${JSON.stringify(tpl.showEqualizer ? `${workDir}/${eqAssName}` : '')}
subtitle_ass_path = ${JSON.stringify(meta.includeSubtitlesInRender ? `${workDir}/${subAssName}` : '')}
duration_sec = ${sliderMaxDur}

#@markdown ### 2. Background Mode, Motion Graphics & Style Encoding
bg_mode = ${JSON.stringify(tpl.bgMode)} #@param ["default", "motion", "custom"]
motion_bg_style = ${JSON.stringify(tpl.motionBgStyle)} #@param ${JSON.stringify(motionStyles)}
motion_bg_base_color = ${JSON.stringify(tpl.motionBgBaseColor)} #@param {type:"string"}
motion_bg_accent_color = ${JSON.stringify(tpl.motionBgAccentColor)} #@param {type:"string"}
motion_bg_speed = ${tpl.motionBgSpeed.toFixed(2)} #@param {type:"slider", min:0.2, max:2.5, step:0.05}
motion_bg_intensity = ${tpl.motionBgIntensity.toFixed(2)} #@param {type:"slider", min:0.2, max:1.5, step:0.05}
bg_blur = ${tpl.bgBlur} #@param {type:"slider", min:0, max:30, step:1}
bg_dim = ${tpl.bgDim.toFixed(2)} #@param {type:"slider", min:0, max:0.85, step:0.02}
style_duration_t = ${Number(tpl.styleDurationSec.toFixed(2))} #@param {type:"number"}
style_preset = ${JSON.stringify(tpl.stylePreset)} #@param ${JSON.stringify(X264_PRESETS)}
style_crf = ${Math.round(tpl.styleCrf)} #@param {type:"slider", min:0, max:51, step:1}
${framingSection}${audioSection}
#@markdown ### Glass Card, Controls & Appearance
card_opacity = ${tpl.cardOpacity.toFixed(2)} #@param {type:"slider", min:0.05, max:0.95, step:0.02}
card_blur = ${tpl.cardBlur} #@param {type:"slider", min:0, max:45, step:1}
card_tint = ${JSON.stringify(tpl.cardTint)} #@param {type:"string"}
device_label = ${JSON.stringify(tpl.deviceLabel)} #@param {type:"string"}

#@markdown ### Subs & EQ Pipeline (EQ .ass + Channel Handle + Gemini SRT + Style + Merge)
generate_eq_ass = ${tpl.showEqualizer ? 'True' : 'False'} #@param {type:"boolean"}
eq_x_offset = ${Math.round(tpl.eqXOffset ?? 0)} #@param {type:"slider", min:-${Math.round(tpl.width * 0.45)}, max:${Math.round(tpl.width * 0.45)}, step:4}
eq_y = ${Math.round(tpl.eqY)} #@param {type:"slider", min:${Math.round(tpl.height * 0.08)}, max:${Math.round(tpl.height * 0.96)}, step:4}
eq_scale = ${tpl.eqScale.toFixed(2)} #@param {type:"slider", min:0.35, max:1.4, step:0.02}
show_handle = ${tpl.showHandle ? 'True' : 'False'} #@param {type:"boolean"}
handle_text = ${JSON.stringify(tpl.handleText)} #@param {type:"string"}
generate_srt_with_gemini = False #@param {type:"boolean"}
gemini_language = "auto" #@param ["auto", "English", "Persian", "Arabic", "Turkish", "Urdu", "Spanish", "French", "German"]
gemini_model = "gemini-2.5-flash" #@param ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3.5-flash-lite"]
srt_path = "" #@param {type:"string"}
subtitle_json_path = "" #@param {type:"string"}
subtitle_style_preset = "active_app_style" #@param ["active_app_style", "Shorts Bold White", "Editorial Gold", "custom_ass_file"]
subtitle_style_ass_path = "" #@param {type:"string"}
burn_choice = ${JSON.stringify(meta.assBurnMode || 'merged')} #@param ["merged", "eq", "subs", "none"]

#@markdown ### Preview Without Render
preview_without_render = False #@param {type:"boolean"}
preview_time_sec = 0.0 #@param {type:"slider", min:0, max:${sliderMaxDur}, step:0.5}

#@markdown ### Final Rendering
main_duration_t = ${Number(tpl.mainDurationSec.toFixed(2))} #@param {type:"number"}
main_preset = ${JSON.stringify(tpl.mainPreset)} #@param ${JSON.stringify(X264_PRESETS)}
main_crf = ${Math.round(tpl.mainCrf)} #@param {type:"slider", min:0, max:51, step:1}
fps = ${tpl.fps} #@param {type:"integer"}
auto_download_mp4 = False #@param {type:"boolean"}

# ── Setup: Drive mount, GitHub clone, folder-named temp project ──────────────
import os, re, shutil, subprocess
from pathlib import Path

if mount_google_drive:
    try:
        from google.colab import drive as _gdrive
        _gdrive.mount("/content/drive")
    except Exception as _drive_err:
        print("Drive mount skipped:", _drive_err)

if not shutil.which("ffmpeg"):
    print("Installing FFmpeg...")
    subprocess.run(["apt-get", "-y", "-qq", "install", "ffmpeg"], capture_output=True)

PROTECTED_CACHE_DIRS = ("style_cache", "fonts")
PRESERVED_WORK_DIRS = ("temp_projects", "temp_audio", "output")


def _merge_dir_add_only(src_dir, dst_dir):
    """Copies ONLY files that do not already exist at dst_dir; never overwrites or deletes."""
    src_p, dst_p = Path(src_dir), Path(dst_dir)
    if not src_p.exists():
        return 0
    dst_p.mkdir(parents=True, exist_ok=True)
    added = 0
    for item in src_p.rglob("*"):
        if not item.is_file():
            continue
        rel = item.relative_to(src_p)
        target = dst_p / rel
        if not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(str(item), str(target))
            added += 1
    return added


def _sync_repo_non_destructive(repo_url, repo_dir):
    """Clones or checks remote for NEW files in style_cache/ & fonts/ WITHOUT replacing existing files."""
    repo_dir = Path(repo_dir).expanduser()
    repo_dir.parent.mkdir(parents=True, exist_ok=True)
    if not (repo_dir / ".git").exists():
        has_existing = repo_dir.exists() and any(repo_dir.iterdir())
        if has_existing:
            tmp_clone = repo_dir.parent / f"._tmp_clone_{repo_dir.name}"
            if tmp_clone.exists():
                shutil.rmtree(str(tmp_clone), ignore_errors=True)
            print(f"Cloning {repo_url} into staging folder to preserve existing style_cache/ & fonts/ ...")
            subprocess.check_call(["git", "clone", "--depth", "1", repo_url, str(tmp_clone)])
            added_cache = 0
            for item in tmp_clone.iterdir():
                dst = repo_dir / item.name
                if item.name in PROTECTED_CACHE_DIRS:
                    added_cache += _merge_dir_add_only(item, dst)
                elif item.name in PRESERVED_WORK_DIRS and dst.exists():
                    continue
                elif item.name == ".git":
                    if not dst.exists():
                        shutil.move(str(item), str(dst))
                elif not dst.exists():
                    shutil.move(str(item), str(dst))
            shutil.rmtree(str(tmp_clone), ignore_errors=True)
            print(f"[CACHE SAFE] Existing folders preserved. Added {added_cache} new file(s) to style_cache/ or fonts/.")
        else:
            print(f"Cloning {repo_url} -> {repo_dir} ...")
            subprocess.check_call(["git", "clone", "--depth", "1", repo_url, str(repo_dir)])
    else:
        print(f"Using existing repo at {repo_dir}")
        fetch = subprocess.run(
            ["git", "-C", str(repo_dir), "fetch", "--depth", "1", "origin"],
            capture_output=True, text=True,
        )
        if fetch.returncode == 0:
            ls = subprocess.run(
                ["git", "-C", str(repo_dir), "ls-tree", "-r", "--name-only", "FETCH_HEAD", "--", *PROTECTED_CACHE_DIRS],
                capture_output=True, text=True,
            )
            added_cache = 0
            if ls.returncode == 0:
                for rel_path in [x.strip() for x in ls.stdout.splitlines() if x.strip()]:
                    target = repo_dir / rel_path
                    if not target.exists():
                        blob = subprocess.run(
                            ["git", "-C", str(repo_dir), "show", f"FETCH_HEAD:{rel_path}"],
                            capture_output=True,
                        )
                        if blob.returncode == 0:
                            target.parent.mkdir(parents=True, exist_ok=True)
                            target.write_bytes(blob.stdout)
                            added_cache += 1
            if added_cache > 0:
                print(f"[CACHE SAFE] Added {added_cache} new file(s) to style_cache/ or fonts/ (existing files untouched).")
            else:
                print("[CACHE SAFE] No new files in style_cache/ or fonts/ — left untouched.")
        else:
            print("[CACHE SAFE] Remote check skipped (offline or rate-limited) — local style_cache/ & fonts/ left untouched.")


active_app_root = ""
if clone_github_repo:
    repo_dir = Path(app_root_dir).expanduser()
    _sync_repo_non_destructive(github_repo_url, repo_dir)
    os.chdir(str(repo_dir))
    active_app_root = str(repo_dir.resolve())
    print(f"[APP_ROOT] {active_app_root}")
elif app_root_dir and Path(app_root_dir).exists():
    active_app_root = str(Path(app_root_dir).resolve())
    os.chdir(active_app_root)
    print(f"[APP_ROOT] {active_app_root}")

Path(output_dir).mkdir(parents=True, exist_ok=True)

# ── UNIFIED RENDER ENGINE (identical to the Windows render_shorts.py) ────────
${SHARED_PYTHON_ENGINE_BODY}

# Auto-derive temp project folder from the folder containing main_video_path
project_id_clean = _derive_project_id_from_main_video(main_video_path, fallback=project_temp_id or "default")
work_dir = f"temp_projects/{project_id_clean}"
Path(work_dir).mkdir(parents=True, exist_ok=True)
print(f"[PROJECT] Temp project folder ready -> {work_dir}")

output_mp4_name = "${meta.outputFilename || 'shorts_final_render.mp4'}"

CONFIG = ${toPythonLiteral({ ...cfg, app_root: '' })}
CONFIG.update({
    "app_root": active_app_root,
    "project_id": project_id_clean,
    "work_dir": work_dir,
    "main_video_path": main_video_path,
    "audio_or_video_path": audio_or_video_path or main_video_path,
    "custom_bg_path": custom_bg_path,
    "bg_music_path": bg_music_path,
    "overlay_png_path": overlay_png_path or f"{work_dir}/${overlayName}",
    "eq_ass_path": eq_ass_path,
    "subtitle_ass_path": subtitle_ass_path,
    "merged_ass_path": merged_ass_path,
    "burn_eq_ass": burn_choice in ("merged", "eq"),
    "include_ass": burn_choice in ("merged", "eq"),
    "burn_subtitles": burn_choice in ("merged", "subs"),
    "include_subtitles": burn_choice in ("merged", "subs"),
    "ass_burn_mode": burn_choice,
    "general_data_json_path": general_data_json_path,
    "output_mp4": output_mp4_name,
    "output_dir": output_dir,
    "style_cache_dir": style_cache_dir,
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
    "face_transition_mode": face_transition_mode,
    "bg_music_volume": float(bg_music_volume),
    "main_audio_volume": float(main_audio_volume),
    "bg_music_fade_in": float(bg_music_fade_in),
    "bg_music_fade_out": float(bg_music_fade_out),
    "bg_music_loop": bool(bg_music_loop),
    "card_opacity": float(card_opacity),
    "card_blur": int(card_blur),
    "card_tint": card_tint,
    "device_label": device_label,
    "generate_eq_ass": bool(generate_eq_ass),
    "eq_x_offset": int(eq_x_offset),
    "eq_center_x": int(round(CONFIG["width"] / 2 + int(eq_x_offset))),
    "eq_y": int(eq_y),
    "eq_scale": float(eq_scale),
    "show_handle": bool(show_handle),
    "handle_text": handle_text,
    "generate_srt_with_gemini": bool(generate_srt_with_gemini),
    "gemini_language": gemini_language,
    "gemini_model": gemini_model,
    "srt_path": srt_path,
    "subtitle_json_path": subtitle_json_path,
    "subtitle_style_preset": subtitle_style_preset,
    "subtitle_style_ass_path": subtitle_style_ass_path,
})

# Run exact Subs & EQ pipeline (EQ .ass + Channel handle Dialogue/Comment + Gemini/JSON/file SRT + subtitle.ass + merge)
CONFIG = run_subs_and_eq_pipeline(CONFIG)

if preview_without_render:
    from IPython.display import Image as IPyImage, display
    _prev_png = render_preview_frame(CONFIG, float(preview_time_sec), str(Path(work_dir) / "colab_frame_preview.png"))
    display(IPyImage(filename=_prev_png, width=360))
    print(f"[PREVIEW ONLY] Stopped before full render (t={float(preview_time_sec):.2f}s). Uncheck preview_without_render to render MP4.")
else:
    final_mp4 = run_shorts_render(CONFIG)
    print(f"[OUTPUT] Final video -> {Path(final_mp4).resolve()} (output_dir='{output_dir}')")
    if auto_download_mp4:
        try:
            from google.colab import files
            files.download(final_mp4)
        except Exception as _e:
            print("Auto-download skipped:", _e)
`;
}

/**
 * Generates a dedicated "Mother Cell" for Google Colab that launches the exact
 * Node.js + React + Express ASS EQ Studio UI directly inside Colab (no Flask/Gradio rewrite needed).
 */
export function generateColabUiMotherCell(repoUrl = GITHUB_REPO_URL): string {
  return `#@title ASS EQ Studio — Mother Cell (Run Full Node.js UI in Colab) { display-mode: "form" }
# Launches the EXACT same React + Express + FFmpeg web app inside Google Colab
# without rewriting anything in Flask or Gradio.
#
# Notes:
#   - Repo is cloned & anchored at /content/drive/MyDrive/ai/EQ_ASS (APP_ROOT)
#   - Default output directory is created at /content/drive/MyDrive/ai/EQ_ASS_Output
#   - Keep this cell running only during setup; the Node server runs in the background.

#@markdown ### 1. Paths & Repo Setup
mount_google_drive = True #@param {type:"boolean"}
github_repo_url = ${JSON.stringify(repoUrl)} #@param {type:"string"}
app_root_dir = "/content/drive/MyDrive/ai/EQ_ASS" #@param {type:"string"}
output_dir = "/content/drive/MyDrive/ai/EQ_ASS_Output" #@param {type:"string"}
git_pull_if_exists = False #@param {type:"boolean"}
force_npm_install = False #@param {type:"boolean"}

#@markdown ### 2. Display Mode inside Colab
display_mode = "iframe" #@param ["iframe", "new_tab", "cloudflared_tunnel"]
iframe_height_px = 860 #@param {type:"integer"}
port = 3000 #@param {type:"integer"}

import os, re, shutil, subprocess, time, urllib.request
from pathlib import Path

# 1. Mount Google Drive
if mount_google_drive:
    try:
        from google.colab import drive as _gdrive
        _gdrive.mount("/content/drive")
    except Exception as _e:
        print("[DRIVE] Mount skipped:", _e)

# 2. Ensure FFmpeg is installed
if not shutil.which("ffmpeg"):
    print("[SETUP] Installing FFmpeg...")
    subprocess.check_call(["apt-get", "-y", "-qq", "update"])
    subprocess.check_call(["apt-get", "-y", "-qq", "install", "ffmpeg"])
else:
    print("[SETUP] FFmpeg ready:", shutil.which("ffmpeg"))

# 3. Ensure Node.js 20 LTS is installed
def _node_major():
    try:
        out = subprocess.check_output(["node", "-v"], text=True).strip().lstrip("v")
        return int(out.split(".")[0])
    except Exception:
        return 0

if _node_major() < 20:
    print("[SETUP] Installing Node.js 20 LTS...")
    subprocess.check_call("curl -fsSL https://deb.nodesource.com/setup_20.x | bash -", shell=True)
    subprocess.check_call(["apt-get", "-y", "-qq", "install", "nodejs"])
print("[SETUP] Node:", subprocess.check_output(["node", "-v"], text=True).strip(),
      "| npm:", subprocess.check_output(["npm", "-v"], text=True).strip())

# 4. Clone repo into APP_ROOT on Google Drive
repo_dir = Path(app_root_dir).expanduser()
repo_dir.parent.mkdir(parents=True, exist_ok=True)
Path(output_dir).mkdir(parents=True, exist_ok=True)

if not (repo_dir / ".git").exists():
    print(f"[REPO] Cloning {github_repo_url} -> {repo_dir}")
    subprocess.check_call(["git", "clone", "--depth", "1", github_repo_url, str(repo_dir)])
elif git_pull_if_exists:
    print(f"[REPO] Updating {repo_dir} ...")
    subprocess.run(["git", "-C", str(repo_dir), "pull", "--ff-only"], check=False)
else:
    print(f"[REPO] Using existing repo at {repo_dir}")

os.chdir(str(repo_dir))

# 5. Install dependencies (Google Drive can be slow; use a local cache if needed)
if force_npm_install or not (repo_dir / "node_modules").exists():
    print("[NPM] Running npm install (first run on Drive can take 1-3 minutes)...")
    subprocess.check_call(["npm", "install", "--no-audit", "--no-fund"])
else:
    print("[NPM] Existing node_modules found — skipping install.")

# 6. Restart any previous server on this port & start ASS EQ Studio in background
subprocess.run(f"fuser -k {port}/tcp 2>/dev/null || true", shell=True)
log_path = Path("/tmp/ass_eq_studio.log")
env = os.environ.copy()
env["PORT"] = str(port)
env["OUTPUT_DIR"] = str(output_dir)

print(f"[SERVER] Starting ASS EQ Studio on port {port} (logs -> {log_path}) ...")
with open(log_path, "w") as _log:
    proc = subprocess.Popen(
        ["npm", "run", "dev"],
        cwd=str(repo_dir),
        env=env,
        stdout=_log,
        stderr=subprocess.STDOUT,
        start_new_session=True,
    )

# Wait for HTTP readiness
ready = False
for _ in range(90):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}", timeout=2) as _r:
            if _r.status < 500:
                ready = True
                break
    except Exception:
        time.sleep(1)

if not ready:
    print("[ERROR] Server did not start in time. Last 40 log lines:")
    print("\\n".join(log_path.read_text(errors="ignore").splitlines()[-40:]))
    raise RuntimeError(f"ASS EQ Studio failed to start on port {port}")

print(f"[READY] ASS EQ Studio is live (PID {proc.pid}) | APP_ROOT={repo_dir} | OUTPUT={output_dir}")

# 7. Expose the UI
if display_mode == "iframe":
    from google.colab import output as _colab_output
    _colab_output.serve_kernel_port_as_iframe(port, height=int(iframe_height_px))
elif display_mode == "new_tab":
    from google.colab import output as _colab_output
    _colab_output.serve_kernel_port_as_window(port)
elif display_mode == "cloudflared_tunnel":
    cf_bin = Path("/tmp/cloudflared")
    if not cf_bin.exists():
        print("[TUNNEL] Downloading cloudflared...")
        subprocess.check_call(
            ["curl", "-fsSL", "-o", str(cf_bin),
             "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64"]
        )
        cf_bin.chmod(0o755)
    cf_log = Path("/tmp/cloudflared.log")
    with open(cf_log, "w") as _cf:
        subprocess.Popen(
            [str(cf_bin), "tunnel", "--url", f"http://127.0.0.1:{port}"],
            stdout=_cf,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
    public_url = None
    for _ in range(30):
        txt = cf_log.read_text(errors="ignore")
        m = re.search(r"https://[a-z0-9-]+\\.trycloudflare\\.com", txt)
        if m:
            public_url = m.group(0)
            break
        time.sleep(1)
    if public_url:
        print(f"[TUNNEL] Open ASS EQ Studio in any browser tab -> {public_url}")
    else:
        print("[TUNNEL] URL not found yet. Check /tmp/cloudflared.log")
`;
}

