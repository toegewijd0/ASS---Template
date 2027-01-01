import type { EqualizerConfig } from '../types/equalizer';
import {
  computeShortsCardLayout,
  type ShortsTemplateConfig,
  X264_PRESETS,
} from '../types/template';
import { buildBlueprintFfmpegFilters, extractBlueprintOverlayConfig } from '../types/videoStyle';
import { deriveProjectIdFromMainVideo } from './projectStore';
import { generateEnginePyColabCell, generateEnginePyScript } from './enginePy';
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
import ctypes
import hashlib
import json
import math
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import wave
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

# Adjust how much of CURRENTLY AVAILABLE RAM the render engine may use (0.10 to 0.85).
RAM_USAGE_PCT = 0.65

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
    """Finds a real scalable TrueType font on Windows, macOS, or Linux."""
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


def _evaluate_keyframe_at_time(kfs, time_sec, transition_mode):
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


def _derive_output_mp4_name(main_video_path, main_crf, fallback_stem="shorts_final_render"):
    raw = str(main_video_path or "").strip().replace("\\", "/")
    stem = Path(raw).stem.strip() if raw else ""
    if not stem:
        stem = str(fallback_stem or "shorts_final_render").strip()
    stem = re.sub(r'[<>:"/\\|?*]+', "_", stem).strip(" ._") or "shorts_final_render"
    crf_i = max(0, min(51, int(round(float(main_crf)))))
    return f"{stem}_crf{crf_i}.mp4"


def _detect_memory_plan(ram_usage_pct=None, src_w=1920, src_h=1080):
    pct = float(RAM_USAGE_PCT if ram_usage_pct is None else ram_usage_pct)
    pct = max(0.10, min(0.85, pct))
    total_bytes = avail_bytes = 0
    source = "fallback"
    try:
        import psutil
        vm = psutil.virtual_memory()
        total_bytes = int(vm.total)
        avail_bytes = int(vm.available)
        source = "psutil"
    except Exception:
        pass
    if total_bytes <= 0 or avail_bytes <= 0:
        if os.name == "nt":
            try:
                class _MEMORYSTATUSEX(ctypes.Structure):
                    _fields_ = [
                        ("dwLength", ctypes.c_ulong),
                        ("dwMemoryLoad", ctypes.c_ulong),
                        ("ullTotalPhys", ctypes.c_ulonglong),
                        ("ullAvailPhys", ctypes.c_ulonglong),
                        ("ullTotalPageFile", ctypes.c_ulonglong),
                        ("ullAvailPageFile", ctypes.c_ulonglong),
                        ("ullTotalVirtual", ctypes.c_ulonglong),
                        ("ullAvailVirtual", ctypes.c_ulonglong),
                        ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
                    ]
                stat = _MEMORYSTATUSEX()
                stat.dwLength = ctypes.sizeof(_MEMORYSTATUSEX)
                if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                    total_bytes = int(stat.ullTotalPhys)
                    avail_bytes = int(stat.ullAvailPhys)
                    source = "win32"
            except Exception:
                pass
        elif os.path.exists("/proc/meminfo"):
            try:
                info = {}
                for ln in Path("/proc/meminfo").read_text(encoding="utf-8", errors="ignore").splitlines():
                    m = re.match(r"^(\w+):\s+(\d+)\s*kB", ln)
                    if m:
                        info[m.group(1)] = int(m.group(2)) * 1024
                total_bytes = info.get("MemTotal", 0)
                avail_bytes = info.get("MemAvailable", info.get("MemFree", 0))
                source = "procfs"
                # Respect container / Colab cgroup memory limits if lower than host RAM
                for lim_p, cur_p in (
                    ("/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory.current"),
                    ("/sys/fs/cgroup/memory/memory.limit_in_bytes", "/sys/fs/cgroup/memory/memory.usage_in_bytes"),
                ):
                    if os.path.exists(lim_p) and os.path.exists(cur_p):
                        lim_raw = Path(lim_p).read_text(encoding="utf-8").strip()
                        if lim_raw.isdigit():
                            lim_b = int(lim_raw)
                            cur_b = int(Path(cur_p).read_text(encoding="utf-8").strip() or "0")
                            if 64 * 1024 * 1024 < lim_b < total_bytes:
                                total_bytes = lim_b
                                avail_bytes = min(avail_bytes, max(0, lim_b - cur_b))
                                source = "cgroup"
                                break
            except Exception:
                pass
    if total_bytes <= 0 or avail_bytes <= 0:
        total_bytes = 4 * 1024 ** 3
        avail_bytes = 2 * 1024 ** 3

    total_mb = total_bytes / (1024.0 * 1024.0)
    avail_mb = avail_bytes / (1024.0 * 1024.0)
    budget_mb = max(512.0, avail_mb * pct)
    cpu_count = max(1, os.cpu_count() or 2)

    px_ratio = max(0.5, (max(1, int(src_w or 1920)) * max(1, int(src_h or 1080))) / (1920.0 * 1080.0))
    est_worker_mb = max(480.0, 680.0 * px_ratio)
    if budget_mb < 1600:
        scene_workers = 1
    else:
        scene_workers = max(1, min(4, cpu_count, int(budget_mb // est_worker_mb)))
    ffmpeg_threads = max(1, min(cpu_count, int(budget_mb // 420.0)))
    worker_threads = max(1, ffmpeg_threads // scene_workers)
    queue_size = max(64, min(1024, int(budget_mb // 8.0)))
    return {
        "source": source,
        "total_gb": round(total_mb / 1024.0, 2),
        "avail_gb": round(avail_mb / 1024.0, 2),
        "pct": round(pct * 100.0, 1),
        "budget_mb": int(round(budget_mb)),
        "scene_workers": scene_workers,
        "ffmpeg_threads": ffmpeg_threads,
        "worker_threads": worker_threads,
        "queue_size": queue_size,
    }


_NVENC_PROBE_CACHE = None


def _detect_nvenc_py():
    global _NVENC_PROBE_CACHE
    if _NVENC_PROBE_CACHE is not None:
        return _NVENC_PROBE_CACHE
    ok = False
    try:
        r = subprocess.run(
            [
                "ffmpeg", "-v", "error", "-f", "lavfi",
                "-i", "color=c=black:s=256x256:d=0.1:r=30",
                "-c:v", "h264_nvenc", "-f", "null", "-",
            ],
            capture_output=True,
            text=True,
            timeout=15,
        )
        ok = (r.returncode == 0)
    except Exception:
        ok = False
    _NVENC_PROBE_CACHE = ok
    return ok


def _compute_size_budget_kbps(src_path, dur, cfg, audio_kbps=128):
    """Compute a sensible VBR cap so outputs do not balloon 4x larger than the input video."""
    dur_s = max(1.0, float(dur or 1.0))
    explicit_mb = float(cfg.get("target_max_mb") or 0.0)
    if explicit_mb > 0.5:
        total_kbps = (explicit_mb * 8192.0) / dur_s
        v_target = max(180, int(round(total_kbps - audio_kbps)))
        return v_target, max(v_target + 80, int(round(v_target * 1.45)))

    src_mb = 0.0
    if src_path and os.path.exists(str(src_path)):
        try:
            src_mb = os.path.getsize(str(src_path)) / (1024.0 * 1024.0)
        except Exception:
            src_mb = 0.0
    if src_mb <= 0.05:
        return 0, 0
    # Source total bitrate in kbps; allow up to ~1.75x headroom for added VHS/EQ/subs + 128k audio,
    # clamped sensibly between 280 kbps and 1800 kbps so tiny inputs stay compact (~1.3-1.9x).
    src_kbps = (src_mb * 8192.0) / dur_s
    desired_total_kbps = max(360.0, min(2000.0, src_kbps * 1.85))
    v_target = max(220, int(round(desired_total_kbps - audio_kbps)))
    v_max = max(v_target + 100, int(round(v_target * 1.45)))
    return v_target, v_max


def _build_video_encode_args(cfg, src_path, dur, target_role="main", w=1080, h=1920):
    """Return (codec_args, summary_label) choosing h264_nvenc when requested & available, else libx264."""
    enc_mode = str(cfg.get("encoder_mode") or "cpu").strip().lower()
    raw_preset = str(cfg.get("main_preset") or "veryslow").strip().lower()
    crf_val = int(round(float(cfg.get("main_crf", 30))))
    audio_kbps = int(round(float(cfg.get("audio_bitrate_kbps", 128))))
    use_gpu = enc_mode in ("auto_gpu", "gpu", "nvenc") and _detect_nvenc_py()
    if enc_mode in ("gpu", "nvenc") and not use_gpu:
        print("[ENCODER] GPU h264_nvenc unavailable in this runtime -> falling back to CPU libx264.")

    v_target, v_max = _compute_size_budget_kbps(src_path, dur, cfg, audio_kbps=audio_kbps)
    cap_args = []
    cap_note = "uncapped"
    if v_target > 0 and v_max > 0:
        cap_args = ["-maxrate", f"{v_max}k", "-bufsize", f"{v_max * 2}k"]
        cap_note = f"cap~{v_target}k/{v_max}k"

    if use_gpu:
        # NVENC CQ maps slightly looser than x264 CRF on grainy footage; bump slightly + cap maxrate.
        nv_cq = max(18, min(42, crf_val + (1 if target_role == "edl" else 2)))
        nv_preset = "p4" if target_role != "edl" else "p3"
        args = [
            "-c:v", "h264_nvenc",
            "-preset", nv_preset,
            "-tune", "hq",
            "-rc", "vbr",
            "-cq", str(nv_cq),
        ]
        if v_target > 0:
            args += ["-b:v", f"{v_target}k"]
        else:
            args += ["-b:v", "0"]
        args += cap_args + ["-spatial_aq", "1", "-temporal_aq", "1", "-pix_fmt", "yuv420p"]
        return args, f"h264_nvenc ({nv_preset}, CQ {nv_cq}, {cap_note})"

    # CPU libx264 fallback (keep superfast/veryfast on auto_gpu fallback or EDL pass so Colab never stalls)
    if target_role == "edl":
        cpu_preset = "superfast" if raw_preset in ("veryslow", "slower", "slow", "medium", "") else raw_preset
    elif enc_mode == "auto_gpu" and raw_preset in ("veryslow", "slower", "slow"):
        cpu_preset = "veryfast"
    else:
        cpu_preset = raw_preset or "veryfast"
    args = [
        "-c:v", "libx264",
        "-preset", cpu_preset,
        "-crf", str(crf_val),
    ] + cap_args + ["-pix_fmt", "yuv420p"]
    return args, f"libx264 ({cpu_preset}, CRF {crf_val}, {cap_note})"


def _find_auto_json_path(search_dirs):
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
        app_root / "styles" / s,
        app_root / "styles" / name,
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
        eff = parts[8].strip().lower()
        if st == "channel":
            ch_n += 1
        elif eff in ("eq-main", "eq-peak") or "audioeq" in st or st.startswith("eq"):
            eq_n += 1
        else:
            sub_n += 1
    return eq_n, ch_n, sub_n


def build_channel_ass(out_path, cfg, dur):
    """Generates standalone channel.ass with multi-line preset support and rigid group relocation."""
    w = max(1, int(cfg.get("width", 1080)))
    h = max(1, int(cfg.get("height", 1920)))
    show = bool(cfg.get("show_handle", True))
    ev_kind = "Dialogue" if show else "Comment"
    end_str = _fmt_ass_time(max(0.5, float(dur or 90)))
    group_x = float(cfg.get("handle_x", w / 2.0))
    group_y = float(cfg.get("handle_y", round(h * (1660.0 / 1920.0))))
    top_override = cfg.get("handle_top_line")
    main_override = str(cfg.get("handle_text") or "").strip().replace("\r\n", "\\N").replace("\n", "\\N")
    font = str(cfg.get("handle_font") or "Georgia").split(",")[0].strip().strip("'\"") or "Georgia"
    size = max(8, int(round(float(cfg.get("handle_size", 32)))))
    spacing = round(float(cfg.get("handle_spacing", 0)), 1)
    primary_col = _hex_to_ass_color(cfg.get("handle_color", "#FFFFFF"), float(cfg.get("handle_opacity", 1.0)))

    preset_styles = list(cfg.get("channel_preset_style_lines") or [])
    preset_lines = list(cfg.get("channel_preset_lines") or [])
    preset_rx = max(1, int(cfg.get("channel_preset_playres_x") or w))
    preset_ry = max(1, int(cfg.get("channel_preset_playres_y") or h))
    sx = w / float(preset_rx)
    sy = h / float(preset_ry)

    if preset_styles and preset_lines:
        styles = []
        for sl in preset_styles:
            if not str(sl).strip().lower().startswith("style:"):
                continue
            parts = str(sl).split(":", 1)[1].strip().split(",")
            if len(parts) >= 23 and abs(sy - 1.0) > 0.001:
                try:
                    parts[2] = str(max(8, int(round(float(parts[2]) * sy))))
                except Exception:
                    pass
                styles.append("Style: " + ",".join(parts))
            else:
                styles.append(str(sl).strip())
        events = []
        for ln in preset_lines:
            role = str(ln.get("role") or "extra")
            txt = str(ln.get("text") or "")
            if role == "top" and top_override is not None:
                txt = str(top_override).strip()
            elif role == "main" and main_override:
                txt = main_override
            if not txt.strip():
                continue
            dx = float(ln.get("dx") or 0.0) * sx
            dy = float(ln.get("dy") or 0.0) * sy
            px = int(round(group_x + dx))
            py = int(round(group_y + dy))
            extra = str(ln.get("extraTags") or "")
            layer = int(ln.get("layer") or 5)
            style_nm = str(ln.get("style") or "Channel")
            events.append(f"{ev_kind}: {layer},0:00:00.00,{end_str},{style_nm},,0,0,0,,{{{extra}\\pos({px},{py})}}{txt}")
    else:
        gap = int(round(h * (56.0 / 1920.0)))
        top_txt = str(top_override if top_override is not None else "@far").strip()
        top_size = max(14, int(round(size * 0.85)))
        styles = [
            f"Style: ChannelTop,{font},{top_size},{primary_col},&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,{spacing},0,1,1.5,1,5,10,10,10,1",
            f"Style: Channel,{font},{size},{primary_col},&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,{spacing},0,1,2,1,5,10,10,10,1",
        ]
        events = []
        if top_txt:
            events.append(f"{ev_kind}: 5,0:00:00.00,{end_str},ChannelTop,,0,0,0,,{{\\an5\\pos({int(round(group_x))},{int(round(group_y - gap))})}}{top_txt}")
        if main_override:
            events.append(f"{ev_kind}: 5,0:00:00.00,{end_str},Channel,,0,0,0,,{{\\an5\\pos({int(round(group_x))},{int(round(group_y))})}}{main_override}")

    if not events:
        return ""
    header = [
        "[Script Info]",
        "; Standalone Channel Handle by ASS EQ Studio",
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
        *styles,
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    Path(out_path).write_text("\n".join(header + events) + "\n", encoding="utf-8")
    print(f"[CHANNEL ASS] Wrote {len(events)} line(s) ({'ACTIVE' if show else 'COMMENT'}) at group=({int(round(group_x))},{int(round(group_y))}) -> {out_path}")
    return str(out_path)


def merge_ass_files(eq_path, sub_path, out_path, w, h, channel_path=None):
    tw, th = max(1, int(w)), max(1, int(h))
    eq_raw = Path(eq_path).read_text(encoding="utf-8", errors="ignore") if eq_path and os.path.exists(eq_path) else ""
    ch_raw = Path(channel_path).read_text(encoding="utf-8", errors="ignore") if channel_path and os.path.exists(channel_path) else ""
    sub_raw = Path(sub_path).read_text(encoding="utf-8", errors="ignore") if sub_path and os.path.exists(sub_path) else ""
    eq_px, eq_py = _extract_ass_playres(eq_raw, tw, th) if eq_raw else (tw, th)
    ch_px, ch_py = _extract_ass_playres(ch_raw, tw, th) if ch_raw else (tw, th)
    sub_px, sub_py = _extract_ass_playres(sub_raw, tw, th) if sub_raw else (tw, th)
    eq_styles, eq_events = _extract_ass_sections(eq_raw) if eq_raw else ([], [])
    ch_styles, ch_events = _extract_ass_sections(ch_raw) if ch_raw else ([], [])
    sub_styles, sub_events = _extract_ass_sections(sub_raw) if sub_raw else ([], [])
    if not eq_events and not ch_events and not sub_events:
        print(f"[MERGE .ASS] Warning: all inputs have 0 events (eq='{eq_path}', ch='{channel_path}', sub='{sub_path}').")
        return None
    eq_sx, eq_sy = tw / float(eq_px), th / float(eq_py)
    ch_sx, ch_sy = tw / float(ch_px), th / float(ch_py)
    sub_sx, sub_sy = tw / float(sub_px), th / float(sub_py)
    eq_styles = [_rescale_ass_style_line(ln, eq_sx, eq_sy) for ln in eq_styles]
    ch_styles = [_rescale_ass_style_line(ln, ch_sx, ch_sy) for ln in ch_styles]
    sub_styles = [_rescale_ass_style_line(ln, sub_sx, sub_sy) for ln in sub_styles]
    eq_events = [_rescale_ass_pos_tags(ln, eq_sx, eq_sy) for ln in eq_events]
    ch_events = [_rescale_ass_pos_tags(ln, ch_sx, ch_sy) for ln in ch_events]
    sub_events = [_rescale_ass_pos_tags(ln, sub_sx, sub_sy) for ln in sub_events]

    seen = set()
    styles = []
    for ln in eq_styles + ch_styles + sub_styles:
        nm = ln.split(":", 1)[1].split(",", 1)[0].strip().lower() if ":" in ln else ln.lower()
        if nm not in seen:
            seen.add(nm)
            styles.append(ln)
    header = [
        "[Script Info]",
        "; Merged EQ + Channel + Subtitles by ASS EQ Studio",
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
    all_events = eq_events + ch_events + sub_events
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    Path(out_path).write_text("\n".join(header + all_events) + "\n", encoding="utf-8")
    n_eq, n_ch, n_sub = _count_ass_events_by_kind(all_events)
    scale_note = ""
    if (eq_px, eq_py) != (tw, th) or (ch_px, ch_py) != (tw, th) or (sub_px, sub_py) != (tw, th):
        scale_note = f" [rescaled eq {eq_px}x{eq_py}, ch {ch_px}x{ch_py}, sub {sub_px}x{sub_py} -> {tw}x{th}]"
    print(f"[MERGE .ASS] EQ={n_eq} | Channel={n_ch} | SUB={n_sub} active Dialogue(s){scale_note} -> {out_path}")
    return out_path


_ASS_DRAW_CMD_RE = re.compile(r"([a-zA-Z]+|-?\d+(?:\.\d+)?)")


def _shift_ass_drawing_payload(payload, dx, dy):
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
    local_colab_fonts = Path("/content/_eq_ass_fonts")
    if os.name != "nt" and local_colab_fonts.exists():
        try:
            if any(p.is_file() and p.suffix.lower() in {".ttf", ".otf", ".ttc", ".woff", ".woff2"} for p in local_colab_fonts.rglob("*")):
                return local_colab_fonts
        except Exception:
            pass
    # Ignore Windows paths or AI Studio sandbox paths (/app/applet/...) when running on Colab/other machines
    if (
        (os.name != "nt" and re.match(r"^[a-zA-Z]:[\\/]", raw_fonts))
        or (raw_fonts.startswith("/app/applet") and not Path(raw_fonts).exists())
    ):
        cand = app_root / "fonts"
        cand.mkdir(parents=True, exist_ok=True)
        return cand
    p = Path(raw_fonts) if Path(raw_fonts).is_absolute() else (app_root / raw_fonts)
    p.mkdir(parents=True, exist_ok=True)
    return p


# ── EXACT STUDIO KARAOKE ENGINE BRIDGE (calls repo's src/utils/subtitles.ts) ──

_KARAOKE_LINE_RE = re.compile(
    r"^(?:comment|dialogue):[^,\n]*,[^,\n]*,[^,\n]*,[^,\n]*,[^,\n]*,[^,\n]*,[^,\n]*,[^,\n]*,\s*(?:code|template)\b",
    re.I | re.M,
)

def _has_karaoke_template_lines(raw_ass):
    return bool(raw_ass and _KARAOKE_LINE_RE.search(str(raw_ass)))


def _ensure_node_for_karaoke():
    if shutil.which("node") and shutil.which("npx"):
        return True
    print("[KARAOKE ENGINE] Node.js not found — installing Node.js 20 LTS for exact Studio karaoke engine...")
    try:
        subprocess.check_call(
            ["bash", "-lc", "curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && apt-get install -y -qq nodejs"],
        )
    except Exception as _e:
        print(f"[KARAOKE ENGINE] Could not install Node.js automatically: {_e}")
        return False
    return bool(shutil.which("node") and shutil.which("npx"))


_EXACT_KARAOKE_RUNNER_MJS = """import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [appRoot, srtPath, stylePath, outAssPath, wStr, hStr, layerStr, saveStyleFlag, fallbackName, rtlFlag] = process.argv.slice(2);
const modUrl = pathToFileURL(path.join(appRoot, 'src', 'utils', 'subtitles.ts')).href;
const { parseAssStyleTemplate, buildSubtitleAssFromSrt } = await import(modUrl);

const rawAss = fs.readFileSync(stylePath, 'utf8');
const tpl = parseAssStyleTemplate(rawAss, fallbackName || path.basename(stylePath));

if (saveStyleFlag === '1') {
  const stylesDir = path.join(appRoot, 'styles');
  fs.mkdirSync(stylesDir, { recursive: true });
  const indexPath = path.join(stylesDir, 'saved_styles.json');
  let list = [];
  try { list = JSON.parse(fs.readFileSync(indexPath, 'utf8')); } catch {}
  if (!Array.isArray(list)) list = [];
  const slug = (tpl.name || 'custom_style').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'custom_style';
  tpl.id = 'style_' + slug;
  const savedAssPath = path.join(stylesDir, tpl.id + '.ass');
  fs.writeFileSync(savedAssPath, tpl.rawAss || rawAss, 'utf8');
  const next = [...list.filter(x => x && x.id !== tpl.id && x.name !== tpl.name), tpl];
  fs.writeFileSync(indexPath, JSON.stringify(next, null, 2), 'utf8');
}

let built = null;
if (srtPath && fs.existsSync(srtPath)) {
  const srtText = fs.readFileSync(srtPath, 'utf8');
  built = buildSubtitleAssFromSrt({
    srtText,
    styleTemplate: tpl,
    playResX: Number(wStr) || 1080,
    playResY: Number(hStr) || 1920,
    layer: Number(layerStr) || 10,
    rtlCorrectionAllLines: rtlFlag === '1',
  });
  if (!built.fullAss) {
    throw new Error('Subtitle generator returned empty output (check SRT cues).');
  }
  fs.mkdirSync(path.dirname(outAssPath), { recursive: true });
  fs.writeFileSync(outAssPath, built.fullAss, 'utf8');
}

console.log('__COLAB_KARAOKE_JSON__' + JSON.stringify({
  id: tpl.id,
  name: tpl.name,
  styleName: tpl.styleName,
  hasKaraokeTemplate: Boolean(tpl.hasKaraokeTemplate),
  templateSummary: tpl.templateSummary || '',
  requiredFonts: (built && built.requiredFonts) || tpl.requiredFonts || [],
  cueCount: built ? built.cueCount : 0,
  appliedFxCount: built ? built.appliedFxCount : 0,
  usedKaraokeEngine: built ? Boolean(built.usedKaraokeEngine) : false,
  rtlCorrectedCount: (built && typeof built.rtlCorrectedCount === 'number') ? built.rtlCorrectedCount : null,
  rescaledFrom: (built && built.rescaledFrom) || null,
}));
"""


def run_exact_studio_subtitle_engine(app_root, srt_path, style_ass_path, out_ass_path, w, h, layer=10, save_to_styles=False, fallback_name="", rtl_correction_all_lines=False):
    """Executes the EXACT Studio TypeScript parseAssStyleTemplate + buildSubtitleAssFromSrt + applyKaraokeTemplateToCues."""
    root_p = Path(app_root)
    sub_ts = root_p / "src" / "utils" / "subtitles.ts"
    if not sub_ts.exists():
        raise FileNotFoundError(f"Missing Studio engine file: {sub_ts}")
    if not _ensure_node_for_karaoke():
        raise RuntimeError("Node.js + npx are required to run the exact Studio karaoke engine in Colab.")
    runner_path = Path(out_ass_path).parent / "_colab_karaoke_runner.mjs"
    runner_path.parent.mkdir(parents=True, exist_ok=True)
    runner_path.write_text(_EXACT_KARAOKE_RUNNER_MJS, encoding="utf-8")
    try:
        res = subprocess.run(
            [
                "npx", "--yes", "tsx", str(runner_path),
                str(root_p), str(srt_path or ""), str(style_ass_path), str(out_ass_path),
                str(int(w)), str(int(h)), str(int(layer)),
                "1" if save_to_styles else "0",
                fallback_name or Path(style_ass_path).name,
                "1" if rtl_correction_all_lines else "0",
            ],
            capture_output=True, text=True,
        )
        if res.returncode != 0:
            raise RuntimeError(f"Exact Studio karaoke engine failed:\n{(res.stderr or res.stdout)[-1200:]}")
        marker = "__COLAB_KARAOKE_JSON__"
        meta_lines = [ln for ln in res.stdout.splitlines() if marker in ln]
        meta = json.loads(meta_lines[-1].split(marker, 1)[1]) if meta_lines else {}
        return str(out_ass_path), meta
    finally:
        try:
            runner_path.unlink(missing_ok=True)
        except Exception:
            pass


def _resolve_repo_style_ass(app_root, requested_name=""):
    """Finds a saved .ass style template inside <APP_ROOT>/styles/."""
    styles_dir = Path(app_root) / "styles"
    if not styles_dir.exists():
        return ""
    if requested_name:
        cand = styles_dir / requested_name
        if cand.exists() and cand.is_file():
            return str(cand.resolve())
        cand_ass = styles_dir / f"{requested_name}.ass"
        if cand_ass.exists() and cand_ass.is_file():
            return str(cand_ass.resolve())
        idx_path = styles_dir / "saved_styles.json"
        if idx_path.exists():
            try:
                for it in json.loads(idx_path.read_text(encoding="utf-8")):
                    if not isinstance(it, dict):
                        continue
                    if requested_name.lower() in (str(it.get("id", "")).lower(), str(it.get("name", "")).lower(), str(it.get("styleName", "")).lower()):
                        raw_ass = str(it.get("rawAss") or "")
                        if raw_ass.strip():
                            tmp_p = styles_dir / f"{re.sub(r'[^a-zA-Z0-9_-]', '_', str(it.get('id') or 'style'))}.ass"
                            if not tmp_p.exists():
                                tmp_p.write_text(raw_ass, encoding="utf-8")
                            return str(tmp_p.resolve())
            except Exception:
                pass
    ass_files = sorted(f for f in styles_dir.glob("*.ass") if f.is_file() and f.stat().st_size > 0)
    if ass_files:
        print(f"[REPO STYLE] Using saved style from styles/ -> {ass_files[0].name}")
        return str(ass_files[0].resolve())
    return ""


# ── SUBS & EQ PIPELINE (EQ .ass + Gemini SRT + JSON->SRT + Exact Karaoke + Merge) ──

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
    print(f"[EQ GEN] Generated {len(events)} pure EQ events ({eq_style}, {band_count} bands, \\an7\\pos(0,0) center=({ox},{oy}), scale={scale_factor:.2f}) -> {out_p}")
    return str(out_p)


def _cues_to_srt_text(cues):
    blocks = []
    for idx, c in enumerate(cues, start=1):
        blocks.append(f"{idx}\n{_fmt_srt_time(c['start_sec'])} --> {_fmt_srt_time(c['end_sec'])}\n{c['text']}")
    return "\n\n".join(blocks) + ("\n" if blocks else "")


def _normalize_gemini_segments_to_srt(raw_json_text, max_duration_sec=None):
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


def _detect_silence_intervals(audio_path, silence_thresh_db=-40.0, min_silence_len_ms=30, seek_step_ms=10):
    """Detects silence ranges [start_sec, end_sec] using pydub (preferred) with a pure numpy/FFmpeg fallback."""
    try:
        from pydub import AudioSegment
        from pydub.silence import detect_silence
        audio = AudioSegment.from_file(str(audio_path))
        ranges = detect_silence(
            audio,
            min_silence_len=max(1, int(min_silence_len_ms)),
            silence_thresh=float(silence_thresh_db),
            seek_step=max(1, int(seek_step_ms)),
        )
        return [[round(s / 1000.0, 3), round(e / 1000.0, 3)] for s, e in ranges]
    except Exception:
        pass

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
        wav_p = tf.name
    try:
        subprocess.check_call(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(audio_path), "-vn", "-ac", "1", "-ar", "16000", "-f", "wav", wav_p]
        )
        with wave.open(wav_p, "rb") as wf:
            sr = wf.getframerate()
            pcm = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
        if len(pcm) == 0:
            return []
        step = max(1, int(round(sr * max(1, int(seek_step_ms)) / 1000.0)))
        win = max(step, int(round(sr * max(1, int(min_silence_len_ms)) / 1000.0)))
        thresh_lin = 10.0 ** (float(silence_thresh_db) / 20.0)
        sq = pcm * pcm
        cs = np.concatenate(([0.0], np.cumsum(sq, dtype=np.float64)))
        starts = np.arange(0, max(0, len(pcm) - win + 1), step)
        if len(starts) == 0:
            return []
        rms = np.sqrt(np.maximum(0.0, (cs[starts + win] - cs[starts]) / float(win)))
        silent_mask = rms <= thresh_lin
        intervals = []
        in_sil = False
        s_start = last_end = 0.0
        for idx, is_s in enumerate(silent_mask):
            t0 = starts[idx] / float(sr)
            t1 = min(len(pcm) / float(sr), (starts[idx] + win) / float(sr))
            if is_s and not in_sil:
                in_sil = True
                s_start = t0
                last_end = t1
            elif is_s and in_sil:
                last_end = t1
            elif not is_s and in_sil:
                in_sil = False
                if (last_end - s_start) * 1000.0 >= float(min_silence_len_ms):
                    intervals.append([round(s_start, 3), round(last_end, 3)])
        if in_sil and (last_end - s_start) * 1000.0 >= float(min_silence_len_ms):
            intervals.append([round(s_start, 3), round(last_end, 3)])
        return intervals
    except Exception as _sil_err:
        print(f"[SILENCE DETECT] Warning: fallback silence scan failed ({_sil_err}); continuing without silence snap.")
        return []
    finally:
        try:
            os.remove(wav_p)
        except Exception:
            pass


def _enrich_words_with_silence(raw_words, silence_intervals, total_duration=0.0, audio_path="", silence_threshold=-40.0, min_silence_len=30):
    """Applies the exact Cell 1 silence adjustment & metadata enrichment to word-level timestamps."""
    cap = float(total_duration) if total_duration and float(total_duration) > 0 else None
    cleaned = []
    for item in (raw_words or []):
        if not isinstance(item, dict):
            continue
        w_txt = re.sub(r"\s+", " ", str(item.get("word") or item.get("text") or "")).strip()
        if not w_txt:
            continue
        try:
            ws = float(item.get("start", item.get("start_sec")))
            we = float(item.get("end", item.get("end_sec")))
        except Exception:
            continue
        if not (math.isfinite(ws) and math.isfinite(we)):
            continue
        ws = max(0.0, ws)
        we = max(ws + 0.02, we)
        if cap is not None:
            if ws >= cap:
                continue
            we = min(cap, we)
            if we <= ws:
                we = min(cap, ws + 0.02)
        cleaned.append((ws, we, w_txt))

    cleaned.sort(key=lambda x: x[0])
    words_data = []
    previous_end = 0.0
    for word_start, word_end, word_text in cleaned:
        # Snap start time forward if it falls inside a detected silence interval (exact Cell 1 behavior)
        for s_start, s_end in silence_intervals:
            if s_start <= word_start < s_end:
                word_start = s_end
                break
        if word_start < previous_end:
            word_start = previous_end
        if word_end <= word_start:
            word_end = min(cap, word_start + 0.05) if (cap is not None and word_start + 0.05 <= cap) else (word_start + 0.05)

        silence_duration = word_start - previous_end
        word_entry = {
            "word": word_text,
            "start": round(word_start, 3),
            "end": round(word_end, 3),
            "duration": round(word_end - word_start, 3),
            "silence_before": round(silence_duration, 3),
            "silence_type": (
                "silence" if silence_duration > 0.8 else
                "pause" if silence_duration > 0.2 else
                "gap" if silence_duration > 0.05 else
                "none"
            ),
            "has_punctuation": bool(any(p in word_text for p in ",.!?;:،؟؛")),
            "is_speech_start": bool(silence_duration > 0.1),
            "silence_intervals": [
                [s_start, s_end] for s_start, s_end in silence_intervals
                if s_start <= word_end and s_end >= word_start
            ],
        }
        words_data.append(word_entry)
        previous_end = word_end

    computed_dur = round(max(previous_end, float(total_duration or 0.0)), 3)
    return {
        "audio_path": str(audio_path),
        "total_duration": computed_dur,
        "silence_threshold": float(silence_threshold),
        "min_silence_len": int(min_silence_len),
        "silence_intervals": silence_intervals,
        "words": words_data,
    }


def _extract_gemini_audio_bytes(media_path, tmp_dir):
    tmp_mp3 = Path(tmp_dir) / "_gemini_srt_audio.mp3"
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
    return audio_bytes


def _ensure_genai_client(api_key):
    try:
        from google import genai
        from google.genai import types as gtypes
    except ImportError:
        print("[GEMINI] Installing google-genai SDK...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "google-genai"])
        from google import genai
        from google.genai import types as gtypes
    return genai.Client(api_key=api_key), gtypes


def transcribe_audio_to_json_via_gemini(
    media_path,
    out_json_path,
    language="auto",
    model_name="gemini-2.5-flash",
    silence_threshold=-40.0,
    min_silence_len=30,
):
    """Cell 1 equivalent powered by Gemini instead of Whisper:
    Produces word-level timestamps enriched with exact silence intervals -> transcribed-<filename>.json.
    """
    if not media_path or not os.path.exists(media_path):
        raise FileNotFoundError(f"Media file not found for Gemini transcription: {media_path}")
    api_key = _get_colab_gemini_api_key()
    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY not found. In Google Colab, click the key icon (Secrets) on the left sidebar, "
            "add a secret named GEMINI_API_KEY (free key from Google AI Studio), enable notebook access, and re-run."
        )

    out_p = Path(out_json_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)
    dur = _ffprobe_duration(media_path) or 0.0
    audio_bytes = _extract_gemini_audio_bytes(media_path, out_p.parent)
    client, gtypes = _ensure_genai_client(api_key)

    safe_lang = re.sub(r"[^a-zA-Z0-9\s\-()]", "", str(language or "auto")).strip()[:40]
    dur_note = f" Total audio duration is {dur:.2f} seconds." if dur > 0 else ""
    lang_note = (
        f" Expected primary spoken language: {safe_lang}. Keep every word verbatim in that language."
        if safe_lang and safe_lang.lower() != "auto"
        else " Transcribe verbatim in the original spoken language(s)."
    )
    prompt_text = (
        "Transcribe ALL spoken words in this audio with accurate WORD-LEVEL start and end timestamps (in seconds). "
        "Each array item must contain a single spoken word (keep punctuation attached to the word where natural). "
        f"{dur_note}{lang_note} "
        "Timestamps must be strictly monotonic and match actual speech onset/offset closely. "
        "Skip pure silence or instrumental music with no speech. If there is no speech at all, return []."
    )

    print(f"[GEMINI JSON] Transcribing word-level timings for {Path(media_path).name} ({model_name}, lang={safe_lang or 'auto'})...")
    resp = client.models.generate_content(
        model=model_name,
        contents=[
            gtypes.Part.from_bytes(data=audio_bytes, mime_type="audio/mp3"),
            prompt_text,
        ],
        config=gtypes.GenerateContentConfig(
            system_instruction=(
                "You are a precision word-level audio aligner and transcriber. Return ONLY a JSON array of objects "
                "with keys word (single spoken word), start (numeric seconds), and end (numeric seconds). "
                "Never drop words, never merge whole sentences into one item, and never hallucinate words during silence."
            ),
            response_mime_type="application/json",
            response_schema={
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "word": {"type": "STRING"},
                        "start": {"type": "NUMBER"},
                        "end": {"type": "NUMBER"},
                    },
                    "required": ["word", "start", "end"],
                },
            },
        ),
    )

    raw_text = str(getattr(resp, "text", None) or "[]").strip()
    raw_text = re.sub(r"^\x60{3}(?:json)?\s*", "", raw_text, flags=re.I)
    raw_text = re.sub(r"\s*\x60{3}$", "", raw_text).strip()
    try:
        parsed = json.loads(raw_text)
    except Exception:
        raise ValueError("Gemini returned malformed JSON for word-level transcription. Please try again.")
    if isinstance(parsed, dict):
        raw_words = parsed.get("words") or parsed.get("segments") or []
    elif isinstance(parsed, list):
        raw_words = parsed
    else:
        raw_words = []

    print(f"[SILENCE DETECT] Scanning {Path(media_path).name} (thresh={silence_threshold} dBFS, min_len={min_silence_len} ms)...")
    silence_intervals = _detect_silence_intervals(
        media_path, silence_thresh_db=silence_threshold, min_silence_len_ms=min_silence_len, seek_step_ms=10
    )
    output_data = _enrich_words_with_silence(
        raw_words,
        silence_intervals,
        total_duration=dur,
        audio_path=str(media_path),
        silence_threshold=silence_threshold,
        min_silence_len=min_silence_len,
    )
    out_p.write_text(json.dumps(output_data, indent=4, ensure_ascii=False), encoding="utf-8")
    print(f"[GEMINI JSON] Saved {len(output_data['words'])} word(s) & {len(silence_intervals)} silence region(s) -> {out_p}")
    return str(out_p), output_data


class SRTGenerator:
    """Exact standalone Cell 2 non-AI SRT generator (with chunks/words compatibility)."""
    def __init__(self, json_path, max_words_per_line=5, max_chars_per_line=50, silence_break_sec=0.15):
        with open(json_path, "r", encoding="utf-8") as f:
            self.data = json.load(f)

        # Adaptation for Script A ("chunks") output
        if "chunks" in self.data and "words" not in self.data:
            chunks = self.data["chunks"]
            words = []
            prev_end = 0.0
            for i, chunk in enumerate(chunks):
                start, end = chunk["timestamp"]
                word_text = chunk["text"].strip()
                has_punc = bool(word_text and word_text[-1] in (".", "?", "!", "؟"))
                silence_before = start - prev_end if i > 0 else start
                words.append({
                    "start": start,
                    "end": end,
                    "word": word_text,
                    "has_punctuation": has_punc,
                    "silence_before": silence_before,
                })
                prev_end = end
            self.data["words"] = words
            if "audio_path" not in self.data:
                self.data["audio_path"] = str(json_path).replace(".json", ".wav")
            if "silence_intervals" not in self.data:
                self.data["silence_intervals"] = []

        self.max_words = max(1, int(max_words_per_line))
        self.max_chars = max(1, int(max_chars_per_line))
        self.silence_break_sec = float(silence_break_sec)
        self.words = self.data.get("words") or []
        self.global_silence_intervals = self.data.get("silence_intervals", [])

    def format_timestamp(self, seconds):
        return _fmt_srt_time(max(0.0, float(seconds)))

    def should_break_line(self, current_idx, current_line_words):
        if current_idx >= len(self.words) - 1:
            return False
        current_word = self.words[current_idx]
        next_word = self.words[current_idx + 1]
        if current_word.get("has_punctuation") and str(current_word.get("word", "")).endswith((".", "!", "?", "؟")):
            return True
        if float(next_word.get("silence_before", 0.0) or 0.0) > self.silence_break_sec:
            return True
        if str(current_word.get("word", "")).lower() in ("are", "is", "was", "were", "the", "a", "an"):
            if len(current_line_words) >= 3:
                return True
        return False

    def calculate_line_end_time(self, last_word_idx):
        return self.words[last_word_idx]["end"]

    def generate_srt(self, output_path=None):
        if not output_path:
            output_path = str(self.data["audio_path"]).rsplit(".", 1)[0] + ".srt"

        subtitles = []
        subtitle_counter = 1
        i = 0
        while i < len(self.words):
            line_words = []
            char_count = 0
            while i < len(self.words):
                current_word = self.words[i]
                w_txt = str(current_word.get("word", ""))
                new_chars = len(w_txt) + (1 if line_words else 0)
                if len(line_words) >= self.max_words or char_count + new_chars > self.max_chars:
                    if line_words:
                        break
                line_words.append(current_word)
                char_count += new_chars
                if self.should_break_line(i, line_words):
                    i += 1
                    break
                i += 1

            if line_words:
                first_word = line_words[0]
                last_word = line_words[-1]
                start_time = float(first_word["start"])
                sil_before = float(first_word.get("silence_before", 0.0) or 0.0)
                if sil_before > 0.05:
                    adjustment = 0.18 if sil_before > 0.3 else min(sil_before * 0.4, 0.13)
                    start_time = max(0.0, start_time - adjustment)
                end_time = max(start_time + 0.05, float(last_word["end"]))
                subtitle_text = " ".join(str(w["word"]) for w in line_words).strip()
                subtitles.append({
                    "index": subtitle_counter,
                    "start": start_time,
                    "end": end_time,
                    "text": subtitle_text,
                })
                subtitle_counter += 1

        # Second pass: eliminate overlaps and adjust timing
        for j in range(1, len(subtitles)):
            prev = subtitles[j - 1]
            curr = subtitles[j]
            if curr["start"] < prev["end"]:
                curr["start"] = prev["end"] + 0.001
            if curr["end"] <= curr["start"]:
                curr["end"] = curr["start"] + 0.05
            if j < len(subtitles) - 1:
                next_start = subtitles[j + 1]["start"]
                if curr["end"] > next_start:
                    curr["end"] = max(curr["start"] + 0.05, next_start - 0.001)

        srt_lines = [
            f"{sub['index']}\n{self.format_timestamp(sub['start'])} --> {self.format_timestamp(sub['end'])}\n{sub['text']}\n\n"
            for sub in subtitles
        ]
        Path(output_path).parent.mkdir(parents=True, exist_ok=True)
        Path(output_path).write_text("".join(srt_lines), encoding="utf-8")
        print(f"[SRT NON-AI] Generated {len(subtitles)} cue(s) (max_words={self.max_words}, max_chars={self.max_chars}, pause>{self.silence_break_sec}s) -> {output_path}")
        return str(output_path), len(subtitles)


def _repair_and_build_srt_from_groups(words, raw_groups, max_gap_guard=0.001):
    """Maps Gemini's semantic word-index ranges onto exact silence-adjusted word timestamps."""
    n = len(words)
    if n == 0:
        return [], ""
    parsed = []
    for g in (raw_groups or []):
        if not isinstance(g, dict):
            continue
        try:
            si = int(g.get("start_idx"))
            ei = int(g.get("end_idx"))
        except Exception:
            continue
        if ei < si:
            si, ei = ei, si
        parsed.append((si, ei))
    parsed.sort(key=lambda x: (x[0], x[1]))

    groups = []
    cursor = 0
    for si, ei in parsed:
        si = max(cursor, min(n - 1, si))
        ei = max(si, min(n - 1, ei))
        if si > cursor:
            groups.append((cursor, si - 1))
        if cursor <= ei:
            groups.append((si, ei))
            cursor = ei + 1
        if cursor >= n:
            break
    if cursor < n:
        groups.append((cursor, n - 1))

    subtitles = []
    for idx, (si, ei) in enumerate(groups, start=1):
        line_words = words[si : ei + 1]
        if not line_words:
            continue
        first_word, last_word = line_words[0], line_words[-1]
        start_time = float(first_word["start"])
        sil_before = float(first_word.get("silence_before", 0.0) or 0.0)
        if sil_before > 0.05:
            adjustment = 0.18 if sil_before > 0.3 else min(sil_before * 0.4, 0.13)
            start_time = max(0.0, start_time - adjustment)
        end_time = max(start_time + 0.05, float(last_word["end"]))
        text = " ".join(str(w["word"]).strip() for w in line_words if str(w.get("word", "")).strip()).strip()
        subtitles.append({"index": idx, "start": start_time, "end": end_time, "text": text})

    for j in range(1, len(subtitles)):
        prev, curr = subtitles[j - 1], subtitles[j]
        if curr["start"] < prev["end"]:
            curr["start"] = prev["end"] + max_gap_guard
        if curr["end"] <= curr["start"]:
            curr["end"] = curr["start"] + 0.05
        if j < len(subtitles) - 1:
            next_start = subtitles[j + 1]["start"]
            if curr["end"] > next_start:
                curr["end"] = max(curr["start"] + 0.05, next_start - max_gap_guard)

    srt_blocks = [
        f"{sub['index']}\n{_fmt_srt_time(sub['start'])} --> {_fmt_srt_time(sub['end'])}\n{sub['text']}"
        for sub in subtitles
    ]
    return subtitles, "\n\n".join(srt_blocks) + ("\n" if srt_blocks else "")


def generate_srt_from_json_via_gemini(
    json_path,
    out_srt_path,
    max_words_per_line=4,
    max_chars_per_line=20,
    silence_break_sec=0.15,
    model_name="gemini-2.5-flash",
    language="auto",
):
    """Uses Gemini to understand the full transcript meaning, grammar, rhythm, and pauses
    so subtitle breaks feel natural instead of robotic — while keeping exact word timestamps.
    """
    gen = SRTGenerator(
        json_path,
        max_words_per_line=max_words_per_line,
        max_chars_per_line=max_chars_per_line,
        silence_break_sec=silence_break_sec,
    )
    words = gen.words
    if not words:
        print("[SRT AI] JSON has 0 words — skipping SRT generation.")
        return "", 0

    api_key = _get_colab_gemini_api_key()
    if not api_key:
        print("[SRT AI] GEMINI_API_KEY not found — falling back to non-AI SRTGenerator.")
        return gen.generate_srt(out_srt_path)

    client, _gtypes = _ensure_genai_client(api_key)
    full_text = " ".join(str(w.get("word", "")).strip() for w in words).strip()
    word_rows = [
        {
            "i": idx,
            "w": str(w.get("word", "")).strip(),
            "dur": round(float(w.get("end", 0.0)) - float(w.get("start", 0.0)), 3),
            "sil_before": round(float(w.get("silence_before", 0.0) or 0.0), 3),
            "punc": bool(w.get("has_punctuation", False)),
        }
        for idx, w in enumerate(words)
    ]

    prompt_text = (
        f"You are creating natural, human-feeling subtitle lines for a {language} short-form video.\n"
        f"Target guidelines (inspired by our SRTGenerator script):\n"
        f"- Soft target max_words_per_line: {int(max_words_per_line)}\n"
        f"- Soft target max_chars_per_line: {int(max_chars_per_line)}\n"
        f"- Natural pause break threshold: silence_before > {float(silence_break_sec):.2f}s\n"
        f"- Prefer breaking after ending punctuation (. ! ? ؟) and meaningful pauses.\n"
        f"\n"
        f"IMPORTANT — You have permission to bend those numbers slightly whenever strict mechanical splitting "
        f"would sound robotic or cut a natural phrase, idiom, compound verb, poetic line, or possessive construct in half. "
        f"Read the WHOLE transcript first to understand context and emotion, then group words into crisp, readable, "
        f"meaningful cues.\n"
        f"\n"
        f"STRICT TECHNICAL RULE:\n"
        f"Return ONLY a JSON array of contiguous, non-overlapping word-index ranges [start_idx, end_idx] (inclusive) "
        f"covering every index from 0 to {len(words) - 1} in order. Do NOT skip, repeat, or rewrite any word.\n"
        f"\n"
        f"FULL TRANSCRIPT:\n{full_text}\n\n"
        f"WORDS (index, text, duration, silence_before, has_punctuation):\n"
        f"{json.dumps(word_rows, ensure_ascii=False)}"
    )

    try:
        print(f"[SRT AI] Grouping {len(words)} word(s) naturally with {model_name} (target ~{max_words_per_line}w / ~{max_chars_per_line}c)...")
        resp = client.models.generate_content(
            model=model_name,
            contents=prompt_text,
            config={
                "system_instruction": (
                    "You are an expert subtitle editor for short-form video (Persian, Arabic, English, multilingual). "
                    "Group word indices into natural, meaningful, emotionally paced subtitle lines that feel human-edited, "
                    "never robotic. Cover every word index from 0 to N-1 exactly once in order."
                ),
                "response_mime_type": "application/json",
                "response_schema": {
                    "type": "ARRAY",
                    "items": {
                        "type": "OBJECT",
                        "properties": {
                            "start_idx": {"type": "INTEGER"},
                            "end_idx": {"type": "INTEGER"},
                        },
                        "required": ["start_idx", "end_idx"],
                    },
                },
            },
        )
        raw_text = str(getattr(resp, "text", None) or "[]").strip()
        raw_text = re.sub(r"^\x60{3}(?:json)?\s*", "", raw_text, flags=re.I)
        raw_text = re.sub(r"\s*\x60{3}$", "", raw_text).strip()
        raw_groups = json.loads(raw_text)
        subtitles, srt_text = _repair_and_build_srt_from_groups(words, raw_groups)
        if not subtitles or not srt_text:
            raise ValueError("Empty AI grouping output.")
        out_p = Path(out_srt_path)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(srt_text, encoding="utf-8")
        print(f"[SRT AI] Generated {len(subtitles)} natural cue(s) -> {out_p}")
        return str(out_p), len(subtitles)
    except Exception as _ai_err:
        print(f"[SRT AI] Gemini split failed ({_ai_err}) — falling back to exact non-AI SRTGenerator.")
        return gen.generate_srt(out_srt_path)


def generate_srt_via_gemini(media_path, out_srt_path, language="auto", model_name="gemini-2.5-flash"):
    """Backwards-compatible helper: transcribes to JSON next to out_srt_path, then creates SRT."""
    out_p = Path(out_srt_path)
    stem = Path(str(media_path).replace("\\", "/")).stem or "audio"
    json_path = out_p.parent / f"transcribed-{stem}.json"
    jp, _data = transcribe_audio_to_json_via_gemini(media_path, str(json_path), language=language, model_name=model_name)
    return generate_srt_from_json_via_gemini(jp, str(out_p), model_name=model_name, language=language)


def extract_srt_from_json_file(json_path, out_srt_path=None):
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


# ── MASAF AUTOMATION "RTL correction - All lines" (runs BEFORE karaoke FX) ──
_RTL_LRE = "\u202A"
_RTL_RLE = "\u202B"
_RTL_PDF = "\u202C"
_RTL_LRO = "\u202D"
_RTL_RLO = "\u202E"
_RTL_CHARS_RE = re.compile(r"[ءآأابپتةثجچحخدذرزژسشصضطظعغفقکكگلمنوهیي۔]")
_RTL_WEAK_BETWEEN_DIGITS_RE = re.compile(r"(\d)([~!@#$%^&*\-+=;|×÷٪?؟\\/])(\d)")
_RTL_PUNCT_BEFORE_RE = re.compile(r"\s+([.,،?؟:؛!;۔])")
_RTL_PUNCT_AFTER_RE = re.compile(r"([.,،?؟:؛!;۔])([^\s.,،?؟:؛!;۔])")
_RTL_START_BR_BEFORE_RE = re.compile(r"([^\s({[<«“])([({[<«“])")
_RTL_START_BR_AFTER_RE = re.compile(r"([({[<«“])\s+")
_RTL_END_BR_BEFORE_RE = re.compile(r"\s+([)}\]>»”])")
_RTL_END_BR_AFTER_RE = re.compile(r"([)}\]>»”])([^\s)}\]>»”.,،?؟:؛!;۔({[<«“])")
_RTL_LAST_PUNCT_RE = re.compile(r"([.,?!؟:،۔؛]\s*$)")
_RTL_DRAWING_RE = re.compile(r"\{\\p[1-9]\d*")
_RTL_PARTS_RE = re.compile(r"(\{[^}]*\})")
_RTL_TOK_HARD_NL = "\uE000ASSNL\uE001"
_RTL_TOK_SOFT_NL = "\uE000ASSnl\uE001"
_RTL_TOK_HARD_SP = "\uE000ASSh\uE001"


def _rtl_remove_chars(s):
    for _ch in (_RTL_RLE, _RTL_PDF, _RTL_LRE, _RTL_LRO, _RTL_RLO):
        s = s.replace(_ch, "")
    return s


def _rtl_can_correct(text):
    return ("\\dcrtl" not in text) and (not _RTL_DRAWING_RE.search(text))


def _rtl_normalize_spacing(raw):
    s = raw.replace("\\N", _RTL_TOK_HARD_NL).replace("\\n", _RTL_TOK_SOFT_NL).replace("\\h", _RTL_TOK_HARD_SP)
    s = _rtl_remove_chars(s)
    s = re.sub(r" {2,}|\t+", " ", s)
    s = _RTL_PUNCT_BEFORE_RE.sub(r"\1", s)
    s = _RTL_PUNCT_AFTER_RE.sub(r"\1 \2", s)
    s = _RTL_START_BR_BEFORE_RE.sub(r"\1 \2", s)
    s = _RTL_START_BR_AFTER_RE.sub(r"\1", s)
    s = _RTL_END_BR_BEFORE_RE.sub(r"\1", s)
    s = _RTL_END_BR_AFTER_RE.sub(r"\1 \2", s)
    s = s.replace(f" {_RTL_TOK_HARD_NL}", _RTL_TOK_HARD_NL).replace(f" {_RTL_TOK_SOFT_NL}", _RTL_TOK_SOFT_NL)
    return s.replace(_RTL_TOK_HARD_NL, "\\N").replace(_RTL_TOK_SOFT_NL, "\\n").replace(_RTL_TOK_HARD_SP, "\\h")


def _rtl_add_rle_non_alpha(s):
    replaced = s
    for _ in range(16):
        nxt = _RTL_WEAK_BETWEEN_DIGITS_RE.sub(f"\\1{_RTL_RLE}\\2{_RTL_PDF}\\3", replaced)
        if nxt == replaced:
            break
        replaced = nxt
    replaced = _RTL_LAST_PUNCT_RE.sub(f"{_RTL_PDF}{_RTL_RLE}\\1", replaced)
    replaced = replaced.replace("\\N", f"\\N{_RTL_RLE}")
    return f"{_RTL_RLE}{replaced}"


def rtl_correct_text_if_allowed(text, no_normalize=False):
    if not text or not _rtl_can_correct(text):
        return text
    out = []
    for part in _RTL_PARTS_RE.split(text):
        if not part:
            continue
        if part.startswith("{") and part.endswith("}"):
            out.append(part)
            continue
        cur = part if no_normalize else _rtl_normalize_spacing(part)
        if _RTL_CHARS_RE.search(cur):
            cur = _rtl_add_rle_non_alpha(cur)
        out.append(cur)
    return "".join(out)


def _apply_rtl_correction_to_srt_text(srt_text):
    """Applies MasafAutomation RTL correction to every cue body in SRT text (fallback for older repo versions)."""
    norm = srt_text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    blocks = re.split(r"\n{2,}", norm.strip())
    out_blocks = []
    corrected = 0
    for blk in blocks:
        lines = blk.split("\n")
        if len(lines) < 2:
            out_blocks.append(blk)
            continue
        t_idx = 1 if lines[0].strip().isdigit() else 0
        if t_idx >= len(lines) or "-->" not in lines[t_idx]:
            out_blocks.append(blk)
            continue
        body_joined = "\\N".join(ln.strip() for ln in lines[t_idx + 1:] if ln.strip())
        if not body_joined:
            out_blocks.append(blk)
            continue
        ass_body = _srt_inline_to_ass(body_joined)
        fixed = rtl_correct_text_if_allowed(ass_body)
        if fixed != ass_body:
            corrected += 1
        out_blocks.append("\n".join(lines[:t_idx + 1] + fixed.split("\\N")))
    return "\n\n".join(out_blocks) + "\n", corrected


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
        parts[2] = str(max(8, int(round(float(parts[2]) * sy))))
        parts[13] = f"{float(parts[13]) * sx:.1f}"
        parts[16] = f"{float(parts[16]) * sy:.1f}"
        parts[17] = f"{float(parts[17]) * sy:.1f}"
        parts[19] = str(max(0, int(round(float(parts[19]) * sx))))
        parts[20] = str(max(0, int(round(float(parts[20]) * sx))))
        parts[21] = str(max(0, int(round(float(parts[21]) * sy))))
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
        print("                Linux/Colab will substitute a fallback font. Upload matching .ttf/.otf files into 'fonts/' (or enable upload_custom_fonts).")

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
            except Exception:
                pass


def build_subtitle_ass_from_srt(srt_text, out_ass_path, cfg, custom_style_ass_path="", app_root=None, save_style_to_repo=False):
    """Converts SRT cues into resolution-locked subtitle.ass.
    Whenever a custom/saved .ass style contains Aegisub karaoke code/template lines
    (or when src/utils/subtitles.ts is available), executes the EXACT Studio TS engine!
    """
    cues = _parse_srt_text(srt_text)
    if not cues:
        print("[SUBTITLE.ASS] No valid SRT cues to convert.")
        return "", 0

    w, h = int(cfg["width"]), int(cfg["height"])
    layer = int(cfg.get("eq_layer", 0) or 0) + 10
    preset = str(cfg.get("subtitle_style_preset") or "active_app_style").strip()
    root_p = Path(app_root) if app_root is not None else resolve_app_root(cfg)

    use_style_path = custom_style_ass_path if (custom_style_ass_path and os.path.exists(custom_style_ass_path)) else ""
    if not use_style_path and preset in ("custom_ass_file", "saved_repo_style"):
        use_style_path = _resolve_repo_style_ass(root_p, str(cfg.get("subtitle_style_ass_path") or "").strip())

    # Prefer the EXACT Studio TypeScript engine whenever using a custom/saved .ass file
    # (mandatory for karaoke templates with code/template lines).
    if use_style_path:
        raw_style = Path(use_style_path).read_text(encoding="utf-8", errors="ignore")
        has_karaoke = _has_karaoke_template_lines(raw_style)
        sub_ts_exists = (root_p / "src" / "utils" / "subtitles.ts").exists()
        if sub_ts_exists:
            run_rtl = bool(cfg.get("rtl_correction_all_lines", False))
            srt_tmp = Path(out_ass_path).parent / "subtitle.srt"
            srt_tmp.parent.mkdir(parents=True, exist_ok=True)
            srt_tmp.write_text(srt_text, encoding="utf-8")
            print(f"[EXACT ENGINE] Running Studio src/utils/subtitles.ts + assKaraokeEngine.ts on '{Path(use_style_path).name}' (karaoke={has_karaoke}, rtl_fix={run_rtl})...")
            out_p_str, meta = run_exact_studio_subtitle_engine(
                app_root=root_p,
                srt_path=str(srt_tmp),
                style_ass_path=use_style_path,
                out_ass_path=str(out_ass_path),
                w=w,
                h=h,
                layer=layer,
                save_to_styles=save_style_to_repo,
                fallback_name=str(cfg.get("_uploaded_style_filename") or Path(use_style_path).name),
                rtl_correction_all_lines=run_rtl,
            )
            if run_rtl and meta.get("rtlCorrectedCount") is None:
                # Repo on Drive predates assRtlCorrection.ts — apply exact Python RTL fix BEFORE karaoke FX and re-run once
                fixed_srt, py_rtl_cnt = _apply_rtl_correction_to_srt_text(srt_text)
                rtl_srt_tmp = Path(out_ass_path).parent / "_subtitle_rtl_pre.srt"
                rtl_srt_tmp.write_text(fixed_srt, encoding="utf-8")
                try:
                    print(f"[RTL CORRECTION] Repo lacks assRtlCorrection.ts — applied Python MasafAutomation RTL fix ({py_rtl_cnt} cue(s)) before karaoke FX...")
                    out_p_str, meta = run_exact_studio_subtitle_engine(
                        app_root=root_p,
                        srt_path=str(rtl_srt_tmp),
                        style_ass_path=use_style_path,
                        out_ass_path=str(out_ass_path),
                        w=w,
                        h=h,
                        layer=layer,
                        save_to_styles=save_style_to_repo,
                        fallback_name=str(cfg.get("_uploaded_style_filename") or Path(use_style_path).name),
                        rtl_correction_all_lines=False,
                    )
                    meta["rtlCorrectedCount"] = py_rtl_cnt
                finally:
                    rtl_srt_tmp.unlink(missing_ok=True)
            st_lines, ev_lines = _extract_ass_sections(Path(out_p_str).read_text(encoding="utf-8", errors="ignore"))
            _warn_missing_ass_fonts(st_lines, cfg.get("fonts_dir"), ev_lines)
            rtl_note = f" | rtl_fixed={meta.get('rtlCorrectedCount')}" if run_rtl else ""
            print(
                f"[SUBTITLE.ASS] Exact Studio engine done! style='{meta.get('name')}' "
                f"| cues={meta.get('cueCount')} | karaoke={meta.get('usedKaraokeEngine')} "
                f"| fx_lines={meta.get('appliedFxCount')}{rtl_note} | rescaled={meta.get('rescaledFrom')} -> {out_p_str}"
            )
            if meta.get("requiredFonts"):
                print(f"[SUBTITLE.ASS] Required font(s): {', '.join(meta['requiredFonts'])}")
            return out_p_str, int(meta.get("cueCount") or len(cues))
        elif has_karaoke:
            raise RuntimeError(
                f"Style '{use_style_path}' contains Aegisub karaoke template/code lines, "
                f"but {root_p / 'src/utils/subtitles.ts'} was not found. Enable clone_github_repo or check app_root_dir."
            )

    # Built-in / active_app_style simple non-karaoke fallback
    style_name = "ShortsSub"
    src_x, src_y = w, h
    style_lines = []
    if use_style_path:
        raw = Path(use_style_path).read_text(encoding="utf-8", errors="ignore").lstrip("\ufeff")
        src_x, src_y = _extract_ass_playres(raw, w, h)
        st_sec, _ = _extract_ass_sections(raw)
        if st_sec:
            style_lines = st_sec
            style_name = st_sec[0].split(":", 1)[1].split(",", 1)[0].strip() or "Default"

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
    run_rtl = bool(cfg.get("rtl_correction_all_lines", False))
    rtl_cnt = 0
    dialogues = []
    for c in cues:
        ev_text = _srt_inline_to_ass(c["text"])
        if run_rtl:
            fixed_text = rtl_correct_text_if_allowed(ev_text)
            if fixed_text != ev_text:
                rtl_cnt += 1
            ev_text = fixed_text
        dialogues.append(f"Dialogue: {layer},{_fmt_ass_time(c['start_sec'])},{_fmt_ass_time(c['end_sec'])},{style_name},,0,0,0,,{ev_text}")
    out_p = Path(out_ass_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)
    out_p.write_text("\n".join(header + dialogues) + "\n", encoding="utf-8")
    _warn_missing_ass_fonts(out_styles, cfg.get("fonts_dir"), dialogues)
    rtl_note = f", rtl_fixed={rtl_cnt}" if run_rtl else ""
    print(f"[SUBTITLE.ASS] Generated {len(dialogues)} cues (style={style_name}{note}{rtl_note}) -> {out_p}")
    return str(out_p), len(dialogues)


def _compute_subtitle_style_sig(cfg, style_ass_path, w, h):
    preset = str(cfg.get("subtitle_style_preset") or "active_app_style")
    style_sha = ""
    if style_ass_path and os.path.exists(style_ass_path):
        style_sha = hashlib.sha1(Path(style_ass_path).read_bytes()).hexdigest()[:12]
    elif preset == "active_app_style":
        raw_lines = "\n".join(cfg.get("active_subtitle_style_lines") or [])
        style_sha = hashlib.sha1(raw_lines.encode("utf-8")).hexdigest()[:12]
    payload = f"{preset}|{style_sha}|{w}x{h}|layer{int(cfg.get('eq_layer', 0) or 0) + 10}|rtl{1 if cfg.get('rtl_correction_all_lines') else 0}"
    return hashlib.sha1(payload.encode("utf-8")).hexdigest()[:16]


def run_subs_and_eq_pipeline(cfg):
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

    burn_mode = str(cfg.get("ass_burn_mode") or "merged").strip().lower()
    build_only = bool(cfg.get("build_ass_without_burn", False))
    want_eq = (burn_mode in ("merged", "eq")) or build_only
    want_sub = (burn_mode in ("merged", "subs")) or build_only
    force_sub = bool(cfg.get("force_rebuild_subtitles", False))

    def _non_empty(p):
        try:
            return bool(p and os.path.exists(p) and os.path.getsize(p) > 0)
        except Exception:
            return False

    # Step 1: EQ .ass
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

    scratch = work / "_tmp"
    scratch.mkdir(parents=True, exist_ok=True)
    if want_eq:
        if _non_empty(direct_eq):
            print(f"[SKIP EQ GEN] Direct EQ .ass exists -> {direct_eq}")
            eq_norm = normalize_eq_ass_an5_to_an7(direct_eq, str(scratch / f"_eq_norm_{Path(direct_eq).name}"))
            eq_out = eq_norm
            cfg["eq_ass_path"] = eq_out
        elif _non_empty(cached_eq):
            print(f"[CACHE HIT EQ] Reusing existing EQ .ass in project temp folder -> {cached_eq}")
            eq_norm = normalize_eq_ass_an5_to_an7(str(cached_eq), str(scratch / f"_eq_norm_{cached_eq.name}"))
            eq_out = eq_norm
            cfg["eq_ass_path"] = eq_out
        elif bool(cfg.get("generate_eq_ass", False)):
            eq_out = generate_eq_ass_from_audio(audio_src, str(work / target_eq_name), cfg, eff_dur)
            if eq_out:
                eq_was_generated = True
                cfg["eq_ass_path"] = eq_out

    # Step 2: SRT acquisition
    # - Direct srt_path always wins.
    # - When generate_srt_with_gemini is CHECKED: reuse/create transcribed-<filename>.json (or subtitle_json_path)
    #   and ALWAYS REWRITE work_dir/subtitle.srt using AI (Gemini natural breaks) or exact non-AI SRTGenerator.
    # - When generate_srt_with_gemini is UNCHECKED: skip SRT generation (reuse existing subtitle.srt if present).
    srt_text = ""
    srt_was_updated = False
    cached_srt = work / "subtitle.srt"
    raw_srt = str(cfg.get("srt_path") or "").strip()
    raw_sub_json = str(cfg.get("subtitle_json_path") or "").strip()
    cand_srt = resolve_media_path(raw_srt, app_root, work) if raw_srt else ""
    want_gen_srt = bool(cfg.get("generate_srt_with_gemini", False))

    media_stem_src = main_path if (main_path and os.path.exists(main_path)) else (audio_src or raw_main or "media")
    media_stem = re.sub(r'[<>:"/\\|?*]+', "_", Path(str(media_stem_src).replace("\\", "/")).stem).strip(" ._") or "media"
    transcribed_json_path = work / f"transcribed-{media_stem}.json"

    if raw_srt and _non_empty(cand_srt):
        srt_text = Path(cand_srt).read_text(encoding="utf-8", errors="ignore")
        prev_txt = cached_srt.read_text(encoding="utf-8", errors="ignore") if _non_empty(cached_srt) else None
        if prev_txt != srt_text:
            cached_srt.write_text(srt_text, encoding="utf-8")
            srt_was_updated = True
        print(f"[SKIP SRT GEN] Direct srt_path exists -> {cand_srt}")
    elif want_gen_srt:
        active_json = ""
        if raw_sub_json:
            cand_json = resolve_media_path(raw_sub_json, app_root, work)
            if _non_empty(cand_json):
                active_json = cand_json
                print(f"[JSON INPUT] Using subtitle_json_path -> {active_json}")
            else:
                print(f"[JSON INPUT] Warning: subtitle_json_path not found -> {cand_json}")

        if not active_json:
            if _non_empty(transcribed_json_path) and not bool(cfg.get("force_retranscribe_json", False)):
                active_json = str(transcribed_json_path)
                print(f"[CACHE HIT JSON] Reusing {transcribed_json_path.name} (set force_retranscribe_json=True to re-transcribe)")
            elif audio_src and os.path.exists(audio_src):
                active_json, _tdata = transcribe_audio_to_json_via_gemini(
                    audio_src,
                    str(transcribed_json_path),
                    language=str(cfg.get("gemini_language") or "auto"),
                    model_name=str(cfg.get("gemini_model") or "gemini-2.5-flash"),
                    silence_threshold=float(cfg.get("silence_threshold", -40.0)),
                    min_silence_len=int(cfg.get("min_silence_len", 30)),
                )
            else:
                print("[GEMINI JSON] Warning: no audio/video file found to transcribe.")

        if active_json and _non_empty(active_json):
            try:
                _jdata = json.loads(Path(active_json).read_text(encoding="utf-8", errors="ignore"))
            except Exception:
                _jdata = {}
            has_word_or_chunk = isinstance(_jdata, dict) and (
                (isinstance(_jdata.get("words"), list) and len(_jdata.get("words")) > 0)
                or (isinstance(_jdata.get("chunks"), list) and len(_jdata.get("chunks")) > 0)
            )
            if has_word_or_chunk:
                max_w = max(1, int(cfg.get("max_words_per_line", 4)))
                max_c = max(1, int(cfg.get("max_chars_per_line", 20)))
                sil_brk = float(cfg.get("silence_break_sec", 0.15))
                if bool(cfg.get("use_gemini_for_srt_split", True)):
                    srt_saved_path, _cnt = generate_srt_from_json_via_gemini(
                        active_json,
                        str(cached_srt),
                        max_words_per_line=max_w,
                        max_chars_per_line=max_c,
                        silence_break_sec=sil_brk,
                        model_name=str(cfg.get("gemini_model") or "gemini-2.5-flash"),
                        language=str(cfg.get("gemini_language") or "auto"),
                    )
                else:
                    srt_saved_path, _cnt = SRTGenerator(
                        active_json,
                        max_words_per_line=max_w,
                        max_chars_per_line=max_c,
                        silence_break_sec=sil_brk,
                    ).generate_srt(str(cached_srt))
                if srt_saved_path and _non_empty(srt_saved_path):
                    srt_text = Path(srt_saved_path).read_text(encoding="utf-8", errors="ignore")
                    srt_was_updated = True
            else:
                srt_text, _cnt, _fld = extract_srt_from_json_file(active_json, str(cached_srt))
                if srt_text:
                    srt_was_updated = True
    elif _non_empty(cached_srt):
        srt_text = cached_srt.read_text(encoding="utf-8", errors="ignore")
        print(f"[SKIP SRT GEN] generate_srt_with_gemini is unchecked — reusing existing {cached_srt}")
    elif raw_srt:
        print(f"[SRT INPUT] Warning: srt_path not found -> {cand_srt}")
    else:
        print("[SKIP SRT GEN] generate_srt_with_gemini is unchecked — skipping SRT generation.")

    # Step 2b: Resolve subtitle style .ass path & register uploaded styles in styles/saved_styles.json
    raw_style_path = str(cfg.get("subtitle_style_ass_path") or "").strip()
    custom_style = resolve_media_path(raw_style_path, app_root, work) if raw_style_path else ""
    if str(cfg.get("subtitle_style_preset") or "") in ("custom_ass_file", "saved_repo_style") and (not custom_style or not os.path.exists(custom_style)):
        custom_style = _resolve_repo_style_ass(app_root, raw_style_path)
    save_style_to_repo = bool(cfg.get("_save_uploaded_style_to_repo", False))
    if save_style_to_repo and custom_style and os.path.exists(custom_style) and not srt_text:
        try:
            run_exact_studio_subtitle_engine(
                app_root=app_root,
                srt_path="",
                style_ass_path=custom_style,
                out_ass_path=str(work / "subtitle.ass"),
                w=w,
                h=h,
                layer=int(cfg.get("eq_layer", 0) or 0) + 10,
                save_to_styles=True,
                fallback_name=str(cfg.get("_uploaded_style_filename") or Path(custom_style).name),
            )
            print(f"[SUBTITLE STYLE] Registered '{Path(custom_style).name}' in styles/saved_styles.json.")
        except Exception as _reg_err:
            print(f"[SUBTITLE STYLE] Could not register style metadata: {_reg_err}")

    # Step 3: subtitle.ass (automatically rebuilds if style changed or force_rebuild_subtitles=True)
    sub_out = ""
    sub_was_generated = False
    raw_sub = str(cfg.get("subtitle_ass_path") or "").strip()
    direct_sub = resolve_media_path(raw_sub, app_root, work) if raw_sub else ""
    cached_sub = work / "subtitle.ass"
    sig_file = work / ".subtitle_style_sig.txt"
    cur_style_sig = _compute_subtitle_style_sig(cfg, custom_style, w, h)
    prev_style_sig = sig_file.read_text(encoding="utf-8").strip() if sig_file.exists() else ""
    style_changed = bool(srt_text and (cur_style_sig != prev_style_sig or force_sub))

    if want_sub or srt_text:
        if style_changed:
            sub_out, _n_cues = build_subtitle_ass_from_srt(
                srt_text, str(cached_sub), cfg, custom_style, app_root=app_root, save_style_to_repo=save_style_to_repo
            )
            if sub_out:
                sig_file.write_text(cur_style_sig, encoding="utf-8")
                sub_was_generated = True
                cfg["subtitle_ass_path"] = sub_out
        elif _non_empty(direct_sub) and not srt_was_updated:
            print(f"[SKIP SUB.ASS GEN] Direct subtitle_ass_path exists -> {direct_sub}")
            sub_out = direct_sub
            cfg["subtitle_ass_path"] = sub_out
        elif _non_empty(cached_sub) and not srt_was_updated:
            print(f"[CACHE HIT SUB.ASS] Reusing existing subtitle.ass in project temp folder -> {cached_sub}")
            sub_out = str(cached_sub)
            cfg["subtitle_ass_path"] = sub_out
        elif srt_text:
            sub_out, _n_cues = build_subtitle_ass_from_srt(
                srt_text, str(cached_sub), cfg, custom_style, app_root=app_root, save_style_to_repo=save_style_to_repo
            )
            if sub_out:
                sig_file.write_text(cur_style_sig, encoding="utf-8")
                sub_was_generated = True
                cfg["subtitle_ass_path"] = sub_out

    # Step 3b: Standalone channel.ass (never baked inside eq.ass)
    channel_out = ""
    cached_ch = work / "channel.ass"
    if bool(cfg.get("show_handle", True)):
        raw_ch = str(cfg.get("channel_ass_path") or "").strip()
        cand_ch = resolve_media_path(raw_ch, app_root, work) if raw_ch else ""
        if cand_ch and _non_empty(cand_ch):
            channel_out = cand_ch
        else:
            channel_out = build_channel_ass(str(cached_ch), cfg, eff_dur)
        if channel_out:
            cfg["channel_ass_path"] = channel_out

    # Step 4: Merge EQ .ass + standalone channel.ass + subtitle.ass
    raw_merged = str(cfg.get("merged_ass_path") or "").strip()
    direct_merged = resolve_media_path(raw_merged, app_root, work) if raw_merged else ""
    cached_merged = work / "merged_eq_and_subs.ass"
    if not eq_was_generated and not sub_was_generated and not force_sub and _non_empty(direct_merged):
        print(f"[SKIP MERGE] Direct merged_ass_path exists -> {direct_merged}")
        cfg["merged_ass_path"] = direct_merged
        cfg["_merged_ass_is_ready"] = True
    elif eq_out or channel_out or sub_out:
        merged_path = merge_ass_files(eq_out, sub_out, str(cached_merged), w, h, channel_path=channel_out)
        if merged_path:
            cfg["merged_ass_path"] = merged_path
            cfg["_merged_ass_is_ready"] = True
            print(f"[MERGE .ASS] Combined EQ + channel.ass + Subtitles -> {merged_path}")

    check_ass = str(cfg.get("merged_ass_path") or cfg.get("subtitle_ass_path") or cfg.get("eq_ass_path") or "")
    if check_ass and os.path.exists(check_ass):
        st_lines, ev_lines = _extract_ass_sections(Path(check_ass).read_text(encoding="utf-8", errors="ignore"))
        _warn_missing_ass_fonts(st_lines, fonts_dir, ev_lines)
    return cfg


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
            wave_v = y0 + np.sin(xn * 6.9 + t * (0.55 + band * 0.12) + band * 1.9) * (0.045 + band * 0.012)
            mask = np.clip(1.0 - np.abs(yn - wave_v) / 0.16, 0.0, 1.0) ** 2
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


def _draw_vhs_sprocket_row(draw, w, border_h, y_top, count, bg_rgb):
    safe_count = max(4, min(28, int(round(count))))
    draw.rectangle([0, y_top, w, y_top + border_h], fill=(*bg_rgb, 255))
    cell_w = w / float(safe_count)
    hole_h = max(10, int(round(border_h * 0.48)))
    hole_w = min(cell_w * 0.56, hole_h * (4.0 / 3.0))
    hole_r = max(3, int(round(hole_h * 0.16)))
    hy = y_top + (border_h - hole_h) / 2.0
    for i in range(safe_count):
        hx = i * cell_w + (cell_w - hole_w) / 2.0
        draw.rounded_rectangle(
            [hx, hy, hx + hole_w, hy + hole_h],
            radius=hole_r,
            fill=(9, 5, 4, 255),
            outline=(210, 155, 130, 46),
            width=max(1, int(round(w / 720.0))),
        )
    rail_y = (border_h - 2) if y_top == 0 else y_top
    draw.rectangle([0, rail_y, w, rail_y + 2], fill=(201, 138, 122, 31))


def build_vhs_overlay_png(out_path, cfg):
    """Builds the 35mm VHS film-strip overlay mask matching vhsSceneRenderer.ts."""
    w, h = int(cfg["width"]), int(cfg["height"])
    bg_rgb = _hex_rgb(cfg.get("film_strip_border_color", "#1a0d0a"))
    border_h = int(cfg.get("film_strip_border_h") or round(h * 0.12))
    sprockets = int(cfg.get("film_strip_sprockets") or 14)
    win_r = int(cfg.get("video_radius") or 6)
    vx, vy, vw, vh = [int(v) for v in cfg["video_rect"]]

    img = Image.new("RGBA", (w, h), (*bg_rgb, 255))
    mask = Image.new("L", (w, h), 255)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([vx, vy, vx + vw, vy + vh], radius=max(0, win_r), fill=0)
    img.putalpha(mask)

    draw = ImageDraw.Draw(img, "RGBA")
    _draw_vhs_sprocket_row(draw, w, border_h, 0, sprockets, bg_rgb)
    _draw_vhs_sprocket_row(draw, w, border_h, h - border_h, sprockets, bg_rgb)

    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "PNG")
    return out_path


def _even_dims(w, h):
    """Clamp width/height to even integers (>=2) so libx264 yuv420p never crashes on odd rects."""
    ew = max(2, int(round(float(w))))
    eh = max(2, int(round(float(h))))
    return (ew - (ew % 2), eh - (eh % 2))


def build_vhs2_overlay_png(out_path, cfg):
    """Builds exact reverse-engineered VHS2 8-column translucent sprocket mask."""
    w, h = int(cfg["width"]), int(cfg["height"])
    top_h = int(cfg.get("film_strip_border_h") or round(h * 0.145))
    bot_h = int(cfg.get("film_strip_border_bot_h") or round(h * 0.11))
    vx, vy, vw, vh = [int(v) for v in cfg["video_rect"]]
    vw, vh = _even_dims(vw, vh)
    win_r = int(cfg.get("video_radius") or round(w * 0.024))
    bleed_alpha = float(cfg.get("vhs2_sprocket_bleed_alpha", 0.78))

    # Opaque pure black frame mask
    mask = Image.new("L", (w, h), 255)
    md = ImageDraw.Draw(mask)

    # Punch fully transparent main speaker window
    md.rounded_rectangle([vx, vy, vx + vw, vy + vh], radius=max(0, win_r), fill=0)

    # Top warm espresso border strip (0 .. 1.8% h) lets dim frame bleed slightly
    md.rectangle([0, 0, w, max(2, int(round(h * 0.018)))], fill=int(round(255 * 0.35)))

    # 8-column sprocket holes (7 full + 2 edge halves) matching source_vhs.mp4
    pitch = w / 8.0
    hole_w = w * 0.082
    hole_r = max(4, int(round(w * 0.014)))
    top_hy = int(round(h * 0.026))
    top_hh = max(16, int(round(top_h - top_hy - h * 0.016)))
    bot_hy = int(round(h - bot_h + h * 0.012))
    bot_hh = max(16, int(round(bot_h - h * 0.022)))
    hole_alpha = max(140, min(225, int(round(255 * (bleed_alpha - 0.12)))))
    for i in range(-1, 9):
        cx = (i + 0.5) * pitch
        hx = cx - hole_w / 2.0
        if hx + hole_w < 0 or hx > w:
            continue
        md.rounded_rectangle([hx, top_hy, hx + hole_w, top_hy + top_hh], radius=hole_r, fill=hole_alpha)
        md.rounded_rectangle([hx, bot_hy, hx + hole_w, bot_hy + bot_hh], radius=hole_r, fill=hole_alpha)

    img = Image.new("RGBA", (w, h), (3, 1, 1, 255))
    img.putalpha(mask)
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "PNG")
    return out_path


def build_vhs2_scanline_png(out_path, cfg):
    """Generates sinusoidal ~22px (at 1920h) horizontal CRT scanlines for the VHS2 window only."""
    w, h = int(cfg["width"]), int(cfg["height"])
    vx, vy, vw, vh = [int(v) for v in cfg["video_rect"]]
    vw, vh = _even_dims(vw, vh)
    period = max(8, int(round(h * 0.0117)))
    opacity = max(0.08, min(0.55, float(cfg.get("vhs2_scanline_opacity", 0.30))))

    arr = np.zeros((h, w, 4), dtype=np.uint8)
    ys = np.arange(vh, dtype=np.float32)
    wave = 0.5 + 0.5 * np.cos((ys / float(period)) * (2.0 * np.pi))
    fine = np.where((ys.astype(np.int32) % 3) == 0, 0.14, 0.0).astype(np.float32)
    alpha_row = np.clip((wave * opacity + fine) * 255.0, 0, 255).astype(np.uint8)
    y0, y1 = max(0, vy), min(h, vy + vh)
    x0, x1 = max(0, vx), min(w, vx + vw)
    if y1 > y0 and x1 > x0:
        arr[y0:y1, x0:x1, 0] = 10
        arr[y0:y1, x0:x1, 1] = 2
        arr[y0:y1, x0:x1, 2] = 2
        arr[y0:y1, x0:x1, 3] = alpha_row[: (y1 - y0), None]

    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(arr, mode="RGBA").save(out_path, "PNG")
    return out_path


def build_vhs2_outro_card_png(out_path, cfg):
    """Builds exact reverse-engineered VHS2 serrated film-edge 3-tier outro card."""
    w, h = int(cfg["width"]), int(cfg["height"])
    img = Image.new("RGB", (w, h), (6, 3, 3))
    draw = ImageDraw.Draw(img, "RGBA")

    top_band = int(round(h * 0.145))
    bot_band = int(round(h * 0.13))
    for y in range(top_band):
        t = y / float(max(1, top_band))
        c = (int(30 - 21 * t), int(14 - 10 * t), int(11 - 7 * t))
        draw.line([(0, y), (w, y)], fill=c)
    for i in range(bot_band):
        t = i / float(max(1, bot_band))
        y = h - bot_band + i
        c = (int(9 + 29 * t), int(4 + 16 * t), int(4 + 14 * t))
        draw.line([(0, y), (w, y)], fill=c)
    draw.rectangle([0, top_band, w, top_band + 2], fill=(205, 145, 130, 62))
    draw.rectangle([0, h - bot_band, w, h - bot_band + 2], fill=(205, 145, 130, 62))

    # Serrated vertical film teeth on left/right edges
    tooth_w = max(8, int(round(w * 0.024)))
    tooth_h = max(4, int(round(h * 0.008)))
    tooth_gap = max(4, int(round(tooth_h * 0.9)))
    yy = top_band + 6
    while yy < h - bot_band - tooth_h:
        draw.rectangle([0, yy, tooth_w, yy + tooth_h], fill=(130, 75, 65, 62))
        draw.rectangle([w - tooth_w, yy, w, yy + tooth_h], fill=(130, 75, 65, 62))
        yy += tooth_h + tooth_gap

    sc = min(w, h) / 1080.0
    f_small = _find_font(max(22, int(round(52 * sc))), serif=False)
    f_big = _find_font(max(26, int(round(66 * sc))), serif=False)

    def _draw_centered(text, cy, font, color_rgb):
        t = str(text or "").strip()
        if not t:
            return
        try:
            bb = draw.textbbox((0, 0), t, font=font)
            tw, th = bb[2] - bb[0], bb[3] - bb[1]
        except Exception:
            tw, th = len(t) * 20, 40
        tx, ty = (w - tw) / 2.0, cy - th / 2.0
        for dx, dy in [(-2, 0), (2, 0), (0, -2), (0, 2)]:
            draw.text((tx + dx, ty + dy), t, font=font, fill=(color_rgb[0], color_rgb[1], color_rgb[2], 64))
        draw.text((tx, ty), t, font=font, fill=(*color_rgb, 255))

    _draw_centered(cfg.get("outro_speaker") or "", h * 0.24, f_small, (244, 229, 229))
    _draw_centered(cfg.get("outro_title") or "", h * 0.44, f_big, (244, 229, 229))
    _draw_centered(cfg.get("outro_highlight") or "", h * 0.54, f_big, (229, 185, 53))
    _draw_centered(cfg.get("outro_date") or "", h * 0.74, f_small, (244, 229, 229))

    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "PNG")
    return out_path


def _vhs2_audio_envelope(audio_path, num_bins=48, dur_sec=0.55, start_sec=0.0):
    """Samples normalized audio amplitude envelope from start_sec for dynamic VHS2 glitch cuts."""
    if not audio_path or not os.path.exists(audio_path):
        phase = float(start_sec) * 2.3
        return [0.45 + 0.35 * abs(math.sin(i * 0.55 + phase)) for i in range(num_bins)]
    try:
        cmd = ["ffmpeg", "-v", "error"]
        if start_sec and float(start_sec) > 0.0:
            cmd += ["-ss", f"{max(0.0, float(start_sec)):.3f}"]
        cmd += [
            "-i", str(audio_path),
            "-t", f"{max(0.20, dur_sec):.3f}",
            "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1",
        ]
        raw = subprocess.check_output(cmd, stderr=subprocess.DEVNULL)
        samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        if samples.size < num_bins:
            phase = float(start_sec) * 2.3
            return [0.45 + 0.35 * abs(math.sin(i * 0.55 + phase)) for i in range(num_bins)]
        chunks = np.array_split(np.abs(samples), num_bins)
        env = [float(np.mean(c)) for c in chunks]
        peak = max(env) or 1.0
        return [max(0.15, min(1.0, v / peak)) for v in env]
    except Exception:
        phase = float(start_sec) * 2.3
        return [0.45 + 0.35 * abs(math.sin(i * 0.55 + phase)) for i in range(num_bins)]


def _snap_to_frame(t_sec, fps):
    safe_fps = max(1.0, float(fps or 30))
    frame_idx = max(0, int(round(max(0.0, float(t_sec)) * safe_fps)))
    return frame_idx, frame_idx / safe_fps


def _synth_vhs_glitch_sfx_wav(out_wav, dur_sec=0.55, seed=0, sample_rate=44100):
    """Synthesizes a crisp analog VHS tape-splice / tracking glitch sound effect WAV (offline, zero external assets)."""
    try:
        sr = max(16000, int(sample_rate))
        dur = max(0.18, min(1.5, float(dur_sec)))
        n = max(1024, int(round(sr * dur)))
        t = np.linspace(0.0, dur, n, endpoint=False, dtype=np.float32)
        rng = np.random.default_rng(int(seed) & 0xFFFFFFFF)

        # 1) Sharp magnetic head-switch click transient at exact frame 0
        click = np.exp(-t * 140.0) * rng.uniform(-1.0, 1.0, size=n).astype(np.float32) * 0.85

        # 2) Band-limited VHS static tear modulated by 60Hz/120Hz NTSC tracking buzz
        white = rng.normal(0.0, 0.55, size=n).astype(np.float32)
        # Simple 1-pole smoothing + difference gives gritty mid-high tape hiss
        hiss = np.empty_like(white)
        hiss[0] = white[0]
        hiss[1:] = white[1:] - 0.58 * white[:-1]
        buzz = 0.5 + 0.5 * np.sign(np.sin(2.0 * np.pi * (60.0 + 30.0 * np.sin(2.0 * np.pi * 7.0 * t)) * t))
        env_static = np.exp(-t * 5.2) * (0.45 + 0.55 * buzz)
        # Short stutter dropouts reminiscent of damaged VHS magnetic tape
        gate = np.ones(n, dtype=np.float32)
        for _ in range(4):
            g0 = int(rng.uniform(0.08, 0.72) * n)
            gl = int(rng.uniform(0.015, 0.045) * n)
            gate[g0:min(n, g0 + gl)] = rng.uniform(0.12, 0.35)
        static_layer = hiss * env_static * gate * 0.70

        # 3) Brief descending analog pitch-drop whoosh
        freq = 320.0 * np.exp(-t * 4.8) + 52.0
        phase = 2.0 * np.pi * np.cumsum(freq) / float(sr)
        drop_layer = np.tanh(np.sin(phase) * 2.2) * np.exp(-t * 6.0) * 0.32

        mix = click + static_layer + drop_layer
        # Fade last 20ms cleanly to zero to eliminate trailing DC pops
        tail_n = min(n, int(sr * 0.02))
        if tail_n > 1:
            mix[-tail_n:] *= np.linspace(1.0, 0.0, tail_n, dtype=np.float32)
        peak = float(np.max(np.abs(mix))) if n else 1.0
        if peak > 1e-5:
            mix = (mix / peak) * 0.78
        pcm = np.clip(mix * 32767.0, -32767, 32767).astype(np.int16)

        Path(out_wav).parent.mkdir(parents=True, exist_ok=True)
        with wave.open(str(out_wav), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(pcm.tobytes())
        return str(out_wav) if os.path.exists(out_wav) and os.path.getsize(out_wav) > 100 else None
    except Exception:
        return None


def _build_music_automation_volume_expr(segments, base_vol, ramp_sec=0.6):
    """Builds a smooth piecewise-linear FFmpeg volume='...':eval=frame expression from AI cue segments."""
    base = max(0.001, min(2.0, float(base_vol) * 2.0))
    if not segments:
        return f"{base:.4f}"
    clean = []
    for seg in segments:
        if not isinstance(seg, dict):
            continue
        try:
            st = max(0.0, float(seg.get("start_sec", 0.0)))
            en = float(seg.get("end_sec", 0.0))
            gn = max(0.08, min(1.5, float(seg.get("gain", 1.0))))
        except Exception:
            continue
        if en > st + 0.05:
            clean.append((st, en, gn))
    if not clean:
        return f"{base:.4f}"
    clean.sort(key=lambda x: x[0])
    safe_ramp = max(0.05, min(2.0, float(ramp_sec)))
    expr = f"{base * clean[-1][2]:.4f}"
    for i in range(len(clean) - 1, -1, -1):
        st, en, gn = clean[i]
        target = base * gn
        prev_vol = base * clean[i - 1][2] if i > 0 else target
        r = min(safe_ramp, (en - st) * 0.45)
        if i > 0 and abs(target - prev_vol) > 0.001 and r > 0.02:
            val_expr = (
                f"if(lt(t\\,{(st + r):.3f})\\,"
                f"{prev_vol:.4f}+({(target - prev_vol):.4f})*(t-{st:.3f})/{r:.3f}\\,"
                f"{target:.4f})"
            )
        else:
            val_expr = f"{target:.4f}"
        expr = f"if(between(t\\,{st:.3f}\\,{en:.3f})\\,{val_expr}\\,{expr})"
    return expr


def VHS_glitch_transition(
    main_path,
    audio_path,
    out_mp4,
    cfg,
    fps=30,
    start_sec=0.0,
    dur_sec=None,
    fade_in=None,
    crop_rect=None,
    is_intro=False,
    out_sfx_wav=None,
):
    """
    Reusable canonical VHS glitch transition (VHS_glitch_transition).
    Produces the EXACT same visual elements and mechanisms everywhere it is used
    (intro reveal AND facetrack JSON scene cuts):
      - Frame-boundary snapped start timestamp
      - 48-column audio-reactive vertical displacement wave
      - RGB chromatic horizontal shear pulse
      - Horizontal analog VHS tracking bar & brightness flash
      - Optional linked synthesized glitch SFX WAV
    """
    _, _, vw, vh = [int(v) for v in cfg["video_rect"]]
    # Defensive Option B guard: libx264 yuv420p requires strictly even width & height.
    vw, vh = _even_dims(vw, vh)
    cut_frame, exact_start = _snap_to_frame(start_sec, fps)
    if dur_sec is None:
        dur = max(0.25, float(cfg.get("vhs2_intro_glitch_sec", 0.55)))
    else:
        dur = max(0.22, float(dur_sec))
    if fade_in is None:
        fi_sec = max(0.08, min(dur * 0.45, float(cfg.get("vhs2_intro_fade_sec", 0.18)))) if is_intro else 0.0
    else:
        fi_sec = max(0.0, min(dur * 0.5, float(fade_in)))
    n_frames = max(5, int(round(dur * fps)))
    cols = 48
    env = _vhs2_audio_envelope(audio_path, num_bins=cols, dur_sec=dur, start_sec=exact_start)

    # Extract speaker frame right at the cut timestamp (with optional face-track crop), VHS2-graded
    tmp_f0 = str(Path(out_mp4).with_suffix(".f0.png"))
    gf = ",".join(str(x) for x in (cfg.get("vhs_grade_filters") or []))
    crop_prefix = ""
    if crop_rect and len(crop_rect) == 4:
        cw, ch, cx, cy = [int(round(float(v))) for v in crop_rect]
        if cw > 16 and ch > 16:
            crop_prefix = f"crop={cw}:{ch}:{max(0, cx)}:{max(0, cy)},"
    vf = f"{crop_prefix}scale={vw}:{vh}:force_original_aspect_ratio=increase,crop={vw}:{vh}" + (f",{gf}" if gf else "")
    sample_ts = max(0.0, exact_start + (0.25 if is_intro else 0.02))
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-ss", f"{sample_ts:.3f}", "-i", str(main_path), "-vf", vf, "-frames:v", "1", tmp_f0],
        check=False,
    )
    if not os.path.exists(tmp_f0):
        vf_fb = f"scale={vw}:{vh}:force_original_aspect_ratio=increase,crop={vw}:{vh}" + (f",{gf}" if gf else "")
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-ss", f"{sample_ts:.3f}", "-i", str(main_path), "-vf", vf_fb, "-frames:v", "1", tmp_f0],
            check=False,
        )
    if not os.path.exists(tmp_f0):
        return None
    base_arr = np.array(Image.open(tmp_f0).convert("RGB").resize((vw, vh)))
    try:
        os.remove(tmp_f0)
    except Exception:
        pass

    enc = subprocess.Popen(
        [
            "ffmpeg", "-y", "-v", "error",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{vw}x{vh}", "-r", str(fps), "-i", "pipe:0",
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "16", "-pix_fmt", "yuv420p", str(out_mp4),
        ],
        stdin=subprocess.PIPE,
    )
    try:
        col_edges = np.linspace(0, vw, cols + 1, dtype=int)
        phase = float(cut_frame) * 0.37
        rng = np.random.default_rng(cut_frame + 1337)
        for fi in range(n_frames):
            t = fi / float(max(1, fps))
            out_arr = np.full((vh, vw, 3), (8, 3, 3), dtype=np.uint8)
            if not is_intro or t >= fi_sec * 0.5:
                gain = 1.0 if (not is_intro or fi_sec <= 0.0) else min(1.0, (t - fi_sec * 0.5) / max(0.01, fi_sec))
                prog = max(0.0, min(1.0, (t - (fi_sec if is_intro else 0.0)) / max(0.01, dur - (fi_sec if is_intro else 0.0))))
                strength = (1.0 - prog * prog) * vh * 0.40
                for c in range(cols):
                    x0, x1 = col_edges[c], col_edges[c + 1]
                    if x1 <= x0:
                        continue
                    arch = math.sin((c / float(max(1, cols - 1))) * math.pi)
                    wave_v = math.sin(c * 0.9 + t * 42.0 + phase) * 0.65 + math.cos(c * 1.9 - t * 31.0 - phase) * 0.35
                    dy = int(round(wave_v * (0.35 + env[c] * 0.95) * (0.35 + arch) * strength))
                    out_arr[:, x0:x1] = np.roll(base_arr[:, x0:x1], dy, axis=0)
                # Unified RGB chromatic horizontal shear & VHS tracking static bar (shared across intro & cuts)
                if prog < 0.78:
                    shift = max(1, int(round((1.0 - prog) * vw * 0.012)))
                    shifted = out_arr.copy()
                    shifted[:, shift:, 0] = out_arr[:, :-shift, 0]
                    shifted[:, :-shift, 2] = out_arr[:, shift:, 2]
                    out_arr = shifted
                if prog < 0.62:
                    band_h = max(6, int(round(vh * rng.uniform(0.014, 0.042))))
                    band_y = int(rng.uniform(0.08, 0.86) * max(1, vh - band_h))
                    noise_row = rng.integers(90, 235, size=(band_h, vw, 1), dtype=np.uint8)
                    alpha_b = 0.28 * (1.0 - prog)
                    out_arr[band_y:band_y + band_h] = (
                        out_arr[band_y:band_y + band_h].astype(np.float32) * (1.0 - alpha_b)
                        + noise_row.astype(np.float32) * alpha_b
                    ).astype(np.uint8)
                # Crisp white-warm tape splice flash on the opening 2 frames of a transition
                if fi <= 1 and not is_intro:
                    flash = 0.22 if fi == 0 else 0.11
                    out_arr = np.clip(out_arr.astype(np.float32) + 255.0 * flash, 0, 255).astype(np.uint8)
                if gain < 0.99:
                    out_arr = (out_arr.astype(np.float32) * gain).astype(np.uint8)
            enc.stdin.write(out_arr.tobytes())
        enc.stdin.close()
        enc.wait(timeout=30)
        if enc.returncode == 0 and os.path.exists(out_mp4):
            if out_sfx_wav:
                _synth_vhs_glitch_sfx_wav(out_sfx_wav, dur_sec=dur, seed=cut_frame + 17)
            return str(out_mp4)
        return None
    except Exception:
        try:
            enc.kill()
        except Exception:
            pass
        return None


def build_vhs2_glitch_transition_clip(
    main_path,
    audio_path,
    out_mp4,
    cfg,
    fps=30,
    start_sec=0.0,
    dur_sec=None,
    fade_in=None,
    crop_rect=None,
    is_intro=True,
    out_sfx_wav=None,
):
    """Backward-compatible wrapper delegating to the canonical reusable VHS_glitch_transition."""
    return VHS_glitch_transition(
        main_path,
        audio_path,
        out_mp4,
        cfg,
        fps=fps,
        start_sec=start_sec,
        dur_sec=dur_sec,
        fade_in=fade_in,
        crop_rect=crop_rect,
        is_intro=is_intro,
        out_sfx_wav=out_sfx_wav,
    )


def build_vhs2_intro_glitch_clip(main_path, audio_path, out_mp4, cfg, fps=30, out_sfx_wav=None):
    """Backward-compatible wrapper for the opening VHS_glitch_transition reveal."""
    return VHS_glitch_transition(
        main_path,
        audio_path,
        out_mp4,
        cfg,
        fps=fps,
        start_sec=0.0,
        dur_sec=float(cfg.get("vhs2_intro_glitch_sec", 0.55)),
        fade_in=float(cfg.get("vhs2_intro_fade_sec", 0.18)),
        crop_rect=None,
        is_intro=True,
        out_sfx_wav=out_sfx_wav,
    )


def _bp_hex_rgba(hex_str, alpha_float, fallback=(15, 80, 105)):
    r, g, b = _hex_rgb(hex_str) if str(hex_str or "").strip() else fallback
    a = int(round(max(0.0, min(1.0, float(alpha_float))) * 255))
    return (r, g, b, a)


def _bp_torn_poly(w, y_top, y_bot, jitter_px, seed):
    import random as _rand
    rng = _rand.Random(int(seed))
    steps = max(24, min(72, int(round(w / 24.0))))
    pts = []
    for i in range(steps + 1):
        x = (float(i) / float(steps)) * float(w)
        spike = (jitter_px * 1.45 if rng.random() > 0.5 else -jitter_px * 1.2) if rng.random() > 0.90 else 0.0
        y = y_top + (rng.random() - 0.5) * jitter_px * 2.0 + spike
        pts.append((x, y))
    for i in range(steps, -1, -1):
        x = (float(i) / float(steps)) * float(w)
        spike = (jitter_px * 1.45 if rng.random() > 0.5 else -jitter_px * 1.2) if rng.random() > 0.90 else 0.0
        y = y_bot + (rng.random() - 0.5) * jitter_px * 2.0 + spike
        pts.append((x, y))
    return pts


def build_blueprint_overlay_png(out_path, cfg):
    w, h = int(cfg["width"]), int(cfg["height"])
    bp = cfg.get("blueprint_cfg") if isinstance(cfg.get("blueprint_cfg"), dict) else {}
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img, "RGBA")

    if bool(bp.get("hasTornBand", False)):
        y_top = int(round(h * float(bp.get("bandTopRatio", 0.606))))
        y_bot = int(round(h * float(bp.get("bandBottomRatio", 0.702))))
        band_h = max(12, y_bot - y_top)
        jit_ratio = max(0.055, float(bp.get("bandJitterRatio", 0.03)) * 2.1)
        jit_px = max(4.0, band_h * jit_ratio)
        fill_hex = str(bp.get("bandColor") or "#0F5069")
        fill_op = float(bp.get("bandOpacity", 0.75))
        sh_hex = str(bp.get("bandShadowColor") or "#0A1208")
        sh_off = max(4, int(round(band_h * 0.04)))
        sh_pts = [(x, y + sh_off) for (x, y) in _bp_torn_poly(w, y_top, y_bot, jit_px * 1.05, 4108)]
        draw.polygon(sh_pts, fill=_bp_hex_rgba(sh_hex, min(1.0, fill_op) * 0.52, (10, 18, 8)))
        draw.polygon(_bp_torn_poly(w, y_top, y_bot, jit_px, 4091), fill=_bp_hex_rgba(fill_hex, fill_op, (15, 80, 105)))

    if bool(bp.get("hasWatermarkPair", False)) and bool(cfg.get("show_handle", True)):
        left_txt = str(cfg.get("handle_top_line") or "").strip()
        right_txt = str(cfg.get("handle_text") or "").strip()
        wm_op = max(0.1, min(1.0, float(bp.get("watermarkOpacity", 0.55))))
        wm_h_r = float(bp.get("watermarkTextHeightRatio", 0.019))
        wm_y = int(round(h * float(bp.get("watermarkYRatio", 0.953))))
        l_rng = bp.get("watermarkLeftRange") or [0.24, 0.69]
        r_rng = bp.get("watermarkRightRange") or [0.76, 0.99]
        font_wm = _find_font(max(16, int(round(h * wm_h_r))), serif=False)
        fill_wm = (255, 255, 255, int(round(wm_op * 255)))
        if left_txt:
            lx = int(round(w * ((float(l_rng[0]) + float(l_rng[1])) / 2.0)))
            draw.text((lx, wm_y), left_txt, fill=fill_wm, font=font_wm, anchor="mm")
        if right_txt:
            rx = int(round(w * ((float(r_rng[0]) + float(r_rng[1])) / 2.0)))
            draw.text((rx, wm_y), right_txt, fill=fill_wm, font=font_wm, anchor="mm")

    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "PNG")
    return out_path


def build_blueprint_intro_banner_png(out_path, cfg):
    w, h = int(cfg["width"]), int(cfg["height"])
    bp = cfg.get("blueprint_cfg") if isinstance(cfg.get("blueprint_cfg"), dict) else {}
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img, "RGBA")
    y_top = int(round(h * float(bp.get("introBannerTopRatio", 0.023))))
    y_bot = int(round(h * float(bp.get("introBannerBottomRatio", 0.125))))
    band_h = max(16, y_bot - y_top)
    jit_px = max(5.0, band_h * 0.08)
    b_col = str(bp.get("introBannerColor") or "#F5BD0E")
    t_col = str(bp.get("introBannerTextColor") or "#101316")
    sh_off = max(4, int(round(band_h * 0.05)))
    draw.polygon([(x, y + sh_off) for (x, y) in _bp_torn_poly(w, y_top, y_bot, jit_px * 1.05, 9143)], fill=(10, 18, 8, 130))
    draw.polygon(_bp_torn_poly(w, y_top, y_bot, jit_px, 9127), fill=_bp_hex_rgba(b_col, 0.96, (245, 189, 14)))
    title = str(cfg.get("outro_title") or cfg.get("video_style_id") or "").strip()
    if title:
        try:
            font_sz = max(22, int(round(h * float(bp.get("introBannerTextHeightRatio", 0.07)) * 0.65)))
            font_t = _find_font(font_sz, serif=False)
            draw.text((w // 2, (y_top + y_bot) // 2), _shape_rtl_text(title), fill=_bp_hex_rgba(t_col, 1.0, (16, 19, 22)), font=font_t, anchor="mm")
        except Exception:
            pass
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "PNG")
    return out_path


def build_card_overlay_png(out_path, cfg):
    renderer = str(cfg.get("video_style_renderer") or "glass-card").strip().lower()
    if renderer == "vhs-grunge":
        return build_vhs_overlay_png(out_path, cfg)
    if renderer == "vhs2":
        return build_vhs2_overlay_png(out_path, cfg)
    if renderer == "blueprint":
        return build_blueprint_overlay_png(out_path, cfg)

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
            bw, bh, gap = max(6, int(sz * 0.28)), int(sz * 1.12), max(6, int(sz * 0.24))
            if cfg.get("is_paused_icon", True):
                draw.rounded_rectangle([pcx - gap // 2 - bw, pcy - bh // 2, pcx - gap // 2, pcy + bh // 2], radius=4, fill=(*ccol, int(cop * 0.88 * 255)))
                draw.rounded_rectangle([pcx + gap // 2, pcy - bh // 2, pcx + gap // 2 + bw, pcy + bh // 2], radius=4, fill=(*ccol, int(cop * 0.88 * 255)))
            else:
                draw.polygon([(pcx - sz * 0.38, pcy - bh // 2), (pcx - sz * 0.38, pcy + bh // 2), (pcx + sz * 0.56, pcy)], fill=(*ccol, int(cop * 0.88 * 255)))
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


def _extract_scene_cut_times_from_json(json_path, dur, fps=30, min_gap_sec=0.8):
    """Reads exact scene-change timestamps from a facetrack JSON regardless of auto-face vs manual framing mode."""
    if not json_path or not os.path.exists(json_path):
        return []
    try:
        with open(json_path, "r", encoding="utf-8") as f:
            root = json.load(f)
    except Exception:
        return []
    safe_fps = max(1.0, float(fps or 30))
    raw_times = []
    if isinstance(root, dict):
        safe_fps = max(1.0, float(root.get("fps") or root.get("frame_rate") or safe_fps))
        for k in ("cuts", "scene_changes", "transitions", "cut_times"):
            arr = root.get(k)
            if isinstance(arr, list):
                for v in arr:
                    if isinstance(v, (int, float)):
                        raw_times.append(float(v))
                    elif isinstance(v, dict):
                        ts = v.get("time", v.get("t", v.get("start", v.get("start_time", v.get("startTime")))))
                        if ts is not None:
                            raw_times.append(float(ts))
                        elif v.get("frame") is not None or v.get("frame_index") is not None:
                            raw_times.append(float(v.get("frame", v.get("frame_index"))) / safe_fps)
        for k in ("scenes", "shots", "segments", "tracks", "keyframes"):
            arr = root.get(k)
            if isinstance(arr, list) and len(arr) >= 2:
                for it in arr[1:]:
                    if not isinstance(it, dict):
                        continue
                    ts = it.get("start", it.get("start_time", it.get("startTime", it.get("t_start"))))
                    if ts is not None:
                        raw_times.append(float(ts))
                    elif it.get("frame") is not None or it.get("frame_index") is not None:
                        raw_times.append(float(it.get("frame", it.get("frame_index"))) / safe_fps)
                break
    elif isinstance(root, list) and len(root) >= 2:
        for it in root[1:]:
            if not isinstance(it, dict):
                continue
            ts = it.get("start", it.get("start_time", it.get("startTime", it.get("t_start"))))
            if ts is not None:
                raw_times.append(float(ts))
    # Snap every cut to its exact frame boundary and deduplicate closely spaced cuts
    snapped = []
    for raw_t in sorted(raw_times):
        if raw_t <= 0.15 or raw_t >= dur - 0.15:
            continue
        _, exact_t = _snap_to_frame(raw_t, fps)
        if not snapped or (exact_t - snapped[-1]) >= min_gap_sec:
            snapped.append(exact_t)
    return snapped


def _select_face_targets(cfg, json_path, dur, zoom):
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
    total = max(1, int(round(dur * fps)))
    preset = str(cfg.get("style_preset", "veryslow"))
    crf = str(int(round(float(cfg.get("style_crf", 30)))))
    _mplan = _detect_memory_plan(cfg.get("ram_usage_pct", RAM_USAGE_PCT), w, h)
    cmd = [
        "ffmpeg", "-y",
        "-thread_queue_size", str(_mplan["queue_size"]),
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(fps), "-i", "-",
        "-threads", str(_mplan["ffmpeg_threads"]),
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


def _render_framed_main_video(main_path, usable, vw, vh, fps, transition_mode, work, mem_plan=None):
    # FIX (Option B guard): libx264 yuv420p requires even dimensions - Studio video_rect can be odd (e.g. 1020x1431).
    vw, vh = _even_dims(vw, vh)
    plan = mem_plan or _detect_memory_plan(RAM_USAGE_PCT, vw, vh)
    scene_workers = max(1, min(len(usable), int(plan.get("scene_workers", 1))))
    worker_threads = max(1, int(plan.get("worker_threads", 1)))
    qsize = max(64, int(plan.get("queue_size", 128)))
    seg_paths = [Path(work) / f"_face_seg_{i:02d}.mp4" for i in range(len(usable))]
    concat_txt = Path(work) / "_face_concat.txt"
    out_framed = Path(work) / "_framed_main.mp4"

    fps_num = max(1.0, float(fps))
    frame_ranges = []
    prev_f_end = 0
    for idx_s, it in enumerate(usable):
        f_st = prev_f_end if idx_s > 0 else max(0, int(round(float(it["st"]) * fps_num)))
        f_en = int(round(float(it["en"]) * fps_num))
        if f_en <= f_st:
            f_en = f_st + 1
        frame_ranges.append((f_st, f_en, f_en - f_st))
        prev_f_end = f_en

    def _encode_one(i):
        item = usable[i]
        f_st, _f_en, n_frames = frame_ranges[i]
        exact_st = float(f_st) / fps_num
        seg_dur = max(0.05, float(n_frames) / fps_num)
        sx, sy, sw, sh = item["crop"]
        seg_path = seg_paths[i]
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
                f"scale={vw}:{vh}:flags=lanczos,fps={fps_num:.6f},setsar=1,format=yuv420p"
            )
        else:
            vf = (
                f"setpts=PTS-STARTPTS,"
                f"crop=w={sw}:h={sh}:x={sx}:y={sy},"
                f"scale={vw}:{vh}:flags=lanczos,fps={fps_num:.6f},setsar=1,format=yuv420p"
            )
        # Integer-frame snapping + -frames:v + -vsync cfr eliminates cumulative concat drift vs audio/ASS subtitles.
        seg_cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-thread_queue_size", str(qsize),
            "-ss", f"{exact_st:.6f}", "-i", main_path,
            "-an", "-vf", vf,
            "-vsync", "cfr", "-r", f"{fps_num:.6f}", "-frames:v", str(n_frames),
            "-threads", str(worker_threads),
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "15", "-pix_fmt", "yuv420p",
            str(seg_path),
        ]
        subprocess.check_call(seg_cmd)
        return i

    try:
        if scene_workers > 1:
            print(f"[FACE TRACK] Encoding {len(usable)} scenes with {scene_workers} RAM-safe worker(s) ({worker_threads} thread(s)/worker, budget={plan['budget_mb']} MB)...")
            with ThreadPoolExecutor(max_workers=scene_workers) as pool:
                futs = [pool.submit(_encode_one, i) for i in range(len(usable))]
                for fut in as_completed(futs):
                    fut.result()
        else:
            print(f"[FACE TRACK] Encoding {len(usable)} scenes sequentially (low-RAM mode, {worker_threads} thread(s), budget={plan['budget_mb']} MB)...")
            for i in range(len(usable)):
                _encode_one(i)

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


def _fmt_eta_sec(sec):
    s = max(0, int(round(float(sec or 0.0))))
    h, rem = divmod(s, 3600)
    m, sec_i = divmod(rem, 60)
    if h > 0:
        return f"{h:02d}:{m:02d}:{sec_i:02d}"
    return f"{m:02d}:{sec_i:02d}"


def _run_ffmpeg_with_progress(ff_args, total_dur_sec, label="Render"):
    import sys as _sys
    import time as _time
    import threading as _threading

    dur = max(0.1, float(total_dur_sec or 0.1))
    cmd = [ff_args[0], "-progress", "pipe:1", "-nostats", "-loglevel", "warning"] + list(ff_args[1:])
    t0 = _time.monotonic()
    stderr_lines = []

    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        bufsize=1,
        universal_newlines=True,
    )

    def _drain_stderr():
        try:
            for ln in proc.stderr:
                stderr_lines.append(ln)
                if len(stderr_lines) > 200:
                    del stderr_lines[:100]
        except Exception:
            pass

    err_t = _threading.Thread(target=_drain_stderr, daemon=True)
    err_t.start()

    cur_sec = 0.0
    speed_txt = ""
    fps_txt = ""
    last_draw = 0.0
    last_pct = -1.0
    bar_w = 24

    def _draw(done=False):
        pct = 100.0 if done else min(99.9, max(0.0, (cur_sec / dur) * 100.0))
        filled = int(round((pct / 100.0) * bar_w))
        bar = "#" * filled + "-" * (bar_w - filled)
        elapsed = max(0.01, _time.monotonic() - t0)
        if done:
            eta_str = "00:00"
        elif cur_sec > 0.2:
            rate = cur_sec / elapsed
            eta_str = _fmt_eta_sec(max(0.0, (dur - cur_sec) / max(1e-4, rate)))
        else:
            eta_str = "--:--"
        extra = ""
        if speed_txt:
            extra += f" | {speed_txt}"
        if fps_txt:
            extra += f" | {fps_txt}fps"
        line = (
            f"\r[{label}] [{bar}] {pct:5.1f}% | "
            f"{_fmt_eta_sec(cur_sec)}/{_fmt_eta_sec(dur)} | "
            f"ETA {eta_str}{extra}   "
        )
        _sys.stdout.write(line)
        _sys.stdout.flush()

    try:
        for raw in proc.stdout:
            ln = raw.strip()
            if not ln or "=" not in ln:
                continue
            k, v = ln.split("=", 1)
            v = v.strip()
            if k in ("out_time_us", "out_time_ms"):
                try:
                    us = float(v)
                    if us >= 0:
                        cur_sec = max(cur_sec, us / 1_000_000.0)
                except Exception:
                    pass
            elif k == "out_time" and ":" in v:
                try:
                    parts = v.split(":")
                    sec_val = int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2])
                    cur_sec = max(cur_sec, sec_val)
                except Exception:
                    pass
            elif k == "speed" and v and v != "N/A":
                speed_txt = v
            elif k == "fps" and v and v != "0.00":
                fps_txt = v
            elif k == "progress":
                now = _time.monotonic()
                pct_now = min(100.0, (cur_sec / dur) * 100.0)
                if v == "end":
                    _draw(done=True)
                elif (now - last_draw) >= 0.45 or (pct_now - last_pct) >= 1.0:
                    _draw(done=False)
                    last_draw = now
                    last_pct = pct_now
    finally:
        proc.wait()
        err_t.join(timeout=2.0)

    _sys.stdout.write("\n")
    _sys.stdout.flush()
    if proc.returncode != 0:
        tail = "".join(stderr_lines[-40:]).strip()
        if tail:
            print(f"[FFMPEG ERROR]\n{tail}")
        raise subprocess.CalledProcessError(proc.returncode, cmd)


def run_shorts_render(cfg):
    if not shutil.which("ffmpeg"):
        raise RuntimeError("FFmpeg not found on PATH.")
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
    raw_main = str(cfg.get("main_video_path") or "").strip()
    main_path = resolve_media_path(raw_main, app_root, work) if raw_main else ""
    has_main = bool(main_path and os.path.exists(main_path))
    main_is_video = has_main and Path(main_path).suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".flv", ".wmv", ".ts"}
    if has_main:
        print(f"[MAIN VIDEO] Using -> {main_path}")
    elif raw_main:
        print(f"[WARNING] Main video NOT found: '{raw_main}'.")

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

    style_renderer = str(cfg.get("video_style_renderer") or "glass-card").strip().lower()
    is_vhs_style = (style_renderer == "vhs-grunge")
    is_vhs2_style = (style_renderer == "vhs2")
    is_blueprint_style = (style_renderer == "blueprint")
    bp_cfg = cfg.get("blueprint_cfg") if isinstance(cfg.get("blueprint_cfg"), dict) else {}
    raw_ov = str(cfg.get("overlay_png_path") or "temp_audio/shorts_card_overlay_transparent.png").strip()
    overlay_png = resolve_media_path(raw_ov, app_root, work)
    vhs2_scan_png = None
    vhs2_outro_png = None
    vhs2_intro_mp4 = None
    bp_intro_png = None
    vhs_glitch_sfx_events = []  # list of (exact_t_sec, wav_path)
    # Non-glass-card themes always regenerate their exact theme overlay PNG so a stale
    # Music Player glass card PNG can never leak into VHS / VHS2 / custom blueprint renders.
    if is_vhs2_style:
        overlay_png = str(work / "overlay_vhs2.png")
        build_vhs2_overlay_png(overlay_png, cfg)
        vhs2_scan_png = str(work / "vhs2_scanlines.png")
        build_vhs2_scanline_png(vhs2_scan_png, cfg)
        if dur > 5.0:
            vhs2_outro_png = str(work / "vhs2_outro.png")
            build_vhs2_outro_card_png(vhs2_outro_png, cfg)
        if has_main and main_is_video and dur > 1.5:
            cand_intro = str(work / "_vhs2_intro_glitch.mp4")
            cand_intro_sfx = str(work / "_vhs_glitch_sfx_intro.wav")
            vhs2_intro_mp4 = VHS_glitch_transition(
                main_path, extracted_audio, cand_intro, cfg,
                fps=fps, start_sec=0.0,
                dur_sec=float(cfg.get("vhs2_intro_glitch_sec", 0.55)),
                fade_in=float(cfg.get("vhs2_intro_fade_sec", 0.18)),
                crop_rect=None, is_intro=True, out_sfx_wav=cand_intro_sfx,
            )
            if vhs2_intro_mp4 and os.path.exists(cand_intro_sfx):
                vhs_glitch_sfx_events.append((0.0, cand_intro_sfx))
        print(f"[THEME] Using VHS2 reverse-engineered film-strip overlay -> {overlay_png}")
    elif is_vhs_style:
        overlay_png = str(work / f"overlay_{style_renderer}.png")
        build_card_overlay_png(overlay_png, cfg)
        print(f"[THEME] Using {style_renderer} film-strip overlay -> {overlay_png}")
    elif is_blueprint_style:
        overlay_png = str(work / "overlay_blueprint.png")
        build_blueprint_overlay_png(overlay_png, cfg)
        if bool(bp_cfg.get("hasIntroBanner", False)):
            bp_intro_png = str(work / "blueprint_intro_banner.png")
            build_blueprint_intro_banner_png(bp_intro_png, cfg)
        print(f"[THEME] Using custom blueprint overlay (no Music Player card) -> {overlay_png}")
    elif not overlay_png or not os.path.exists(overlay_png):
        overlay_png = str(work / "shorts_card_overlay_transparent.png")
        build_card_overlay_png(overlay_png, cfg)

    bg_mode = cfg.get("bg_mode", "motion")
    raw_bg = str(cfg.get("custom_bg_path") or "").strip()
    custom_bg = resolve_media_path(raw_bg, app_root, work) if raw_bg else ""
    bg_is_video = False
    if is_vhs2_style:
        base_hex = str(cfg.get("film_strip_border_color") or "#1c0d0b")
        base_rgb = _hex_rgb(base_hex)
        bg_path = str(work / "_vhs2_base.png")
        try:
            from PIL import Image as _PILImage
            _PILImage.new("RGB", (w, h), base_rgb).save(bg_path, "PNG")
        except Exception:
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", f"color=c={base_hex.replace('#', '0x')}:s={w}x{h}:d=1", "-frames:v", "1", bg_path], check=False)
        bg_is_video = False
    elif is_vhs_style or is_blueprint_style:
        base_hex = str(bp_cfg.get("gradeShadowsHex") if is_blueprint_style else (cfg.get("film_strip_border_color") or "#1a0d0a"))
        base_rgb = _hex_rgb(base_hex or "#0f1620")
        bg_path = str(work / f"_{style_renderer}_base.png")
        try:
            from PIL import Image as _PILImage
            _PILImage.new("RGB", (w, h), base_rgb).save(bg_path, "PNG")
        except Exception:
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", f"color=c={base_hex.replace('#', '0x')}:s={w}x{h}:d=1", "-frames:v", "1", bg_path], check=False)
        bg_is_video = False
    elif bg_mode == "none" or cfg.get("disable_background"):
        bg_path = str(work / "_black_bg.png")
        try:
            from PIL import Image as _PILImage
            _PILImage.new("RGB", (w, h), (0, 0, 0)).save(bg_path, "PNG")
        except Exception:
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", f"color=c=black:s={w}x{h}:d=1", "-frames:v", "1", bg_path], check=False)
        bg_is_video = False
    elif bg_mode == "custom" and custom_bg and os.path.exists(custom_bg):
        bg_path = custom_bg
        bg_is_video = Path(custom_bg).suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}
    else:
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

    vx, vy, vw, vh = [int(v) for v in cfg["video_rect"]]
    vw, vh = _even_dims(vw, vh)
    cfg["video_rect"] = [vx, vy, vw, vh]
    ratio = vw / max(1, vh)
    zoom = max(1.0, min(5.0, float(cfg.get("video_zoom", 1.0))))
    framed_main_path = None
    single_scene_item = None
    use_external_audio = False
    vhs2_cut_clips = []  # list of (t_cut_exact, t_end, mp4_path)
    resolved_face_json_path = ""
    usable_scenes_for_cuts = []

    raw_json_cfg = str(cfg.get("general_data_json_path") or "").strip()
    resolved_face_json_path = resolve_media_path(raw_json_cfg, app_root, work) if raw_json_cfg else ""
    if not raw_json_cfg or (resolved_face_json_path and not os.path.exists(resolved_face_json_path)):
        found_json = _find_auto_json_path([work] + ([Path(main_path).parent] if has_main else []))
        if found_json:
            resolved_face_json_path = found_json

    if has_main and main_is_video and cfg.get("video_fit") != "contain":
        targets = _select_face_targets(cfg, resolved_face_json_path, dur, zoom)
        targets = [t for t in targets if t["start"] < dur][:64]
        baseline_fh = next((float(t["fh"]) for t in targets if t.get("fh") and float(t["fh"]) > 0.02), None)
        transition_mode = str(cfg.get("face_transition_mode") or "cut")
        if targets:
            src_w, src_h = _ffprobe_dims(main_path)
            if src_w <= 0 or src_h <= 0:
                src_w, src_h = 1920, 1080
            usable = _build_exact_scene_segments(targets, dur, src_w, src_h, vw, vh, cfg, baseline_fh)
            if usable:
                usable_scenes_for_cuts = usable
                _mem_plan = _detect_memory_plan(cfg.get("ram_usage_pct", RAM_USAGE_PCT), src_w, src_h)
                print(f"[RAM PLAN] src={_mem_plan['source']} | Total={_mem_plan['total_gb']} GB | Avail={_mem_plan['avail_gb']} GB | Budget={_mem_plan['pct']}% ({_mem_plan['budget_mb']} MB) | workers={_mem_plan['scene_workers']} | threads={_mem_plan['ffmpeg_threads']} | queue={_mem_plan['queue_size']}")
                print(f"[FACE TRACK] {len(usable)} scene(s) | src={src_w}x{src_h} -> dst={vw}x{vh} | mode={transition_mode}")
                if len(usable) > 1:
                    framed_main_path = _render_framed_main_video(main_path, usable, vw, vh, fps, transition_mode, work, mem_plan=_mem_plan)
                    use_external_audio = True
                else:
                    single_scene_item = usable[0]
                    if float(single_scene_item["st"]) > 0.05:
                        use_external_audio = True

    # Build reusable VHS_glitch_transition clips + linked glitch SFX at EVERY exact facetrack JSON scene change
    # (works regardless of whether video_frame_mode is auto-face or manual!)
    if is_vhs2_style and has_main and main_is_video:
        _cut_dur = max(0.25, float(cfg.get("vhs2_cut_glitch_sec", 0.45)))
        _intro_end = float(cfg.get("vhs2_intro_glitch_sec", 0.55))
        _smear_guard = dur - float(cfg.get("vhs2_outro_sec", 2.90)) - float(cfg.get("vhs2_smear_sec", 0.70))
        _max_cuts = 24
        _cut_candidates = []
        if len(usable_scenes_for_cuts) > 1:
            for _item in usable_scenes_for_cuts[1:]:
                _cut_candidates.append((float(_item["st"]), _item.get("crop")))
        elif resolved_face_json_path and os.path.exists(resolved_face_json_path):
            for _ts in _extract_scene_cut_times_from_json(resolved_face_json_path, dur, fps=fps):
                _cut_candidates.append((float(_ts), None))
        elif cfg.get("recorded_face_keyframes") and len(cfg.get("recorded_face_keyframes")) > 1:
            for _kf in cfg["recorded_face_keyframes"][1:]:
                if isinstance(_kf, dict) and _kf.get("startTime") is not None:
                    _cut_candidates.append((float(_kf["startTime"]), None))
        if _cut_candidates:
            print(f"[VHS_glitch_transition] Detected {len(_cut_candidates)} scene-change timestamp(s) from facetrack data.")
        for _ci, (_raw_cut, _crop_r) in enumerate(_cut_candidates, start=1):
            if len(vhs2_cut_clips) >= _max_cuts:
                break
            _cut_frame, _t_cut = _snap_to_frame(_raw_cut, fps)
            if _t_cut <= _intro_end + 0.35 or _t_cut >= _smear_guard - 0.35 or (dur - _t_cut) < 0.5:
                continue
            _cut_mp4 = str(work / f"_vhs_glitch_cut_{_ci:02d}_f{_cut_frame}.mp4")
            _cut_sfx = str(work / f"_vhs_glitch_sfx_cut_{_ci:02d}_f{_cut_frame}.wav")
            _built = VHS_glitch_transition(
                main_path, extracted_audio, _cut_mp4, cfg,
                fps=fps, start_sec=_t_cut, dur_sec=_cut_dur,
                fade_in=0.0, crop_rect=_crop_r, is_intro=False,
                out_sfx_wav=_cut_sfx,
            )
            if _built and os.path.exists(_built):
                vhs2_cut_clips.append((_t_cut, min(dur, _t_cut + _cut_dur), _built))
                if os.path.exists(_cut_sfx):
                    vhs_glitch_sfx_events.append((_t_cut, _cut_sfx))
                print(f"[VHS_glitch_transition] Cut #{_ci} locked to exact frame {_cut_frame} (t={_t_cut:.4f}s)")
        if vhs2_cut_clips:
            print(f"[VHS2] Built {len(vhs2_cut_clips)} frame-accurate VHS_glitch_transition scene cut(s) with linked glitch SFX.")

    try:
        ff_args = ["ffmpeg", "-y"]
        ff_args += ["-f", "lavfi", "-t", f"{dur:.2f}", "-i", f"color=c=black:s={w}x{h}:r={fps}"]
        if bg_is_video:
            ff_args += ["-i", bg_path]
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

        vhs2_scan_idx = None
        vhs2_intro_idx = None
        vhs2_outro_idx = None
        if is_vhs2_style:
            if vhs2_scan_png and os.path.exists(vhs2_scan_png):
                vhs2_scan_idx = len([x for x in ff_args if x == "-i"])
                ff_args += ["-loop", "1", "-t", f"{dur:.2f}", "-i", vhs2_scan_png]
            if vhs2_intro_mp4 and os.path.exists(vhs2_intro_mp4):
                vhs2_intro_idx = len([x for x in ff_args if x == "-i"])
                ff_args += ["-i", vhs2_intro_mp4]
            if vhs2_outro_png and os.path.exists(vhs2_outro_png):
                vhs2_outro_idx = len([x for x in ff_args if x == "-i"])
                ff_args += ["-loop", "1", "-t", f"{dur:.2f}", "-i", vhs2_outro_png]

        vhs2_cut_inputs = []
        if is_vhs2_style and vhs2_cut_clips:
            for _t_cut, _t_end, _cmp4 in vhs2_cut_clips:
                _c_idx = len([x for x in ff_args if x == "-i"])
                ff_args += ["-i", _cmp4]
                vhs2_cut_inputs.append((_c_idx, _t_cut, _t_end))

        bp_intro_idx = None
        if is_blueprint_style and bp_intro_png and os.path.exists(bp_intro_png):
            bp_intro_idx = len([x for x in ff_args if x == "-i"])
            ff_args += ["-loop", "1", "-t", f"{dur:.2f}", "-i", bp_intro_png]

        extra_bg_inputs = []
        if not is_vhs_style and not is_vhs2_style and not is_blueprint_style:
            for _li, _layer in enumerate(cfg.get("bg_layers") or []):
                if not isinstance(_layer, dict) or not _layer.get("enabled"):
                    continue
                _l_mode = str(_layer.get("mode") or "motion").strip().lower()
                _l_path = ""
                _l_is_vid = False
                if _l_mode == "custom":
                    _l_raw = str(_layer.get("mediaPath") or "").strip()
                    _l_cand = resolve_media_path(_l_raw, app_root, work) if _l_raw else ""
                    if _l_cand and os.path.exists(_l_cand):
                        _l_path = _l_cand
                        _l_is_vid = Path(_l_cand).suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}
                else:
                    _l_cfg = dict(cfg)
                    _l_cfg["motion_bg_style"] = str(_layer.get("motionStyle") or ("ambient-pillar" if _l_mode == "default" else cfg.get("motion_bg_style", "ambient-pillar")))
                    if _layer.get("baseColor"):
                        _l_cfg["motion_bg_base_color"] = str(_layer["baseColor"])
                    if _layer.get("accentColor"):
                        _l_cfg["motion_bg_accent_color"] = str(_layer["accentColor"])
                    if _layer.get("speed") is not None:
                        _l_cfg["motion_bg_speed"] = float(_layer["speed"])
                    if _layer.get("intensity") is not None:
                        _l_cfg["motion_bg_intensity"] = float(_layer["intensity"])
                    _l_cached, _l_dur = get_style_cache_path(_l_cfg, dur, app_root=app_root)
                    if not (os.path.exists(_l_cached) and os.path.getsize(_l_cached) > 1024):
                        render_motion_bg_video(_l_cached, w, h, fps, _l_dur, _l_cfg)
                    _l_path = _l_cached
                    _l_is_vid = True
                if not _l_path:
                    continue
                _l_idx = len([x for x in ff_args if x == "-i"])
                if _l_is_vid:
                    ff_args += ["-stream_loop", "-1", "-i", _l_path]
                else:
                    ff_args += ["-loop", "1", "-t", f"{dur:.2f}", "-i", _l_path]
                extra_bg_inputs.append((_l_idx, _layer))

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
        filters.append("[0:v]format=yuv420p[blackbase]")
        filters.append(f"[{bg_idx}:v]{bg_scale},fps={fps},setsar=1" + ("," + ",".join(bg_ex) if bg_ex else "") + ",format=yuv420p[bgv]")
        filters.append("[blackbase][bgv]overlay=0:0:eof_action=pass[bgraw_0]")

        _bg_cur = "bgraw_0"
        for _ei, (_l_idx, _layer) in enumerate(extra_bg_inputs):
            _l_fit = str(_layer.get("fit") or "cover")
            _l_scale = (f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:black"
                        if _l_fit == "contain"
                        else f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}")
            _l_ex = []
            _l_blur = float(_layer.get("blur") or 0)
            if _l_blur > 0:
                _l_ex.append(f"gblur=sigma={max(1, round(_l_blur * 0.7))}")
            _l_dim = float(_layer.get("dim") or 0)
            if _l_dim > 0:
                _l_ex.append(f"drawbox=x=0:y=0:w=iw:h=ih:color=black@{min(0.85, _l_dim):.2f}:t=fill")
            _l_op = max(0.0, min(1.0, float(_layer.get("opacity", 1.0))))
            _l_bm = str(_layer.get("blendMode") or "normal").strip().lower()
            _l_lbl = f"bgl_{_ei}"
            _next_bg = f"bgraw_{_ei + 1}"
            if _l_bm in ("screen", "multiply", "overlay", "lighten", "darken"):
                filters.append(f"[{_l_idx}:v]{_l_scale},fps={fps},setsar=1" + ("," + ",".join(_l_ex) if _l_ex else "") + f",format=gbrp[{_l_lbl}]")
                filters.append(f"[{_bg_cur}]format=gbrp[{_bg_cur}_rgb]")
                filters.append(f"[{_bg_cur}_rgb][{_l_lbl}]blend=all_mode={_l_bm}:all_opacity={_l_op:.3f}:shortest=1,format=yuv420p[{_next_bg}]")
            else:
                _alpha_part = f",colorchannelmixer=aa={_l_op:.3f}" if _l_op < 0.999 else ""
                filters.append(f"[{_l_idx}:v]{_l_scale},fps={fps},setsar=1" + ("," + ",".join(_l_ex) if _l_ex else "") + f",format=rgba{_alpha_part}[{_l_lbl}]")
                filters.append(f"[{_bg_cur}][{_l_lbl}]overlay=0:0:shortest=1:format=auto,format=yuv420p[{_next_bg}]")
            _bg_cur = _next_bg
        filters.append(f"[{_bg_cur}]copy[bgraw]")

        cx, cy, cw, ch = cfg["card_rect"]
        if not is_vhs_style and not is_vhs2_style and not is_blueprint_style and float(cfg.get("card_blur", 0)) > 0:
            sigma = max(1, round(float(cfg["card_blur"]) * 0.65))
            filters += [
                "[bgraw]split=2[bgbase][bgforblur]",
                f"[bgforblur]crop={cw}:{ch}:{cx}:{cy},gblur=sigma={sigma}[bgblur]",
                f"[bgbase][bgblur]overlay={cx}:{cy}:shortest=1[stage0]",
            ]
        else:
            filters.append("[bgraw]copy[stage0]")

        vhs_main_filters = []
        if is_vhs_style or is_vhs2_style:
            for gf in (cfg.get("vhs_grade_filters") or []):
                vhs_main_filters.append(str(gf))
            if is_vhs_style:
                sc_flt = str(cfg.get("vhs_scanline_filter") or "").strip()
                if sc_flt:
                    vhs_main_filters.append(sc_flt)
        elif is_blueprint_style:
            for gf in (bp_cfg.get("gradeFilters") or []):
                vhs_main_filters.append(str(gf))
        vhs_main_part = ("," + ",".join(vhs_main_filters)) if vhs_main_filters else ""

        if has_main:
            if framed_main_path:
                filters.append(f"[{main_idx}:v]fps={fps},setsar=1{vhs_main_part},format=yuv420p[mainclip_raw]")
            elif cfg.get("video_fit") == "contain":
                filters.append(f"[{main_idx}:v]scale={vw}:{vh}:force_original_aspect_ratio=decrease,pad={vw}:{vh}:(ow-iw)/2:(oh-ih)/2:black,fps={fps},setsar=1{vhs_main_part},format=yuv420p[mainclip_raw]")
            elif single_scene_item is not None:
                sx, sy, sw, sh = single_scene_item["crop"]
                # Keep PTS locked to t=0 so audio and subtitle.ass never drift on single-scene clips.
                filters.append(
                    f"[{main_idx}:v]crop=w={sw}:h={sh}:x={sx}:y={sy},"
                    f"scale={vw}:{vh}:flags=lanczos,fps={fps},setsar=1{vhs_main_part},format=yuv420p[mainclip_raw]"
                )
            elif main_is_video and cfg.get("video_frame_mode") == "auto-face":
                filters.append(f"[{main_idx}:v]scale={vw}:{vh}:force_original_aspect_ratio=increase,crop={vw}:{vh},fps={fps},setsar=1{vhs_main_part},format=yuv420p[mainclip_raw]")
            else:
                ox = (max(-100, min(100, float(cfg.get("video_offset_x", 0)))) + 100.0) / 200.0
                oy = (max(-100, min(100, float(cfg.get("video_offset_y", 0)))) + 100.0) / 200.0
                cw_e = f"if(gt(iw/ih\\,{ratio:.4f})\\,ih*{ratio:.4f}/{zoom:.2f}\\,iw/{zoom:.2f})"
                ch_e = f"if(gt(iw/ih\\,{ratio:.4f})\\,ih/{zoom:.2f}\\,iw/{ratio:.4f}/{zoom:.2f})"
                filters.append(f"[{main_idx}:v]crop=w='{cw_e}':h='{ch_e}':x='(iw-ow)*{ox:.3f}':y='(ih-oh)*{oy:.3f}',scale={vw}:{vh},fps={fps},setsar=1{vhs_main_part},format=yuv420p[mainclip_raw]")

            # Apply EDL punch-in zooms DIRECTLY on the main speaker video (NEVER on subtitles/EQ/sprocket borders!),
            # anchored toward the speaker's head/face upper-middle third using face_headroom_bias.
            _edl_plan_main = cfg.get("edl_plan") if isinstance(cfg.get("edl_plan"), dict) else {}
            _edl_zooms_main = list(_edl_plan_main.get("zooms") or [])
            _main_zoom_expr = _build_edl_zoom_expr_py(_edl_zooms_main)
            if not _main_zoom_expr and is_blueprint_style and bool(bp_cfg.get("hasSlowPushIn", False)):
                _ps = float(bp_cfg.get("pushInScaleStart", 1.0))
                _pe = float(bp_cfg.get("pushInScaleEnd", 1.08))
                _pd = max(0.8, float(bp_cfg.get("pushInDurationSec", 4.0)))
                _main_zoom_expr = f"{_ps:.4f}+({_pe - _ps:.4f})*(mod(t,{_pd:.3f})/{_pd:.3f})"
            if _main_zoom_expr:
                _head_bias_y = max(0.14, min(0.45, float(cfg.get("face_headroom_bias", 0.34)) * 0.72))
                filters.append(
                    f"[mainclip_raw]scale=w='trunc({vw}*({_main_zoom_expr})/2)*2':h='trunc({vh}*({_main_zoom_expr})/2)*2':eval=frame:flags=fast_bilinear,"
                    f"crop={vw}:{vh}:(iw-{vw})/2:(ih-{vh})*{_head_bias_y:.3f},setsar=1[mainclip_z]"
                )
                _mc_src = "mainclip_z"
                if _edl_zooms_main:
                    cfg["_edl_zooms_applied_in_main"] = True
                    print(f"[EDL ZOOM MAIN] Applied {len(_edl_zooms_main)} speaker-only punch-in zoom(s) anchored at head_y={_head_bias_y:.2f} (subs/overlays untouched).")
                else:
                    print(f"[BLUEPRINT PUSH-IN] Applied slow linear push-in on main speaker video (overlays untouched).")
            else:
                _mc_src = "mainclip_raw"

            if is_vhs2_style:
                # Split graded speaker video: downscaled blurred dark copy bleeds through translucent sprocket cutouts (16x faster & tiny RAM!).
                filters.append(f"[{_mc_src}]split=2[mc_win][mc_bleed_src]")
                filters.append(f"[mc_bleed_src]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,gblur=sigma=5,eq=brightness=-0.18:saturation=0.90,scale={w}:{h}:flags=fast_bilinear[mc_bleed]")
                filters.append("[stage0][mc_bleed]overlay=0:0:eof_action=repeat[stage0_b]")
                intro_dur_v2 = float(cfg.get("vhs2_intro_glitch_sec", 0.55))
                smear_dur_v2 = float(cfg.get("vhs2_smear_sec", 0.70))
                outro_dur_v2 = float(cfg.get("vhs2_outro_sec", 2.90))
                filters.append(f"[stage0_b][mc_win]overlay={vx}:{vy}:eof_action=repeat[stage1_pre]")
                _s1_cur = "stage1_pre"
                if vhs2_intro_idx is not None:
                    filters.append(f"[{vhs2_intro_idx}:v]fps={fps},setsar=1,format=yuv420p[vhs2_intro]")
                    filters.append(f"[{_s1_cur}][vhs2_intro]overlay={vx}:{vy}:eof_action=pass:repeatlast=0:enable='between(t,0,{intro_dur_v2:.3f})'[stage1_in]")
                    _s1_cur = "stage1_in"
                for _ci, (_c_idx, _t_cut, _t_end) in enumerate(vhs2_cut_inputs):
                    _clbl = f"vhs2_cut_{_ci}"
                    _next_s1 = f"stage1_c{_ci}"
                    filters.append(f"[{_c_idx}:v]fps={fps},setsar=1,setpts=PTS+{_t_cut:.3f}/TB,format=yuv420p[{_clbl}]")
                    filters.append(f"[{_s1_cur}][{_clbl}]overlay={vx}:{vy}:eof_action=pass:repeatlast=0:enable='between(t,{_t_cut:.3f},{_t_end:.3f})'[{_next_s1}]")
                    _s1_cur = _next_s1
                filters.append(f"[{_s1_cur}]copy[stage1]")
                if vhs2_outro_idx is not None and dur > 5.0:
                    smear_st = max(intro_dur_v2 + 0.5, dur - outro_dur_v2 - smear_dur_v2)
                    outro_st = max(smear_st + 0.2, dur - outro_dur_v2)
                    # Inline timeline-enabled smear avoids full-duration split=2 buffers that crash/hang Colab on long videos.
                    filters.append(
                        f"[stage1]gblur=sigma=24:steps=1:enable='between(t,{smear_st:.3f},{outro_st:.3f})',"
                        f"eq=brightness=-0.22:saturation=1.25:enable='between(t,{smear_st:.3f},{outro_st:.3f})',"
                        f"drawbox=x=0:y=0:w=iw:h=ih:color=0x3a0808@0.42:t=fill:enable='between(t,{smear_st:.3f},{outro_st:.3f})'[stage1_sm]"
                    )
                else:
                    filters.append("[stage1]copy[stage1_sm]")
                if vhs2_scan_idx is not None:
                    filters.append(f"[stage1_sm][{vhs2_scan_idx}:v]overlay=0:0:shortest=1[stage1_sc]")
                else:
                    filters.append("[stage1_sm]copy[stage1_sc]")
            else:
                filters.append(f"[{_mc_src}]copy[mainclip]")
                filters.append(f"[stage0][mainclip]overlay={vx}:{vy}:eof_action=repeat[stage1_sc]")
        else:
            filters.append("[stage0]copy[stage1_sc]")

        burn_mode_str = str(cfg.get("ass_burn_mode") or "").strip().lower()
        skip_ass_burn = burn_mode_str == "none"
        want_eq = (not skip_ass_burn) and bool(cfg.get("burn_eq_ass", cfg.get("include_ass", True)))
        want_sub = (not skip_ass_burn) and bool(cfg.get("burn_subtitles", cfg.get("include_subtitles", False)))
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

        scratch = work / "_tmp"
        scratch.mkdir(parents=True, exist_ok=True)
        ch_ass = str(cfg.get("channel_ass_path") or "").strip()
        if not skip_ass_burn and not (ch_ass and os.path.exists(ch_ass)) and bool(cfg.get("show_handle", True)):
            ch_ass = build_channel_ass(str(work / "channel.ass"), cfg, dur)
        burn_ass = ""
        if skip_ass_burn:
            print("[ASS STATS] Built EQ/SUB/merged .ass (skipped FFmpeg ass= burn because ass_burn_mode='none').")
        elif merged_ready and want_eq and want_sub:
            burn_ass = merged_ass
        elif use_eq or use_sub or (ch_ass and os.path.exists(ch_ass)):
            eq_norm = normalize_eq_ass_an5_to_an7(eq_ass, str(scratch / f"_eq_norm_{Path(eq_ass).name}")) if use_eq else ""
            burn_ass = merge_ass_files(eq_norm, sub_ass if use_sub else "", str(work / "merged_eq_and_subs.ass"), w, h, channel_path=ch_ass) or ""
        elif use_premerged:
            burn_ass = merged_ass

        if burn_ass and os.path.exists(burn_ass):
            _b_txt = Path(burn_ass).read_text(encoding="utf-8", errors="ignore")
            _b_st, _b_ev = _extract_ass_sections(_b_txt)
            _b_eq, _b_ch, _b_sub = _count_ass_events_by_kind(_b_ev)
            print(f"[ASS STATS] Burning EQ={_b_eq} | Channel={_b_ch} | SUB={_b_sub} active Dialogue(s) from {burn_ass}")
            _warn_missing_ass_fonts(_b_st, fonts_dir, _b_ev)

        fonts_part = f":fontsdir='{escape_ass_filter_path(fonts_dir)}'" if fonts_dir.exists() else ""
        ass_part = f",ass='{escape_ass_filter_path(burn_ass)}'{fonts_part}" if burn_ass else ""
        if is_vhs2_style and vhs2_outro_idx is not None and dur > 5.0:
            outro_st = max(1.0, dur - float(cfg.get("vhs2_outro_sec", 2.90)))
            filters.append(f"[stage1_sc][{ov_idx}:v]overlay=0:0:shortest=1[stage_ov]")
            filters.append(f"[stage_ov][{vhs2_outro_idx}:v]overlay=0:0:enable='gte(t,{outro_st:.3f})'{ass_part},format=yuv420p[vout]")
        elif is_blueprint_style and bp_intro_idx is not None:
            intro_d = max(0.1, float(bp_cfg.get("introBannerDurSec", 0.37)))
            filters.append(f"[stage1_sc][{ov_idx}:v]overlay=0:0:shortest=1[stage_ov]")
            filters.append(f"[stage_ov][{bp_intro_idx}:v]overlay=0:0:shortest=1:enable='lt(t,{intro_d:.3f})'{ass_part},format=yuv420p[vout]")
        else:
            filters.append(f"[stage1_sc][{ov_idx}:v]overlay=0:0:shortest=1{ass_part},format=yuv420p[vout]")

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
            ff_args += (["-stream_loop", "-1", "-i", music_path] if bool(cfg.get("bg_music_loop", True)) else ["-i", music_path])

        glitch_sfx_vol = max(0.0, min(1.0, float(cfg.get("vhs_glitch_sfx_volume", 0.55))))
        sfx_inputs = []
        if is_vhs2_style and vhs_glitch_sfx_events and glitch_sfx_vol > 0.005:
            for _st_sfx, _wav_sfx in vhs_glitch_sfx_events:
                if _wav_sfx and os.path.exists(_wav_sfx):
                    _s_idx = len([x for x in ff_args if x == "-i"])
                    ff_args += ["-i", _wav_sfx]
                    sfx_inputs.append((_s_idx, max(0, int(round(float(_st_sfx) * 1000.0)))))

        mapped_audio = False
        main_vol = max(0.0, min(2.0, float(cfg.get("main_audio_volume", 1.0))))
        music_vol = max(0.0, min(1.0, float(cfg.get("bg_music_volume", 0.35))))
        smart_mode = str(cfg.get("bg_music_smart_mode") or "static").strip().lower()
        duck_level = max(0.05, min(0.95, float(cfg.get("bg_music_duck_level", 0.30))))
        music_auto = cfg.get("bg_music_automation") or []
        main_audio_ref = None
        if not use_external_audio and has_main and main_is_video and _has_audio_stream(main_path):
            main_audio_ref = f"{main_idx}:a"
        elif audio_input_idx is not None:
            main_audio_ref = f"{audio_input_idx}:a"

        audio_mix_labels = []
        if music_idx is not None and music_vol > 0.001:
            fade_in = max(0.0, float(cfg.get("bg_music_fade_in", 0.5)))
            fade_out = max(0.0, float(cfg.get("bg_music_fade_out", 2.0)))
            use_auto_curve = smart_mode in ("gemini", "both") and bool(music_auto)
            use_warm_mix = smart_mode == "warm_mix" and main_audio_ref is not None
            use_python_duck = smart_mode in ("python", "both", "warm_mix") and main_audio_ref is not None

            if use_auto_curve:
                vol_expr = _build_music_automation_volume_expr(music_auto, music_vol)
                music_chain = f"volume='{vol_expr}':eval=frame"
            elif use_warm_mix:
                # Raise bed gain slightly before gentler vocal carving + smoother sidechain ducking
                # so the music stays warm and audible under speech and blooms cleanly during pauses.
                music_chain = f"volume={music_vol * 1.55:.4f}"
            else:
                music_chain = f"volume={music_vol:.4f}"

            if use_warm_mix:
                # Reverse-engineered warm broadcast mix preset:
                # Keeps voice centered and crisp while stereo music bed stays warm underneath speech
                # (~7-10 dB duck) and blooms naturally during pauses without upper-mid vocal clash.
                music_chain += (
                    ",highpass=f=55,lowshelf=f=160:g=2.5,"
                    "equalizer=f=1800:t=q:w=1.2:g=-4.0,equalizer=f=3200:t=q:w=1.1:g=-3.0,"
                    "lowpass=f=12500,stereotools=mlev=0.88:slev=1.22"
                )
            elif use_python_duck:
                # Carve a clear vocal pocket so music supports speech cleanly
                music_chain += (
                    ",highpass=f=65,equalizer=f=450:t=q:w=1.0:g=-2.0,"
                    "equalizer=f=2200:t=q:w=1.1:g=-5.5"
                )
            if fade_in > 0.01:
                music_chain += f",afade=t=in:st=0:d={fade_in:.2f}"
            if fade_out > 0.01 and dur - fade_out > 0.05:
                music_chain += f",afade=t=out:st={max(0.0, dur - fade_out):.2f}:d={fade_out:.2f}"

            if main_audio_ref is not None:
                if use_warm_mix:
                    sc_ratio = max(3.2, min(8.0, 1.3 / max(0.12, duck_level)))
                    filters.append(
                        f"[{main_audio_ref}]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,highpass=f=70,"
                        f"acompressor=threshold=-21dB:ratio=2.8:attack=15:release=180:knee=4:makeup=3.5dB,"
                        f"equalizer=f=2600:t=q:w=1.2:g=1.5,volume={main_vol:.4f},asplit=2[amain][amain_sc]"
                    )
                    filters.append(f"[{music_idx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,{music_chain}[amusic_pre]")
                    filters.append(
                        f"[amusic_pre][amain_sc]sidechaincompress=threshold=0.045:ratio={sc_ratio:.2f}:attack=25:release=380:knee=6.0:level_sc=1.1:makeup=1.0[amusic]"
                    )
                    print(f"[SMART AUDIO] Warm Mix preset active (sidechain ratio={sc_ratio:.1f}, bed={music_vol * 1.55:.2f}x, smooth duck + bus glue)")
                elif use_python_duck:
                    # Deeper, responsive ducking so speech cleanly pushes the music bed down
                    sc_ratio = max(4.0, min(18.0, 1.8 / max(0.08, duck_level)))
                    filters.append(f"[{main_audio_ref}]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume={main_vol:.4f},asplit=2[amain][amain_sc]")
                    filters.append(f"[{music_idx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,{music_chain}[amusic_pre]")
                    filters.append(
                        f"[amusic_pre][amain_sc]sidechaincompress=threshold=0.015:ratio={sc_ratio:.2f}:attack=18:release=550:knee=6.0:level_sc=2.5:makeup=1.0[amusic]"
                    )
                    print(f"[SMART AUDIO] Background music mode={smart_mode} (auto-duck ratio={sc_ratio:.1f}, target duck={int(round(duck_level*100))}%)")
                else:
                    filters.append(f"[{main_audio_ref}]volume={main_vol:.4f}[amain]")
                    filters.append(f"[{music_idx}:a]{music_chain}[amusic]")
                    if use_auto_curve:
                        print(f"[SMART AUDIO] Background music mode={smart_mode} ({len(music_auto)} Gemini cue segment(s))")
                audio_mix_labels += ["[amain]", "[amusic]"]
            else:
                filters.append(f"[{music_idx}:a]{music_chain}[amusic]")
                audio_mix_labels.append("[amusic]")
        elif main_audio_ref is not None and sfx_inputs:
            filters.append(f"[{main_audio_ref}]volume={main_vol:.4f}[amain]")
            audio_mix_labels.append("[amain]")

        if sfx_inputs:
            for _si, (_s_idx, _delay_ms) in enumerate(sfx_inputs):
                _slbl = f"asfx_{_si}"
                if _delay_ms > 0:
                    filters.append(f"[{_s_idx}:a]volume={glitch_sfx_vol:.3f},adelay={_delay_ms}|{_delay_ms}[{_slbl}]")
                else:
                    filters.append(f"[{_s_idx}:a]volume={glitch_sfx_vol:.3f}[{_slbl}]")
                audio_mix_labels.append(f"[{_slbl}]")
            print(f"[VHS_glitch_transition] Mixing {len(sfx_inputs)} linked glitch SFX event(s) at vol={glitch_sfx_vol:.2f}")

        if len(audio_mix_labels) == 1:
            filters.append(f"{audio_mix_labels[0]}anull[aout]")
            mapped_audio = True
        elif len(audio_mix_labels) >= 2:
            if smart_mode == "warm_mix":
                filters.append(
                    f"{''.join(audio_mix_labels)}amix=inputs={len(audio_mix_labels)}:duration=first:normalize=0,"
                    f"acompressor=threshold=-16dB:ratio=2.2:attack=18:release=200:knee=4:makeup=5.5dB,"
                    f"alimiter=limit=0.89:attack=5:release=60:level=0[aout]"
                )
            else:
                filters.append(f"{''.join(audio_mix_labels)}amix=inputs={len(audio_mix_labels)}:duration=first:normalize=0[aout]")
            mapped_audio = True

        main_preset = str(cfg.get("main_preset", "veryslow"))
        main_crf = str(int(round(float(cfg.get("main_crf", 30)))))
        raw_out = str(cfg.get("output_mp4") or "shorts_final_render.mp4").strip()
        raw_out_dir = str(cfg.get("output_dir") or "output").strip() or "output"
        out_dir = Path(raw_out_dir) if Path(raw_out_dir).is_absolute() else (app_root / raw_out_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        out_mp4 = str(Path(raw_out)) if Path(raw_out).is_absolute() else str(out_dir / Path(raw_out).name)
        ff_args += ["-filter_complex", ";".join(filters), "-map", "[vout]"]
        if mapped_audio:
            ff_args += ["-map", "[aout]"]
        elif not (music_idx is not None and music_vol > 0.001) and main_audio_ref is not None:
            ff_args += ["-map", f"{main_audio_ref}?"]
        _enc_mem = _detect_memory_plan(cfg.get("ram_usage_pct", RAM_USAGE_PCT), w, h)
        audio_kbps = int(round(float(cfg.get("audio_bitrate_kbps", 128))))
        v_enc_args, v_enc_label = _build_video_encode_args(
            cfg, main_path if has_main else "", dur, target_role="main", w=w, h=h
        )
        print(f"[RAM PLAN FINAL] Total={_enc_mem['total_gb']} GB | Avail={_enc_mem['avail_gb']} GB | Budget={_enc_mem['pct']}% ({_enc_mem['budget_mb']} MB) | threads={_enc_mem['ffmpeg_threads']}")
        ff_args += [
            "-threads", str(_enc_mem["ffmpeg_threads"]),
        ] + v_enc_args + [
            "-c:a", "aac", "-b:a", f"{audio_kbps}k",
            "-t", f"{dur:.2f}", "-movflags", "+faststart", out_mp4,
        ]
        print(f"Rendering final MP4 [{v_enc_label}, AAC {audio_kbps}k, -t {dur:.2f}s] -> {out_mp4}")
        _run_ffmpeg_with_progress(ff_args, dur, label="Render")
        _out_mb = (os.path.getsize(out_mp4) / (1024.0 * 1024.0)) if os.path.exists(out_mp4) else 0.0
        print(f"DONE -> {out_mp4} ({_out_mb:.2f} MB)")
        return out_mp4
    finally:
        if framed_main_path and os.path.exists(framed_main_path):
            try:
                os.remove(framed_main_path)
            except Exception:
                pass
        if vhs2_intro_mp4 and os.path.exists(vhs2_intro_mp4):
            try:
                os.remove(vhs2_intro_mp4)
            except Exception:
                pass
        for _, _, _cmp4 in vhs2_cut_clips:
            if _cmp4 and os.path.exists(_cmp4):
                try:
                    os.remove(_cmp4)
                except Exception:
                    pass


def render_preview_frame(cfg, preview_time_sec=0.0, out_png=None):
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
    dur = max(0.5, raw_main_t if raw_main_t > 0 else (probed_main_dur if probed_main_dur > 0.2 else float(cfg.get("duration_sec", 15))))
    t_sec = max(0.0, min(max(0.0, dur - 0.05), float(preview_time_sec or 0.0)))

    style_renderer = str(cfg.get("video_style_renderer") or "glass-card").strip().lower()
    is_vhs_style = (style_renderer == "vhs-grunge")
    is_vhs2_style = (style_renderer == "vhs2")
    is_blueprint_style = (style_renderer == "blueprint")
    bp_cfg = cfg.get("blueprint_cfg") if isinstance(cfg.get("blueprint_cfg"), dict) else {}
    raw_ov = str(cfg.get("overlay_png_path") or "temp_audio/shorts_card_overlay_transparent.png").strip()
    overlay_png = resolve_media_path(raw_ov, app_root, work)
    vhs2_scan_png = None
    if is_vhs2_style:
        overlay_png = str(work / "overlay_vhs2.png")
        build_vhs2_overlay_png(overlay_png, cfg)
        vhs2_scan_png = str(work / "vhs2_scanlines.png")
        build_vhs2_scanline_png(vhs2_scan_png, cfg)
    elif is_vhs_style:
        overlay_png = str(work / f"overlay_{style_renderer}.png")
        build_card_overlay_png(overlay_png, cfg)
    elif is_blueprint_style:
        overlay_png = str(work / "overlay_blueprint.png")
        build_blueprint_overlay_png(overlay_png, cfg)
    elif not overlay_png or not os.path.exists(overlay_png):
        overlay_png = str(work / "shorts_card_overlay_transparent.png")
        build_card_overlay_png(overlay_png, cfg)

    bg_mode = cfg.get("bg_mode", "motion")
    raw_bg = str(cfg.get("custom_bg_path") or "").strip()
    custom_bg = resolve_media_path(raw_bg, app_root, work) if raw_bg else ""
    bg_is_video = False
    bg_blank = False
    if is_vhs_style or is_vhs2_style or is_blueprint_style:
        base_hex = str(bp_cfg.get("gradeShadowsHex") if is_blueprint_style else (cfg.get("film_strip_border_color") or ("#1c0d0b" if is_vhs2_style else "#1a0d0a")))
        base_rgb = _hex_rgb(base_hex or "#0f1620")
        tmp_bg_png = str(work / f"_preview_{style_renderer}_base.png")
        try:
            from PIL import Image as _PILImage
            _PILImage.new("RGB", (w, h), base_rgb).save(tmp_bg_png, "PNG")
        except Exception:
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", f"color=c={base_hex.replace('#', '0x')}:s={w}x{h}:d=1", "-frames:v", "1", tmp_bg_png], check=False)
        bg_path = tmp_bg_png
    elif bg_mode == "none" or cfg.get("disable_background"):
        tmp_bg_png = str(work / "_preview_bg_black.png")
        try:
            from PIL import Image as _PILImage
            _PILImage.new("RGB", (w, h), (0, 0, 0)).save(tmp_bg_png, "PNG")
        except Exception:
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", f"color=c=black:s={w}x{h}:d=1", "-frames:v", "1", tmp_bg_png], check=False)
        bg_path = tmp_bg_png
        bg_blank = True
    elif bg_mode == "custom" and custom_bg and os.path.exists(custom_bg):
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
        ff_args += (["-ss", f"{t_sec:.3f}", "-i", main_path] if main_is_video else ["-i", main_path])
    vhs2_scan_idx = None
    if is_vhs2_style and vhs2_scan_png and os.path.exists(vhs2_scan_png):
        vhs2_scan_idx = len([x for x in ff_args if x == "-i"])
        ff_args += ["-i", vhs2_scan_png]

    extra_bg_prev = []
    if not is_vhs_style and not is_vhs2_style:
        for _li, _layer in enumerate(cfg.get("bg_layers") or []):
            if not isinstance(_layer, dict) or not _layer.get("enabled"):
                continue
            _l_mode = str(_layer.get("mode") or "motion").strip().lower()
            _l_path = ""
            _l_is_vid = False
            if _l_mode == "custom":
                _l_raw = str(_layer.get("mediaPath") or "").strip()
                _l_cand = resolve_media_path(_l_raw, app_root, work) if _l_raw else ""
                if _l_cand and os.path.exists(_l_cand):
                    _l_path = _l_cand
                    _l_is_vid = Path(_l_cand).suffix.lower() in {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}
            else:
                _l_cfg = dict(cfg)
                _l_cfg["motion_bg_style"] = str(_layer.get("motionStyle") or ("ambient-pillar" if _l_mode == "default" else cfg.get("motion_bg_style", "ambient-pillar")))
                if _layer.get("baseColor"):
                    _l_cfg["motion_bg_base_color"] = str(_layer["baseColor"])
                if _layer.get("accentColor"):
                    _l_cfg["motion_bg_accent_color"] = str(_layer["accentColor"])
                if _layer.get("speed") is not None:
                    _l_cfg["motion_bg_speed"] = float(_layer["speed"])
                if _layer.get("intensity") is not None:
                    _l_cfg["motion_bg_intensity"] = float(_layer["intensity"])
                _l_png = str(work / f"_preview_bg_layer_{_li}.png")
                render_motion_bg_frame(w, h, t_sec, _l_cfg).save(_l_png, "PNG")
                _l_path = _l_png
                _l_is_vid = False
            if not _l_path:
                continue
            _l_idx = len([x for x in ff_args if x == "-i"])
            ff_args += (["-ss", f"{t_sec:.3f}", "-i", _l_path] if _l_is_vid else ["-i", _l_path])
            extra_bg_prev.append((_l_idx, _layer))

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
    filters.append(f"[0:v]{bg_scale},setsar=1" + ("," + ",".join(bg_ex) if bg_ex else "") + ",format=yuv420p[bgraw_0]")
    _bg_cur = "bgraw_0"
    for _ei, (_l_idx, _layer) in enumerate(extra_bg_prev):
        _l_fit = str(_layer.get("fit") or "cover")
        _l_scale = (f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:black"
                    if _l_fit == "contain"
                    else f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}")
        _l_ex = []
        _l_blur = float(_layer.get("blur") or 0)
        if _l_blur > 0:
            _l_ex.append(f"gblur=sigma={max(1, round(_l_blur * 0.7))}")
        _l_dim = float(_layer.get("dim") or 0)
        if _l_dim > 0:
            _l_ex.append(f"drawbox=x=0:y=0:w=iw:h=ih:color=black@{min(0.85, _l_dim):.2f}:t=fill")
        _l_op = max(0.0, min(1.0, float(_layer.get("opacity", 1.0))))
        _l_bm = str(_layer.get("blendMode") or "normal").strip().lower()
        _l_lbl = f"pbgl_{_ei}"
        _next_bg = f"bgraw_{_ei + 1}"
        if _l_bm in ("screen", "multiply", "overlay", "lighten", "darken"):
            filters.append(f"[{_l_idx}:v]{_l_scale},setsar=1" + ("," + ",".join(_l_ex) if _l_ex else "") + f",format=gbrp[{_l_lbl}]")
            filters.append(f"[{_bg_cur}]format=gbrp[{_bg_cur}_rgb]")
            filters.append(f"[{_bg_cur}_rgb][{_l_lbl}]blend=all_mode={_l_bm}:all_opacity={_l_op:.3f},format=yuv420p[{_next_bg}]")
        else:
            _alpha_part = f",colorchannelmixer=aa={_l_op:.3f}" if _l_op < 0.999 else ""
            filters.append(f"[{_l_idx}:v]{_l_scale},setsar=1" + ("," + ",".join(_l_ex) if _l_ex else "") + f",format=rgba{_alpha_part}[{_l_lbl}]")
            filters.append(f"[{_bg_cur}][{_l_lbl}]overlay=0:0:format=auto,format=yuv420p[{_next_bg}]")
        _bg_cur = _next_bg
    filters.append(f"[{_bg_cur}]copy[bgraw]")

    cx, cy, cw, ch = cfg["card_rect"]
    if not is_vhs_style and not is_vhs2_style and not is_blueprint_style and float(cfg.get("card_blur", 0)) > 0:
        sigma = max(1, round(float(cfg["card_blur"]) * 0.65))
        filters += [
            "[bgraw]split=2[bgbase][bgforblur]",
            f"[bgforblur]crop={cw}:{ch}:{cx}:{cy},gblur=sigma={sigma}[bgblur]",
            f"[bgbase][bgblur]overlay={cx}:{cy}[stage0]",
        ]
    else:
        filters.append("[bgraw]copy[stage0]")

    vhs_main_filters = []
    if is_vhs_style or is_vhs2_style:
        for gf in (cfg.get("vhs_grade_filters") or []):
            vhs_main_filters.append(str(gf))
        if is_vhs_style:
            sc_flt = str(cfg.get("vhs_scanline_filter") or "").strip()
            if sc_flt:
                vhs_main_filters.append(sc_flt)
    elif is_blueprint_style:
        for gf in (bp_cfg.get("gradeFilters") or []):
            vhs_main_filters.append(str(gf))
    vhs_main_part = ("," + ",".join(vhs_main_filters)) if vhs_main_filters else ""

    vx, vy, vw, vh = [int(v) for v in cfg["video_rect"]]
    vw, vh = _even_dims(vw, vh)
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
            filters.append(f"[{main_idx}:v]scale={vw}:{vh}:force_original_aspect_ratio=decrease,pad={vw}:{vh}:(ow-iw)/2:(oh-ih)/2:black,setsar=1{vhs_main_part},format=yuv420p[mainclip]")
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
                filters.append(f"[{main_idx}:v]crop={cw_p}:{ch_p}:{cx_p}:{cy_p},scale={vw}:{vh}:flags=lanczos,setsar=1{vhs_main_part},format=yuv420p[mainclip]")
            else:
                filters.append(f"[{main_idx}:v]scale={vw}:{vh}:force_original_aspect_ratio=increase,crop={vw}:{vh},setsar=1{vhs_main_part},format=yuv420p[mainclip]")
        else:
            ox = (max(-100, min(100, float(cfg.get("video_offset_x", 0)))) + 100.0) / 200.0
            oy = (max(-100, min(100, float(cfg.get("video_offset_y", 0)))) + 100.0) / 200.0
            cw_e = f"if(gt(iw/ih\\,{ratio:.4f})\\,ih*{ratio:.4f}/{zoom:.2f}\\,iw/{zoom:.2f})"
            ch_e = f"if(gt(iw/ih\\,{ratio:.4f})\\,ih/{zoom:.2f}\\,iw/{ratio:.4f}/{zoom:.2f})"
            filters.append(f"[{main_idx}:v]crop=w='{cw_e}':h='{ch_e}':x='(iw-ow)*{ox:.3f}':y='(ih-oh)*{oy:.3f}',scale={vw}:{vh},setsar=1{vhs_main_part},format=yuv420p[mainclip]")
        if is_vhs2_style:
            filters.append("[mainclip]split=2[mc_win][mc_bleed_src]")
            filters.append(f"[mc_bleed_src]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,gblur=sigma=5,eq=brightness=-0.18:saturation=0.90,scale={w}:{h}:flags=fast_bilinear[mc_bleed]")
            filters.append("[stage0][mc_bleed]overlay=0:0[stage0_b]")
            filters.append(f"[stage0_b][mc_win]overlay={vx}:{vy}[stage1_pre]")
            if vhs2_scan_idx is not None:
                filters.append(f"[stage1_pre][{vhs2_scan_idx}:v]overlay=0:0[stage1]")
            else:
                filters.append("[stage1_pre]copy[stage1]")
        else:
            filters.append(f"[stage0][mainclip]overlay={vx}:{vy}[stage1]")
    else:
        filters.append("[stage0]copy[stage1]")

    fonts_part = f":fontsdir='{escape_ass_filter_path(fonts_dir)}'" if fonts_dir.exists() else ""
    ass_part = f",setpts=PTS+{t_sec:.3f}/TB,ass='{escape_ass_filter_path(burn_ass)}'{fonts_part}" if burn_ass else ""
    filters.append(f"[stage1][1:v]overlay=0:0{ass_part},format=rgb24[vout]")

    target_png = str(out_png or (work / "colab_frame_preview.png"))
    Path(target_png).parent.mkdir(parents=True, exist_ok=True)
    ff_args += ["-filter_complex", ";".join(filters), "-map", "[vout]", "-frames:v", "1", target_png]
    subprocess.check_call(ff_args)
    print(f"[PREVIEW] Saved exact frame -> {target_png}")
    return target_png


def _normalize_transition_tag_py(raw_tag):
    cleaned = str(raw_tag or "").strip().lstrip("#").replace(" ", "")
    cleaned = "".join(ch for ch in cleaned if ch.isalnum() or ch in ("_", "-"))
    return f"#{cleaned.lower()}" if cleaned else ""


def _extract_drive_id_py(url):
    text = str(url or "").strip()
    if not text:
        return ""
    m = re.search(r"/file/d/([a-zA-Z0-9_-]{10,})", text)
    if m:
        return m.group(1)
    m = re.search(r"[?&]id=([a-zA-Z0-9_-]{10,})", text)
    return m.group(1) if m else ""


_NON_VIDEO_EXTS_PY = (".prproj", ".aep", ".mogrt", ".xml", ".json", ".psd", ".zip", ".rar", ".txt", ".md")


def _is_video_transition_asset_py(asset):
    if not isinstance(asset, dict):
        return False
    asset_id = str(asset.get("id") or "").strip().lower()
    label = str(asset.get("label") or "").strip().lower()
    local_rel = str(asset.get("localPath") or asset.get("local_path") or "").strip().lower()
    url = str(asset.get("url") or "").strip().lower()
    if "prproj" in asset_id or "prproj" in label or ".prproj" in local_rel or ".prproj" in url:
        return False
    for field in (local_rel, url.split("?")[0]):
        if field and any(field.endswith(ext) for ext in _NON_VIDEO_EXTS_PY):
            return False
    return True


def _is_decodable_video_py(file_path):
    p = Path(file_path)
    if not p.exists() or p.stat().st_size <= 1024:
        return False
    try:
        out = subprocess.check_output(
            [
                "ffprobe", "-v", "error", "-select_streams", "v:0",
                "-show_entries", "stream=codec_name",
                "-of", "default=noprint_wrappers=1:nokey=1",
                str(p),
            ],
            stderr=subprocess.DEVNULL,
            timeout=15,
        ).decode("utf-8", errors="ignore").strip()
        return bool(out)
    except Exception:
        return False


def _download_transition_asset_py(asset, cache_dir, app_root=None):
    if not _is_video_transition_asset_py(asset):
        print(f"[EDL ASSET] Skipping non-video project asset: {asset.get('id') or asset.get('label') or 'unknown'}")
        return ""
    cache_dir = Path(cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    asset_id = str(asset.get("id") or "asset").strip()
    local_rel = str(asset.get("localPath") or asset.get("local_path") or "").strip()
    if local_rel:
        cand = Path(local_rel)
        if not cand.is_absolute() and app_root:
            cand = Path(app_root) / local_rel
        if _is_decodable_video_py(cand):
            return str(cand)
    if app_root:
        for ext in (".mp4", ".mov", ".webm", ".mkv"):
            repo_cand = Path(app_root) / "ai_library" / "media" / "transitions" / f"{asset_id}{ext}"
            if _is_decodable_video_py(repo_cand):
                return str(repo_cand)

    url = str(asset.get("url") or "").strip()
    drive_id = str(asset.get("driveFileId") or _extract_drive_id_py(url)).strip()
    if not drive_id and not url:
        return ""
    target = cache_dir / f"{asset_id}_{drive_id or 'file'}.mp4"
    if target.exists():
        if _is_decodable_video_py(target):
            return str(target)
        print(f"[EDL ASSET] Removing invalid/non-video cached file: {target.name}")
        try:
            target.unlink()
        except Exception:
            pass

    if drive_id:
        try:
            subprocess.check_call([sys.executable, "-m", "gdown", "--id", drive_id, "-O", str(target), "-q"])
            if _is_decodable_video_py(target):
                return str(target)
            if target.exists():
                print(f"[EDL ASSET] Downloaded file is not a playable video (skipping): {target.name}")
                try:
                    target.unlink()
                except Exception:
                    pass
                return ""
        except Exception as _gd_err:
            print(f"[EDL ASSET] gdown fallback for {asset_id}: {_gd_err}")

    download_url = f"https://drive.google.com/uc?export=download&id={drive_id}" if drive_id else url
    if download_url:
        try:
            import urllib.request
            urllib.request.urlretrieve(download_url, str(target))
            if _is_decodable_video_py(target):
                return str(target)
            if target.exists():
                print(f"[EDL ASSET] Direct download is not a playable video (skipping): {target.name}")
                try:
                    target.unlink()
                except Exception:
                    pass
        except Exception as _dl_err:
            print(f"[EDL ASSET] Direct download failed for {asset_id}: {_dl_err}")
    return ""


def _build_edl_zoom_expr_py(zooms):
    if not zooms:
        return ""
    speed_ramps = {"instant": 0.02, "snappy": 0.14, "medium": 0.40, "slow": 0.90}
    terms = []
    for z in zooms:
        try:
            s = float(z.get("startSec", z.get("start_sec", 0.0)))
            e = float(z.get("endSec", z.get("end_sec", 0.0)))
            tz = max(1.0, min(1.85, float(z.get("targetZoom", z.get("target_zoom", 1.15)))))
            sp = str(z.get("speed") or "medium").lower()
            if e <= s + 0.05 or tz <= 1.005:
                continue
            r = min(speed_ramps.get(sp, 0.40), max(0.02, (e - s) * 0.40))
            delta = tz - 1.0
            in_t = f"clip((t-{s:.3f})/{r:.3f},0,1)"
            out_t = f"clip(({e:.3f}-t)/{r:.3f},0,1)"
            terms.append(f"({delta:.4f}*min({in_t},{out_t}))")
        except Exception:
            continue
    if not terms:
        return ""
    return f"1+min(0.85,{'+'.join(terms)})"


def apply_bokeh_transition_markers(mp4_path, cfg):
    """
    Single-pass EDL executor:
    - Prints [EDL PREFLIGHT] counts and warns if EDL stops far short of video duration.
    - Deduplicates ALL markers (manual + EDL) within 0.25s so effects never double-stack.
    - Validates overlay assets with ffprobe (skipping .prproj/non-video files).
    - Captures FFmpeg stderr cleanly and retries procedural-only if an external asset fails.
    """
    edl = cfg.get("edl_plan") if isinstance(cfg.get("edl_plan"), dict) else {}
    edl_zooms_raw = list(edl.get("zooms") or [])
    zooms_done_in_main = bool(cfg.get("_edl_zooms_applied_in_main"))
    edl_zooms = [] if zooms_done_in_main else edl_zooms_raw
    edl_transitions = list(edl.get("transitions") or [])
    edl_scenes = list(edl.get("themeScenes") or edl.get("theme_scenes") or [])
    edl_cuts = list(edl.get("cuts") or [])
    edl_modules = list(edl.get("moduleLayers") or edl.get("module_layers") or [])
    edl_audio = list(edl.get("audioChanges") or edl.get("audio_changes") or [])
    raw_markers = list(cfg.get("transition_markers") or [])

    # Merge AND deduplicate ALL markers (including duplicate raw_markers) within 0.25s
    candidate_markers = []
    for mk in raw_markers:
        try:
            tv = float(mk.get("timeSec", -1.0))
            if tv < 0:
                continue
            candidate_markers.append({
                "timeSec": tv,
                "tag": str(mk.get("tag") or "#Bokeh"),
                "transitionId": str(mk.get("transitionId") or ""),
                "durationSec": float(mk.get("durationSec") or 0.0),
            })
        except Exception:
            continue
    for tr in edl_transitions:
        try:
            tv = float(tr.get("timeSec", tr.get("time_sec", -1.0)))
            if tv < 0:
                continue
            candidate_markers.append({
                "timeSec": tv,
                "tag": str(tr.get("tag") or "#Bokeh"),
                "transitionId": str(tr.get("cardId") or tr.get("card_id") or ""),
                "durationSec": float(tr.get("durationSec", tr.get("duration_sec", 0.0)) or 0.0),
            })
        except Exception:
            continue

    markers = []
    dropped_dupes = 0
    for mk in candidate_markers:
        if any(abs(m["timeSec"] - mk["timeSec"]) < 0.25 for m in markers):
            dropped_dupes += 1
            continue
        markers.append(mk)

    _zoom_status = f"{len(edl_zooms_raw)} (applied on main video)" if zooms_done_in_main else f"{len(edl_zooms)}"
    print(
        f"[EDL PREFLIGHT] primary_theme={edl.get('primaryThemeId') or 'current'} | "
        f"executed: zooms={_zoom_status}, transitions={len(markers)} (deduped {dropped_dupes})"
    )
    if edl_cuts or edl_modules or edl_audio or len(edl_scenes) > 1:
        print(
            f"[EDL NOTE] Planned-only tracks not applied by this pass: "
            f"cuts={len(edl_cuts)}, moduleLayers={len(edl_modules)}, audioChanges={len(edl_audio)}, themeScenes={len(edl_scenes)}"
        )
    if not markers and not edl_zooms:
        print("[EDL PREFLIGHT] No additional transition markers queued; keeping base render.")
        return mp4_path

    bank = list(cfg.get("transitions_bank") or [])
    bank_by_tag = {}
    bank_by_id = {}
    bokeh_preset = None
    for item in bank:
        t_norm = _normalize_transition_tag_py(item.get("tag"))
        if t_norm:
            bank_by_tag[t_norm] = item
        if item.get("id"):
            bank_by_id[str(item.get("id"))] = item
        if t_norm == "#bokeh" or item.get("kind") == "bokeh-overlay":
            bokeh_preset = item

    app_root = str(cfg.get("app_root") or "").strip() or None
    work_dir = Path(cfg.get("work_dir") or Path(mp4_path).parent)
    cache_dir = work_dir / "transitions_cache"
    probe_cmd = [
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height", "-show_entries", "format=duration",
        "-of", "json", str(mp4_path),
    ]
    info = json.loads(subprocess.check_output(probe_cmd).decode("utf-8", errors="ignore") or "{}")
    stream = (info.get("streams") or [{}])[0]
    w = int(stream.get("width") or cfg.get("width") or 1080)
    h = int(stream.get("height") or cfg.get("height") or 1920)
    w = max(2, w - (w % 2))
    h = max(2, h - (h % 2))
    vid_dur = float((info.get("format") or {}).get("duration") or 0.0)

    # Warn if EDL plan stops far short of the loaded video duration (e.g. 60s plan on a 263s video)
    if edl and vid_dur > 15.0:
        max_edl_t = 0.0
        for item in edl_scenes + edl_zooms + edl_audio:
            try:
                max_edl_t = max(max_edl_t, float(item.get("endSec", item.get("end_sec", 0.0)) or 0.0))
            except Exception:
                pass
        for item in edl_transitions:
            try:
                max_edl_t = max(max_edl_t, float(item.get("timeSec", item.get("time_sec", 0.0)) or 0.0))
            except Exception:
                pass
        if 0.0 < max_edl_t < vid_dur * 0.5:
            print(
                f"[EDL WARNING] EDL plan only covers 0s–{max_edl_t:.1f}s of a {vid_dur:.1f}s video! "
                f"Re-run the AI Director after the full video finishes loading so edits span the entire clip."
            )

    valid_markers = []
    for mk in sorted(markers, key=lambda m: m["timeSec"]):
        t_val = float(mk.get("timeSec", -1.0))
        if t_val < 0 or (vid_dur > 0 and t_val >= vid_dur):
            continue
        tag_raw = str(mk.get("tag") or "#Bokeh")
        tag_norm = _normalize_transition_tag_py(tag_raw) or "#bokeh"
        preset = bank_by_id.get(str(mk.get("transitionId") or "")) or bank_by_tag.get(tag_norm)
        valid_markers.append((t_val, tag_raw, tag_norm, preset, float(mk.get("durationSec") or 0.0)))

    # Pre-resolve bokeh assets once if needed
    b1_path = ""
    b2_path = ""
    if any(tn == "#bokeh" or (pr and pr.get("kind") == "bokeh-overlay") for _, _, tn, pr, _ in valid_markers):
        bp = bokeh_preset or {}
        b_assets = [a for a in list(bp.get("assets") or []) if _is_video_transition_asset_py(a)]
        a1 = b_assets[0] if len(b_assets) > 0 else {
            "id": "bokeh-01",
            "driveFileId": "1ZL1XauMD-jI0qcvoxF1J4b_-Ta2Pk7Qv",
            "url": "https://drive.google.com/file/d/1ZL1XauMD-jI0qcvoxF1J4b_-Ta2Pk7Qv/view?usp=sharing",
        }
        a2 = b_assets[1] if len(b_assets) > 1 else {
            "id": "bokeh-02",
            "driveFileId": "1q0rDGYVYAavaI--fp0-aCzWttUh_EI5k",
            "url": "https://drive.google.com/file/d/1q0rDGYVYAavaI--fp0-aCzWttUh_EI5k/view?usp=sharing",
        }
        b1_path = _download_transition_asset_py(a1, cache_dir, app_root)
        b2_path = _download_transition_asset_py(a2, cache_dir, app_root)

    def _build_graph(use_external_assets):
        extra_inputs = []
        input_idx_by_path = {}
        def _ensure_input(file_path):
            if file_path in input_idx_by_path:
                return input_idx_by_path[file_path]
            idx = 1 + len(extra_inputs)
            extra_inputs.append(file_path)
            input_idx_by_path[file_path] = idx
            return idx

        fc_parts = []
        cur_label = "0:v"
        step_num = 0
        def _next_lbl(prefix):
            nonlocal step_num
            step_num += 1
            return f"{prefix}_{step_num}"

        zoom_expr = _build_edl_zoom_expr_py(edl_zooms)
        if zoom_expr:
            out_z = _next_lbl("vz")
            fc_parts.append(
                f"[{cur_label}]scale=w='trunc({w}*({zoom_expr})/2)*2':h='trunc({h}*({zoom_expr})/2)*2':eval=frame:flags=fast_bilinear,"
                f"crop={w}:{h}:(iw-{w})/2:(ih-{h})/2,setsar=1[{out_z}]"
            )
            cur_label = out_z
            if use_external_assets:
                print(f"[EDL ZOOM] Queued {len(edl_zooms)} keyframed zoom move(s) in single pass.")

        applied_count = 0
        for t_cut, tag_raw, tag_norm, preset, mk_dur in valid_markers:
            preset_kind = str((preset or {}).get("kind") or "").lower()
            is_bokeh = tag_norm == "#bokeh" or preset_kind == "bokeh-overlay"
            dur_total = float(mk_dur or (preset or {}).get("durationSec") or (3.67 if is_bokeh else 0.65))
            cut_offset = float((preset or {}).get("cutOffsetSec") or (1.668 if is_bokeh else dur_total * 0.5))
            t_start = max(0.0, t_cut - cut_offset)
            t_end = (t_start + dur_total) if vid_dur <= 0 else min(vid_dur, t_start + dur_total)
            en = f"between(t,{t_start:.3f},{t_end:.3f})"

            if use_external_assets and is_bokeh and b1_path and b2_path:
                i1 = _ensure_input(b1_path)
                i2 = _ensure_input(b2_path)
                params = dict((preset or bokeh_preset or {}).get("params") or {})
                src_fps = float(params.get("fps") or 29.97)
                b_half = float(params.get("brightnessHalfFrames") or 20) / src_fps
                fade2_sec = 15.0 / src_fps
                b_tri = f"max(0,1-abs(t-{t_cut:.3f})/{max(0.05, b_half):.3f})"
                l_adj = _next_lbl("vadj")
                l_b2 = _next_lbl("b2")
                l_b1 = _next_lbl("b1")
                l_vb2 = _next_lbl("vb2")
                l_out = _next_lbl("vtr")
                fc_parts.append(f"[{cur_label}]eq=brightness='{b_tri}*0.40':contrast=1.16:eval=frame:enable='{en}',format=gbrp[{l_adj}]")
                fc_parts.append(f"[{i2}:v]setpts=PTS-STARTPTS+{t_start:.3f}/TB,scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},format=rgba,fade=t=in:st={t_start:.3f}:d={fade2_sec:.3f}:alpha=1,format=gbrp[{l_b2}]")
                fc_parts.append(f"[{l_adj}][{l_b2}]blend=all_mode=screen:enable='{en}'[{l_vb2}]")
                fc_parts.append(f"[{i1}:v]setpts=PTS-STARTPTS+{t_start:.3f}/TB,scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},format=gbrp[{l_b1}]")
                fc_parts.append(f"[{l_vb2}][{l_b1}]blend=all_mode=screen:enable='{en}',format=yuv420p[{l_out}]")
                cur_label = l_out
                applied_count += 1
                print(f"[EDL TRANSITION] {tag_raw} (bokeh-screen) @ {t_cut:.2f}s")
                continue

            # Only fetch overlay videos for non-procedural presets with valid video assets
            asset_path = ""
            if use_external_assets and not is_bokeh and not preset_kind.endswith("-procedural"):
                p_assets = [a for a in list((preset or {}).get("assets") or []) if _is_video_transition_asset_py(a)]
                if p_assets:
                    asset_path = _download_transition_asset_py(p_assets[0], cache_dir, app_root)
                elif preset and preset.get("id"):
                    asset_path = _download_transition_asset_py({"id": preset.get("id")}, cache_dir, app_root)

            if asset_path:
                ia = _ensure_input(asset_path)
                l_base = _next_lbl("vb")
                l_ov = _next_lbl("ov")
                l_out = _next_lbl("vtr")
                fc_parts.append(f"[{cur_label}]format=gbrp[{l_base}]")
                fc_parts.append(f"[{ia}:v]setpts=PTS-STARTPTS+{t_start:.3f}/TB,scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},format=gbrp[{l_ov}]")
                fc_parts.append(f"[{l_base}][{l_ov}]blend=all_mode=screen:enable='{en}',format=yuv420p[{l_out}]")
                cur_label = l_out
                applied_count += 1
                print(f"[EDL TRANSITION] {tag_raw} (asset-screen) @ {t_cut:.2f}s")
                continue

            # Fast, unmistakable YUV-native procedural transitions (no slow yuv420p->gbrp bottleneck!)
            half = max(0.24, min(0.55, dur_total * 0.5))
            p_start = max(0.0, t_cut - half)
            p_end = (t_cut + half) if vid_dur <= 0 else min(vid_dur, t_cut + half)
            pen = f"between(t,{p_start:.3f},{p_end:.3f})"
            core_s = max(0.0, t_cut - 0.08)
            core_e = (t_cut + 0.08) if vid_dur <= 0 else min(vid_dur, t_cut + 0.08)
            pen_core = f"between(t,{core_s:.3f},{core_e:.3f})"
            l_out = _next_lbl("vtr")
            if "glitch" in tag_norm:
                fc_parts.append(
                    f"[{cur_label}]chromashift=cbh=36:crh=-36:cbv=8:crv=-8:edge=wrap:enable='{pen}',"
                    f"scroll=h=0.045:enable='{pen_core}',"
                    f"noise=alls=45:allf=t+u:enable='{pen}',"
                    f"eq=brightness='0.12+0.36*gt(abs(cos((t-{t_cut:.3f})*28)),0.72)':contrast=1.55:saturation=1.60:eval=frame:enable='{pen}'[{l_out}]"
                )
                kind_lbl = "procedural-glitch-yuv"
            elif "strobe" in tag_norm or "flash" in tag_norm:
                # Centered cos phase guarantees the brightest flash hits dead-center on t_cut with flanking beats
                fc_parts.append(
                    f"[{cur_label}]eq=brightness='0.72*gt(cos((t-{t_cut:.3f})*34),0.15)*(1-abs(t-{t_cut:.3f})/{half + 0.08:.3f})':"
                    f"contrast='1+0.60*gt(cos((t-{t_cut:.3f})*34),0.15)':saturation=0.45:eval=frame:enable='{pen}'[{l_out}]"
                )
                kind_lbl = "procedural-strobe-yuv"
            else:
                fc_parts.append(
                    f"[{cur_label}]eq=brightness='0.52*(1-abs(t-{t_cut:.3f})/{half:.3f})':contrast=1.22:eval=frame:enable='{pen}',"
                    f"gblur=sigma=8:steps=1:enable='{pen}'[{l_out}]"
                )
                kind_lbl = "procedural-flash-yuv"
            cur_label = l_out
            applied_count += 1
            print(f"[EDL TRANSITION] {tag_raw} ({kind_lbl}) @ {t_cut:.2f}s [{p_start:.2f}s-{p_end:.2f}s]")

        return fc_parts, cur_label, extra_inputs, applied_count

    def _run_edl_ffmpeg(fc_parts, cur_label, extra_inputs, out_step, pass_label="EDL"):
        fc = fc_parts + [f"[{cur_label}]format=yuv420p[vout_edl]"]
        edl_mem = _detect_memory_plan(cfg.get("ram_usage_pct", RAM_USAGE_PCT), w, h)
        edl_src_ref = str(cfg.get("main_video_path") or mp4_path)
        v_enc_args, v_enc_label = _build_video_encode_args(
            cfg, edl_src_ref, vid_dur, target_role="edl", w=w, h=h
        )
        cmd = ["ffmpeg", "-y", "-i", str(mp4_path)]
        for ep in extra_inputs:
            cmd += ["-stream_loop", "-1", "-i", ep]
        cmd += [
            "-filter_complex", ";".join(fc),
            "-map", "[vout_edl]", "-map", "0:a?",
            "-threads", str(edl_mem["ffmpeg_threads"]),
        ] + v_enc_args + [
            "-c:a", "copy",
            "-movflags", "+faststart",
        ]
        if vid_dur > 0:
            cmd += ["-t", f"{vid_dur:.3f}"]
        cmd.append(out_step)
        print(f"[EDL RUN] {v_enc_label} | threads={edl_mem['ffmpeg_threads']} | dur={vid_dur:.2f}s -> {out_step}")
        _run_ffmpeg_with_progress(cmd, vid_dur or 1.0, label=pass_label)

    fc_parts, cur_label, extra_inputs, applied_count = _build_graph(True)
    if not fc_parts:
        return mp4_path

    out_step = str(work_dir / "_edl_single_pass.mp4")
    if os.path.exists(out_step):
        try:
            os.remove(out_step)
        except Exception:
            pass
    try:
        _run_edl_ffmpeg(fc_parts, cur_label, extra_inputs, out_step, pass_label="EDL")
    except subprocess.CalledProcessError as _edl_err:
        if extra_inputs:
            print(f"[EDL WARNING] FFmpeg overlay pass failed (code {_edl_err.returncode}); retrying procedural-only...")
            fc_parts, cur_label, extra_inputs, applied_count = _build_graph(False)
            _run_edl_ffmpeg(fc_parts, cur_label, extra_inputs, out_step, pass_label="EDL-Retry")
        else:
            print(f"[EDL ERROR] FFmpeg single-pass EDL failed (code {_edl_err.returncode}). Base render preserved.")
            raise

    if not os.path.exists(out_step) or os.path.getsize(out_step) < 1024:
        raise RuntimeError(f"[EDL ERROR] Output missing or empty: {out_step}")
    shutil.move(out_step, str(mp4_path))
    print(f"[EDL DONE] Single-pass applied zooms={len(edl_zooms)} | transitions={applied_count} -> {mp4_path}")
    return mp4_path


apply_transition_markers = apply_bokeh_transition_markers
apply_edl_plan = apply_bokeh_transition_markers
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
  const isVhs2 = meta.videoStyle?.rendererKind === 'vhs2';
  const burnEq = (burnMode === 'merged' || burnMode === 'eq') && Boolean(tpl.showEqualizer);
  const burnSub = (burnMode === 'merged' || burnMode === 'subs') && legacyBurnSub;
  const effectiveBurnMode: 'merged' | 'eq' | 'subs' | 'none' = burnMode;
  const mainPath = meta.savedMainPath || meta.mainFilename || '';
  const bgPath = meta.savedBgPath || meta.bgFilename || '';
  const isVhs = meta.videoStyle?.rendererKind === 'vhs-grunge' || isVhs2;
  const isBlueprint = meta.videoStyle?.rendererKind === 'blueprint';
  const blueprintCfg = isBlueprint ? extractBlueprintOverlayConfig(meta.videoStyle) : null;
  const vhsFx = (isVhs || isBlueprint) ? buildBlueprintFfmpegFilters(meta.videoStyle, tpl.width, tpl.height) : null;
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
    blueprint_cfg: blueprintCfg,
    // Tone down temporal noise strength so VHS grain stays vintage without inflating output size 4x.
    vhs_grade_filters: vhsFx
      ? vhsFx.gradeFilters.map((f) => f.replace(/^noise=alls=(\d+):allf=t\+u$/, (_m, s) => `noise=alls=${Math.min(4, Number(s))}:allf=t`))
      : [],
    vhs_scanline_filter: vhsFx?.scanlineFilter || '',
    film_strip_border_h: vhsFx?.filmBorderHeightPx || 0,
    film_strip_border_bot_h: vhsFx?.filmBorderBottomPx || 0,
    film_strip_border_color: vhsFx?.filmBorderColor || (meta.videoStyle?.rendererKind === 'vhs2' ? '#1c0d0b' : '#1a0d0a'),
    film_strip_sprockets: vhsFx?.sprocketCount || 0,
    vhs2_sprocket_bleed_alpha: 0.78,
    vhs2_scanline_opacity: 0.30,
    vhs2_intro_glitch_sec: 0.55,
    vhs2_cut_glitch_sec: 0.45,
    vhs_glitch_sfx_volume: Number((meta.vhsGlitchSfxVolume ?? tpl.vhsGlitchSfxVolume ?? 0.55).toFixed(2)),
    vhs2_intro_fade_sec: 0.18,
    vhs2_smear_sec: 0.70,
    vhs2_outro_sec: 2.90,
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
    bg_layers: (meta.bgLayers ?? tpl.bgLayers ?? []).map((layer) => ({
      id: layer.id,
      enabled: Boolean(layer.enabled),
      label: layer.label,
      mode: layer.mode,
      motionStyle: layer.motionStyle || tpl.motionBgStyle,
      baseColor: layer.baseColor || tpl.motionBgBaseColor,
      accentColor: layer.accentColor || tpl.motionBgAccentColor,
      speed: Number((layer.speed ?? 1).toFixed(2)),
      intensity: Number((layer.intensity ?? 1).toFixed(2)),
      mediaPath: layer.mediaPath || '',
      mediaName: layer.mediaName || '',
      mediaKind: layer.mediaKind || 'video',
      opacity: Number(Math.max(0, Math.min(1, layer.opacity ?? 0.5)).toFixed(2)),
      blendMode: layer.blendMode || 'screen',
      fit: layer.fit || 'cover',
      blur: Number(Math.max(0, Math.min(30, layer.blur ?? 0)).toFixed(1)),
      dim: Number(Math.max(0, Math.min(0.85, layer.dim ?? 0)).toFixed(2)),
    })),
    card_rect: (() => {
      const rw = (isVhs || isBlueprint) && vhsFx ? tpl.width : layout.card.w;
      const rh = (isVhs || isBlueprint) && vhsFx ? tpl.height : layout.card.h;
      const rx = (isVhs || isBlueprint) && vhsFx ? 0 : layout.card.x;
      const ry = (isVhs || isBlueprint) && vhsFx ? 0 : layout.card.y;
      return [rx, ry, Math.max(2, rw - (rw % 2)), Math.max(2, rh - (rh % 2))];
    })(),
    card_radius: (isVhs || isBlueprint) ? 0 : tpl.cardRadius,
    card_tint: tpl.cardTint,
    card_opacity: (isVhs || isBlueprint) ? 0 : Number(tpl.cardOpacity.toFixed(2)),
    card_blur: (isVhs || isBlueprint) ? 0 : tpl.cardBlur,
    card_border_opacity: (isVhs || isBlueprint) ? 0 : Number(tpl.cardBorderOpacity.toFixed(2)),
    // Option A: even-normalize video_rect once at source/manifest export for libx264 yuv420p safety
    video_rect: (() => {
      const rx = (isVhs || isBlueprint) && vhsFx ? vhsFx.filmWinX : layout.video.x;
      const ry = (isVhs || isBlueprint) && vhsFx ? vhsFx.filmWinY : layout.video.y;
      const rw = (isVhs || isBlueprint) && vhsFx ? vhsFx.filmWinW : layout.video.w;
      const rh = (isVhs || isBlueprint) && vhsFx ? vhsFx.filmWinH : layout.video.h;
      return [rx, ry, Math.max(2, rw - (rw % 2)), Math.max(2, rh - (rh % 2))];
    })(),
    video_radius: (isVhs || isBlueprint) && vhsFx ? vhsFx.filmWinRadiusPx : tpl.videoRadius,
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
    show_player_controls: (isVhs || isBlueprint) ? false : tpl.showPlayerControls,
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
    // Standalone channel.ass settings (never baked into eq.ass or overlay PNG)
    show_handle: Boolean(tpl.showHandle),
    handle_text: tpl.handleText,
    handle_top_line: tpl.handleTopLine ?? '@far',
    handle_x: Math.round(tpl.handleX ?? tpl.width / 2),
    handle_y: Math.round(tpl.handleY),
    handle_font: (tpl.handleFont || 'Georgia').split(',')[0].trim() || 'Georgia',
    handle_size: Math.round(tpl.handleSize || 32),
    handle_bold: true,
    handle_spacing: Number((tpl.handleSpacing || 0).toFixed(1)),
    handle_color: tpl.handleColor || '#FFFFFF',
    handle_opacity: Number((tpl.handleOpacity ?? 1).toFixed(2)),
    handle_in_overlay: false,
    channel_preset_lines: meta.channelPresetLines || [],
    channel_preset_style_lines: meta.channelPresetStyleLines || [],
    channel_preset_playres_x: meta.channelPresetPlayResX || tpl.width,
    channel_preset_playres_y: meta.channelPresetPlayResY || tpl.height,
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
    use_existing_srt: Boolean(meta.useExistingSrt ?? tpl.useExistingSrt),
    spell_check_srt_with_gemini: Boolean(meta.spellCheckSrtWithGemini ?? tpl.spellCheckSrtWithGemini),
    gemini_language: 'auto',
    gemini_model: 'gemini-2.5-flash',
    ai_bg_provider: meta.aiBgProvider || tpl.aiBgProvider || 'coverr',
    ai_bg_use_image: Boolean(tpl.aiBgUseImage),
    ai_bg_apply_effects: Boolean(tpl.aiBgApplyEffects),
    ai_bg_force_refresh: Boolean(tpl.aiBgForceRefresh),
    auto_face_engine: meta.autoFaceEngine || tpl.autoFaceEngine || 'python',
    force_redetect_face: Boolean(tpl.forceRedetectFace),
    auto_face_scene_threshold: Number((tpl.autoFaceSceneThreshold ?? 0.30).toFixed(2)),
    auto_face_target_height: Number((tpl.autoFaceTargetHeight ?? 0.32).toFixed(2)),
    speaker_ref_time_sec:
      typeof (meta.speakerRefFrameTimeSec ?? tpl.speakerRefFrameTimeSec) === 'number'
        ? Number((meta.speakerRefFrameTimeSec ?? tpl.speakerRefFrameTimeSec)!.toFixed(2))
        : -1.0,
    srt_path: '',
    subtitle_json_path: '',
    force_retranscribe_json: false,
    silence_threshold: -40,
    min_silence_len: 30,
    use_gemini_for_srt_split: true,
    max_words_per_line: 4,
    max_chars_per_line: 20,
    silence_break_sec: 0.15,
    ram_usage_pct: 0.65,
    subtitle_style_preset: 'active_app_style',
    subtitle_style_ass_path: '',
    rtl_correction_all_lines: Boolean(meta.rtlCorrectionAllLines),
    force_rebuild_subtitles: false,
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
    ass_burn_mode: effectiveBurnMode,
    audio_or_video_path: mainPath || meta.audioFilename || '',
    custom_bg_path: bgPath,
    main_video_path: mainPath,
    bg_music_path: meta.bgMusicDriveColabPath || meta.bgMusicSavedPath || meta.bgMusicFilename || '',
    bg_music_drive_path: meta.bgMusicDriveColabPath || '',
    bg_music_drive_id: meta.bgMusicDriveFileId || '',
    bg_music_direct_url: meta.bgMusicDirectUrl || '',
    bg_music_direct_ext: meta.bgMusicDirectExt || '.mp3',
    bg_music_key_env: meta.bgMusicKeyEnv || '',
    bg_music_volume: Number(tpl.bgMusicVolume.toFixed(2)),
    main_audio_volume: Number(tpl.mainAudioVolume.toFixed(2)),
    bg_music_fade_in: Number(tpl.bgMusicFadeInSec.toFixed(2)),
    bg_music_fade_out: Number(tpl.bgMusicFadeOutSec.toFixed(2)),
    bg_music_loop: tpl.bgMusicLoop,
    bg_music_smart_mode: meta.bgMusicSmartMode ?? tpl.bgMusicSmartMode ?? 'python',
    bg_music_duck_level: Number((meta.bgMusicDuckLevel ?? tpl.bgMusicDuckLevel ?? 0.30).toFixed(2)),
    bg_music_automation: meta.bgMusicAutomation ?? [],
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
    transition_markers: meta.transitionMarkers ?? [],
    edl_plan: meta.edlPlan ?? null,
    transitions_bank: meta.transitionsBank ?? [],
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
  if (meta.videoStyle?.rendererKind === 'tafsir-cinema') {
    return generateEnginePyScript({
      model: 'gemini-helium',
      planOnly: false,
      includeBrandBumper: Boolean(meta.enginePyIncludeBumper),
      title: tpl.outroTitle || undefined,
      subtitle: tpl.handleText || undefined,
      dateLabel: tpl.outroDate || undefined,
      bgMusicVolume: tpl.bgMusicVolume,
    });
  }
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
    out_file = apply_bokeh_transition_markers(out_file, CONFIG)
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
  if (meta.videoStyle?.rendererKind === 'tafsir-cinema') {
    return generateEnginePyColabCell({
      model: 'gemini-helium',
      planOnly: !meta.enginePyPlan,
      includeBrandBumper: Boolean(meta.enginePyIncludeBumper),
      embeddedPlan: meta.enginePyPlan ?? null,
      videoPath: meta.mainDriveColabPath || undefined,
      bgMusicPath: meta.bgMusicDriveColabPath || undefined,
      title: tpl.outroTitle || undefined,
      subtitle: tpl.handleText || undefined,
      dateLabel: tpl.outroDate || undefined,
      bgMusicVolume: tpl.bgMusicVolume,
    });
  }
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
bg_music_smart_mode = ${JSON.stringify(tpl.bgMusicSmartMode ?? 'python')} #@param ["static", "python", "warm_mix", "gemini", "both"]
bg_music_duck_level = ${(tpl.bgMusicDuckLevel ?? 0.30).toFixed(2)} #@param {type:"slider", min:0.05, max:0.95, step:0.05}
`
    : `
# Audio settings (hidden from #@param — enable in the app to expose; values remain active in CONFIG)
bg_music_volume = ${tpl.bgMusicVolume.toFixed(2)}
main_audio_volume = ${tpl.mainAudioVolume.toFixed(2)}
bg_music_fade_in = ${tpl.bgMusicFadeInSec.toFixed(2)}
bg_music_fade_out = ${tpl.bgMusicFadeOutSec.toFixed(2)}
bg_music_loop = ${tpl.bgMusicLoop ? 'True' : 'False'}
bg_music_smart_mode = ${JSON.stringify(tpl.bgMusicSmartMode ?? 'python')}
bg_music_duck_level = ${(tpl.bgMusicDuckLevel ?? 0.30).toFixed(2)}
`;

  return `#@title ASS EQ Studio — Shorts Template Render Engine (Colab) { display-mode: "form" }
# Single self-contained Colab cell. Mirrors the Windows render_shorts.py engine 1:1.
# - Repo is cloned & anchored at /content/drive/MyDrive/ai/EQ_ASS (APP_ROOT).
# - Default output directory is /content/drive/MyDrive/ai/EQ_ASS_Output.
# - Temp project folder is auto-named after the folder containing main_video_path.
# - Leaving general_data_json_path empty auto-picks any .json inside that folder (random if >1).
# - Output MP4 auto-named: <main_video_stem>_crf<main_crf>.mp4
# - Optional MasafAutomation RTL correction all lines runs on generated subtitle cues BEFORE karaoke FX.
# - Uploaded .ass subtitle styles save permanently into styles/ + saved_styles.json.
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

#@markdown ### 2. Background Mode, AI Provider (Coverr replaces Pexels) & Style Encoding
bg_mode = ${JSON.stringify(tpl.bgMode)} #@param ["default", "motion", "custom", "ai_auto"]
ai_bg_provider = ${JSON.stringify(meta.aiBgProvider || tpl.aiBgProvider || 'coverr')} #@param ["auto", "coverr", "pixabay", "unsplash", "wikimedia"]
ai_bg_use_image = ${tpl.aiBgUseImage ? 'True' : 'False'} #@param {type:"boolean"}
ai_bg_apply_effects = ${tpl.aiBgApplyEffects ? 'True' : 'False'} #@param {type:"boolean"}
ai_bg_force_refresh = ${tpl.aiBgForceRefresh ? 'True' : 'False'} #@param {type:"boolean"}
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
auto_face_engine = ${JSON.stringify(meta.autoFaceEngine || tpl.autoFaceEngine || 'python')} #@param ["python", "gemini", "json_only"]
force_redetect_face = ${tpl.forceRedetectFace ? 'True' : 'False'} #@param {type:"boolean"}
auto_face_scene_threshold = ${(tpl.autoFaceSceneThreshold ?? 0.30).toFixed(2)} #@param {type:"number"}
auto_face_target_height = ${(tpl.autoFaceTargetHeight ?? 0.32).toFixed(2)} #@param {type:"slider", min:0.15, max:0.65, step:0.01}
speaker_ref_time_sec = ${typeof (meta.speakerRefFrameTimeSec ?? tpl.speakerRefFrameTimeSec) === 'number' ? (meta.speakerRefFrameTimeSec ?? tpl.speakerRefFrameTimeSec)!.toFixed(2) : '-1.0'} #@param {type:"number"}
${framingSection}${audioSection}
#@markdown ### Glass Card, Controls & Appearance
card_opacity = ${tpl.cardOpacity.toFixed(2)} #@param {type:"slider", min:0.05, max:0.95, step:0.02}
card_blur = ${tpl.cardBlur} #@param {type:"slider", min:0, max:45, step:1}
card_tint = ${JSON.stringify(tpl.cardTint)} #@param {type:"string"}
device_label = ${JSON.stringify(tpl.deviceLabel)} #@param {type:"string"}

#@markdown ### Subs & EQ Pipeline (EQ .ass + Channel Handle + Gemini SRT + Karaoke Style + Merge)
generate_eq_ass = ${tpl.showEqualizer ? 'True' : 'False'} #@param {type:"boolean"}
eq_x_offset = ${Math.round(tpl.eqXOffset ?? 0)} #@param {type:"slider", min:-${Math.round(tpl.width * 0.45)}, max:${Math.round(tpl.width * 0.45)}, step:4}
eq_y = ${Math.round(tpl.eqY)} #@param {type:"slider", min:${Math.round(tpl.height * 0.08)}, max:${Math.round(tpl.height * 0.96)}, step:4}
eq_scale = ${tpl.eqScale.toFixed(2)} #@param {type:"slider", min:0.35, max:1.4, step:0.02}
show_handle = ${tpl.showHandle ? 'True' : 'False'} #@param {type:"boolean"}
handle_text = ${JSON.stringify(tpl.handleText)} #@param {type:"string"}
use_existing_srt = ${(meta.useExistingSrt ?? tpl.useExistingSrt) ? 'True' : 'False'} #@param {type:"boolean"}
generate_srt_with_gemini = False #@param {type:"boolean"}
gemini_language = "auto" #@param ["auto", "English", "Persian", "Arabic", "Turkish", "Urdu", "Spanish", "French", "German"]
gemini_model = "gemini-2.5-flash" #@param ["gemini-2.5-flash", "gemini-helium", "gemini-2.5-flash-lite", "gemini-3.5-flash-lite"]
force_retranscribe_json = False #@param {type:"boolean"}
silence_threshold = -40 #@param {type:"number"}
min_silence_len = 30 #@param {type:"integer"}
use_gemini_for_srt_split = True #@param {type:"boolean"}
spell_check_srt_with_gemini = ${(meta.spellCheckSrtWithGemini ?? tpl.spellCheckSrtWithGemini) ? 'True' : 'False'} #@param {type:"boolean"}
max_words_per_line = 4 #@param {type:"integer"}
max_chars_per_line = 20 #@param {type:"integer"}
silence_break_sec = 0.15 #@param {type:"number"}
srt_path = "" #@param {type:"string"}
subtitle_json_path = "" #@param {type:"string"}
subtitle_style_preset = "active_app_style" #@param ["active_app_style", "Shorts Bold White", "Editorial Gold", "saved_repo_style", "custom_ass_file"]
subtitle_style_ass_path = "" #@param {type:"string"}
upload_subtitle_style_ass = False #@param {type:"boolean"}
upload_custom_fonts = False #@param {type:"boolean"}
force_rebuild_subtitles = False #@param {type:"boolean"}
push_uploaded_assets_to_github = False #@param {type:"boolean"}
rtl_correction_all_lines = ${meta.rtlCorrectionAllLines ? 'True' : 'False'} #@param {type:"boolean"}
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
import ctypes, hashlib, json, math, os, random, re, shutil, subprocess, sys, tempfile, wave
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

if mount_google_drive:
    if os.path.ismount("/content/drive") or os.path.isdir("/content/drive/MyDrive"):
        print("[DRIVE] Google Drive already mounted at /content/drive -> skipping mount.")
    else:
        try:
            from google.colab import drive as _gdrive
            _gdrive.mount("/content/drive")
        except Exception as _drive_err:
            print("Drive mount skipped:", _drive_err)

if not shutil.which("ffmpeg"):
    print("Installing FFmpeg...")
    subprocess.run(["apt-get", "-y", "-qq", "install", "ffmpeg"], capture_output=True)

# Adjust how much of CURRENTLY AVAILABLE RAM the render engine may use (0.10 to 0.85).
RAM_USAGE_PCT = 0.65

PROTECTED_CACHE_DIRS = ("style_cache", "fonts", "styles", "video_styles", "ai_library")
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
    """Clones or checks remote for NEW files in style_cache/, fonts/, styles/, video_styles/ WITHOUT replacing existing files."""
    repo_dir = Path(repo_dir).expanduser()
    repo_dir.parent.mkdir(parents=True, exist_ok=True)
    if not (repo_dir / ".git").exists():
        has_existing = repo_dir.exists() and any(repo_dir.iterdir())
        if has_existing:
            tmp_clone = repo_dir.parent / f"._tmp_clone_{repo_dir.name}"
            if tmp_clone.exists():
                shutil.rmtree(str(tmp_clone), ignore_errors=True)
            print(f"Cloning {repo_url} into staging folder to preserve existing cache/fonts/styles ...")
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
            print(f"[CACHE SAFE] Existing folders preserved. Added {added_cache} new file(s) across {', '.join(PROTECTED_CACHE_DIRS)}.")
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
                print(f"[CACHE SAFE] Added {added_cache} new file(s) to {', '.join(PROTECTED_CACHE_DIRS)} (existing files untouched).")
            else:
                print(f"[CACHE SAFE] No new files in {', '.join(PROTECTED_CACHE_DIRS)} — left untouched.")
        else:
            print("[CACHE SAFE] Remote check skipped (offline or rate-limited) — local folders left untouched.")


def _push_assets_to_github(repo_dir, repo_url):
    """Commits & pushes fonts/, styles/, and video_styles/ to GitHub using Colab Secret GITHUB_TOKEN."""
    repo_p = Path(repo_dir)
    if not (repo_p / ".git").exists():
        print("[GITHUB SYNC] Repo .git folder not found — skipping push.")
        return
    token = (os.environ.get("GITHUB_TOKEN") or "").strip()
    if not token:
        try:
            from google.colab import userdata
            token = (userdata.get("GITHUB_TOKEN") or "").strip()
        except Exception:
            token = ""
    if not token:
        print("[GITHUB SYNC] Set Colab Secret 'GITHUB_TOKEN' (repo write scope) to push fonts/ & styles/ to GitHub.")
        return

    sync_dirs = [d for d in ("fonts", "styles", "video_styles") if (repo_p / d).exists()]
    if not sync_dirs:
        return
    subprocess.run(["git", "-C", str(repo_p), "add", "--", *sync_dirs], check=True)
    status = subprocess.run(
        ["git", "-C", str(repo_p), "diff", "--cached", "--name-only"],
        capture_output=True, text=True,
    )
    changed = [ln.strip() for ln in status.stdout.splitlines() if ln.strip()]
    if not changed:
        print("[GITHUB SYNC] No new/changed fonts or styles to push.")
        return
    subprocess.run(["git", "-C", str(repo_p), "config", "user.name", "ASS EQ Studio Colab"], check=False)
    subprocess.run(["git", "-C", str(repo_p), "config", "user.email", "colab-sync@users.noreply.github.com"], check=False)
    subprocess.run(
        ["git", "-C", str(repo_p), "commit", "-m", f"Sync {len(changed)} font/style asset(s) from Colab"],
        check=True,
    )
    clean_url = repo_url.strip().rstrip("/")
    if not clean_url.endswith(".git"):
        clean_url += ".git"
    auth_url = clean_url.replace("https://", f"https://x-access-token:{token}@", 1)
    res = subprocess.run(["git", "-C", str(repo_p), "push", auth_url, "HEAD"], capture_output=True, text=True)
    if res.returncode == 0:
        print(f"[GITHUB SYNC] Pushed {len(changed)} file(s): {', '.join(changed[:8])}")
    else:
        print(f"[GITHUB SYNC] Push failed: {(res.stderr or res.stdout).replace(token, '***')[-500:]}")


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

for _d in ("fonts", "styles", "video_styles"):
    (Path(active_app_root or ".") / _d).mkdir(parents=True, exist_ok=True)
Path(output_dir).mkdir(parents=True, exist_ok=True)

# Optional Colab interactive uploads for fonts & subtitle style .ass files
_uploaded_style_filename = ""
if upload_custom_fonts:
    try:
        from google.colab import files as _colab_files
        print("[FONT UPLOAD] Select one or more .ttf / .otf / .ttc / .woff / .woff2 font files...")
        _up_fonts = _colab_files.upload()
        _fonts_dst = Path(active_app_root or ".") / "fonts"
        _fonts_dst.mkdir(parents=True, exist_ok=True)
        for _fn, _data in _up_fonts.items():
            if Path(_fn).suffix.lower() in {".ttf", ".otf", ".ttc", ".woff", ".woff2"}:
                _tgt = _fonts_dst / Path(_fn).name
                _tgt.write_bytes(_data)
                print(f"[FONT UPLOAD] Saved -> {_tgt}")
            else:
                print(f"[FONT UPLOAD] Skipped unsupported file: {_fn}")
    except Exception as _fe:
        print(f"[FONT UPLOAD] Skipped ({_fe}).")

if upload_subtitle_style_ass:
    try:
        from google.colab import files as _colab_files
        print("[SUBTITLE STYLE UPLOAD] Select your .ass style / karaoke template file...")
        _up_styles = _colab_files.upload()
        _styles_dst = Path(active_app_root or ".") / "styles"
        _styles_dst.mkdir(parents=True, exist_ok=True)
        for _fn, _data in _up_styles.items():
            if Path(_fn).suffix.lower() == ".ass":
                _safe_fn = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(_fn).name)
                _tgt = _styles_dst / _safe_fn
                _tgt.write_bytes(_data)
                subtitle_style_ass_path = str(_tgt.resolve())
                subtitle_style_preset = "custom_ass_file"
                _uploaded_style_filename = Path(_fn).name
                force_rebuild_subtitles = True
                print(f"[SUBTITLE STYLE UPLOAD] Saved -> {_tgt} (active for this run)")
            else:
                print(f"[SUBTITLE STYLE UPLOAD] Skipped non-.ass file: {_fn}")
    except Exception as _se:
        print(f"[SUBTITLE STYLE UPLOAD] Skipped ({_se}).")


# Clone Drive fonts into local Colab SSD (~/.fonts + /content/_eq_ass_fonts) and refresh fontconfig
# so libass never depends on the slow/flaky Google Drive FUSE mount.
LOCAL_FONTS_DIR = Path("/content/_eq_ass_fonts")
def _setup_colab_local_fonts(drive_fonts_dir):
    home_fonts = Path.home() / ".fonts"
    home_fonts.mkdir(parents=True, exist_ok=True)
    LOCAL_FONTS_DIR.mkdir(parents=True, exist_ok=True)
    candidates = [
        Path(drive_fonts_dir),
        Path("/content/drive/MyDrive/ai/EQ_ASS/fonts"),
        Path("/content/drive/MyDrive/EQ_ASS/fonts"),
    ]
    seen_names = set()
    copied_names = []
    for src in candidates:
        if not src.exists():
            continue
        for fp in sorted(src.rglob("*")):
            if fp.is_file() and fp.suffix.lower() in {".ttf", ".otf", ".ttc", ".woff", ".woff2"}:
                key = fp.name.lower()
                if key in seen_names:
                    continue
                try:
                    shutil.copy2(str(fp), str(home_fonts / fp.name))
                    shutil.copy2(str(fp), str(LOCAL_FONTS_DIR / fp.name))
                    seen_names.add(key)
                    copied_names.append(fp.name)
                except Exception:
                    pass
    if copied_names and shutil.which("fc-cache"):
        subprocess.run(["fc-cache", "-f"], capture_output=True)
    print(f"[FONTS] Cloned {len(copied_names)} font(s): {', '.join(copied_names) or 'none'} -> {home_fonts} & {LOCAL_FONTS_DIR}")
    return str(LOCAL_FONTS_DIR)

LOCAL_FONT_CACHE = _setup_colab_local_fonts(Path(active_app_root or ".") / "fonts")

# ── UNIFIED RENDER ENGINE (identical to the Windows render_shorts.py) ────────
${SHARED_PYTHON_ENGINE_BODY}

# Auto-derive temp project folder from the folder containing main_video_path (NOT random proj_ id)
project_id_clean = _derive_project_id_from_main_video(main_video_path, fallback=project_temp_id or "default")
work_dir = f"/content/temp_projects/{project_id_clean}"
drive_project_backup = Path(active_app_root or ".") / "temp_projects" / project_id_clean
Path(work_dir).mkdir(parents=True, exist_ok=True)
print(f"[PROJECT] Working in fast local Colab workspace -> {work_dir}")

output_mp4_name = _derive_output_mp4_name(main_video_path, main_crf, fallback_stem=project_id_clean)
print(f"[OUTPUT NAME] {output_mp4_name}")

CONFIG = ${toPythonLiteral({ ...cfg, app_root: '', fonts_dir: 'fonts' })}
CONFIG.update({
    "app_root": active_app_root,
    "fonts_dir": LOCAL_FONT_CACHE,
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
    "bg_music_smart_mode": str(bg_music_smart_mode),
    "bg_music_duck_level": float(bg_music_duck_level),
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
    "use_existing_srt": bool(use_existing_srt),
    "spell_check_srt_with_gemini": bool(spell_check_srt_with_gemini),
    "gemini_language": gemini_language,
    "gemini_model": gemini_model,
    "ai_bg_provider": ai_bg_provider,
    "ai_bg_use_image": bool(ai_bg_use_image),
    "ai_bg_apply_effects": bool(ai_bg_apply_effects),
    "ai_bg_force_refresh": bool(ai_bg_force_refresh),
    "auto_face_engine": auto_face_engine,
    "force_redetect_face": bool(force_redetect_face),
    "auto_face_scene_threshold": float(auto_face_scene_threshold),
    "auto_face_target_height": float(auto_face_target_height),
    "speaker_ref_time_sec": float(speaker_ref_time_sec),
    "force_retranscribe_json": bool(force_retranscribe_json),
    "silence_threshold": float(silence_threshold),
    "min_silence_len": int(min_silence_len),
    "use_gemini_for_srt_split": bool(use_gemini_for_srt_split),
    "max_words_per_line": int(max_words_per_line),
    "max_chars_per_line": int(max_chars_per_line),
    "silence_break_sec": float(silence_break_sec),
    "ram_usage_pct": float(RAM_USAGE_PCT),
    "srt_path": srt_path,
    "subtitle_json_path": subtitle_json_path,
    "subtitle_style_preset": subtitle_style_preset,
    "subtitle_style_ass_path": subtitle_style_ass_path,
    "rtl_correction_all_lines": bool(rtl_correction_all_lines),
    "force_rebuild_subtitles": bool(force_rebuild_subtitles),
    "_save_uploaded_style_to_repo": bool(upload_subtitle_style_ass),
    "_uploaded_style_filename": _uploaded_style_filename,
})

# Run exact Subs & EQ pipeline (EQ .ass + Channel handle + SRT + exact Studio karaoke engine + optional RTL fix + merge)
CONFIG = run_subs_and_eq_pipeline(CONFIG)

# Optional push of uploaded fonts/styles/video_styles back to GitHub
if push_uploaded_assets_to_github and active_app_root:
    _push_assets_to_github(active_app_root, github_repo_url)

if preview_without_render:
    from IPython.display import Image as IPyImage, display
    _prev_png = render_preview_frame(CONFIG, float(preview_time_sec), str(Path(work_dir) / "colab_frame_preview.png"))
    display(IPyImage(filename=_prev_png, width=360))
    print(f"[PREVIEW ONLY] Stopped before full render (t={float(preview_time_sec):.2f}s). Uncheck preview_without_render to render MP4.")
else:
    final_mp4 = run_shorts_render(CONFIG)
    final_mp4 = apply_bokeh_transition_markers(final_mp4, CONFIG)
    print(f"[OUTPUT] Final video -> {Path(final_mp4).resolve()} (output_dir='{output_dir}')")
    # Remove scratch intermediates & copy completed local /content project folder back to Drive
    try:
        shutil.rmtree(str(Path(work_dir) / "_tmp"), ignore_errors=True)
        drive_project_backup.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(work_dir, str(drive_project_backup), dirs_exist_ok=True)
        print(f"[DRIVE SYNC] Copied project folder -> {drive_project_backup}")
    except Exception as _sync_err:
        print(f"[DRIVE SYNC] Backup warning: {_sync_err}")
    if auto_download_mp4:
        try:
            from google.colab import files
            files.download(final_mp4)
        except Exception as _e:
            print("Auto-download skipped:", _e)
`;
}

function utf8ToBase64(text: string): string {
  const utf8Bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < utf8Bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...utf8Bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function extractDataUrlBase64(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1).replace(/\s+/g, '') : dataUrl.replace(/\s+/g, '');
}

function deriveSafeStem(rawName: string | undefined, fallback = 'project'): string {
  const base = (rawName || '').split(/[\\/]/).pop() || '';
  const withoutExt = base.replace(/\.[^.]+$/, '');
  const clean = withoutExt.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return clean || fallback;
}

function toPureAsciiString(src: string): string {
  return src.replace(/[^\x00-\x7F]/g, (ch) => {
    if (ch === '\u2014' || ch === '\u2013') return '-';
    if (ch === '\u2192') return '->';
    if (ch === '\u2026') return '...';
    if (ch === '\u00b7') return '|';
    const cp = ch.codePointAt(0) ?? 0x3f;
    return cp <= 0xffff
      ? `\\u${cp.toString(16).padStart(4, '0')}`
      : `\\U${cp.toString(16).padStart(8, '0')}`;
  });
}

function toAsciiPythonLiteral(obj: Record<string, unknown>): string {
  return toPureAsciiString(
    JSON.stringify(obj, null, 2)
      .replace(/\btrue\b/g, 'True')
      .replace(/\bfalse\b/g, 'False')
      .replace(/\bnull\b/g, 'None'),
  );
}

/**
 * Generates a zero-edit, self-contained ONE-GO Google Colab cell.
 * Contains ZERO form fields, ZERO prompts, and ZERO hardcoded API keys.
 * Embeds the compiled Studio UI bundle (manifest, .ass files, overlay PNG, baked face JSON)
 * as pure-ASCII base64 blobs and extracts them automatically into
 * /content/drive/MyDrive/ai/EQ_ASS/temp_projects/<project_id>/ on execution.
 */
export function generateColabOneGoEngine(
  eq: EqualizerConfig,
  tpl: ShortsTemplateConfig,
  meta: ShortsExportMeta = {},
): string {
  if (meta.videoStyle?.rendererKind === 'tafsir-cinema') {
    return generateEnginePyColabCell({
      model: 'gemini-helium',
      planOnly: false,
      includeBrandBumper: Boolean(meta.enginePyIncludeBumper),
      embeddedPlan: meta.enginePyPlan ?? null,
      videoPath: meta.mainDriveColabPath || undefined,
      bgMusicPath: meta.bgMusicDriveColabPath || undefined,
      title: tpl.outroTitle || undefined,
      subtitle: tpl.handleText || undefined,
      dateLabel: tpl.outroDate || undefined,
      bgMusicVolume: tpl.bgMusicVolume,
    });
  }
  const cfg = buildPythonConfigDict(eq, tpl, meta);
  // Always derive temp project folder from the main video folder name (avoid random proj_ IDs)
  const rawMetaProj = (meta.projectId || '').trim();
  const derivedFromVideo = deriveProjectIdFromMainVideo(
    meta.mainDriveColabPath || meta.savedMainPath,
    meta.mainFilename,
  );
  const projectId =
    meta.mainDriveColabPath || meta.mainFilename
      ? derivedFromVideo
      : rawMetaProj && !rawMetaProj.startsWith('proj_')
        ? rawMetaProj
        : deriveSafeStem(meta.mainFilename || meta.mainDriveColabPath, 'one_go_project');
  const workDir = `/content/temp_projects/${projectId}`;
  const overlayName = meta.overlayFilename || 'shorts_card_overlay_transparent.png';
  const eqAssName = meta.assFilename || 'shorts_1080x1920_equalizer.ass';
  const subAssName = meta.subtitleAssFilename || 'subtitle.ass';
  const chAssName = meta.channelAssFilename || 'channel.ass';
  const mergedAssName = meta.mergedAssFilename || 'merged_eq_and_subs.ass';
  const mainStem = deriveSafeStem(meta.mainDriveColabPath || meta.mainFilename, projectId);
  const faceJsonName = meta.faceJsonFilename
    ? meta.faceJsonFilename.split(/[\\/]/).pop() || `${mainStem}.json`
    : `${mainStem}.json`;

  const colabAppRoot = '/content/drive/MyDrive/ai/EQ_ASS';
  const rawOut = (meta.outputDir || tpl.outputDir || '').trim();
  const colabOutputDir =
    rawOut && rawOut !== 'output' && rawOut !== './output'
      ? rawOut
      : '/content/drive/MyDrive/ai/EQ_ASS_Output';

  const rawBurnMode = meta.assBurnMode || 'merged';
  const burnEq = (rawBurnMode === 'merged' || rawBurnMode === 'eq') && tpl.showEqualizer;
  const burnSub =
    (rawBurnMode === 'merged' || rawBurnMode === 'subs') &&
    Boolean(meta.includeSubtitlesInRender || meta.embeddedSubtitleAssText);
  const burnMode: 'merged' | 'eq' | 'subs' | 'none' = rawBurnMode;
  const bgMusicDirectUrl = (meta.bgMusicDirectUrl || '').trim();
  const bgMusicKeyEnv = (meta.bgMusicKeyEnv || '').trim();
  const bgMusicDirectExt = (() => {
    const provided = (meta.bgMusicDirectExt || '').trim();
    if (/^\.[a-z0-9]{2,5}$/i.test(provided)) return provided.toLowerCase();
    try {
      const m = new URL(bgMusicDirectUrl).pathname.match(/\.(mp3|wav|m4a|ogg|flac|aac|opus)$/i);
      if (m) return `.${m[1].toLowerCase()}`;
    } catch {
      // ignore invalid url
    }
    return '.mp3';
  })();

  const aiBgUrl = (meta.aiBgDirectUrl || '').trim();
  const aiBgKind = meta.aiBgSelectedKind === 'image' ? 'image' : 'video';
  const aiBgExt = (() => {
    try {
      const p = new URL(aiBgUrl).pathname;
      const m = p.match(/\.(mp4|mov|webm|mkv|jpg|jpeg|png|webp)$/i);
      if (m) return `.${m[1].toLowerCase()}`;
    } catch {
      // ignore invalid url
    }
    return aiBgKind === 'image' ? '.jpg' : '.mp4';
  })();

  const manifestObj: Record<string, unknown> = {
    format: 'ass-eq-studio-one-go/v1',
    project_id: projectId,
    generated_from: 'ASS EQ Studio UI',
    resolution: { width: tpl.width, height: tpl.height, fps: tpl.fps },
    duration_sec: Number(((tpl.mainDurationSec > 0 ? tpl.mainDurationSec : meta.durationSec) ?? 15).toFixed(2)),
    main_video: {
      filename: meta.mainFilename || '',
      drive_colab_path: meta.mainDriveColabPath || '',
      drive_file_id: meta.mainDriveFileId || '',
    },
    background:
      tpl.bgMode === 'none'
        ? {
            bg_mode: 'none',
            disable_background: true,
          }
        : {
            bg_mode: tpl.bgMode,
            filename: meta.bgFilename || '',
            drive_colab_path: meta.bgDriveColabPath || '',
            drive_file_id: meta.bgDriveFileId || '',
            ai_direct_url: aiBgUrl,
            ai_provider: meta.aiBgSelectedProvider || meta.aiBgProvider || tpl.aiBgProvider || 'coverr',
            ai_kind: aiBgKind,
            ai_title: meta.aiBgSelectedTitle || '',
            bg_blur: tpl.bgBlur,
            bg_dim: tpl.bgDim,
            motion_style: tpl.motionBgStyle,
          },
    framing: {
      mode: tpl.videoFrameMode,
      fit: tpl.videoFit,
      zoom: tpl.videoZoom,
      offset_x: tpl.videoOffsetX,
      offset_y: tpl.videoOffsetY,
      headroom_bias: tpl.faceHeadroomBias,
      auto_face_target_height: tpl.autoFaceTargetHeight,
      auto_face_scene_threshold: tpl.autoFaceSceneThreshold,
      speaker_ref_time_sec: meta.speakerRefFrameTimeSec ?? tpl.speakerRefFrameTimeSec ?? null,
      sample_anchor: meta.sampleFraming ?? {
        offsetX: tpl.videoOffsetX,
        offsetY: tpl.videoOffsetY,
        zoom: tpl.videoZoom,
        headroomBias: tpl.faceHeadroomBias,
      },
    },
    encoding: {
      style_preset: tpl.stylePreset,
      style_crf: Math.round(tpl.styleCrf),
      style_duration_t: Number(tpl.styleDurationSec.toFixed(2)),
      main_preset: tpl.mainPreset,
      main_crf: Math.round(tpl.mainCrf),
      main_duration_t: Number(tpl.mainDurationSec.toFixed(2)),
    },
    audio: {
      main_audio_volume: tpl.mainAudioVolume,
      bg_music_volume: tpl.bgMusicVolume,
      bg_music_fade_in: tpl.bgMusicFadeInSec,
      bg_music_fade_out: tpl.bgMusicFadeOutSec,
      bg_music_loop: tpl.bgMusicLoop,
      bg_music_smart_mode: meta.bgMusicSmartMode ?? tpl.bgMusicSmartMode ?? 'python',
      bg_music_duck_level: meta.bgMusicDuckLevel ?? tpl.bgMusicDuckLevel ?? 0.30,
      bg_music_automation_count: (meta.bgMusicAutomation ?? []).length,
      bg_music_filename: meta.bgMusicFilename || '',
      bg_music_drive_colab_path: meta.bgMusicDriveColabPath || '',
      bg_music_drive_file_id: meta.bgMusicDriveFileId || '',
      bg_music_direct_url: bgMusicDirectUrl,
      bg_music_direct_ext: bgMusicDirectExt,
      bg_music_key_env: bgMusicKeyEnv,
    },
    equalizer: {
      enabled: tpl.showEqualizer,
      style: eq.style,
      scale: tpl.eqScale,
      x_offset: Math.round(tpl.eqXOffset ?? 0),
      y: Math.round(tpl.eqY),
    },
    handle: {
      enabled: tpl.showHandle,
      text: tpl.handleText,
    },
    subtitles: {
      burn_mode: burnMode,
      rtl_correction_all_lines: Boolean(meta.rtlCorrectionAllLines),
      style_name: meta.activeSubtitleStyle?.styleName || '',
    },
  };

  // Pure-ASCII base64 payload dictionary: filename -> base64 bytes
  const embeddedFiles: Record<string, string> = {
    'project_manifest.json': utf8ToBase64(JSON.stringify(manifestObj, null, 2)),
  };
  // Guard against multi-MB vector EQ .ass / merged .ass blobs freezing Colab on paste.
  // Colab regenerates EQ.ass natively from the Drive main video in seconds.
  const MAX_EMBED_ASS_BYTES = 256 * 1024;
  const MAX_EMBED_SUB_BYTES = 512 * 1024;
  const MAX_EMBED_JSON_BYTES = 512 * 1024;
  const MAX_EMBED_PNG_B64_LEN = 1500 * 1024;

  const hasEqAss = Boolean(
    meta.embeddedEqAssText &&
      meta.embeddedEqAssText.trim().length > 0 &&
      meta.embeddedEqAssText.length <= MAX_EMBED_ASS_BYTES,
  );
  const buildAssWithoutBurn = burnMode === 'none';
  const hasSubAss = Boolean(
    (burnSub || buildAssWithoutBurn) &&
      meta.embeddedSubtitleAssText &&
      meta.embeddedSubtitleAssText.trim().length > 0 &&
      meta.embeddedSubtitleAssText.length <= MAX_EMBED_SUB_BYTES,
  );
  const hasMergedAss = Boolean(
    ((burnEq && burnSub) || buildAssWithoutBurn) &&
      meta.embeddedMergedAssText &&
      meta.embeddedMergedAssText.trim().length > 0 &&
      meta.embeddedMergedAssText.length <= MAX_EMBED_ASS_BYTES,
  );
  const hasFaceJson = Boolean(
    meta.embeddedFaceJsonText &&
      meta.embeddedFaceJsonText.trim().length > 0 &&
      meta.embeddedFaceJsonText.length <= MAX_EMBED_JSON_BYTES,
  );
  const isGlassCardTheme = (meta.videoStyle?.rendererKind || 'glass-card') === 'glass-card';
  const overlayB64 =
    isGlassCardTheme && meta.embeddedOverlayPngDataUrl && meta.embeddedOverlayPngDataUrl.includes('base64,')
      ? extractDataUrlBase64(meta.embeddedOverlayPngDataUrl)
      : '';
  const hasOverlayPng = overlayB64.length > 0 && overlayB64.length <= MAX_EMBED_PNG_B64_LEN;

  const hasChannelAss = Boolean(
    tpl.showHandle &&
      meta.embeddedChannelAssText &&
      meta.embeddedChannelAssText.trim().length > 0 &&
      meta.embeddedChannelAssText.length <= MAX_EMBED_ASS_BYTES,
  );
  if (hasChannelAss && meta.embeddedChannelAssText) {
    embeddedFiles[chAssName] = utf8ToBase64(meta.embeddedChannelAssText);
  }
  if (hasEqAss && meta.embeddedEqAssText) {
    embeddedFiles[eqAssName] = utf8ToBase64(meta.embeddedEqAssText);
  }
  if (hasSubAss && meta.embeddedSubtitleAssText) {
    embeddedFiles[subAssName] = utf8ToBase64(meta.embeddedSubtitleAssText);
  }
  if (hasMergedAss && meta.embeddedMergedAssText) {
    embeddedFiles[mergedAssName] = utf8ToBase64(meta.embeddedMergedAssText);
  }
  if (hasFaceJson && meta.embeddedFaceJsonText) {
    embeddedFiles[faceJsonName] = utf8ToBase64(meta.embeddedFaceJsonText);
  }
  if (hasOverlayPng) {
    embeddedFiles[overlayName] = overlayB64;
  }

  const bundleLines = Object.entries(embeddedFiles).map(
    ([fname, b64]) => `    ${JSON.stringify(fname)}: ${JSON.stringify(b64)},`,
  );

  const bgDisabled = tpl.bgMode === 'none' || !isGlassCardTheme;
  const mainPathCandidate = meta.mainDriveColabPath || meta.mainFilename || '';
  const bgPathCandidate = bgDisabled ? '' : (meta.bgDriveColabPath || meta.bgFilename || '');
  const bgMusicPathCandidate = (meta.bgMusicDriveColabPath || meta.bgMusicSavedPath || meta.bgMusicFilename || '').trim();
  const safeTitleStem = toPureAsciiString(mainStem).replace(/[^A-Za-z0-9._ -]+/g, ' ').replace(/\s+/g, ' ').trim() || 'video';
  const safeStyleTag = toPureAsciiString(meta.videoStyle?.name || meta.videoStyle?.rendererKind || 'Studio')
    .replace(/[^A-Za-z0-9._ -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Studio';
  const oneGoCfg = toAsciiPythonLiteral({
    ...cfg,
    app_root: '',
    fonts_dir: 'fonts',
    project_id: projectId,
    work_dir: workDir,
    main_video_path: mainPathCandidate,
    audio_or_video_path: mainPathCandidate || meta.audioFilename || '',
    bg_mode: bgDisabled ? 'none' : cfg.bg_mode,
    disable_background: bgDisabled,
    custom_bg_path: bgPathCandidate,
    overlay_png_path: isGlassCardTheme ? `${workDir}/${overlayName}` : `${workDir}/overlay_${meta.videoStyle?.rendererKind || 'theme'}.png`,
    channel_ass_path: tpl.showHandle ? `${workDir}/${chAssName}` : '',
    eq_ass_path: (burnEq || buildAssWithoutBurn) ? `${workDir}/${eqAssName}` : '',
    subtitle_ass_path: (burnSub || buildAssWithoutBurn) ? `${workDir}/${subAssName}` : '',
    merged_ass_path: ((burnEq && burnSub) || buildAssWithoutBurn) ? `${workDir}/${mergedAssName}` : '',
    general_data_json_path: hasFaceJson ? `${workDir}/${faceJsonName}` : (meta.faceJsonFilename || ''),
    burn_eq_ass: burnEq,
    include_ass: burnEq,
    burn_subtitles: burnSub,
    include_subtitles: burnSub,
    ass_burn_mode: burnMode,
    build_ass_without_burn: buildAssWithoutBurn,
    output_dir: colabOutputDir,
    generate_eq_ass: (burnEq || buildAssWithoutBurn) && !hasEqAss,
    generate_srt_with_gemini: false,
    use_existing_srt: true,
    force_redetect_face: false,
    force_rebuild_subtitles: false,
    ai_bg_direct_url: bgDisabled ? '' : aiBgUrl,
    ai_bg_provider: bgDisabled ? '' : (meta.aiBgSelectedProvider || meta.aiBgProvider || tpl.aiBgProvider || 'coverr'),
    bg_music_path: bgMusicPathCandidate,
    bg_music_drive_path: (meta.bgMusicDriveColabPath || '').trim(),
    bg_music_drive_id: (meta.bgMusicDriveFileId || '').trim(),
  });

  const bgConstantsBlock = bgDisabled
    ? ''
    : `ONE_GO_BG_DRIVE_PATH = ${JSON.stringify(bgPathCandidate)}
ONE_GO_BG_DRIVE_ID = ${JSON.stringify(meta.bgDriveFileId || '')}
ONE_GO_AI_BG_URL = ${JSON.stringify(aiBgUrl)}
ONE_GO_AI_BG_EXT = ${JSON.stringify(aiBgExt)}
`;

  const bgStepBlock = bgDisabled
    ? `# Background disabled in Studio UI (no background layer generated or downloaded).
resolved_bg_path = ""
resolved_bg_mode = "none"
`
    : `# 5. If an AI stock background URL was chosen in Studio UI, download it directly (no API key embedded)
resolved_bg_path = ONE_GO_BG_DRIVE_PATH
resolved_bg_mode = ${JSON.stringify(tpl.bgMode)}
if ONE_GO_AI_BG_URL:
    _ai_dl = work_dir_path / f"ai_selected_bg{ONE_GO_AI_BG_EXT}"
    try:
        if not _ai_dl.exists() or _ai_dl.stat().st_size < 1024:
            print(f"[ONE-GO] Downloading selected stock background -> {_ai_dl.name}")
            _req = urllib.request.Request(ONE_GO_AI_BG_URL, headers={"User-Agent": "Mozilla/5.0 ASS-EQ-Studio-OneGo/1.0"})
            with urllib.request.urlopen(_req, timeout=60) as _resp:
                _ai_dl.write_bytes(_resp.read())
        resolved_bg_path = str(_ai_dl.resolve())
        resolved_bg_mode = "custom"
        print(f"[ONE-GO] Selected AI background ready ({_ai_dl.stat().st_size // 1024} KB)")
    except Exception as _bg_err:
        print(f"[ONE-GO] Direct stock URL download failed ({_bg_err}); falling back to Drive/default background.")
`;

  const bgFallbackCheckBlock = bgDisabled
    ? ''
    : `if resolved_bg_path and resolved_bg_mode == "custom" and not Path(resolved_bg_path).exists():
    _bg_fb = work_dir_path / Path(resolved_bg_path).name
    if _bg_fb.exists():
        resolved_bg_path = str(_bg_fb)
    elif ONE_GO_BG_DRIVE_ID:
        print(f"[ONE-GO] Background file not found at {resolved_bg_path} (Drive ID: {ONE_GO_BG_DRIVE_ID}).")
`;

  const previewTimeValue = Math.max(
    0,
    Number.isFinite(meta.oneGoPreviewTimeSec) ? Number(meta.oneGoPreviewTimeSec) : 0,
  ).toFixed(2);
  const previewParamsBlock = meta.oneGoPreviewOnly
    ? `
#@markdown ### Preview Only (Single Frame)
preview_only = True #@param {type:"boolean"}
preview_time_sec = ${previewTimeValue} #@param {type:"number"}
`
    : '';

  // Ensure the entire emitted script is pure ASCII and has zero Colab form-param markers (unless Preview 1 frame is enabled).
  const rawScript = `#@title ASS EQ Studio - ${safeTitleStem} (ONE-GO ${safeStyleTag}) { display-mode: "code" }
# Press Play and wait for the finished MP4. Zero parameters, zero prompts, zero manual edits.
# Main video is NEVER embedded - Colab reads it directly from ONE_GO_MAIN_DRIVE_PATH on Drive.
# Large EQ .ass files are generated natively on Colab so this snippet stays tiny (~100-350 KB).
# Optional API keys (if ever needed for fallback) are read safely from Colab Secrets / env vars only.
${previewParamsBlock}
import base64, ctypes, hashlib, json, math, os, random, re, shutil, subprocess, sys, tempfile, urllib.request, wave
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ONE_GO_PROJECT_ID = ${JSON.stringify(projectId)}
ONE_GO_REPO_URL = ${JSON.stringify(GITHUB_REPO_URL)}
ONE_GO_APP_ROOT = ${JSON.stringify(colabAppRoot)}
ONE_GO_OUTPUT_DIR = ${JSON.stringify(colabOutputDir)}
ONE_GO_MAIN_DRIVE_PATH = ${JSON.stringify(mainPathCandidate)}
ONE_GO_MAIN_DRIVE_ID = ${JSON.stringify(meta.mainDriveFileId || '')}
ONE_GO_BG_MUSIC_DRIVE_PATH = ${JSON.stringify((meta.bgMusicDriveColabPath || '').trim())}
ONE_GO_BG_MUSIC_DRIVE_ID = ${JSON.stringify((meta.bgMusicDriveFileId || '').trim())}
ONE_GO_BG_MUSIC_URL = ${JSON.stringify(bgMusicDirectUrl)}
ONE_GO_BG_MUSIC_EXT = ${JSON.stringify(bgMusicDirectExt)}
ONE_GO_BG_MUSIC_KEY_ENV = ${JSON.stringify(bgMusicKeyEnv)}
${bgConstantsBlock}ONE_GO_HAS_EMBEDDED_EQ = ${hasEqAss ? 'True' : 'False'}
ONE_GO_HAS_EMBEDDED_CHANNEL = ${hasChannelAss ? 'True' : 'False'}
ONE_GO_HAS_EMBEDDED_SUB = ${hasSubAss ? 'True' : 'False'}
ONE_GO_HAS_EMBEDDED_MERGED = ${hasMergedAss ? 'True' : 'False'}
ONE_GO_CH_ASS_NAME = ${JSON.stringify(chAssName)}
ONE_GO_SUB_ASS_NAME = ${JSON.stringify(subAssName)}
ONE_GO_MERGED_ASS_NAME = ${JSON.stringify(mergedAssName)}
ONE_GO_HAS_EMBEDDED_FACE_JSON = ${hasFaceJson ? 'True' : 'False'}
ONE_GO_FACE_JSON_NAME = ${JSON.stringify(faceJsonName)}
ONE_GO_MAIN_CRF = ${Math.round(tpl.mainCrf)}
ONE_GO_MAIN_STEM = ${JSON.stringify(mainStem)}

# Self-extracting Studio UI bundle (pure ASCII base64 blobs)
ONE_GO_BUNDLE_B64 = {
${bundleLines.join('\n')}
}

# 1. Mount Google Drive silently (skip if already mounted)
if os.path.ismount("/content/drive") or os.path.isdir("/content/drive/MyDrive"):
    print("[DRIVE] Google Drive already mounted at /content/drive -> skipping mount.")
else:
    try:
        from google.colab import drive as _gdrive
        _gdrive.mount("/content/drive")
    except Exception as _drive_err:
        print("[ONE-GO] Drive mount skipped:", _drive_err)

# 2. Ensure FFmpeg is installed
if not shutil.which("ffmpeg"):
    print("[ONE-GO] Installing FFmpeg...")
    subprocess.run(["apt-get", "-y", "-qq", "install", "ffmpeg"], capture_output=True)

# 3. Non-destructive repo sync anchored at ONE_GO_APP_ROOT
RAM_USAGE_PCT = 0.65
PROTECTED_CACHE_DIRS = ("style_cache", "fonts", "styles", "video_styles", "ai_library")
PRESERVED_WORK_DIRS = ("temp_projects", "temp_audio", "output")

def _merge_dir_add_only(src_dir, dst_dir):
    src_p, dst_p = Path(src_dir), Path(dst_dir)
    if not src_p.exists():
        return 0
    dst_p.mkdir(parents=True, exist_ok=True)
    added = 0
    for item in src_p.rglob("*"):
        if not item.is_file():
            continue
        target = dst_p / item.relative_to(src_p)
        if not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(str(item), str(target))
            added += 1
    return added

def _sync_repo_non_destructive(repo_url, repo_dir):
    repo_dir = Path(repo_dir).expanduser()
    repo_dir.parent.mkdir(parents=True, exist_ok=True)
    if not (repo_dir / ".git").exists():
        has_existing = repo_dir.exists() and any(repo_dir.iterdir())
        if has_existing:
            tmp_clone = repo_dir.parent / f"._tmp_clone_{repo_dir.name}"
            if tmp_clone.exists():
                shutil.rmtree(str(tmp_clone), ignore_errors=True)
            subprocess.check_call(["git", "clone", "--depth", "1", repo_url, str(tmp_clone)])
            for item in tmp_clone.iterdir():
                dst = repo_dir / item.name
                if item.name in PROTECTED_CACHE_DIRS:
                    _merge_dir_add_only(item, dst)
                elif item.name in PRESERVED_WORK_DIRS and dst.exists():
                    continue
                elif not dst.exists():
                    shutil.move(str(item), str(dst))
            shutil.rmtree(str(tmp_clone), ignore_errors=True)
        else:
            print(f"[ONE-GO] Cloning {repo_url} -> {repo_dir}")
            subprocess.check_call(["git", "clone", "--depth", "1", repo_url, str(repo_dir)])
    else:
        print(f"[ONE-GO] Using existing repo at {repo_dir} (checking for new files add-only)")
        _fetch = subprocess.run(["git", "-C", str(repo_dir), "fetch", "--depth", "1", "origin"], capture_output=True, text=True)
        if _fetch.returncode == 0:
            _ls = subprocess.run(["git", "-C", str(repo_dir), "ls-tree", "-r", "--name-only", "FETCH_HEAD", "--", *PROTECTED_CACHE_DIRS], capture_output=True, text=True)
            _added = 0
            if _ls.returncode == 0:
                for _rel in [x.strip() for x in _ls.stdout.splitlines() if x.strip()]:
                    _tgt = repo_dir / _rel
                    if not _tgt.exists():
                        _blob = subprocess.run(["git", "-C", str(repo_dir), "show", f"FETCH_HEAD:{_rel}"], capture_output=True)
                        if _blob.returncode == 0:
                            _tgt.parent.mkdir(parents=True, exist_ok=True)
                            _tgt.write_bytes(_blob.stdout)
                            _added += 1
            if _added:
                print(f"[ONE-GO] Added {_added} new file(s) without overwriting existing files.")

repo_dir = Path(ONE_GO_APP_ROOT).expanduser()
_sync_repo_non_destructive(ONE_GO_REPO_URL, repo_dir)
os.chdir(str(repo_dir))
active_app_root = str(repo_dir.resolve())
for _d in ("fonts", "styles", "video_styles"):
    (Path(active_app_root) / _d).mkdir(parents=True, exist_ok=True)
Path(ONE_GO_OUTPUT_DIR).mkdir(parents=True, exist_ok=True)

# 3b. Clone Drive fonts into local Colab SSD (~/.fonts + /content/_eq_ass_fonts) and refresh fontconfig
# Fixes Google Drive FUSE font lookup failures for BOTH Music Player and VHS styles.
LOCAL_FONTS_DIR = Path("/content/_eq_ass_fonts")
_home_fonts = Path.home() / ".fonts"
_home_fonts.mkdir(parents=True, exist_ok=True)
LOCAL_FONTS_DIR.mkdir(parents=True, exist_ok=True)
_font_dirs = [
    Path(active_app_root) / "fonts",
    Path(ONE_GO_APP_ROOT) / "fonts",
    Path("/content/drive/MyDrive/EQ_ASS/fonts"),
]
_seen_font_names = set()
_copied_font_names = []
for _drive_fonts_src in _font_dirs:
    if not _drive_fonts_src.exists():
        continue
    for _fp in sorted(_drive_fonts_src.rglob("*")):
        if _fp.is_file() and _fp.suffix.lower() in {".ttf", ".otf", ".ttc", ".woff", ".woff2"}:
            _fkey = _fp.name.lower()
            if _fkey in _seen_font_names:
                continue
            try:
                shutil.copy2(str(_fp), str(_home_fonts / _fp.name))
                shutil.copy2(str(_fp), str(LOCAL_FONTS_DIR / _fp.name))
                _seen_font_names.add(_fkey)
                _copied_font_names.append(_fp.name)
            except Exception:
                pass
if _copied_font_names and shutil.which("fc-cache"):
    subprocess.run(["fc-cache", "-f"], capture_output=True)
print(f"[ONE-GO FONTS] Cloned {len(_copied_font_names)} font(s): {', '.join(_copied_font_names) or 'none'} -> {_home_fonts} & {LOCAL_FONTS_DIR}")

# 4. Self-extract baked Studio UI bundle into FAST LOCAL Colab /content/temp_projects/<project_id>/
# (Copied back to Drive temp_projects/<project_id>/ automatically when finished)
work_dir_path = Path("/content/temp_projects") / ONE_GO_PROJECT_ID
drive_project_backup = Path(active_app_root) / "temp_projects" / ONE_GO_PROJECT_ID
work_dir_path.mkdir(parents=True, exist_ok=True)
for _fname, _b64 in ONE_GO_BUNDLE_B64.items():
    _dest = work_dir_path / _fname
    _dest.write_bytes(base64.b64decode(_b64.encode("ascii")))
print(f"[ONE-GO] Extracted {len(ONE_GO_BUNDLE_B64)} baked project file(s) -> {work_dir_path}")

${bgStepBlock}
# 6. Warn clearly if Drive media path is missing so user sees exact file ID fallback
resolved_main_path = ONE_GO_MAIN_DRIVE_PATH
if resolved_main_path and not Path(resolved_main_path).exists():
    _fallback_cand = work_dir_path / Path(resolved_main_path).name
    if _fallback_cand.exists():
        resolved_main_path = str(_fallback_cand)
    elif ONE_GO_MAIN_DRIVE_ID:
        print(f"[ONE-GO] Main video not found at {ONE_GO_MAIN_DRIVE_PATH} (Drive ID: {ONE_GO_MAIN_DRIVE_ID}).")
${bgFallbackCheckBlock}

# 7. Unified render engine (identical to Windows & standard Colab cell)
${SHARED_PYTHON_ENGINE_BODY}

output_mp4_name = _derive_output_mp4_name(resolved_main_path, ONE_GO_MAIN_CRF, fallback_stem=ONE_GO_MAIN_STEM)
print(f"[ONE-GO] Output MP4 -> {output_mp4_name}")

CONFIG = ${oneGoCfg}
resolved_bg_music_path = ONE_GO_BG_MUSIC_DRIVE_PATH or str(CONFIG.get("bg_music_path") or "")
if ONE_GO_BG_MUSIC_URL:
    _bgm_dl = work_dir_path / f"ai_bg_music{ONE_GO_BG_MUSIC_EXT}"
    try:
        if not _bgm_dl.exists() or _bgm_dl.stat().st_size < 1024:
            print(f"[ONE-GO] Downloading selected background music -> {_bgm_dl.name}")
            _bgm_headers = {"User-Agent": "Mozilla/5.0 ASS-EQ-Studio-OneGo/1.0"}
            if ONE_GO_BG_MUSIC_KEY_ENV:
                _api_val = (os.environ.get(ONE_GO_BG_MUSIC_KEY_ENV) or "").strip()
                if not _api_val:
                    try:
                        from google.colab import userdata as _cud
                        _api_val = (_cud.get(ONE_GO_BG_MUSIC_KEY_ENV) or "").strip()
                    except Exception:
                        _api_val = ""
                if _api_val:
                    _bgm_headers["Authorization"] = f"Bearer {_api_val}"
            _bgm_req = urllib.request.Request(ONE_GO_BG_MUSIC_URL, headers=_bgm_headers)
            with urllib.request.urlopen(_bgm_req, timeout=60) as _bgm_resp:
                _bgm_dl.write_bytes(_bgm_resp.read())
        resolved_bg_music_path = str(_bgm_dl.resolve())
        print(f"[ONE-GO] Background music ready ({_bgm_dl.stat().st_size // 1024} KB)")
    except Exception as _bgm_err:
        print(f"[ONE-GO] Direct background music download failed ({_bgm_err}); checking Drive path fallback.")
if resolved_bg_music_path and not Path(resolved_bg_music_path).exists():
    _bgm_name = Path(resolved_bg_music_path).name
    _bgm_candidates = [
        work_dir_path / _bgm_name,
        Path(active_app_root) / "footage_bank" / "music" / _bgm_name,
        Path(active_app_root) / "ai_library" / "media" / "music" / _bgm_name,
    ]
    _bgm_found = next((str(p.resolve()) for p in _bgm_candidates if p.exists() and p.stat().st_size > 1024), "")
    if _bgm_found:
        resolved_bg_music_path = _bgm_found
        print(f"[ONE-GO] Resolved background music -> {resolved_bg_music_path}")
    elif ONE_GO_BG_MUSIC_DRIVE_ID:
        _bgm_dl_target = work_dir_path / _bgm_name
        print(f"[ONE-GO] Background music missing at {resolved_bg_music_path}; downloading Drive ID {ONE_GO_BG_MUSIC_DRIVE_ID}...")
        try:
            subprocess.check_call([sys.executable, "-m", "gdown", "--id", ONE_GO_BG_MUSIC_DRIVE_ID, "-O", str(_bgm_dl_target), "-q"])
        except Exception as _bgm_gd_err:
            print(f"[ONE-GO] gdown failed for background music ({_bgm_gd_err}); trying direct Drive URL...")
            try:
                urllib.request.urlretrieve(f"https://drive.google.com/uc?export=download&id={ONE_GO_BG_MUSIC_DRIVE_ID}", str(_bgm_dl_target))
            except Exception as _bgm_url_err:
                print(f"[ONE-GO] Direct Drive download failed for background music: {_bgm_url_err}")
        if _bgm_dl_target.exists() and _bgm_dl_target.stat().st_size > 1024:
            resolved_bg_music_path = str(_bgm_dl_target.resolve())
            print(f"[ONE-GO] Background music downloaded ({_bgm_dl_target.stat().st_size // 1024} KB) -> {resolved_bg_music_path}")
        else:
            print(f"[ONE-GO] Background music still unavailable (Drive ID: {ONE_GO_BG_MUSIC_DRIVE_ID}).")

CONFIG.update({
    "app_root": active_app_root,
    "fonts_dir": str(LOCAL_FONTS_DIR),
    "project_id": ONE_GO_PROJECT_ID,
    "work_dir": str(work_dir_path),
    "main_video_path": resolved_main_path,
    "audio_or_video_path": resolved_main_path,
    "custom_bg_path": resolved_bg_path,
    "bg_mode": resolved_bg_mode,
    "bg_music_path": resolved_bg_music_path,
    "output_mp4": output_mp4_name,
    "output_dir": ONE_GO_OUTPUT_DIR,
    "general_data_json_path": (
        str((work_dir_path / ONE_GO_FACE_JSON_NAME).resolve())
        if ONE_GO_HAS_EMBEDDED_FACE_JSON
        else str(CONFIG.get("general_data_json_path") or "")
    ),
    "channel_ass_path": (
        str((work_dir_path / ONE_GO_CH_ASS_NAME).resolve())
        if ONE_GO_HAS_EMBEDDED_CHANNEL
        else str(CONFIG.get("channel_ass_path") or "")
    ),
    "subtitle_ass_path": (
        str((work_dir_path / ONE_GO_SUB_ASS_NAME).resolve())
        if ONE_GO_HAS_EMBEDDED_SUB
        else str(CONFIG.get("subtitle_ass_path") or "")
    ),
    "merged_ass_path": (
        str((work_dir_path / ONE_GO_MERGED_ASS_NAME).resolve())
        if (ONE_GO_HAS_EMBEDDED_MERGED or CONFIG.get("burn_eq_ass") or CONFIG.get("burn_subtitles") or CONFIG.get("build_ass_without_burn") or ONE_GO_HAS_EMBEDDED_CHANNEL)
        else ""
    ),
    "ram_usage_pct": float(RAM_USAGE_PCT),
    "encoder_mode": "auto_gpu",
    "audio_bitrate_kbps": 128,
    "target_max_mb": 0,
})

# Always generate missing EQ.ass natively on Colab, then merge EQ.ass + embedded channel.ass + embedded subtitle.ass into merged_eq_and_subs.ass
_want_build_eq = bool(CONFIG.get("burn_eq_ass") or CONFIG.get("build_ass_without_burn"))
_want_build_sub = bool(CONFIG.get("burn_subtitles") or CONFIG.get("build_ass_without_burn"))
if (_want_build_eq and not ONE_GO_HAS_EMBEDDED_EQ) or (
    _want_build_sub and not ONE_GO_HAS_EMBEDDED_SUB
) or (not ONE_GO_HAS_EMBEDDED_MERGED and (_want_build_eq or _want_build_sub or ONE_GO_HAS_EMBEDDED_CHANNEL)):
    if not ONE_GO_HAS_EMBEDDED_MERGED:
        _stale_merged = work_dir_path / ONE_GO_MERGED_ASS_NAME
        if _stale_merged.exists():
            try:
                _stale_merged.unlink()
            except Exception:
                pass
    print("[ONE-GO] Running pipeline to generate EQ.ass and merge channel.ass + subtitle.ass -> merged_eq_and_subs.ass...")
    CONFIG = run_subs_and_eq_pipeline(CONFIG)
else:
    print("[ONE-GO] Using baked Studio UI .ass files (skipping redundant EQ/subtitle generation).")

_verify_merged = str(CONFIG.get("merged_ass_path") or "")
if _verify_merged and os.path.exists(_verify_merged):
    _vm_st, _vm_ev = _extract_ass_sections(Path(_verify_merged).read_text(encoding="utf-8", errors="ignore"))
    _vm_eq, _vm_ch, _vm_sub = _count_ass_events_by_kind(_vm_ev)
    print(f"[ONE-GO ASS] Ready merged file EQ={_vm_eq} | Channel={_vm_ch} | SUB={_vm_sub} -> {_verify_merged}")
else:
    print(f"[ONE-GO ASS] Notice: merged_eq_and_subs.ass not found (eq={CONFIG.get('eq_ass_path')}, ch={CONFIG.get('channel_ass_path')}, sub={CONFIG.get('subtitle_ass_path')})")

${
  meta.oneGoPreviewOnly
    ? `if preview_only:
    _preview_png = render_preview_frame(CONFIG, float(preview_time_sec), str(work_dir_path / "one_go_frame_preview.png"))
    print(f"[ONE-GO PREVIEW] Rendered single frame (t={float(preview_time_sec):.2f}s) -> {Path(_preview_png).resolve()}")
    try:
        from IPython.display import display as _ipy_display, Image as _IPyImage
        _ipy_display(_IPyImage(filename=_preview_png, width=420))
    except Exception as _disp_err:
        print(f"[ONE-GO PREVIEW] Saved PNG (inline display unavailable): {_disp_err}")
else:
    final_mp4 = run_shorts_render(CONFIG)
    final_mp4 = apply_bokeh_transition_markers(final_mp4, CONFIG)
    print(f"[ONE-GO DONE] Final video saved -> {Path(final_mp4).resolve()}")`
    : `final_mp4 = run_shorts_render(CONFIG)
final_mp4 = apply_bokeh_transition_markers(final_mp4, CONFIG)
print(f"[ONE-GO DONE] Final video saved -> {Path(final_mp4).resolve()}")`
}

# 8. Clean scratch intermediates & copy completed local /content project folder back to Drive
try:
    shutil.rmtree(str(work_dir_path / "_tmp"), ignore_errors=True)
    drive_project_backup.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(str(work_dir_path), str(drive_project_backup), dirs_exist_ok=True)
    print(f"[ONE-GO SYNC] Copied project folder -> {drive_project_backup}")
except Exception as _sync_err:
    print(f"[ONE-GO SYNC] Backup warning: {_sync_err}")
`;

  // Guarantee 100% pure ASCII output; strip #@param tags unless the explicit Preview 1 frame toggle is enabled.
  const asciiScript = toPureAsciiString(rawScript);
  return meta.oneGoPreviewOnly
    ? asciiScript
    : asciiScript.replace(/#@\s*param\b/gi, '# param');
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

# 1. Mount Google Drive (skip if already mounted)
if mount_google_drive:
    if os.path.ismount("/content/drive") or os.path.isdir("/content/drive/MyDrive"):
        print("[DRIVE] Google Drive already mounted at /content/drive -> skipping mount.")
    else:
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

