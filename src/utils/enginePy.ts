/**
 * EnginePY Generator (Phase 1)
 * ----------------------------
 * Builds the standalone Python + Gemini Helium analysis, directing, millisecond-snapping,
 * and constraint-solving engine (`engine_py.py`) plus a Google Colab dry-run / render cell.
 *
 * Key architecture:
 *  - Empty Stylized Archetypes: keeps the full visual DNA (2.17:1 scope bars, warm/silver B&W
 *    duality, 14-deg slanted splits, two-tier gold callouts, ramped blur dissolves, 3-tier
 *    credit card, optional brand bumper) with ZERO hardcoded video text or source branding.
 *  - Two-layer timing split:
 *      * Gemini Helium receives ONLY a compact annotated SRT (cue IDs + acoustic tags + text)
 *        and returns typed ranked beat proposals + hybrid 0..100 mood scores.
 *      * Python NEVER dumps bloated word-level transcription.json into Helium — Python keeps
 *        transcription.json locally for exact millisecond snapping, acoustic RMS/WPM/pause
 *        profiling, face-collision avoidance, and cinematic constraint solving.
 *  - 100% pure ASCII output, zero hardcoded API keys.
 */

import type { EnginePyPlan } from '../types/enginePy';

export interface EnginePyOptions {
  model?: string;
  planOnly?: boolean;
  includeBrandBumper?: boolean;
  splitAngleDeg?: number;
  echoZoom?: number;
  title?: string;
  subtitle?: string;
  dateLabel?: string;
  bgMusicVolume?: number;
  embeddedPlan?: EnginePyPlan | null;
  videoPath?: string;
  srtPath?: string;
  faceTrackPath?: string;
  bgMusicPath?: string;
  savePlanPath?: string;
  outputPath?: string;
}

export const ENGINE_PY_FILENAME = 'engine_py.py';

export function generateEnginePyScript(opts: EnginePyOptions = {}): string {
  const model = (opts.model || 'gemini-helium').replace(/[^a-zA-Z0-9._-]/g, '') || 'gemini-helium';
  const splitAngle = Number((opts.splitAngleDeg ?? 14.0).toFixed(1));
  const echoZoom = Number((opts.echoZoom ?? 1.28).toFixed(2));
  const bgmVol = Number((opts.bgMusicVolume ?? 0.14).toFixed(2));
  const includeBumper = opts.includeBrandBumper === true;

  return `#!/usr/bin/env python3
"""
EnginePY (enginepy.v1) - Phase 1 Analysis, Directing & Millisecond Constraint Solver
====================================================================================
Applies the learned Duality-Cinema visual archetypes (empty stylized slots) to ANY
video, ANY topic, and ANY language (auto RTL/LTR).

Architecture:
  1. Python Telemetry Layer (NEVER bloated into the LLM):
     - ffprobe metadata (resolution, fps, duration, audio stream)
     - Silence pause intervals (ffmpeg silencedetect)
     - Scene cut timestamps (ffmpeg scene score)
     - Speaker face timeline (optional --face-track general_data.json, else OpenCV Haar)
     - Per-cue acoustic profiling using pure stdlib + PCM s16le RMS (loudness tag,
       speaking rate WPM tag, pre-cue pause duration, energy delta vs previous cue)
     - Word-level transcription.json kept STRICTLY local in Python for millisecond snapping
  2. Gemini Helium Semantic Director (gemini-helium via Interactions API):
     - Receives ONLY compact annotated SRT (cue_id + acoustic tags + text) + telemetry
     - Returns typed ranked beat proposals with empty-slot content + hybrid 0..100 scores
       (intensity, gravity, contrast) - NEVER guessed millisecond timestamps!
  3. Python Constraint Solver & Millisecond Snapper:
     - Resolves cue_start_id/cue_end_id to exact word boundaries in transcription.json
     - Snaps split/B&W/dissolve boundaries to nearest pause or scene cut (+/- 0.45s)
     - Enforces cooldowns, min hold times, max B&W runtime share (<= 30%),
       zero callout-over-split overlaps, and opposite-face callout anchoring
     - Writes enginepy_plan.json (frozen enginepy.v1 schema) + readable dry-run summary
  4. Optional Preview/Render Stage:
     - Pass --plan-only for fast (~30-60s) calibration without FFmpeg encoding.
     - Omit --plan-only to render the planned MP4 with smart GPU/CPU encoder selection.

API Key:
  Reads GEMINI_API_KEY from environment or Google Colab Secrets (userdata).
  Never hardcodes keys or secrets.
"""

from __future__ import annotations

import argparse
import array
import json
import math
import os
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


# ---- Frozen Visual Archetype Constants ----
SCHEMA_VERSION = "enginepy.v1"
DEFAULT_MODEL = ${JSON.stringify(model)}
SPLIT_ANGLE_DEG = ${splitAngle}
ECHO_ZOOM = ${echoZoom}
BAR_RATIO_16X9 = 0.093
BAR_RATIO_9X16 = 0.055
DEFAULT_BGM_VOL = ${bgmVol}
DEFAULT_INCLUDE_BUMPER = ${includeBumper ? 'True' : 'False'}
DEFAULT_BRAND_BG = (22, 32, 42)
DEFAULT_BRAND_ACCENT = (241, 197, 83)

MAX_BW_SHARE = 0.30
MIN_SPLIT_DUR = 3.0
MIN_BW_DUR = 3.2
MIN_CALLOUT_DUR = 2.4
CALLOUT_COOLDOWN_SEC = 14.0
SNAP_TOLERANCE_SEC = 0.45
CUT_SNAP_TOLERANCE_SEC = 0.65

ARCHETYPE_LIST = (
    "concept_callout_slot",
    "duality_split_slot",
    "monochrome_beat_slot",
    "whip_focus_slot",
    "credit_card_slot",
    "brand_bumper_slot",
)

RTL_CHAR_RE = re.compile(r"[\\u0590-\\u08FF\\uFB1D-\\uFDFD\\uFE70-\\uFEFC]")

WARM_GRADE_FILTER = (
    "eq=contrast=1.12:saturation=0.96:gamma=0.96,"
    "colorbalance=rs=0.04:gs=-0.01:bs=-0.05:rm=0.05:gm=0.01:bm=-0.04:rh=0.06:gh=0.02:bh=-0.03,"
    "vignette=angle=PI/4.6:eval=init"
)
BW_GRADE_FILTER = "hue=s=0,eq=contrast=1.22:brightness=-0.02:gamma=0.95"


def _has_rtl(text: str) -> bool:
    return bool(RTL_CHAR_RE.search(text or ""))


def _parse_hex_rgb(raw: str, fallback: Tuple[int, int, int]) -> Tuple[int, int, int]:
    cleaned = (raw or "").strip().lstrip("#")
    if len(cleaned) == 6:
        try:
            return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))
        except Exception:
            pass
    return fallback


def _run(cmd: List[str], check: bool = True, capture: bool = False) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd,
        check=check,
        stdout=subprocess.PIPE if capture else None,
        stderr=subprocess.PIPE if capture else None,
        text=True,
        errors="ignore",
    )


def _ffprobe_media(video_path: str) -> Dict[str, Any]:
    res = _run([
        "ffprobe", "-v", "error", "-print_format", "json",
        "-show_format", "-show_streams", video_path,
    ], capture=True)
    data = json.loads(res.stdout or "{}")
    v_stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), {})
    a_stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    fps_raw = str(v_stream.get("r_frame_rate") or "24/1")
    if "/" in fps_raw:
        n, d = fps_raw.split("/", 1)
        fps = float(n) / max(1.0, float(d))
    else:
        fps = float(fps_raw or 24.0)
    fps = max(15.0, min(60.0, fps))
    dur = float(v_stream.get("duration") or data.get("format", {}).get("duration") or 15.0)
    w = int(v_stream.get("width") or 1280)
    h = int(v_stream.get("height") or 720)
    w = max(2, w - (w % 2))
    h = max(2, h - (h % 2))
    return {
        "width": w,
        "height": h,
        "fps": round(fps, 3),
        "duration": round(max(1.0, dur), 3),
        "has_audio": a_stream is not None,
    }


def _detect_silences(video_path: str, noise_db: float = -32.0, min_dur: float = 0.35) -> List[Dict[str, float]]:
    res = subprocess.run(
        [
            "ffmpeg", "-v", "info", "-i", video_path,
            "-af", f"silencedetect=noise={noise_db}dB:d={min_dur}",
            "-f", "null", "-",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        errors="ignore",
    )
    silences: List[Dict[str, float]] = []
    cur_start: Optional[float] = None
    for line in (res.stderr or "").splitlines():
        m_s = re.search(r"silence_start:\\s*([0-9.]+)", line)
        if m_s:
            cur_start = float(m_s.group(1))
            continue
        m_e = re.search(r"silence_end:\\s*([0-9.]+)\\s*\\|\\s*silence_duration:\\s*([0-9.]+)", line)
        if m_e and cur_start is not None:
            end_t = float(m_e.group(1))
            silences.append({
                "start": round(cur_start, 3),
                "end": round(end_t, 3),
                "mid": round((cur_start + end_t) / 2.0, 3),
                "dur": round(float(m_e.group(2)), 3),
            })
            cur_start = None
    return silences


def _detect_scene_cuts(video_path: str, threshold: float = 0.22) -> List[float]:
    res = subprocess.run(
        [
            "ffmpeg", "-v", "info", "-i", video_path,
            "-vf", f"select='gt(scene,{threshold})',showinfo",
            "-f", "null", "-",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        errors="ignore",
    )
    cuts: List[float] = []
    for m in re.finditer(r"pts_time:([0-9.]+)", res.stderr or ""):
        t = round(float(m.group(1)), 3)
        if not cuts or t - cuts[-1] > 0.6:
            cuts.append(t)
    return cuts


def _extract_rms_envelope(video_path: str, duration: float, bin_sec: float = 0.25) -> List[float]:
    """Pure-stdlib PCM RMS loudness envelope (dBFS normalized 0..1) without numpy."""
    sr = 8000
    proc = subprocess.run(
        [
            "ffmpeg", "-v", "error", "-i", video_path,
            "-vn", "-ac", "1", "-ar", str(sr), "-f", "s16le", "-",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    raw = proc.stdout or b""
    if len(raw) < 4:
        return []
    samples = array.array("h")
    usable = len(raw) - (len(raw) % 2)
    samples.frombytes(raw[:usable])
    if sys.byteorder != "little":
        samples.byteswap()
    step = max(1, int(sr * bin_sec))
    env: List[float] = []
    for i in range(0, len(samples), step):
        chunk = samples[i : i + step]
        if not chunk:
            break
        sq = 0.0
        for s in chunk:
            sq += s * s
        rms = math.sqrt(sq / len(chunk)) / 32768.0
        env.append(round(rms, 5))
    return env


def _load_face_track_json(json_path: Optional[str]) -> List[Dict[str, Any]]:
    if not json_path or not os.path.exists(json_path):
        return []
    try:
        data = json.loads(Path(json_path).read_text(encoding="utf-8", errors="ignore"))
    except Exception:
        return []
    samples: List[Dict[str, Any]] = []
    raw_list = data if isinstance(data, list) else (data.get("frames") or data.get("samples") or data.get("tracks") or [])
    if isinstance(raw_list, list):
        for item in raw_list:
            if not isinstance(item, dict):
                continue
            t = item.get("t") or item.get("time") or item.get("timestamp")
            cx = item.get("face_cx") or item.get("cx")
            if cx is None and isinstance(item.get("bbox"), list) and len(item["bbox"]) == 4:
                bx, _by, bw, _bh = item["bbox"]
                cx = float(bx) + float(bw) * 0.5
            if t is not None and cx is not None:
                cxf = max(0.05, min(0.95, float(cx)))
                side = "left" if cxf < 0.48 else ("right" if cxf > 0.52 else "center")
                samples.append({"t": round(float(t), 2), "face_cx": round(cxf, 3), "speaker_side": side})
    return samples


def _sample_speaker_sides(video_path: str, duration: float, face_track_json: Optional[str] = None, step_sec: float = 3.5) -> List[Dict[str, Any]]:
    from_json = _load_face_track_json(face_track_json)
    if from_json:
        return from_json
    samples: List[Dict[str, Any]] = []
    try:
        import cv2  # type: ignore
        cascade_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
        detector = cv2.CascadeClassifier(cascade_path)
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            return [{"t": 0.0, "face_cx": 0.68, "speaker_side": "right"}]
        t = 0.5
        while t < duration - 0.5:
            cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000.0)
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            fh, fw = frame.shape[:2]
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            faces = detector.detectMultiScale(gray, 1.15, 4, minSize=(max(32, fw // 18), max(32, fh // 18)))
            if len(faces) > 0:
                x, y, w, h = max(faces, key=lambda b: b[2] * b[3])
                cx = (x + w * 0.5) / max(1.0, float(fw))
                side = "left" if cx < 0.48 else ("right" if cx > 0.52 else "center")
                samples.append({"t": round(t, 2), "face_cx": round(cx, 3), "speaker_side": side})
            t += step_sec
        cap.release()
    except Exception:
        pass
    if not samples:
        samples.append({"t": 0.0, "face_cx": 0.68, "speaker_side": "right"})
    return samples


def _dominant_side_at(
    samples: List[Dict[str, Any]],
    t: float,
    prev_callout_side: Optional[str] = None,
) -> Tuple[str, float]:
    if not samples:
        return "right", 0.68
    nearest = min(samples, key=lambda s: abs(float(s.get("t", 0.0)) - t))
    cx = float(nearest.get("face_cx", 0.68))
    if 0.46 <= cx <= 0.54 and prev_callout_side in ("left", "right"):
        return ("left" if prev_callout_side == "right" else "right"), cx
    side = str(nearest.get("speaker_side") or ("left" if cx < 0.48 else "right"))
    if side not in ("left", "right"):
        side = "left" if cx < 0.5 else "right"
    return side, cx


def _median_face_cx_in_range(samples: List[Dict[str, Any]], start: float, end: float) -> float:
    in_win = [float(s.get("face_cx", 0.5)) for s in samples if start - 1.0 <= float(s.get("t", 0.0)) <= end + 1.0]
    if not in_win:
        in_win = [float(s.get("face_cx", 0.5)) for s in samples]
    if not in_win:
        return 0.5
    return max(0.12, min(0.88, float(statistics.median(in_win))))


def _parse_srt(srt_path: Optional[str]) -> List[Dict[str, Any]]:
    if not srt_path or not os.path.exists(srt_path):
        return []
    text = Path(srt_path).read_text(encoding="utf-8", errors="ignore").lstrip("\\ufeff")
    blocks = re.split(r"\\r?\\n\\r?\\n+", text.strip())
    cues: List[Dict[str, Any]] = []
    time_re = re.compile(r"(\\d{2}):(\\d{2}):(\\d{2})[,.](\\d{3})\\s*-->\\s*(\\d{2}):(\\d{2}):(\\d{2})[,.](\\d{3})")

    def _sec(h: str, m: str, s: str, ms: str) -> float:
        return int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000.0

    for blk in blocks:
        lines = [ln.strip() for ln in blk.splitlines() if ln.strip()]
        if not lines:
            continue
        t_idx = next((i for i, ln in enumerate(lines) if time_re.search(ln)), -1)
        if t_idx < 0:
            continue
        m = time_re.search(lines[t_idx])
        if not m:
            continue
        st = _sec(m.group(1), m.group(2), m.group(3), m.group(4))
        en = _sec(m.group(5), m.group(6), m.group(7), m.group(8))
        body = " ".join(re.sub(r"<[^>]+>", "", ln) for ln in lines[t_idx + 1 :]).strip()
        if body:
            cues.append({
                "id": len(cues) + 1,
                "start": round(st, 3),
                "end": round(max(st + 0.1, en), 3),
                "text": body,
            })
    return cues


def _load_word_timestamps(json_path: Optional[str]) -> List[Dict[str, Any]]:
    """Loads word-level transcription.json locally in Python (never sent to Helium)."""
    if not json_path or not os.path.exists(json_path):
        return []
    try:
        data = json.loads(Path(json_path).read_text(encoding="utf-8", errors="ignore"))
    except Exception:
        return []
    words: List[Dict[str, Any]] = []
    if isinstance(data, dict):
        if isinstance(data.get("words"), list):
            raw_words = data["words"]
        elif isinstance(data.get("segments"), list):
            raw_words = []
            for seg in data["segments"]:
                if isinstance(seg, dict) and isinstance(seg.get("words"), list):
                    raw_words.extend(seg["words"])
        else:
            raw_words = []
    elif isinstance(data, list):
        raw_words = data
    else:
        raw_words = []
    for rw in raw_words:
        if not isinstance(rw, dict):
            continue
        st = rw.get("start")
        en = rw.get("end")
        tok = str(rw.get("word") or rw.get("text") or "").strip()
        if st is None or en is None:
            continue
        try:
            words.append({"word": tok, "start": round(float(st), 3), "end": round(float(en), 3)})
        except Exception:
            continue
    words.sort(key=lambda w: w["start"])
    return words


def _annotate_cues_with_acoustics(
    cues: List[Dict[str, Any]],
    rms_env: List[float],
    silences: List[Dict[str, float]],
    cuts: List[float],
    bin_sec: float = 0.25,
) -> List[Dict[str, Any]]:
    """Enriches each cue with compact acoustic & rhythm tags for Gemini Helium."""
    if not cues:
        return []
    cue_rms: List[float] = []
    cue_wpm: List[float] = []
    for c in cues:
        dur = max(0.25, c["end"] - c["start"])
        wc = max(1, len(c["text"].split()))
        cue_wpm.append((wc / dur) * 60.0)
        if rms_env:
            b0 = max(0, int(c["start"] / bin_sec))
            b1 = min(len(rms_env), max(b0 + 1, int(math.ceil(c["end"] / bin_sec))))
            seg = rms_env[b0:b1]
            cue_rms.append(sum(seg) / max(1, len(seg)))
        else:
            cue_rms.append(0.0)

    med_rms = statistics.median(cue_rms) if cue_rms and max(cue_rms) > 0 else 0.0
    med_wpm = statistics.median(cue_wpm) if cue_wpm else 130.0
    annotated: List[Dict[str, Any]] = []
    prev_end = 0.0
    prev_rms = med_rms
    for idx, c in enumerate(cues):
        tags: List[str] = []
        gap = max(0.0, c["start"] - prev_end)
        has_sil_before = any(abs(s["end"] - c["start"]) <= 0.45 or (s["start"] <= c["start"] <= s["end"]) for s in silences)
        if gap >= 0.65 or has_sil_before:
            tags.append(f"pause_before={gap:.1f}s")
        if any(abs(ct - c["start"]) <= 0.5 for ct in cuts):
            tags.append("scene_cut")
        rms_v = cue_rms[idx]
        if med_rms > 0:
            ratio = rms_v / med_rms
            if ratio <= 0.72:
                tags.append("soft")
            elif ratio >= 1.28:
                tags.append("loud")
            if prev_rms > 0 and (rms_v - prev_rms) / max(1e-5, prev_rms) <= -0.35:
                tags.append("energy_drop")
            elif prev_rms > 0 and (rms_v - prev_rms) / max(1e-5, prev_rms) >= 0.40:
                tags.append("energy_rise")
        wpm_v = cue_wpm[idx]
        if med_wpm > 0:
            if wpm_v <= med_wpm * 0.72:
                tags.append("slow")
            elif wpm_v >= med_wpm * 1.32:
                tags.append("fast")
        annotated.append({
            **c,
            "rms": round(rms_v, 5),
            "rms_ratio": round((rms_v / med_rms) if med_rms > 0 else 1.0, 2),
            "wpm": round(wpm_v, 1),
            "gap_before": round(gap, 2),
            "tags": tags,
        })
        prev_end = c["end"]
        prev_rms = rms_v
    return annotated


def _build_annotated_srt_digest(annotated_cues: List[Dict[str, Any]], max_cues: int = 360) -> str:
    if not annotated_cues:
        return "(No SRT provided - propose structural pacing beats only; leave callouts empty.)"
    if len(annotated_cues) <= max_cues:
        chosen = annotated_cues
    else:
        head_n = max_cues // 4
        tail_n = max_cues // 4
        mid_n = max_cues - head_n - tail_n
        mid_pool = annotated_cues[head_n : len(annotated_cues) - tail_n]
        step = max(1.0, len(mid_pool) / max(1, mid_n))
        mid_pick = [mid_pool[min(len(mid_pool) - 1, int(i * step))] for i in range(mid_n)]
        chosen = annotated_cues[:head_n] + mid_pick + annotated_cues[-tail_n:]
    lines: List[str] = []
    for c in chosen:
        tag_str = f" [{', '.join(c['tags'])}]" if c["tags"] else ""
        lines.append(f"#{c['id']} ({c['start']:.1f}-{c['end']:.1f}s){tag_str}: {c['text']}")
    return "\\n".join(lines)


def _resolve_gemini_api_key() -> str:
    env_key = (os.environ.get("GEMINI_API_KEY") or "").strip()
    if env_key:
        return env_key
    try:
        from google.colab import userdata  # type: ignore
        sec = (userdata.get("GEMINI_API_KEY") or "").strip()
        if sec:
            return sec
    except Exception:
        pass
    return ""


def _build_director_prompt(
    meta: Dict[str, Any],
    annotated_cues: List[Dict[str, Any]],
    silences: List[Dict[str, float]],
    cuts: List[float],
    speakers: List[Dict[str, Any]],
    title_hint: str,
    subtitle_hint: str,
    date_hint: str,
) -> str:
    dur = meta["duration"]
    srt_digest = _build_annotated_srt_digest(annotated_cues, max_cues=360)
    sil_str = ", ".join(f"{s['mid']:.1f}s" for s in silences[:45]) or "none"
    cut_str = ", ".join(f"{c:.1f}s" for c in cuts[:35]) or "none"
    side_str = ", ".join(f"{s['t']:.0f}s:{s['speaker_side']}(x={s['face_cx']:.2f})" for s in speakers[:45])

    return (
        "You are EnginePY's Film Director using Gemini Helium.\\n"
        "You are filling EMPTY stylized visual archetypes (same visual DNA, zero copied text)\\n"
        "for a NEW video. Every word, quote, topic, citation, and credit MUST come strictly\\n"
        "from THIS video's transcript and acoustic tags below.\\n"
        "IMPORTANT: Do NOT output guessed millisecond timestamps! Reference exact cue IDs\\n"
        "(cue_start_id, cue_end_id from '#ID' below). Python will snap exact word timings\\n"
        "locally from transcription.json + pauses + scene cuts.\\n"
        "Return STRICT JSON ONLY. No markdown fences.\\n\\n"
        "=== EMPTY STYLIZED ARCHETYPES ===\\n"
        "1. duality_split_slot: 14-deg slanted diagonal split pairing color against a zoomed B&W echo.\\n"
        "   - Use for the OPENING HOOK ('color_left_bw_right') and one LATE CLIMAX/SYNTHESIS turn\\n"
        "     ('bw_left_color_right'). Prefer cues with high contrast / tension / energy_rise.\\n"
        "2. monochrome_beat_slot: Full-frame silver B&W cutaway (total <= 30% of runtime).\\n"
        "   - Use for solemn, grave, reflective, or emotional moments (often tagged soft/slow/energy_drop/pause_before).\\n"
        "3. concept_callout_slot: Empty two-tier gold (#F1C553) headline + cream (#EFE2C6) kicker\\n"
        "   placed automatically opposite the speaker's face (Python decides left/right).\\n"
        "   - Populate strictly from THIS transcript in the EXACT SAME language.\\n"
        "   - headline <= 5 words, kicker 2-3 words, citation OPTIONAL (only if actually cited in the speech; else '').\\n"
        "   - Propose ranked candidates spaced generously apart; never place over a duality_split_slot.\\n"
        "4. credit_card_slot: Pure #000000 3-tier closing card (title, subtitle, date_line).\\n"
        "   - Use user hints if given; otherwise infer accurately from THIS transcript (leave date_line '' if unmentioned).\\n\\n"
        "=== HYBRID SCORING ===\\n"
        "On every beat proposal include scores: {intensity: 0-100, gravity: 0-100, contrast: 0-100}\\n"
        "and confidence: 0.0-1.0 so Python can rank conflicts and scale blur/glow intensity.\\n\\n"
        f"=== MEDIA & ACOUSTIC TELEMETRY ===\\n"
        f"Duration: {dur:.2f}s | {meta['width']}x{meta['height']} @ {meta['fps']}fps | Cues: {len(annotated_cues)}\\n"
        f"Speech Pauses (midpoints): {sil_str}\\n"
        f"Scene Cuts: {cut_str}\\n"
        f"Speaker Position Timeline: {side_str}\\n"
        f"User Hints -> title: {title_hint or '(infer)'} | subtitle: {subtitle_hint or '(infer)'} | date: {date_hint or '(none)'}\\n\\n"
        f"=== ANNOTATED SRT (#cue_id (start-end) [acoustic tags]: text) ===\\n{srt_digest}\\n\\n"
        "=== REQUIRED JSON SCHEMA ===\\n"
        "{\\n"
        '  "language": "en",\\n'
        '  "direction": "ltr",\\n'
        '  "topic_domain": "...",\\n'
        '  "emotional_arc": "...",\\n'
        '  "proposals": [\\n'
        '    {"id": "p1", "archetype": "duality_split_slot", "cue_start_id": 1, "cue_end_id": 3, "split_mode": "color_left_bw_right", "confidence": 0.92, "scores": {"intensity": 88, "gravity": 62, "contrast": 94}, "reason": "..."},\\n'
        '    {"id": "p2", "archetype": "monochrome_beat_slot", "cue_start_id": 12, "cue_end_id": 16, "confidence": 0.85, "scores": {"intensity": 55, "gravity": 91, "contrast": 70}, "reason": "..."},\\n'
        '    {"id": "p3", "archetype": "concept_callout_slot", "cue_start_id": 6, "cue_end_id": 8, "kicker": "...", "headline": "...", "citation": "", "confidence": 0.88, "scores": {"intensity": 74, "gravity": 68, "contrast": 80}, "reason": "..."}\\n'
        "  ],\\n"
        '  "credit_card": {"duration": 2.8, "title": "...", "subtitle": "...", "date_line": "..."}\\n'
        "}\\n"
    )


def _extract_json_block(text: str) -> Dict[str, Any]:
    cleaned = text.strip()
    cleaned = re.sub(r"^\\x60\\x60\\x60(?:json)?\\s*", "", cleaned)
    cleaned = re.sub(r"\\s*\\x60\\x60\\x60$", "", cleaned)
    try:
        return json.loads(cleaned)
    except Exception:
        m = re.search(r"\\{[\\s\\S]*\\}", cleaned)
        if not m:
            raise ValueError("Gemini Helium did not return valid JSON.")
        return json.loads(m.group(0))


def _call_gemini_helium(prompt: str, model_name: str) -> Dict[str, Any]:
    api_key = _resolve_gemini_api_key()
    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY not found in environment or Colab Secrets. "
            "Set GEMINI_API_KEY or pass --no-ai for local signal-driven dry run."
        )
    try:
        from google import genai  # type: ignore
    except ImportError as exc:
        raise RuntimeError("Missing google-genai SDK. Install: pip install -U google-genai") from exc

    client = genai.Client(api_key=api_key)
    last_err: Optional[Exception] = None
    for attempt in range(1, 4):
        try:
            if hasattr(client, "interactions") and hasattr(client.interactions, "create"):
                resp = client.interactions.create(
                    model=model_name,
                    input=prompt,
                    system_instruction=(
                        "You are a precise cinematic film editor filling typed empty templates. "
                        "Always respond with valid JSON matching the exact schema."
                    ),
                    response_format={"type": "text", "mime_type": "application/json"},
                    store=False,
                )
                raw = getattr(resp, "output_text", None) or ""
                if raw.strip():
                    return _extract_json_block(raw)
            resp2 = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config={"response_mime_type": "application/json"},
            )
            return _extract_json_block(getattr(resp2, "text", None) or "")
        except Exception as err:
            last_err = err
            if attempt < 3:
                wait_s = 1.5 * attempt
                print(f"[ENGINEPY/HELIUM] Retry {attempt}/2 after: {err} (wait {wait_s:.1f}s)")
                time.sleep(wait_s)
    raise RuntimeError(f"Gemini Helium failed after retries: {last_err}")


def _build_signal_heuristic_proposals(
    annotated_cues: List[Dict[str, Any]],
    duration: float,
    title_hint: str,
    subtitle_hint: str,
    date_hint: str,
) -> Dict[str, Any]:
    """Signal-driven --no-ai fallback (anchors to real pauses, energy drops, and scene cuts)."""
    proposals: List[Dict[str, Any]] = []
    if not annotated_cues:
        return {
            "language": "en",
            "direction": "ltr",
            "topic_domain": "unknown_no_transcript",
            "emotional_arc": "No SRT provided; acoustic/scene pacing only.",
            "proposals": [],
            "credit_card": {"duration": 2.8, "title": title_hint.strip(), "subtitle": subtitle_hint.strip(), "date_line": date_hint.strip()},
        }

    # 1. Opening hook duality split anchored to opening cues (~3-7s)
    intro_end_id = annotated_cues[0]["id"]
    for c in annotated_cues[:6]:
        intro_end_id = c["id"]
        if c["end"] >= 4.0:
            break
    proposals.append({
        "id": "h_intro_split",
        "archetype": "duality_split_slot",
        "cue_start_id": annotated_cues[0]["id"],
        "cue_end_id": intro_end_id,
        "split_mode": "color_left_bw_right",
        "confidence": 0.78,
        "scores": {"intensity": 82, "gravity": 58, "contrast": 86},
        "reason": "Signal-driven opening hook duality",
    })

    # 2. Monochrome beat on the strongest pause + soft/slow/energy_drop cue cluster
    mono_candidates = [
        c for c in annotated_cues
        if c["start"] > 6.5 and c["end"] < duration - 6.0
        and any(t in c["tags"] for t in ("soft", "slow", "energy_drop", "pause_before"))
    ]
    if mono_candidates:
        best_mono = min(mono_candidates, key=lambda c: c["rms_ratio"] - (0.25 if "pause_before" in " ".join(c["tags"]) else 0.0))
        start_idx = max(0, best_mono["id"] - 1)
        end_idx = min(len(annotated_cues) - 1, start_idx + 1)
        proposals.append({
            "id": "h_mono_1",
            "archetype": "monochrome_beat_slot",
            "cue_start_id": annotated_cues[start_idx]["id"],
            "cue_end_id": annotated_cues[end_idx]["id"],
            "confidence": 0.72,
            "scores": {"intensity": 52, "gravity": 86, "contrast": 66},
            "reason": f"Selected from acoustic drop tags: {', '.join(best_mono['tags']) or 'low RMS'}",
        })

    # 3. Late climax split anchored to highest energy_rise / loud cue in final 35%
    late_cues = [c for c in annotated_cues if c["start"] >= duration * 0.65 and c["end"] <= duration - 2.5]
    if late_cues:
        climax = max(late_cues, key=lambda c: c["rms_ratio"] + (0.35 if "energy_rise" in c["tags"] else 0.0))
        c_idx = climax["id"] - 1
        c_end = min(len(annotated_cues) - 1, c_idx + 1)
        proposals.append({
            "id": "h_climax_split",
            "archetype": "duality_split_slot",
            "cue_start_id": annotated_cues[c_idx]["id"],
            "cue_end_id": annotated_cues[c_end]["id"],
            "split_mode": "bw_left_color_right",
            "confidence": 0.76,
            "scores": {"intensity": 90, "gravity": 74, "contrast": 92},
            "reason": f"Late acoustic peak (rms_ratio={climax['rms_ratio']})",
        })

    # 4. Dynamic concept callout proposals from high-density cues
    call_idx = 0
    for c in annotated_cues:
        words = c["text"].split()
        if len(words) < 4 or c["start"] < 6.0 or c["end"] > duration - 4.0:
            continue
        call_idx += 1
        proposals.append({
            "id": f"h_call_{call_idx}",
            "archetype": "concept_callout_slot",
            "cue_start_id": c["id"],
            "cue_end_id": c["id"],
            "kicker": " ".join(words[:2]),
            "headline": " ".join(words[2:6]),
            "citation": "",
            "confidence": 0.64,
            "scores": {"intensity": 68, "gravity": 62, "contrast": 72},
            "reason": "Heuristic cue extraction (--no-ai)",
        })
        if call_idx >= 8:
            break

    is_rtl = any(_has_rtl(c["text"]) for c in annotated_cues[:30])
    return {
        "language": "rtl" if is_rtl else "en",
        "direction": "rtl" if is_rtl else "ltr",
        "topic_domain": "general_spoken_word",
        "emotional_arc": "Signal-driven heuristic plan (run with Gemini Helium for semantic selection).",
        "proposals": proposals,
        "credit_card": {
            "duration": 2.8,
            "title": title_hint.strip(),
            "subtitle": subtitle_hint.strip(),
            "date_line": date_hint.strip(),
        },
    }


def _snap_time(
    t: float,
    silences: List[Dict[str, float]],
    cuts: List[float],
    pause_tol: float = SNAP_TOLERANCE_SEC,
    cut_tol: float = CUT_SNAP_TOLERANCE_SEC,
) -> Tuple[float, str]:
    best_t = t
    best_d = 1e9
    best_src = "none"
    for ct in cuts:
        d = abs(ct - t)
        if d <= cut_tol and d < best_d:
            best_d = d
            best_t = ct
            best_src = "scene_cut"
    for s in silences:
        d = abs(s["mid"] - t)
        if d <= pause_tol and d < best_d:
            best_d = d
            best_t = s["mid"]
            best_src = "pause"
    return round(best_t, 3), best_src


def _resolve_cue_window_to_ms(
    cue_start_id: int,
    cue_end_id: int,
    cue_map: Dict[int, Dict[str, Any]],
    words: List[Dict[str, Any]],
    duration: float,
) -> Tuple[float, float, str]:
    c_start = cue_map.get(cue_start_id)
    c_end = cue_map.get(cue_end_id) or c_start
    if not c_start or not c_end:
        return 0.0, min(duration, 4.0), "srt_cue"
    st = float(c_start["start"])
    en = float(c_end["end"])
    if en < st:
        st, en = en, st
    snapped_by = "srt_cue"
    if words:
        in_win = [w for w in words if w["end"] >= st - 0.35 and w["start"] <= en + 0.35]
        if in_win:
            st = float(in_win[0]["start"])
            en = float(in_win[-1]["end"])
            snapped_by = "transcription_json"
    return round(max(0.0, st), 3), round(min(duration, max(st + 0.5, en)), 3), snapped_by


def _clamp_scores(raw: Any) -> Dict[str, int]:
    d = raw if isinstance(raw, dict) else {}
    def _c(k: str, fb: int) -> int:
        try:
            return max(0, min(100, int(round(float(d.get(k, fb))))))
        except Exception:
            return fb
    return {"intensity": _c("intensity", 65), "gravity": _c("gravity", 60), "contrast": _c("contrast", 65)}


def _overlaps(a0: float, a1: float, b0: float, b1: float, pad: float = 0.0) -> bool:
    return not ((a1 + pad) <= b0 or (b1 + pad) <= a0)


def _solve_and_snap_plan(
    raw_dir: Dict[str, Any],
    meta: Dict[str, Any],
    annotated_cues: List[Dict[str, Any]],
    words: List[Dict[str, Any]],
    silences: List[Dict[str, float]],
    cuts: List[float],
    speakers: List[Dict[str, Any]],
    model_name: str,
    mode: str,
    include_bumper: bool,
    brand_bg_hex: str,
    brand_accent_hex: str,
    brand_logo_path: str,
) -> Dict[str, Any]:
    dur = meta["duration"]
    cue_map = {c["id"]: c for c in annotated_cues}
    proposals = [p for p in (raw_dir.get("proposals") or []) if isinstance(p, dict)]

    audit = {
        "bw_share_pct": 0.0,
        "dropped_overlaps": 0,
        "dropped_cooldowns": 0,
        "dropped_short": 0,
        "dropped_bw_cap": 0,
        "snapped_to_words": 0,
        "snapped_to_pauses": 0,
        "snapped_to_cuts": 0,
        "notes": [],
    }
    rejected: List[Dict[str, Any]] = []

    def _note_snap(src: str):
        if src == "transcription_json":
            audit["snapped_to_words"] += 1
        elif src == "pause":
            audit["snapped_to_pauses"] += 1
        elif src == "scene_cut":
            audit["snapped_to_cuts"] += 1

    # Priority 1: Resolve duality_split_slot (highest confidence first, max 2)
    splits: List[Dict[str, Any]] = []
    split_props = sorted(
        [p for p in proposals if p.get("archetype") == "duality_split_slot"],
        key=lambda p: float(p.get("confidence", 0.5)),
        reverse=True,
    )
    for p in split_props:
        if len(splits) >= 2:
            rejected.append({"id": str(p.get("id", "")), "archetype": "duality_split_slot", "reason": "max_2_splits"})
            continue
        st, en, src = _resolve_cue_window_to_ms(int(p.get("cue_start_id", 1)), int(p.get("cue_end_id", 1)), cue_map, words, dur)
        _note_snap(src)
        st_s, st_src = _snap_time(st, silences, cuts)
        en_s, en_src = _snap_time(en, silences, cuts)
        if st_src != "none":
            st = st_s
            _note_snap(st_src)
        if en_src != "none":
            en = en_s
            _note_snap(en_src)
        if en - st < MIN_SPLIT_DUR:
            en = min(dur, st + MIN_SPLIT_DUR)
        if any(_overlaps(st, en, sp["start"], sp["end"], pad=2.0) for sp in splits):
            audit["dropped_overlaps"] += 1
            rejected.append({"id": str(p.get("id", "")), "archetype": "duality_split_slot", "reason": "overlaps_existing_split"})
            continue
        smode = str(p.get("split_mode") or "color_left_bw_right")
        if smode not in ("color_left_bw_right", "bw_left_color_right"):
            smode = "color_left_bw_right"
        scores = _clamp_scores(p.get("scores"))
        splits.append({
            "id": str(p.get("id") or f"split_{len(splits)+1}"),
            "archetype": "duality_split_slot",
            "start": round(st, 3),
            "end": round(en, 3),
            "mode": smode,
            "echo_zoom": round(min(1.42, max(1.16, ECHO_ZOOM + (scores["contrast"] - 70) * 0.002)), 2),
            "focus_face_cx": round(_median_face_cx_in_range(speakers, st, en), 3),
            "snapped_by": en_src if en_src != "none" else src,
            "confidence": round(float(p.get("confidence", 0.7)), 2),
            "scores": scores,
            "reason": str(p.get("reason") or ""),
        })
    splits.sort(key=lambda s: s["start"])

    # Priority 2: Resolve monochrome_beat_slot (respects no-overlap with splits & <=30% runtime cap)
    bw_segs: List[Dict[str, Any]] = []
    bw_total = 0.0
    bw_props = sorted(
        [p for p in proposals if p.get("archetype") == "monochrome_beat_slot"],
        key=lambda p: (float(p.get("confidence", 0.5)), (_clamp_scores(p.get("scores"))["gravity"])),
        reverse=True,
    )
    for p in bw_props:
        st, en, src = _resolve_cue_window_to_ms(int(p.get("cue_start_id", 1)), int(p.get("cue_end_id", 1)), cue_map, words, dur)
        _note_snap(src)
        st_s, st_src = _snap_time(st, silences, cuts)
        en_s, en_src = _snap_time(en, silences, cuts)
        if st_src != "none":
            st = st_s
            _note_snap(st_src)
        if en_src != "none":
            en = en_s
            _note_snap(en_src)
        if en - st < MIN_BW_DUR:
            audit["dropped_short"] += 1
            rejected.append({"id": str(p.get("id", "")), "archetype": "monochrome_beat_slot", "reason": f"shorter_than_{MIN_BW_DUR}s"})
            continue
        if any(_overlaps(st, en, sp["start"], sp["end"], pad=0.8) for sp in splits) or any(_overlaps(st, en, b["start"], b["end"], pad=1.0) for b in bw_segs):
            audit["dropped_overlaps"] += 1
            rejected.append({"id": str(p.get("id", "")), "archetype": "monochrome_beat_slot", "reason": "overlaps_split_or_bw"})
            continue
        if (bw_total + (en - st)) > dur * MAX_BW_SHARE:
            audit["dropped_bw_cap"] += 1
            rejected.append({"id": str(p.get("id", "")), "archetype": "monochrome_beat_slot", "reason": "exceeds_30pct_bw_cap"})
            continue
        bw_segs.append({
            "id": str(p.get("id") or f"bw_{len(bw_segs)+1}"),
            "archetype": "monochrome_beat_slot",
            "start": round(st, 3),
            "end": round(en, 3),
            "snapped_by": st_src if st_src != "none" else src,
            "confidence": round(float(p.get("confidence", 0.7)), 2),
            "scores": _clamp_scores(p.get("scores")),
            "reason": str(p.get("reason") or ""),
        })
        bw_total += (en - st)
    bw_segs.sort(key=lambda b: b["start"])
    audit["bw_share_pct"] = round((bw_total / max(0.01, dur)) * 100.0, 1)

    # Priority 3: Resolve concept_callout_slot (never overlaps splits, cooldown enforced, opposite speaker face)
    callouts: List[Dict[str, Any]] = []
    call_props = sorted(
        [p for p in proposals if p.get("archetype") == "concept_callout_slot"],
        key=lambda p: float(p.get("confidence", 0.5)),
        reverse=True,
    )
    for p in call_props:
        headline = str(p.get("headline") or "").strip()
        if not headline:
            continue
        st, en, src = _resolve_cue_window_to_ms(int(p.get("cue_start_id", 1)), int(p.get("cue_end_id", 1)), cue_map, words, dur)
        _note_snap(src)
        if en - st < MIN_CALLOUT_DUR:
            en = min(dur - 0.5, st + max(MIN_CALLOUT_DUR, 3.6))
        if en - st > 7.5:
            en = st + 7.5
        if any(_overlaps(st, en, sp["start"], sp["end"], pad=0.6) for sp in splits):
            audit["dropped_overlaps"] += 1
            rejected.append({"id": str(p.get("id", "")), "archetype": "concept_callout_slot", "reason": "overlaps_duality_split"})
            continue
        if any(abs(st - c["start"]) < CALLOUT_COOLDOWN_SEC or _overlaps(st, en, c["start"], c["end"], pad=2.0) for c in callouts):
            audit["dropped_cooldowns"] += 1
            rejected.append({"id": str(p.get("id", "")), "archetype": "concept_callout_slot", "reason": f"cooldown_{CALLOUT_COOLDOWN_SEC}s"})
            continue
        prev_side = None
        if callouts:
            nearest_c = min(callouts, key=lambda c: abs(c["start"] - st))
            prev_side = nearest_c["side"]
        sp_side, sp_cx = _dominant_side_at(speakers, (st + en) * 0.5, prev_side)
        call_side = "left" if sp_side == "right" else "right"
        kicker = str(p.get("kicker") or "").strip()
        citation = str(p.get("citation") or "").strip()
        direction = "rtl" if _has_rtl(f"{kicker} {headline} {citation}") else "ltr"
        callouts.append({
            "id": str(p.get("id") or f"call_{len(callouts)+1}"),
            "archetype": "concept_callout_slot",
            "start": round(st, 3),
            "end": round(en, 3),
            "cue_start_id": int(p.get("cue_start_id", 1)),
            "cue_end_id": int(p.get("cue_end_id", 1)),
            "snapped_by": src,
            "kicker": kicker,
            "headline": headline,
            "citation": citation,
            "side": call_side,
            "face_cx": round(sp_cx, 3),
            "direction": direction,
            "confidence": round(float(p.get("confidence", 0.7)), 2),
            "scores": _clamp_scores(p.get("scores")),
            "reason": str(p.get("reason") or ""),
        })
    callouts.sort(key=lambda c: c["start"])

    # Priority 4: Synthesize ramped whip-focus blur dissolves at every split/B&W boundary
    dissolves: List[Dict[str, Any]] = []
    def _add_dissolve(t_raw: float, trig: str, intensity: int, seg_dur: float):
        if t_raw <= 0.35 or t_raw >= dur - 0.35:
            return
        t_s, t_src = _snap_time(t_raw, silences, cuts, pause_tol=0.35, cut_tol=0.55)
        if t_src != "none":
            _note_snap(t_src)
        if any(abs(t_s - d["at"]) < 1.2 for d in dissolves):
            return
        sigma = max(14, min(30, int(round(16 + (intensity / 100.0) * 12))))
        base_dur = max(0.32, min(0.55, round(seg_dur * 0.11, 2)))
        adapt_dur = min(0.34, base_dur) if t_src == "scene_cut" else base_dur
        dissolves.append({
            "at": round(t_s, 3),
            "dur": round(adapt_dur, 2),
            "sigma": sigma,
            "snapped_by": t_src if t_src != "none" else "boundary",
            "trigger": trig,
        })

    for sp in splits:
        s_dur = max(0.5, sp["end"] - sp["start"])
        _add_dissolve(sp["start"], f"{sp['id']}_in", sp["scores"]["intensity"], s_dur)
        _add_dissolve(sp["end"], f"{sp['id']}_out", sp["scores"]["intensity"], s_dur)
    for bw in bw_segs:
        b_dur = max(0.5, bw["end"] - bw["start"])
        _add_dissolve(bw["start"], f"{bw['id']}_in", bw["scores"]["gravity"], b_dur)
        _add_dissolve(bw["end"], f"{bw['id']}_out", bw["scores"]["gravity"], b_dur)
    dissolves.sort(key=lambda d: d["at"])

    # Credit card & optional user-brand bumper (zero leaked defaults)
    cc_raw = raw_dir.get("credit_card") or {}
    cc_title = str(cc_raw.get("title") or "").strip()
    cc_sub = str(cc_raw.get("subtitle") or "").strip()
    cc_date = str(cc_raw.get("date_line") or "").strip()
    cc_dir = "rtl" if _has_rtl(f"{cc_title} {cc_sub} {cc_date}") else "ltr"

    all_text = " ".join([c["headline"] + " " + c["kicker"] for c in callouts] + [cc_title, cc_sub])
    direction = str(raw_dir.get("direction") or ("rtl" if _has_rtl(all_text) else "ltr")).lower()
    if direction not in ("rtl", "ltr"):
        direction = "rtl" if _has_rtl(all_text) else "ltr"

    if words:
        audit["notes"].append(f"Word-level transcription.json active ({len(words)} words kept local, never sent to Helium).")
    else:
        audit["notes"].append("No transcription.json provided; timings snapped to SRT cues + pauses/cuts.")

    return {
        "schema_version": SCHEMA_VERSION,
        "generator": "EnginePY",
        "model": model_name,
        "mode": mode,
        "media": {
            **meta,
            "silence_count": len(silences),
            "scene_cut_count": len(cuts),
            "cue_count": len(annotated_cues),
            "word_count": len(words),
        },
        "profile": {
            "language": str(raw_dir.get("language") or ("rtl" if direction == "rtl" else "en")),
            "direction": direction,
            "topic_domain": str(raw_dir.get("topic_domain") or "general"),
            "emotional_arc": str(raw_dir.get("emotional_arc") or ""),
        },
        "archetypes": {name: {"empty_slot": True, "style_locked": True} for name in ARCHETYPE_LIST},
        "timeline": {
            "split_screen_segments": splits,
            "bw_segments": bw_segs,
            "gold_callouts": callouts,
            "blur_dissolves": dissolves,
            "credit_card": {
                "archetype": "credit_card_slot",
                "enabled": bool(cc_title),
                "duration": max(1.5, min(5.0, float(cc_raw.get("duration", 2.8)))),
                "title": cc_title,
                "subtitle": cc_sub,
                "date_line": cc_date,
                "direction": cc_dir,
            },
            "brand_bumper": {
                "archetype": "brand_bumper_slot",
                "enabled": bool(include_bumper),
                "duration": 2.4,
                "bg_hex": brand_bg_hex,
                "accent_hex": brand_accent_hex,
                "logo_path": brand_logo_path,
            },
        },
        "rejected_proposals": rejected,
        "audit": audit,
    }


def _print_dry_run_summary(plan: Dict[str, Any]):
    tl = plan["timeline"]
    aud = plan["audit"]
    prof = plan["profile"]
    print("=" * 68)
    print(f"[ENGINEPY] Plan Ready ({plan['schema_version']} | mode={plan['mode']} | model={plan['model']})")
    print(f"  Profile : domain={prof['topic_domain']} | lang={prof['language']} | dir={prof['direction']}")
    if prof.get("emotional_arc"):
        print(f"  Arc     : {prof['emotional_arc']}")
    print(f"  Media   : {plan['media']['width']}x{plan['media']['height']} @ {plan['media']['fps']}fps | {plan['media']['duration']:.1f}s")
    print(f"  Signals : {plan['media']['silence_count']} pauses | {plan['media']['scene_cut_count']} cuts | {plan['media']['cue_count']} cues | {plan['media']['word_count']} local words")
    print(f"  Splits  : {len(tl['split_screen_segments'])} | B&W: {len(tl['bw_segments'])} ({aud['bw_share_pct']}%) | Callouts: {len(tl['gold_callouts'])} | Dissolves: {len(tl['blur_dissolves'])}")
    print(f"  Snaps   : words={aud['snapped_to_words']} | pauses={aud['snapped_to_pauses']} | cuts={aud['snapped_to_cuts']}")
    print(f"  Pruned  : overlaps={aud['dropped_overlaps']} | cooldowns={aud['dropped_cooldowns']} | short={aud['dropped_short']} | bw_cap={aud['dropped_bw_cap']}")
    for s in tl["split_screen_segments"]:
        print(f"    [SPLIT]   {s['start']:6.2f}s -> {s['end']:6.2f}s | {s['mode']} | face_cx={s['focus_face_cx']:.2f} | zoom={s['echo_zoom']}")
    for b in tl["bw_segments"]:
        print(f"    [B&W]     {b['start']:6.2f}s -> {b['end']:6.2f}s | gravity={b['scores']['gravity']}")
    for c in tl["gold_callouts"]:
        print(f"    [CALLOUT] {c['start']:6.2f}s -> {c['end']:6.2f}s | side={c['side']:5s} ({c['direction']}) | {c['kicker']} / {c['headline']}")
    if tl["credit_card"]["enabled"]:
        print(f"    [CREDIT]  {tl['credit_card']['duration']:.1f}s | {tl['credit_card']['title']} | {tl['credit_card']['subtitle']}")
    print("=" * 68)


def _fmt_ass_time(sec: float) -> str:
    sec = max(0.0, sec)
    cs = int(round(sec * 100)) % 100
    total_s = int(round(sec * 100)) // 100
    return f"{total_s // 3600}:{(total_s // 60) % 60:02d}:{total_s % 60:02d}.{cs:02d}"


def _detect_font_for_text(sample_text: str) -> str:
    is_rtl = _has_rtl(sample_text)
    candidates = (
        ["Vazirmatn", "Vazir", "B Nazanin", "IRANSans", "Noto Sans Arabic", "DejaVu Sans", "Tahoma"]
        if is_rtl
        else ["Inter", "Montserrat", "Noto Sans", "DejaVu Sans", "Liberation Sans", "Arial"]
    )
    try:
        out = subprocess.check_output(["fc-list", ":", "family"], text=True, errors="ignore")
        low = out.lower()
        for name in candidates:
            if name.lower() in low:
                return name
    except Exception:
        pass
    return "Vazirmatn" if is_rtl else "DejaVu Sans"


def _wrap_callout_lines(text: str, max_chars: int) -> List[str]:
    words = (text or "").strip().split()
    if not words:
        return []
    lines: List[str] = []
    cur = words[0]
    for wd in words[1:]:
        if len(cur) + 1 + len(wd) <= max_chars:
            cur = cur + " " + wd
        else:
            lines.append(cur)
            cur = wd
    lines.append(cur)
    return lines[:3]


def _write_callouts_ass(out_path: str, w: int, h: int, bar_h: int, callouts: List[Dict[str, Any]], font_name: str) -> str:
    active_h = h - bar_h * 2
    base_head_sz = max(24, int(round((w * 0.070) if h > w else (active_h * 0.118))))
    margin_x = int(round(w * 0.055))
    cy = int(round(bar_h + active_h * 0.43))

    lines = [
        "[Script Info]",
        "; Generated by EnginePY (enginepy.v1 Phase 2 calibrated)",
        "ScriptType: v4.00+",
        f"PlayResX: {w}",
        f"PlayResY: {h}",
        "WrapStyle: 2",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: GoldHead,{font_name},{base_head_sz},&H0053C5F1,&H000000FF,&H20040C14,&HA0000000,-1,0,0,0,100,100,0,0,1,2.0,3.2,5,10,10,10,1",
        f"Style: CreamKick,{font_name},{max(14, int(round(base_head_sz * 0.46)))},&H00C6E2EF,&H000000FF,&H28040C14,&H90000000,0,0,0,0,100,100,0,0,1,1.4,2.2,5,10,10,10,1",
        f"Style: CiteLine,{font_name},{max(12, int(round(base_head_sz * 0.36)))},&H38C6E2EF,&H000000FF,&H28040C14,&H88000000,0,0,0,0,100,100,0,0,1,1.2,1.8,5,10,10,10,1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    for c in callouts:
        s_t = _fmt_ass_time(c["start"])
        e_t = _fmt_ass_time(c["end"])
        is_left = c["side"] == "left"
        an = 4 if is_left else 6
        px = margin_x if is_left else (w - margin_x)
        face_cx = float(c.get("face_cx", 0.70 if is_left else 0.30))
        safe_ratio = (face_cx - 0.11) if is_left else ((1.0 - face_cx) - 0.11)
        safe_w = max(w * 0.30, min(w * 0.44, w * safe_ratio))

        raw_head = str(c.get("headline") or "").strip()
        is_rtl = _has_rtl(raw_head) or str(c.get("direction") or "") == "rtl"
        # Average glyph width factor is slightly wider for bold Arabic/Persian display faces
        char_w_factor = 0.56 if is_rtl else 0.52
        est_max_chars = max(11, int(safe_w / max(1.0, base_head_sz * char_w_factor)))
        wrapped = _wrap_callout_lines(raw_head, est_max_chars)
        longest = max((len(ln) for ln in wrapped), default=1)
        fit_sz = min(base_head_sz, max(18, int(round(safe_w / max(1.0, longest * char_w_factor)))))
        kick_sz = max(13, int(round(fit_sz * 0.48)))
        cite_sz = max(12, int(round(fit_sz * 0.38)))
        line_count = max(1, len(wrapped))
        head_block_h = line_count * fit_sz * 1.18
        head_text = "\\\\N".join(wrapped)
        rtl_prefix = "\\u202b" if is_rtl else ""
        rtl_suffix = "\\u202c" if is_rtl else ""
        head_ass = f"{rtl_prefix}{head_text}{rtl_suffix}"

        if c.get("kicker"):
            k_y = int(round(cy - head_block_h * 0.5 - kick_sz * 0.85))
            k_txt = f"{rtl_prefix}{str(c['kicker']).strip()}{rtl_suffix}"
            lines.append(f"Dialogue: 2,{s_t},{e_t},CreamKick,,0,0,0,,{{\\an{an}\\fs{kick_sz}\\pos({px},{k_y})\\fad(320,280)}}{k_txt}")
        lines.append(f"Dialogue: 3,{s_t},{e_t},GoldHead,,0,0,0,,{{\\an{an}\\fs{fit_sz}\\pos({px},{cy})\\blur0.7\\fad(320,280)}}{head_ass}")
        if c.get("citation"):
            c_y = int(round(cy + head_block_h * 0.5 + cite_sz * 0.90))
            c_txt = f"{rtl_prefix}{str(c['citation']).strip()}{rtl_suffix}"
            lines.append(f"Dialogue: 2,{s_t},{e_t},CiteLine,,0,0,0,,{{\\an{an}\\fs{cite_sz}\\pos({px},{c_y})\\fad(320,280)}}{c_txt}")
    Path(out_path).write_text("\\n".join(lines) + "\\n", encoding="utf-8")
    return out_path


def _write_diagonal_masks(out_mask_png: str, out_seam_png: str, w: int, h: int, angle_deg: float) -> Tuple[str, str]:
    half_shift = (h * 0.5) * math.tan(math.radians(angle_deg))
    top_x = w * 0.5 + half_shift
    bot_x = w * 0.5 - half_shift
    try:
        from PIL import Image, ImageDraw, ImageFilter  # type: ignore

        mask = Image.new("L", (w, h), 0)
        ImageDraw.Draw(mask).polygon([(top_x, 0), (w, 0), (w, h), (bot_x, h)], fill=255)
        mask.save(out_mask_png)
        seam = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        seam_w = max(6, int(round(w * 0.008)))
        ImageDraw.Draw(seam).line([(top_x, 0), (bot_x, h)], fill=(0, 0, 0, 225), width=seam_w)
        seam.filter(ImageFilter.GaussianBlur(radius=max(3, seam_w * 0.65))).save(out_seam_png)
        return out_mask_png, out_seam_png
    except ImportError:
        slope = (bot_x - top_x) / max(1.0, float(h))
        seam_w = max(4.0, w * 0.006)
        _run([
            "ffmpeg", "-y", "-v", "error",
            "-f", "lavfi", "-i", f"color=c=black:s={w}x{h}:d=0.04",
            "-vf", f"format=gray,geq=lum='if(gte(X,{top_x:.2f}+({slope:.6f})*Y),255,0)'",
            "-frames:v", "1", out_mask_png,
        ])
        _run([
            "ffmpeg", "-y", "-v", "error",
            "-f", "lavfi", "-i", f"color=c=black@0.0:s={w}x{h}:d=0.04",
            "-vf", f"format=rgba,geq=r='0':g='0':b='0':a='if(lte(abs(X-({top_x:.2f}+({slope:.6f})*Y)),{seam_w:.2f}),220,0)',gblur=sigma={max(2.0, seam_w * 0.6):.1f}",
            "-frames:v", "1", out_seam_png,
        ])
        return out_mask_png, out_seam_png


def _pick_video_encoder() -> List[str]:
    try:
        out = subprocess.check_output(["ffmpeg", "-hide_banner", "-encoders"], text=True, errors="ignore")
        if "h264_nvenc" in out:
            test = subprocess.run(
                ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=black:s=128x128:d=0.1", "-c:v", "h264_nvenc", "-f", "null", "-"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            if test.returncode == 0:
                print("[ENCODER] Using GPU h264_nvenc (fast mode)")
                return ["-c:v", "h264_nvenc", "-preset", "p5", "-cq", "23", "-pix_fmt", "yuv420p"]
    except Exception:
        pass
    print("[ENCODER] Using CPU libx264 (film-quality CRF 21)")
    return ["-c:v", "libx264", "-preset", "medium", "-crf", "21", "-tune", "film", "-pix_fmt", "yuv420p"]


def _between_expr(segs: List[Dict[str, Any]]) -> str:
    return "+".join(f"between(t,{s['start']:.3f},{s['end']:.3f})" for s in segs) if segs else "0"


def _render_credit_card(out_mp4: str, w: int, h: int, fps: float, cc: Dict[str, Any], font_name: str, v_enc: List[str], scratch: Path) -> str:
    dur = float(cc.get("duration", 2.8))
    title_sz = max(26, int(round((w if h > w else h) * 0.068)))
    sub_sz = max(16, int(round(title_sz * 0.52)))
    date_sz = max(14, int(round(title_sz * 0.40)))
    ass_p = scratch / "enginepy_credit.ass"
    lines = [
        "[Script Info]", "ScriptType: v4.00+", f"PlayResX: {w}", f"PlayResY: {h}", "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: CT,{font_name},{title_sz},&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,20,20,20,1",
        f"Style: CS,{font_name},{sub_sz},&H20FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,20,20,20,1",
        f"Style: CD,{font_name},{date_sz},&H50FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,20,20,20,1",
        "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
        f"Dialogue: 0,0:00:00.00,{_fmt_ass_time(dur)},CT,,0,0,0,,{{\\an5\\pos({w//2},{int(h*0.455)})\\fad(450,450)}}{cc['title']}",
    ]
    if cc.get("subtitle"):
        lines.append(f"Dialogue: 0,0:00:00.00,{_fmt_ass_time(dur)},CS,,0,0,0,,{{\\an5\\pos({w//2},{int(h*0.528)})\\fad(500,450)}}{cc['subtitle']}")
    if cc.get("date_line"):
        lines.append(f"Dialogue: 0,0:00:00.00,{_fmt_ass_time(dur)},CD,,0,0,0,,{{\\an5\\pos({w//2},{int(h*0.585)})\\fad(550,450)}}{cc['date_line']}")
    ass_p.write_text("\\n".join(lines) + "\\n", encoding="utf-8")
    esc = str(ass_p).replace("\\\\", "/").replace(":", "\\\\:")
    _run([
        "ffmpeg", "-y", "-v", "error",
        "-f", "lavfi", "-i", f"color=c=black:s={w}x{h}:r={fps}:d={dur:.2f}",
        "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
        "-vf", f"ass='{esc}',format=yuv420p", "-t", f"{dur:.2f}", *v_enc, "-c:a", "aac", "-b:a", "128k", "-shortest", out_mp4,
    ])
    return out_mp4


def _render_brand_bumper(out_mp4: str, w: int, h: int, fps: float, bb: Dict[str, Any], v_enc: List[str], scratch: Path) -> str:
    from PIL import Image, ImageDraw  # type: ignore

    dur = float(bb.get("duration", 2.4))
    bg = _parse_hex_rgb(str(bb.get("bg_hex") or "#16202A"), DEFAULT_BRAND_BG)
    acc = _parse_hex_rgb(str(bb.get("accent_hex") or "#F1C553"), DEFAULT_BRAND_ACCENT)
    logo_path = str(bb.get("logo_path") or "")
    png_p = scratch / "enginepy_bumper.png"
    img = Image.new("RGB", (w, h), bg)
    if logo_path and os.path.exists(logo_path):
        logo = Image.open(logo_path).convert("RGBA")
        max_d = int(min(w, h) * 0.42)
        logo.thumbnail((max_d, max_d))
        img.paste(logo, ((w - logo.width) // 2, (h - logo.height) // 2), logo)
    else:
        draw = ImageDraw.Draw(img)
        cx, cy, rw = w // 2, h // 2, int(min(w, h) * 0.24)
        lw = max(4, int(min(w, h) * 0.012))
        draw.rectangle([cx - rw, cy - rw, cx + rw, cy + rw], outline=acc, width=lw)
        ir = int(rw * 0.58)
        draw.ellipse([cx - ir, cy - ir, cx + ir, cy + ir], outline=acc, width=lw)
    img.save(png_p)
    _run([
        "ffmpeg", "-y", "-v", "error", "-loop", "1", "-t", f"{dur:.2f}", "-i", str(png_p),
        "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
        "-vf", f"fade=t=in:st=0:d=0.35,fade=t=out:st={max(0.5, dur-0.45):.2f}:d=0.45,format=yuv420p",
        "-r", str(fps), "-t", f"{dur:.2f}", *v_enc, "-c:a", "aac", "-b:a", "128k", "-shortest", out_mp4,
    ])
    return out_mp4


def _render_from_plan(video_path: str, output_path: str, plan: Dict[str, Any], bg_music_path: Optional[str], bgm_vol: float) -> str:
    meta = plan["media"]
    tl = plan["timeline"]
    w, h, fps, dur = meta["width"], meta["height"], meta["fps"], meta["duration"]
    bar_h = int(round(h * (BAR_RATIO_9X16 if h > w else BAR_RATIO_16X9)))
    sample_text = " ".join([c.get("headline", "") + " " + c.get("kicker", "") for c in tl["gold_callouts"]] + [tl["credit_card"].get("title", "")])
    font_name = _detect_font_for_text(sample_text)
    v_enc = _pick_video_encoder()

    with tempfile.TemporaryDirectory(prefix="enginepy_") as td:
        scratch = Path(td)
        mask_png, seam_png = _write_diagonal_masks(str(scratch / "diag_mask.png"), str(scratch / "diag_seam.png"), w, h, SPLIT_ANGLE_DEG)
        ass_p = _write_callouts_ass(str(scratch / "enginepy_callouts.ass"), w, h, bar_h, tl["gold_callouts"], font_name)

        splits = tl["split_screen_segments"]
        color_l_bw_r = [s for s in splits if s["mode"] == "color_left_bw_right"]
        bw_l_color_r = [s for s in splits if s["mode"] == "bw_left_color_right"]
        bw_segs = tl["bw_segments"]
        dissolves = tl["blur_dissolves"]

        # Honor per-segment echo_zoom (e.g. 1.33) and frame focus_face_cx inside the right half (~0.73w)
        zoom_in = float(color_l_bw_r[0].get("echo_zoom", ECHO_ZOOM)) if color_l_bw_r else ECHO_ZOOM
        zoom_cl = float(bw_l_color_r[0].get("echo_zoom", ECHO_ZOOM)) if bw_l_color_r else ECHO_ZOOM
        z_w_in = max(w + 2, int(round(w * max(1.08, min(1.6, zoom_in)))) // 2 * 2)
        z_h_in = max(h + 2, int(round(h * max(1.08, min(1.6, zoom_in)))) // 2 * 2)
        z_w_cl = max(w + 2, int(round(w * max(1.08, min(1.6, zoom_cl)))) // 2 * 2)
        z_h_cl = max(h + 2, int(round(h * max(1.08, min(1.6, zoom_cl)))) // 2 * 2)
        cx_in = float(color_l_bw_r[0].get("focus_face_cx", 0.5)) if color_l_bw_r else 0.5
        cx_cl = float(bw_l_color_r[0].get("focus_face_cx", 0.5)) if bw_l_color_r else 0.5
        crop_x_in = max(0, min(z_w_in - w, int(round(cx_in * z_w_in - w * 0.73))))
        crop_x_cl = max(0, min(z_w_cl - w, int(round(cx_cl * z_w_cl - w * 0.73))))
        crop_y_in = max(0, (z_h_in - h) // 3)
        crop_y_cl = max(0, (z_h_cl - h) // 3)

        fc: List[str] = [
            "[0:v]split=4[v_base][v_bwsrc][v_echo_bw][v_echo_col]",
            f"[v_base]{WARM_GRADE_FILTER}[v_warm]",
            f"[v_bwsrc]{BW_GRADE_FILTER}[v_bw]",
        ]
        if bw_segs:
            fc.append(f"[v_warm][v_bw]overlay=0:0:enable='{_between_expr(bw_segs)}'[v_graded]")
        else:
            fc.append("[v_warm]copy[v_graded]")
            fc.append("[v_bw]nullsink")
        fc.append(f"[v_echo_bw]scale={z_w_in}:{z_h_in},crop={w}:{h}:{crop_x_in}:{crop_y_in},{BW_GRADE_FILTER}[ve_bw]")
        fc.append(f"[v_echo_col]scale={z_w_cl}:{z_h_cl},crop={w}:{h}:{crop_x_cl}:{crop_y_cl},{WARM_GRADE_FILTER}[ve_col]")
        if color_l_bw_r and bw_l_color_r:
            fc.append("[1:v]format=gray,split=2[dmask1][dmask2]")
            fc.append("[2:v]split=2[seam1][seam2]")
        elif color_l_bw_r:
            fc.append("[1:v]format=gray[dmask1]")
            fc.append("[2:v]copy[seam1]")
        elif bw_l_color_r:
            fc.append("[1:v]format=gray[dmask2]")
            fc.append("[2:v]copy[seam2]")
        cur = "v_graded"
        if color_l_bw_r:
            e1 = _between_expr(color_l_bw_r)
            fc.append("[ve_bw][dmask1]alphamerge[sp1_r]")
            fc.append(f"[{cur}][sp1_r]overlay=0:0:enable='{e1}'[sp1_c]")
            fc.append(f"[sp1_c][seam1]overlay=0:0:enable='{e1}'[cur1]")
            cur = "cur1"
        else:
            fc.append("[ve_bw]nullsink")
        if bw_l_color_r:
            e2 = _between_expr(bw_l_color_r)
            fc.append(f"[{cur}]split=2[cur_c2_src][cur_c2_bwsrc]")
            fc.append(f"[cur_c2_bwsrc]{BW_GRADE_FILTER}[cur_bw_base]")
            fc.append(f"[cur_c2_src][cur_bw_base]overlay=0:0:enable='{e2}'[cur_c2_pre]")
            fc.append("[ve_col][dmask2]alphamerge[sp2_r]")
            fc.append(f"[cur_c2_pre][sp2_r]overlay=0:0:enable='{e2}'[sp2_c]")
            fc.append(f"[sp2_c][seam2]overlay=0:0:enable='{e2}'[cur2]")
            cur = "cur2"
        else:
            fc.append("[ve_col]nullsink")

        blur_chain = []
        for d in dissolves[:24]:
            at, half, sig = d["at"], d["dur"] * 0.5, d["sigma"]
            s0, s1, s2 = max(0.0, at - half), max(0.0, at - half * 0.52), max(0.0, at - half * 0.22)
            e2, e1, e0 = min(dur, at + half * 0.22), min(dur, at + half * 0.52), min(dur, at + half)
            blur_chain.append(f"gblur=sigma={max(3, int(sig*0.35))}:steps=1:enable='between(t,{s0:.3f},{s1:.3f})+between(t,{e1:.3f},{e0:.3f})'")
            blur_chain.append(f"gblur=sigma={max(6, int(sig*0.72))}:steps=1:enable='between(t,{s1:.3f},{s2:.3f})+between(t,{e2:.3f},{e1:.3f})'")
            blur_chain.append(f"gblur=sigma={sig}:steps=1:enable='between(t,{s2:.3f},{e2:.3f})'")
        blur_str = ("," + ",".join(blur_chain)) if blur_chain else ""
        esc_ass = str(ass_p).replace("\\\\", "/").replace(":", "\\\\:")
        fc.append(f"[{cur}]drawbox=x=0:y=0:w=iw:h={bar_h}:color=black:t=fill,drawbox=x=0:y=ih-{bar_h}:w=iw:h={bar_h}:color=black:t=fill{blur_str},ass='{esc_ass}',format=yuv420p[vout]")

        ff_args = ["ffmpeg", "-y", "-v", "warning", "-i", video_path, "-loop", "1", "-t", f"{dur:.2f}", "-i", mask_png, "-loop", "1", "-t", f"{dur:.2f}", "-i", seam_png]
        use_bgm = bool(bg_music_path and os.path.exists(bg_music_path))
        if use_bgm:
            ff_args += ["-stream_loop", "-1", "-i", str(bg_music_path)]
        fade_out_st = max(0.5, dur - 0.85)
        if meta["has_audio"]:
            if use_bgm:
                fc.append(
                    f"[0:a]aresample=48000,aformat=channel_layouts=stereo[sp];"
                    f"[3:a]aresample=48000,aformat=channel_layouts=stereo,volume={bgm_vol:.2f},atrim=0:{dur:.2f},afade=t=in:st=0:d=1.2,afade=t=out:st={fade_out_st:.2f}:d=0.85[bg];"
                    f"[sp][bg]amix=inputs=2:duration=first:dropout_transition=0,loudnorm=I=-14:TP=-1.0:LRA=11,afade=t=in:st=0:d=0.35,afade=t=out:st={fade_out_st:.2f}:d=0.85[aout]"
                )
            else:
                fc.append(f"[0:a]aresample=48000,aformat=channel_layouts=stereo,loudnorm=I=-14:TP=-1.0:LRA=11,afade=t=in:st=0:d=0.35,afade=t=out:st={fade_out_st:.2f}:d=0.85[aout]")
        else:
            ff_args += ["-f", "lavfi", "-t", f"{dur:.2f}", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000"]
            fc.append(f"[{4 if use_bgm else 3}:a]acopy[aout]")

        main_out = str(scratch / "enginepy_body.mp4")
        print(f"[ENGINEPY/RENDER] Rendering {dur:.1f}s ({w}x{h} @ {fps}fps)...")
        _run([*ff_args, "-filter_complex", ";".join(fc), "-map", "[vout]", "-map", "[aout]", "-r", str(fps), "-t", f"{dur:.2f}", *v_enc, "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-movflags", "+faststart", main_out])

        parts = [main_out]
        if tl["credit_card"].get("enabled") and tl["credit_card"].get("title"):
            parts.append(_render_credit_card(str(scratch / "credit.mp4"), w, h, fps, tl["credit_card"], font_name, v_enc, scratch))
        if tl["brand_bumper"].get("enabled"):
            parts.append(_render_brand_bumper(str(scratch / "bumper.mp4"), w, h, fps, tl["brand_bumper"], v_enc, scratch))

        out_p = Path(output_path)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        if len(parts) == 1:
            shutil.copy2(parts[0], str(out_p))
        else:
            concat_txt = scratch / "concat.txt"
            concat_txt.write_text("\\n".join(f"file '{p}'" for p in parts) + "\\n", encoding="utf-8")
            _run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(concat_txt), "-c", "copy", "-movflags", "+faststart", str(out_p)])
        print(f"[ENGINEPY/DONE] Rendered -> {out_p.resolve()} ({out_p.stat().st_size / (1024*1024):.2f} MB)")
        return str(out_p.resolve())


def main() -> int:
    ap = argparse.ArgumentParser(description="EnginePY (enginepy.v1) - Phase 1 Analysis, Gemini Helium Director & Constraint Solver")
    ap.add_argument("--video", required=True, help="Input video path")
    ap.add_argument("--srt", default="", help="SRT transcript path (annotated with acoustic tags and sent to Helium)")
    ap.add_argument("--transcription-json", default="", help="Optional word-level transcription.json (kept LOCAL in Python for ms snapping)")
    ap.add_argument("--face-track", default="", help="Optional general_data.json face track path")
    ap.add_argument("--save-plan", default="enginepy_plan.json", help="Output plan JSON path")
    ap.add_argument("--plan", default="", help="Existing enginepy_plan.json to render directly")
    ap.add_argument("--output", default="enginepy_output.mp4", help="Output MP4 path (skipped when --plan-only)")
    ap.add_argument("--bg-music", default="", help="Optional vocalless background music bed")
    ap.add_argument("--bgm-vol", type=float, default=DEFAULT_BGM_VOL, help="BG music volume (default 0.14)")
    ap.add_argument("--title", default="", help="Optional credit card title")
    ap.add_argument("--subtitle", default="", help="Optional credit card subtitle")
    ap.add_argument("--date", default="", help="Optional credit card date")
    ap.add_argument("--model", default=DEFAULT_MODEL, help="Gemini model (default: gemini-helium)")
    ap.add_argument("--include-bumper", action="store_true", help="Include optional custom closing brand bumper (off by default)")
    ap.add_argument("--brand-logo", default="", help="Optional custom PNG logo path")
    ap.add_argument("--brand-bg", default="#16202A", help="Custom bumper background hex")
    ap.add_argument("--brand-accent", default="#F1C553", help="Custom bumper accent hex")
    ap.add_argument("--plan-only", action="store_true", help="Phase 1 dry run: produce enginepy_plan.json + summary without rendering")
    ap.add_argument("--no-ai", action="store_true", help="Skip Gemini Helium and use local acoustic/signal heuristic proposals")
    ap.add_argument("--dump-prompt", action="store_true", help="Print the exact annotated Gemini Helium prompt and exit")
    args = ap.parse_args()

    if not os.path.exists(args.video):
        print(f"[ERROR] Video not found: {args.video}", file=sys.stderr)
        return 1

    if args.plan and os.path.exists(args.plan):
        plan = json.loads(Path(args.plan).read_text(encoding="utf-8"))
        # Always probe the actual input video so plans generated from SRT-only match real dimensions/fps/audio
        real_meta = _ffprobe_media(args.video)
        plan.setdefault("media", {}).update(real_meta)
        _print_dry_run_summary(plan)
        if not args.plan_only:
            _render_from_plan(args.video, args.output, plan, args.bg_music or None, max(0.0, min(0.8, args.bgm_vol)))
        return 0

    print("[ENGINEPY/ANALYZE] Probing media, pauses, scene cuts, RMS acoustic envelope & speaker framing...")
    meta = _ffprobe_media(args.video)
    silences = _detect_silences(args.video)
    cuts = _detect_scene_cuts(args.video)
    rms_env = _extract_rms_envelope(args.video, meta["duration"]) if meta["has_audio"] else []
    speakers = _sample_speaker_sides(args.video, meta["duration"], args.face_track or None)
    cues = _parse_srt(args.srt or None)
    words = _load_word_timestamps(args.transcription_json or None)
    annotated = _annotate_cues_with_acoustics(cues, rms_env, silences, cuts)

    if args.dump_prompt:
        print(_build_director_prompt(meta, annotated, silences, cuts, speakers, args.title, args.subtitle, args.date))
        return 0

    if args.no_ai:
        print("[ENGINEPY/SOLVE] Using signal-driven heuristic proposals (--no-ai).")
        raw_dir = _build_signal_heuristic_proposals(annotated, meta["duration"], args.title, args.subtitle, args.date)
        mode_tag = "heuristic_no_ai"
    else:
        print(f"[ENGINEPY/HELIUM] Directing empty archetypes with {args.model} (annotated SRT only; {len(words)} words stay local)...")
        prompt = _build_director_prompt(meta, annotated, silences, cuts, speakers, args.title, args.subtitle, args.date)
        raw_dir = _call_gemini_helium(prompt, args.model)
        mode_tag = "helium"

    plan = _solve_and_snap_plan(
        raw_dir=raw_dir,
        meta=meta,
        annotated_cues=annotated,
        words=words,
        silences=silences,
        cuts=cuts,
        speakers=speakers,
        model_name=args.model,
        mode=mode_tag,
        include_bumper=bool(args.include_bumper or DEFAULT_INCLUDE_BUMPER),
        brand_bg_hex=args.brand_bg,
        brand_accent_hex=args.brand_accent,
        brand_logo_path=args.brand_logo,
    )

    out_plan_p = Path(args.save_plan)
    out_plan_p.parent.mkdir(parents=True, exist_ok=True)
    out_plan_p.write_text(json.dumps(plan, ensure_ascii=False, indent=2), encoding="utf-8")
    _print_dry_run_summary(plan)
    print(f"[ENGINEPY] Saved plan -> {out_plan_p.resolve()}")

    if not args.plan_only:
        _render_from_plan(args.video, args.output, plan, args.bg_music or None, max(0.0, min(0.8, args.bgm_vol)))
    else:
        print("[ENGINEPY] --plan-only finished (no render). Share enginepy_plan.json to calibrate Phase 2!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
`;
}

export function generateEnginePyColabCell(opts: EnginePyOptions = {}): string {
  const py = generateEnginePyScript(opts);
  const title = (opts.title || '').replace(/"/g, "'");
  const subtitle = (opts.subtitle || '').replace(/"/g, "'");
  const dateLabel = (opts.dateLabel || '').replace(/"/g, "'");
  const model = (opts.model || 'gemini-helium').replace(/[^a-zA-Z0-9._-]/g, '') || 'gemini-helium';
  const hasEmbeddedPlan = Boolean(opts.embeddedPlan);
  const planOnlyDefault = hasEmbeddedPlan ? false : opts.planOnly !== false;
  const toB64 = (txt: string) =>
    typeof btoa === 'function'
      ? btoa(unescape(encodeURIComponent(txt)))
      : Buffer.from(txt, 'utf8').toString('base64');
  const b64 = toB64(py);
  const planB64 = hasEmbeddedPlan ? toB64(JSON.stringify(opts.embeddedPlan, null, 2)) : '';
  const cellTitle = hasEmbeddedPlan
    ? 'EnginePY (enginepy.v1) - One-Go Colab Renderer (Embedded Studio Plan - No API Key Needed!)'
    : 'EnginePY (enginepy.v1) - Phase 1 Analyzer & Director';
  const pyStr = (v: string) => JSON.stringify(v);
  const videoPathDefault = (opts.videoPath || '/content/drive/MyDrive/input.mp4').trim() || '/content/drive/MyDrive/input.mp4';
  const srtPathDefault = (opts.srtPath || '').trim();
  const faceTrackDefault = (opts.faceTrackPath || '').trim();
  const bgMusicDefault = (opts.bgMusicPath || '').trim();
  const savePlanDefault = (opts.savePlanPath || '/content/drive/MyDrive/ai/EQ_ASS_Output/enginepy_plan.json').trim();
  const outputDefault = (opts.outputPath || '/content/drive/MyDrive/ai/EQ_ASS_Output/enginepy_output.mp4').trim();

  return `#@title ${cellTitle} { display-mode: "form" }
${hasEmbeddedPlan ? '# Plan generated in Studio is embedded below - ZERO Gemini API key needed in Colab!\n# Verify VIDEO_PATH points to your Drive video and run this cell.' : '# Leave PLAN_ONLY checked for a fast (~30-60s) calibration run -> outputs enginepy_plan.json!\n# Or click "Run EnginePY Here (Helium)" inside Studio to embed a finished plan (no API key needed in Colab).'}
VIDEO_PATH = ${pyStr(videoPathDefault)} #@param {type:"string"}
SRT_PATH = ${pyStr(srtPathDefault)} #@param {type:"string"}
TRANSCRIPTION_JSON_PATH = "" #@param {type:"string"}
FACE_TRACK_JSON_PATH = ${pyStr(faceTrackDefault)} #@param {type:"string"}
BG_MUSIC_PATH = ${pyStr(bgMusicDefault)} #@param {type:"string"}
SAVE_PLAN_PATH = ${pyStr(savePlanDefault)} #@param {type:"string"}
OUTPUT_PATH = ${pyStr(outputDefault)} #@param {type:"string"}
CREDIT_TITLE = ${pyStr(title)} #@param {type:"string"}
CREDIT_SUBTITLE = ${pyStr(subtitle)} #@param {type:"string"}
CREDIT_DATE = ${pyStr(dateLabel)} #@param {type:"string"}
GEMINI_MODEL = ${pyStr(model)} #@param ["gemini-helium", "gemini-4-neon", "gemini-3.5-flash-lite"]
PLAN_ONLY = ${planOnlyDefault ? 'True' : 'False'} #@param {type:"boolean"}
INCLUDE_BRAND_BUMPER = ${opts.includeBrandBumper === true ? 'True' : 'False'} #@param {type:"boolean"}
BRAND_LOGO_PATH = "" #@param {type:"string"}

import base64, os, subprocess, sys
from pathlib import Path

subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "-U", "google-genai", "pillow", "opencv-python-headless"])
try:
    subprocess.run(["apt-get", "-qq", "update"], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    subprocess.run(["apt-get", "-qq", "install", "-y", "fonts-vazirmatn", "fonts-noto-core"], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    subprocess.run(["fc-cache", "-f"], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
except Exception:
    pass

try:
    from google.colab import userdata
    _k = (userdata.get("GEMINI_API_KEY") or "").strip()
    if _k:
        os.environ["GEMINI_API_KEY"] = _k
except Exception:
    pass

engine_path = Path("/content/engine_py.py")
engine_path.write_bytes(base64.b64decode(${JSON.stringify(b64)}))

cmd = [
    sys.executable, str(engine_path),
    "--video", VIDEO_PATH,
    "--save-plan", SAVE_PLAN_PATH,
    "--output", OUTPUT_PATH,
    "--model", GEMINI_MODEL,
]
${hasEmbeddedPlan ? `embedded_plan_path = Path("/content/enginepy_plan.json")
embedded_plan_path.write_bytes(base64.b64decode(${JSON.stringify(planB64)}))
cmd += ["--plan", str(embedded_plan_path)]
` : ''}if SRT_PATH.strip():
    cmd += ["--srt", SRT_PATH.strip()]
if TRANSCRIPTION_JSON_PATH.strip():
    cmd += ["--transcription-json", TRANSCRIPTION_JSON_PATH.strip()]
if FACE_TRACK_JSON_PATH.strip():
    cmd += ["--face-track", FACE_TRACK_JSON_PATH.strip()]
if BG_MUSIC_PATH.strip():
    cmd += ["--bg-music", BG_MUSIC_PATH.strip()]
if CREDIT_TITLE.strip():
    cmd += ["--title", CREDIT_TITLE.strip()]
if CREDIT_SUBTITLE.strip():
    cmd += ["--subtitle", CREDIT_SUBTITLE.strip()]
if CREDIT_DATE.strip():
    cmd += ["--date", CREDIT_DATE.strip()]
if PLAN_ONLY:
    cmd += ["--plan-only"]
if INCLUDE_BRAND_BUMPER:
    cmd += ["--include-bumper"]
    if BRAND_LOGO_PATH.strip():
        cmd += ["--brand-logo", BRAND_LOGO_PATH.strip()]

print("[ENGINEPY] Running ${hasEmbeddedPlan ? 'Phase 2 One-Go Render (embedded plan)' : 'Phase 1 EnginePY'}...")
subprocess.check_call(cmd)
`;
}
