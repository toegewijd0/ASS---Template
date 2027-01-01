/**
 * Standalone Python + Gemini Helium Engine generator for the **Tafsir Cinema** theme.
 *
 * Reverse-engineered from tafsit.mp4 (2.17:1 scope letterbox, warm amber / silver B&W
 * duality, 14-deg slanted split-screen echoes, face-aware gold RTL side callouts,
 * Gaussian blur dissolves, minimalist 3-tier black credit card, optional #2E8FAD/#FFD179
 * outro bumper, and -14 LUFS audio mastering).
 *
 * Keeps generated Python 100% pure ASCII and NEVER embeds secrets or API keys.
 */

export interface TafsirCinemaEngineOptions {
  videoPath?: string;
  srtPath?: string;
  outputPath?: string;
  bgMusicPath?: string;
  title?: string;
  subtitle?: string;
  dateLabel?: string;
  model?: string;
  includeTealBumper?: boolean;
  isPortrait?: boolean;
  letterboxRatio?: number;
  splitAngleDeg?: number;
  echoZoom?: number;
  bgMusicVolume?: number;
}

export const TAFSIR_CINEMA_PY_FILENAME = 'tafsir_cinema_engine.py';

export function generateTafsirCinemaPythonEngine(opts: TafsirCinemaEngineOptions = {}): string {
  const model = (opts.model || 'gemini-helium').replace(/[^a-zA-Z0-9._-]/g, '') || 'gemini-helium';
  const includeBumper = opts.includeTealBumper === true;
  const splitAngle = Number((opts.splitAngleDeg ?? 14.0).toFixed(1));
  const echoZoom = Number((opts.echoZoom ?? 1.28).toFixed(2));
  const bgmVol = Number((opts.bgMusicVolume ?? 0.14).toFixed(2));

  return `#!/usr/bin/env python3
"""
Tafsir Cinema Engine (Topic-Agnostic Python + Gemini Helium Editorial Engine)
=============================================================================
Applies the learned duality-cinema editorial grammar to ANY spoken-word video,
ANY topic (science, history, business, geopolitics, storytelling, lectures, etc.),
and ANY language (auto-detects RTL vs LTR scripts and fonts).

Core editorial grammar:
  1. Media telemetry: ffprobe, speech-pause detection, scene-cut mapping, and
     OpenCV face tracking so splits and callouts stay anchored to the speaker.
  2. Full-duration transcript digest: intelligently samples up to ~380 cues across
     0%-100% of long videos so Gemini Helium sees the intro, middle, AND climax.
  3. Gemini Helium (gemini-helium) AI Director generating a video-specific plan
     (tafsir_plan.json):
       - Infers language, script direction (rtl/ltr), topic domain, and arc.
       - Intro slanted duality split-screen (color left / face-tracked zoomed B&W right).
       - Climax slanted duality split-screen (B&W left / face-tracked zoomed color right).
       - Reflective silver-monochrome B&W segments (<= 30% runtime).
       - Dynamic two-tier gold callouts (#F1C553 / #EFE2C6) drawn strictly from THIS
         video's transcript, placed opposite the speaker's face.
       - Smooth ramped Gaussian whip-focus blur dissolves snapped to pauses / cuts.
       - Pure-black 3-tier closing credit card (only from user flags or inferred title).
  4. Optional user-branded closing bumper (OFF by default; accepts --brand-logo,
     --brand-bg, --brand-accent). Zero baked-in source-channel branding.
  5. Broadcast audio mastering (-14 LUFS / -1.0 dBTP) + optional ducked BG music bed.
  6. Smart encoder selection: h264_nvenc (GPU) when available, else crisp libx264 CRF.

API Key:
  Reads GEMINI_API_KEY from environment or Google Colab Secrets (userdata).
  Never hardcodes secrets. Use --plan tafsir_plan.json to inspect/edit a plan offline,
  or --dump-prompt to inspect the exact Gemini Helium prompt payload.

Quick usage:
  python3 tafsir_cinema_engine.py --video input.mp4 --srt input.srt --output cinema_out.mp4
  python3 tafsir_cinema_engine.py --video input.mp4 --plan tafsir_plan.json --output cinema_out.mp4
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


# ---- Learned Duality-Cinema Visual Grammar Constants ----
DEFAULT_MODEL = ${JSON.stringify(model)}
SPLIT_ANGLE_DEG = ${splitAngle}
ECHO_ZOOM = ${echoZoom}
BAR_RATIO_16X9 = 0.093
BAR_RATIO_9X16 = 0.055
COLOR_GOLD_HEX = "#F1C553"
COLOR_CREAM_HEX = "#EFE2C6"
DEFAULT_BRAND_BG = (22, 32, 42)     # #16202A neutral slate (override with --brand-bg)
DEFAULT_BRAND_ACCENT = (241, 197, 83) # #F1C553 warm gold (override with --brand-accent)
DEFAULT_BGM_VOL = ${bgmVol}
DEFAULT_INCLUDE_BUMPER = ${includeBumper ? 'True' : 'False'}

RTL_CHAR_RE = re.compile(r"[\\u0590-\\u08FF\\uFB1D-\\uFDFD\\uFE70-\\uFEFC]")

WARM_GRADE_FILTER = (
    "eq=contrast=1.12:saturation=0.96:gamma=0.96,"
    "colorbalance=rs=0.04:gs=-0.01:bs=-0.05:rm=0.05:gm=0.01:bm=-0.04:rh=0.06:gh=0.02:bh=-0.03,"
    "vignette=angle=PI/4.6:eval=init"
)
BW_GRADE_FILTER = "hue=s=0,eq=contrast=1.22:brightness=-0.02:gamma=0.95"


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
        m_s = re.search(r"silence_start:\s*([0-9.]+)", line)
        if m_s:
            cur_start = float(m_s.group(1))
            continue
        m_e = re.search(r"silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)", line)
        if m_e and cur_start is not None:
            end_t = float(m_e.group(1))
            silences.append({
                "start": round(cur_start, 2),
                "end": round(end_t, 2),
                "mid": round((cur_start + end_t) / 2.0, 2),
                "dur": round(float(m_e.group(2)), 2),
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
        t = round(float(m.group(1)), 2)
        if not cuts or t - cuts[-1] > 0.6:
            cuts.append(t)
    return cuts


def _sample_speaker_sides(video_path: str, duration: float, step_sec: float = 4.0) -> List[Dict[str, Any]]:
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


def _dominant_side_at(samples: List[Dict[str, Any]], t: float) -> str:
    if not samples:
        return "right"
    nearest = min(samples, key=lambda s: abs(float(s.get("t", 0.0)) - t))
    side = str(nearest.get("speaker_side") or "right")
    return side if side in ("left", "right") else "right"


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
            cues.append({"start": round(st, 2), "end": round(en, 2), "text": body})
    return cues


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


def _median_face_cx_in_range(samples: List[Dict[str, Any]], start: float, end: float) -> float:
    in_win = [float(s.get("face_cx", 0.5)) for s in samples if start - 1.0 <= float(s.get("t", 0.0)) <= end + 1.0]
    if not in_win:
        in_win = [float(s.get("face_cx", 0.5)) for s in samples]
    if not in_win:
        return 0.5
    in_win.sort()
    return max(0.12, min(0.88, in_win[len(in_win) // 2]))


def _build_transcript_digest(cues: List[Dict[str, Any]], max_cues: int = 360) -> str:
    if not cues:
        return "(No SRT provided - plan visual pacing purely from duration, pauses, cuts, and speaker framing. Leave gold_callouts empty if no transcript exists.)"
    if len(cues) <= max_cues:
        chosen = cues
    else:
        # Preserve intro (first 25%), climax/outro (last 25%), and uniformly sample the middle
        head_n = max_cues // 4
        tail_n = max_cues // 4
        mid_n = max_cues - head_n - tail_n
        mid_pool = cues[head_n : len(cues) - tail_n]
        step = max(1.0, len(mid_pool) / max(1, mid_n))
        mid_pick = [mid_pool[min(len(mid_pool) - 1, int(i * step))] for i in range(mid_n)]
        chosen = cues[:head_n] + mid_pick + cues[-tail_n:]
    return "\\n".join(f"[{c['start']:.1f}-{c['end']:.1f}s] {c['text']}" for c in chosen)


def _build_director_prompt(
    meta: Dict[str, Any],
    cues: List[Dict[str, Any]],
    silences: List[Dict[str, float]],
    cuts: List[float],
    speaker_samples: List[Dict[str, Any]],
    title_hint: str,
    subtitle_hint: str,
    date_hint: str,
) -> str:
    dur = meta["duration"]
    srt_digest = _build_transcript_digest(cues, max_cues=360)
    sil_str = ", ".join(f"{s['mid']:.1f}s" for s in silences[:45]) or "none"
    cut_str = ", ".join(f"{c:.1f}s" for c in cuts[:35]) or "none"
    side_str = ", ".join(f"{s['t']:.0f}s:{s['speaker_side']}(x={s['face_cx']:.2f})" for s in speaker_samples[:45])

    return (
        "You are a Master Documentary & Spoken-Word Cinema Editor.\\n"
        "You are applying a TRANSFERABLE visual grammar (warm/monochrome duality, slanted splits,\\n"
        "opposite-face gold callouts, ramped blur dissolves, minimal credit card) to a NEW video.\\n"
        "Every single word, callout, topic, language, and citation MUST come strictly from THIS\\n"
        "video's transcript below. Never invent unrelated quotes or reuse examples.\\n"
        "Return STRICT JSON ONLY matching the exact schema below. Do not wrap in markdown fences.\\n\\n"
        "=== EDITORIAL GRAMMAR (ADAPT TO THIS VIDEO'S TOPIC & LANGUAGE) ===\\n"
        "1. First detect from the transcript: language (ISO code), direction ('rtl' or 'ltr'),\\n"
        "   topic_domain (e.g. 'science', 'history', 'economics', 'psychology', 'law', 'religion',\\n"
        "   'politics', 'storytelling'), and emotional_arc (one sentence).\\n"
        "2. Slanted Duality Split-Screen (14 deg diagonal slash):\\n"
        "   - Intro Hook: opening 3.5-8.5s (mode='color_left_bw_right') to establish tension.\\n"
        "   - Climax Echo: one dramatic late turning point near 70%-88% of duration (mode='bw_left_color_right').\\n"
        "3. Silver Monochrome B&W Cutaways:\\n"
        "   - Pick 1-3 pivotal, reflective, high-stakes, or emotional moments from THIS transcript\\n"
        "     (total <= 30% of runtime, never overlapping split-screen segments).\\n"
        "4. Face-Aware Two-Tier Gold Callouts (#F1C553 headline / #EFE2C6 kicker):\\n"
        "   - Only create callouts when a transcript is provided; max 1 callout every 18-30 seconds.\\n"
        "   - Extract the REAL thesis, key term, sharp contrast, statistic, or notable quote spoken\\n"
        "     in that exact moment - written in the EXACT SAME language as the transcript.\\n"
        "   - headline <= 5 words; kicker 2-3 words; citation OPTIONAL (only if the speaker actually\\n"
        "     cites a person, book, paper, study, verse, law, date, or source - otherwise '').\\n"
        "   - Set 'side' strictly OPPOSITE the speaker's side ('left' if speaker is right, 'right' if left).\\n"
        "5. Ramped Whip-Focus Gaussian Blur Dissolves:\\n"
        "   - Snap timestamps to real speech pauses or scene cuts (0.45s-0.65s each, sigma=24).\\n"
        "   - Place one at each entry/exit of B&W or split-screen segments.\\n"
        "6. Closing 3-Tier Pure-Black Credit Card (2.8s):\\n"
        "   - Use user hints when provided. Otherwise infer a crisp, accurate title/subtitle strictly\\n"
        "     from THIS transcript (leave date_line empty if not mentioned). Never use placeholder text.\\n\\n"
        f"=== MEDIA TELEMETRY ===\\n"
        f"Duration: {dur:.2f}s | Resolution: {meta['width']}x{meta['height']} | FPS: {meta['fps']}\\n"
        f"Detected Speech Pauses (midpoints): {sil_str}\\n"
        f"Detected Scene Cuts: {cut_str}\\n"
        f"Speaker Position Timeline: {side_str}\\n"
        f"User Title hint: {title_hint or '(none - infer from transcript)'} | "
        f"Subtitle hint: {subtitle_hint or '(none - infer from transcript)'} | "
        f"Date hint: {date_hint or '(none)'}\\n\\n"
        f"=== TRANSCRIPT ===\\n{srt_digest}\\n\\n"
        "=== REQUIRED JSON SCHEMA ===\\n"
        "{\\n"
        '  "language": "en",\\n'
        '  "direction": "ltr",\\n'
        '  "topic_domain": "...",\\n'
        '  "emotional_arc": "...",\\n'
        '  "split_screen_segments": [{"start": 0.0, "end": 6.0, "mode": "color_left_bw_right", "echo_zoom": 1.28, "reason": "..."}],\\n'
        '  "bw_segments": [{"start": 40.0, "end": 52.0, "reason": "..."}],\\n'
        '  "gold_callouts": [{"start": 18.0, "end": 23.5, "kicker": "...", "headline": "...", "citation": "", "side": "left"}],\\n'
        '  "blur_dissolves": [{"at": 40.0, "dur": 0.55, "sigma": 24}],\\n'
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
            "Set GEMINI_API_KEY or pass --plan tafsir_plan.json / --no-ai."
        )
    try:
        from google import genai  # type: ignore
    except ImportError as exc:
        raise RuntimeError(
            "Missing google-genai SDK. Install it with: pip install -U google-genai"
        ) from exc

    client = genai.Client(api_key=api_key)
    last_err: Optional[Exception] = None
    for attempt in range(1, 4):
        try:
            # Prefer modern Interactions API
            if hasattr(client, "interactions") and hasattr(client.interactions, "create"):
                resp = client.interactions.create(
                    model=model_name,
                    input=prompt,
                    system_instruction=(
                        "You are an expert cinematic lecture film editor. "
                        "Always respond with strict, valid JSON matching the user schema."
                    ),
                    response_format={"type": "text", "mime_type": "application/json"},
                    store=False,
                )
                raw = getattr(resp, "output_text", None) or ""
                if raw.strip():
                    return _extract_json_block(raw)
            # Fallback to models.generate_content for older google-genai installs
            resp2 = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config={"response_mime_type": "application/json"},
            )
            raw2 = getattr(resp2, "text", None) or ""
            return _extract_json_block(raw2)
        except Exception as err:
            last_err = err
            if attempt < 3:
                wait_s = 1.5 * attempt
                print(f"[HELIUM] Retry {attempt}/2 after error: {err} (waiting {wait_s:.1f}s)")
                time.sleep(wait_s)
    raise RuntimeError(f"Gemini Helium call failed after retries: {last_err}")


def _build_heuristic_plan(
    meta: Dict[str, Any],
    cues: List[Dict[str, Any]],
    silences: List[Dict[str, float]],
    cuts: List[float],
    speaker_samples: List[Dict[str, Any]],
    title_hint: str,
    subtitle_hint: str,
    date_hint: str,
) -> Dict[str, Any]:
    dur = meta["duration"]
    intro_end = min(6.5, max(2.2, dur * 0.14))
    splits: List[Dict[str, Any]] = [
        {"start": 0.0, "end": round(intro_end, 2), "mode": "color_left_bw_right", "echo_zoom": ECHO_ZOOM, "reason": "Hook duality"}
    ]
    bw: List[Dict[str, Any]] = []
    dissolves: List[Dict[str, Any]] = [{"at": round(intro_end, 2), "dur": 0.55, "sigma": 24}]
    if dur >= 24.0:
        bw_st = round(dur * 0.36, 2)
        bw_en = round(min(dur * 0.48, bw_st + 12.0), 2)
        bw.append({"start": bw_st, "end": bw_en, "reason": "Contemplative midpoint"})
        dissolves.append({"at": bw_st, "dur": 0.55, "sigma": 24})
        dissolves.append({"at": bw_en, "dur": 0.55, "sigma": 24})
    if dur >= 36.0:
        cl_st = round(dur * 0.74, 2)
        cl_en = round(min(dur - 4.0, cl_st + 9.0), 2)
        splits.append({"start": cl_st, "end": cl_en, "mode": "bw_left_color_right", "echo_zoom": ECHO_ZOOM, "reason": "Climax echo"})
        dissolves.append({"at": cl_st, "dur": 0.55, "sigma": 24})
        dissolves.append({"at": cl_en, "dur": 0.55, "sigma": 24})

    callouts: List[Dict[str, Any]] = []
    for cue in cues:
        if cue["start"] < intro_end + 2.0 or cue["start"] > dur - 5.0:
            continue
        if callouts and cue["start"] - callouts[-1]["end"] < 14.0:
            continue
        words = cue["text"].split()
        if len(words) < 3:
            continue
        side = "left" if _dominant_side_at(speaker_samples, cue["start"]) == "right" else "right"
        callouts.append({
            "start": round(cue["start"], 2),
            "end": round(min(dur - 1.5, max(cue["end"], cue["start"] + 4.5)), 2),
            "kicker": " ".join(words[:2]),
            "headline": " ".join(words[2:6]),
            "citation": "",
            "side": side,
        })
        if len(callouts) >= 6:
            break

    detected_rtl = any(_has_rtl(c["text"]) for c in cues[:30])
    return {
        "language": "rtl" if detected_rtl else "en",
        "direction": "rtl" if detected_rtl else "ltr",
        "topic_domain": "general_spoken_word",
        "emotional_arc": "Heuristic pacing snapped to duration without AI semantic analysis.",
        "split_screen_segments": splits,
        "bw_segments": bw,
        "gold_callouts": callouts,
        "blur_dissolves": dissolves,
        "credit_card": {
            "duration": 2.8,
            "title": title_hint.strip(),
            "subtitle": subtitle_hint.strip(),
            "date_line": date_hint.strip(),
        },
    }


def _sanitize_plan(plan: Dict[str, Any], duration: float, speaker_samples: List[Dict[str, Any]]) -> Dict[str, Any]:
    splits = []
    for s in plan.get("split_screen_segments") or []:
        st = max(0.0, min(duration - 0.5, float(s.get("start", 0.0))))
        en = max(st + 0.8, min(duration, float(s.get("end", st + 4.0))))
        mode = str(s.get("mode") or "color_left_bw_right")
        if mode not in ("color_left_bw_right", "bw_left_color_right"):
            mode = "color_left_bw_right"
        splits.append({
            "start": round(st, 2),
            "end": round(en, 2),
            "mode": mode,
            "echo_zoom": max(1.05, min(1.65, float(s.get("echo_zoom", ECHO_ZOOM)))),
        })

    bw_segs = []
    total_bw = 0.0
    for b in plan.get("bw_segments") or []:
        st = max(0.0, min(duration - 0.5, float(b.get("start", 0.0))))
        en = max(st + 1.0, min(duration, float(b.get("end", st + 6.0))))
        if any(not (en <= sp["start"] or st >= sp["end"]) for sp in splits):
            continue
        if total_bw + (en - st) > duration * 0.35:
            continue
        bw_segs.append({"start": round(st, 2), "end": round(en, 2)})
        total_bw += en - st

    callouts = []
    for c in plan.get("gold_callouts") or []:
        st = max(0.0, min(duration - 1.0, float(c.get("start", 0.0))))
        en = max(st + 2.0, min(duration, float(c.get("end", st + 4.5))))
        head = str(c.get("headline") or "").strip()
        if not head:
            continue
        raw_side = str(c.get("side") or "").strip().lower()
        if raw_side not in ("left", "right"):
            raw_side = "left" if _dominant_side_at(speaker_samples, st) == "right" else "right"
        callouts.append({
            "start": round(st, 2),
            "end": round(en, 2),
            "kicker": str(c.get("kicker") or "").strip(),
            "headline": head,
            "citation": str(c.get("citation") or "").strip(),
            "side": raw_side,
        })

    dissolves = []
    for d in plan.get("blur_dissolves") or []:
        at = max(0.3, min(duration - 0.3, float(d.get("at", 0.0))))
        dur = max(0.25, min(1.0, float(d.get("dur", 0.55))))
        sigma = max(8, min(38, int(round(float(d.get("sigma", 24))))))
        dissolves.append({"at": round(at, 2), "dur": round(dur, 2), "sigma": sigma})

    cc = plan.get("credit_card") or {}
    all_text = " ".join(
        [str(c.get("headline", "")) + " " + str(c.get("kicker", "")) for c in callouts]
        + [str(cc.get("title", "")), str(cc.get("subtitle", ""))]
    )
    direction = str(plan.get("direction") or ("rtl" if _has_rtl(all_text) else "ltr")).lower()
    if direction not in ("rtl", "ltr"):
        direction = "rtl" if _has_rtl(all_text) else "ltr"
    return {
        "language": str(plan.get("language") or ("rtl" if direction == "rtl" else "en")),
        "direction": direction,
        "topic_domain": str(plan.get("topic_domain") or "general"),
        "emotional_arc": str(plan.get("emotional_arc") or ""),
        "split_screen_segments": splits,
        "bw_segments": bw_segs,
        "gold_callouts": callouts,
        "blur_dissolves": dissolves,
        "credit_card": {
            "duration": max(1.5, min(5.0, float(cc.get("duration", 2.8)))),
            "title": str(cc.get("title") or "").strip(),
            "subtitle": str(cc.get("subtitle") or "").strip(),
            "date_line": str(cc.get("date_line") or "").strip(),
        },
    }


def _fmt_ass_time(sec: float) -> str:
    sec = max(0.0, sec)
    cs = int(round(sec * 100)) % 100
    total_s = int(round(sec * 100)) // 100
    s = total_s % 60
    m = (total_s // 60) % 60
    h = total_s // 3600
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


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


def _write_callouts_ass(
    out_path: str,
    w: int,
    h: int,
    bar_h: int,
    callouts: List[Dict[str, Any]],
    font_name: str,
) -> str:
    active_h = h - bar_h * 2
    head_sz = max(28, int(round((w * 0.072) if h > w else (active_h * 0.125))))
    kick_sz = max(16, int(round(head_sz * 0.46)))
    cite_sz = max(14, int(round(head_sz * 0.36)))
    margin_x = int(round(w * 0.065))
    cy = int(round(bar_h + active_h * 0.43))

    lines = [
        "[Script Info]",
        "; Generated by Tafsir Cinema Engine (Gemini Helium)",
        "ScriptType: v4.00+",
        f"PlayResX: {w}",
        f"PlayResY: {h}",
        "WrapStyle: 0",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: GoldHead,{font_name},{head_sz},&H0053C5F1,&H000000FF,&H40040C14,&H80000000,-1,0,0,0,100,100,0,0,1,2.2,3.0,5,10,10,10,1",
        f"Style: CreamKick,{font_name},{kick_sz},&H00C6E2EF,&H000000FF,&H40040C14,&H80000000,0,0,0,0,100,100,0,0,1,1.5,2.0,5,10,10,10,1",
        f"Style: CiteLine,{font_name},{cite_sz},&H38C6E2EF,&H000000FF,&H40040C14,&H80000000,0,0,0,0,100,100,0,0,1,1.2,1.6,5,10,10,10,1",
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
        if c["kicker"]:
            lines.append(
                f"Dialogue: 2,{s_t},{e_t},CreamKick,,0,0,0,,{{\\an{an}\\pos({px},{int(cy - head_sz * 0.72)})\\fad(350,300)}}{c['kicker']}"
            )
        lines.append(
            f"Dialogue: 3,{s_t},{e_t},GoldHead,,0,0,0,,{{\\an{an}\\pos({px},{cy})\\blur0.8\\fad(350,300)}}{c['headline']}"
        )
        if c["citation"]:
            lines.append(
                f"Dialogue: 2,{s_t},{e_t},CiteLine,,0,0,0,,{{\\an{an}\\pos({px},{int(cy + head_sz * 0.68)})\\fad(350,300)}}{c['citation']}"
            )
    Path(out_path).write_text("\\n".join(lines) + "\\n", encoding="utf-8")
    return out_path


def _write_diagonal_masks(out_mask_png: str, out_seam_png: str, w: int, h: int, angle_deg: float) -> Tuple[str, str]:
    from PIL import Image, ImageDraw, ImageFilter  # type: ignore

    half_shift = (h * 0.5) * math.tan(math.radians(angle_deg))
    top_x = w * 0.5 + half_shift
    bot_x = w * 0.5 - half_shift

    mask = Image.new("L", (w, h), 0)
    md = ImageDraw.Draw(mask)
    md.polygon([(top_x, 0), (w, 0), (w, h), (bot_x, h)], fill=255)
    mask.save(out_mask_png)

    seam = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    sd = ImageDraw.Draw(seam)
    seam_w = max(6, int(round(w * 0.008)))
    sd.line([(top_x, 0), (bot_x, h)], fill=(0, 0, 0, 225), width=seam_w)
    seam = seam.filter(ImageFilter.GaussianBlur(radius=max(3, seam_w * 0.65)))
    seam.save(out_seam_png)
    return out_mask_png, out_seam_png


def _render_credit_card_mp4(
    out_mp4: str,
    w: int,
    h: int,
    fps: float,
    credit: Dict[str, Any],
    font_name: str,
    v_enc_args: List[str],
    scratch: Path,
) -> str:
    dur = float(credit.get("duration", 2.8))
    title_sz = max(26, int(round((w if h > w else h) * 0.068)))
    sub_sz = max(16, int(round(title_sz * 0.52)))
    date_sz = max(14, int(round(title_sz * 0.40)))
    ass_p = scratch / "credit_card.ass"
    lines = [
        "[Script Info]",
        "ScriptType: v4.00+",
        f"PlayResX: {w}",
        f"PlayResY: {h}",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: CT,{font_name},{title_sz},&H00FFFFFF,&H000000FF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,20,20,20,1",
        f"Style: CS,{font_name},{sub_sz},&H20FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,20,20,20,1",
        f"Style: CD,{font_name},{date_sz},&H50FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,20,20,20,1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
        f"Dialogue: 0,0:00:00.00,{_fmt_ass_time(dur)},CT,,0,0,0,,{{\\an5\\pos({w//2},{int(h*0.455)})\\fad(450,450)}}{credit['title']}",
    ]
    if credit.get("subtitle"):
        lines.append(
            f"Dialogue: 0,0:00:00.00,{_fmt_ass_time(dur)},CS,,0,0,0,,{{\\an5\\pos({w//2},{int(h*0.528)})\\fad(500,450)}}{credit['subtitle']}"
        )
    if credit.get("date_line"):
        lines.append(
            f"Dialogue: 0,0:00:00.00,{_fmt_ass_time(dur)},CD,,0,0,0,,{{\\an5\\pos({w//2},{int(h*0.585)})\\fad(550,450)}}{credit['date_line']}"
        )
    ass_p.write_text("\\n".join(lines) + "\\n", encoding="utf-8")
    esc = str(ass_p).replace("\\\\", "/").replace(":", "\\\\:")
    _run([
        "ffmpeg", "-y", "-v", "error",
        "-f", "lavfi", "-i", f"color=c=black:s={w}x{h}:r={fps}:d={dur:.2f}",
        "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
        "-vf", f"ass='{esc}',format=yuv420p",
        "-t", f"{dur:.2f}",
        *v_enc_args,
        "-c:a", "aac", "-b:a", "128k",
        "-shortest",
        out_mp4,
    ])
    return out_mp4


def _render_brand_bumper_mp4(
    out_mp4: str,
    w: int,
    h: int,
    fps: float,
    v_enc_args: List[str],
    scratch: Path,
    dur: float = 2.4,
    brand_bg: Tuple[int, int, int] = DEFAULT_BRAND_BG,
    brand_accent: Tuple[int, int, int] = DEFAULT_BRAND_ACCENT,
    brand_logo_path: Optional[str] = None,
) -> str:
    from PIL import Image, ImageDraw  # type: ignore

    png_p = scratch / "brand_bumper.png"
    img = Image.new("RGB", (w, h), brand_bg)
    if brand_logo_path and os.path.exists(brand_logo_path):
        logo = Image.open(brand_logo_path).convert("RGBA")
        max_dim = int(min(w, h) * 0.42)
        logo.thumbnail((max_dim, max_dim))
        lx = (w - logo.width) // 2
        ly = (h - logo.height) // 2
        img.paste(logo, (lx, ly), logo)
    else:
        # Clean neutral geometric accent frame (no copied source-channel emblem)
        draw = ImageDraw.Draw(img)
        cx, cy = w // 2, h // 2
        rw = int(min(w, h) * 0.24)
        lw = max(4, int(min(w, h) * 0.012))
        draw.rectangle([cx - rw, cy - rw, cx + rw, cy + rw], outline=brand_accent, width=lw)
        ir = int(rw * 0.58)
        draw.ellipse([cx - ir, cy - ir, cx + ir, cy + ir], outline=brand_accent, width=lw)
    img.save(png_p)

    _run([
        "ffmpeg", "-y", "-v", "error",
        "-loop", "1", "-t", f"{dur:.2f}", "-i", str(png_p),
        "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
        "-vf", f"fade=t=in:st=0:d=0.35,fade=t=out:st={max(0.5, dur-0.45):.2f}:d=0.45,format=yuv420p",
        "-r", str(fps), "-t", f"{dur:.2f}",
        *v_enc_args,
        "-c:a", "aac", "-b:a", "128k",
        "-shortest",
        out_mp4,
    ])
    return out_mp4


def _pick_video_encoder() -> List[str]:
    try:
        out = subprocess.check_output(["ffmpeg", "-hide_banner", "-encoders"], text=True, errors="ignore")
        if "h264_nvenc" in out:
            test = subprocess.run(
                [
                    "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=black:s=128x128:d=0.1",
                    "-c:v", "h264_nvenc", "-f", "null", "-",
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            if test.returncode == 0:
                print("[ENCODER] Using GPU h264_nvenc (fast mode)")
                return ["-c:v", "h264_nvenc", "-preset", "p5", "-cq", "23", "-pix_fmt", "yuv420p"]
    except Exception:
        pass
    print("[ENCODER] Using CPU libx264 (film-quality CRF 21)")
    return ["-c:v", "libx264", "-preset", "medium", "-crf", "21", "-tune", "film", "-pix_fmt", "yuv420p"]


def _between_expr(segs: List[Dict[str, Any]]) -> str:
    if not segs:
        return "0"
    return "+".join(f"between(t,{s['start']:.3f},{s['end']:.3f})" for s in segs)


def render_tafsir_cinema(
    video_path: str,
    output_path: str,
    plan: Dict[str, Any],
    meta: Dict[str, Any],
    speaker_samples: Optional[List[Dict[str, Any]]] = None,
    bg_music_path: Optional[str] = None,
    bg_music_volume: float = DEFAULT_BGM_VOL,
    include_bumper: bool = DEFAULT_INCLUDE_BUMPER,
    brand_bg: Tuple[int, int, int] = DEFAULT_BRAND_BG,
    brand_accent: Tuple[int, int, int] = DEFAULT_BRAND_ACCENT,
    brand_logo_path: Optional[str] = None,
) -> str:
    w, h, fps, dur = meta["width"], meta["height"], meta["fps"], meta["duration"]
    bar_ratio = BAR_RATIO_9X16 if h > w else BAR_RATIO_16X9
    bar_h = int(round(h * bar_ratio))
    samples = speaker_samples or []
    sample_text = " ".join(
        [c.get("headline", "") + " " + c.get("kicker", "") for c in (plan.get("gold_callouts") or [])]
        + [str((plan.get("credit_card") or {}).get("title", ""))]
    )
    font_name = _detect_font_for_text(sample_text)
    v_enc = _pick_video_encoder()

    with tempfile.TemporaryDirectory(prefix="tafsir_cinema_") as td:
        scratch = Path(td)
        mask_png, seam_png = _write_diagonal_masks(
            str(scratch / "diag_mask.png"),
            str(scratch / "diag_seam.png"),
            w, h, SPLIT_ANGLE_DEG,
        )
        callouts_ass = _write_callouts_ass(
            str(scratch / "tafsir_callouts.ass"),
            w, h, bar_h,
            plan.get("gold_callouts") or [],
            font_name,
        )

        splits = plan.get("split_screen_segments") or []
        color_l_bw_r = [s for s in splits if s["mode"] == "color_left_bw_right"]
        bw_l_color_r = [s for s in splits if s["mode"] == "bw_left_color_right"]
        bw_segs = plan.get("bw_segments") or []
        dissolves = plan.get("blur_dissolves") or []

        # Face-tracked crop offsets for echoed zoomed split-screen halves
        z_w = max(w + 2, int(round(w * ECHO_ZOOM)) // 2 * 2)
        z_h = max(h + 2, int(round(h * ECHO_ZOOM)) // 2 * 2)
        cx_intro = _median_face_cx_in_range(samples, color_l_bw_r[0]["start"], color_l_bw_r[0]["end"]) if color_l_bw_r else 0.5
        cx_climax = _median_face_cx_in_range(samples, bw_l_color_r[0]["start"], bw_l_color_r[0]["end"]) if bw_l_color_r else 0.5
        crop_x_intro = max(0, min(z_w - w, int(round(cx_intro * z_w - w * 0.66))))
        crop_x_climax = max(0, min(z_w - w, int(round(cx_climax * z_w - w * 0.66))))
        crop_y = max(0, (z_h - h) // 3)

        fc: List[str] = [
            "[0:v]split=4[v_base][v_bwsrc][v_echo_bw][v_echo_col]",
            f"[v_base]{WARM_GRADE_FILTER}[v_warm]",
            f"[v_bwsrc]{BW_GRADE_FILTER}[v_bw]",
        ]

        # Contemplative full-frame B&W overlay on top of warm grade
        bw_expr = _between_expr(bw_segs)
        if bw_segs:
            fc.append(f"[v_warm][v_bw]overlay=0:0:enable='{bw_expr}'[v_graded]")
        else:
            fc.append("[v_warm]copy[v_graded]")
            fc.append("[v_bw]nullsink")

        # Face-tracked zoomed echo half (focuses on speaker instead of blind center crop)
        fc.append(f"[v_echo_bw]scale={z_w}:{z_h},crop={w}:{h}:{crop_x_intro}:{crop_y},{BW_GRADE_FILTER}[ve_bw]")
        fc.append(f"[v_echo_col]scale={z_w}:{z_h},crop={w}:{h}:{crop_x_climax}:{crop_y},{WARM_GRADE_FILTER}[ve_col]")

        # Mask stream
        fc.append("[1:v]format=gray[dmask]")
        cur = "v_graded"

        if color_l_bw_r:
            e1 = _between_expr(color_l_bw_r)
            fc.append(f"[ve_bw][dmask]alphamerge[sp1_r]")
            fc.append(f"[{cur}][sp1_r]overlay=0:0:enable='{e1}'[sp1_c]")
            fc.append(f"[sp1_c][2:v]overlay=0:0:enable='{e1}'[cur1]")
            cur = "cur1"
        else:
            fc.append("[ve_bw]nullsink")

        if bw_l_color_r:
            e2 = _between_expr(bw_l_color_r)
            fc.append(f"[{cur}]split=2[cur_c2_src][cur_c2_bwsrc]")
            fc.append(f"[cur_c2_bwsrc]{BW_GRADE_FILTER}[cur_bw_base]")
            fc.append(f"[cur_c2_src][cur_bw_base]overlay=0:0:enable='{e2}'[cur_c2_pre]")
            fc.append(f"[ve_col][dmask]alphamerge[sp2_r]")
            fc.append(f"[cur_c2_pre][sp2_r]overlay=0:0:enable='{e2}'[sp2_c]")
            fc.append(f"[sp2_c][2:v]overlay=0:0:enable='{e2}'[cur2]")
            cur = "cur2"
        else:
            fc.append("[ve_col]nullsink")

        # Smooth ramped 3-stage whip-focus Gaussian blur dissolves
        blur_chain = []
        for d in dissolves[:12]:
            at = d["at"]
            half = d["dur"] * 0.5
            sig = d["sigma"]
            s_out = max(0.0, at - half)
            s_mid = max(0.0, at - half * 0.52)
            s_pk0 = max(0.0, at - half * 0.22)
            s_pk1 = min(dur, at + half * 0.22)
            e_mid = min(dur, at + half * 0.52)
            e_out = min(dur, at + half)
            blur_chain.append(f"gblur=sigma={max(3, int(sig*0.35))}:steps=1:enable='between(t,{s_out:.3f},{s_mid:.3f})+between(t,{e_mid:.3f},{e_out:.3f})'")
            blur_chain.append(f"gblur=sigma={max(6, int(sig*0.72))}:steps=1:enable='between(t,{s_mid:.3f},{s_pk0:.3f})+between(t,{s_pk1:.3f},{e_mid:.3f})'")
            blur_chain.append(f"gblur=sigma={sig}:steps=1:enable='between(t,{s_pk0:.3f},{s_pk1:.3f})'")
        blur_str = ("," + ",".join(blur_chain)) if blur_chain else ""

        esc_ass = str(callouts_ass).replace("\\\\", "/").replace(":", "\\\\:")
        fc.append(
            f"[{cur}]drawbox=x=0:y=0:w=iw:h={bar_h}:color=black:t=fill,"
            f"drawbox=x=0:y=ih-{bar_h}:w=iw:h={bar_h}:color=black:t=fill"
            f"{blur_str},ass='{esc_ass}',format=yuv420p[vout]"
        )

        ff_args = [
            "ffmpeg", "-y", "-v", "warning",
            "-i", video_path,
            "-loop", "1", "-t", f"{dur:.2f}", "-i", mask_png,
            "-loop", "1", "-t", f"{dur:.2f}", "-i", seam_png,
        ]
        use_bgm = bool(bg_music_path and os.path.exists(bg_music_path))
        if use_bgm:
            ff_args += ["-stream_loop", "-1", "-i", str(bg_music_path)]

        # Broadcast audio mastering (-14 LUFS / -1.0 dBTP)
        fade_out_st = max(0.5, dur - 0.85)
        if meta["has_audio"]:
            if use_bgm:
                fc.append(
                    f"[0:a]aresample=48000,aformat=channel_layouts=stereo[sp];"
                    f"[3:a]aresample=48000,aformat=channel_layouts=stereo,volume={bg_music_volume:.2f},"
                    f"atrim=0:{dur:.2f},afade=t=in:st=0:d=1.2,afade=t=out:st={fade_out_st:.2f}:d=0.85[bg];"
                    f"[sp][bg]amix=inputs=2:duration=first:dropout_transition=0,"
                    f"loudnorm=I=-14:TP=-1.0:LRA=11,"
                    f"afade=t=in:st=0:d=0.35,afade=t=out:st={fade_out_st:.2f}:d=0.85[aout]"
                )
            else:
                fc.append(
                    f"[0:a]aresample=48000,aformat=channel_layouts=stereo,"
                    f"loudnorm=I=-14:TP=-1.0:LRA=11,"
                    f"afade=t=in:st=0:d=0.35,afade=t=out:st={fade_out_st:.2f}:d=0.85[aout]"
                )
        else:
            ff_args += ["-f", "lavfi", "-t", f"{dur:.2f}", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000"]
            an_idx = 4 if use_bgm else 3
            fc.append(f"[{an_idx}:a]acopy[aout]")

        main_out = str(scratch / "main_body.mp4")
        print(f"[RENDER] Rendering Tafsir Cinema body ({dur:.1f}s, {w}x{h} @ {fps}fps)...")
        _run([
            *ff_args,
            "-filter_complex", ";".join(fc),
            "-map", "[vout]", "-map", "[aout]",
            "-r", str(fps), "-t", f"{dur:.2f}",
            *v_enc,
            "-c:a", "aac", "-b:a", "160k", "-ar", "48000",
            "-movflags", "+faststart",
            main_out,
        ])

        parts = [main_out]
        cc = plan.get("credit_card") or {}
        if cc.get("title"):
            print("[RENDER] Appending 3-tier pure-black credit card...")
            parts.append(_render_credit_card_mp4(str(scratch / "credit.mp4"), w, h, fps, cc, font_name, v_enc, scratch))
        if include_bumper:
            print("[RENDER] Appending custom brand outro bumper...")
            parts.append(
                _render_brand_bumper_mp4(
                    str(scratch / "bumper.mp4"),
                    w, h, fps, v_enc, scratch,
                    brand_bg=brand_bg,
                    brand_accent=brand_accent,
                    brand_logo_path=brand_logo_path,
                )
            )

        out_p = Path(output_path)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        if len(parts) == 1:
            shutil.copy2(parts[0], str(out_p))
        else:
            concat_txt = scratch / "concat.txt"
            concat_txt.write_text("\\n".join(f"file '{p}'" for p in parts) + "\\n", encoding="utf-8")
            _run([
                "ffmpeg", "-y", "-v", "error",
                "-f", "concat", "-safe", "0", "-i", str(concat_txt),
                "-c", "copy", "-movflags", "+faststart",
                str(out_p),
            ])
        size_mb = out_p.stat().st_size / (1024 * 1024)
        print(f"[DONE] Tafsir Cinema saved -> {out_p.resolve()} ({size_mb:.2f} MB)")
        return str(out_p.resolve())


def main() -> int:
    ap = argparse.ArgumentParser(description="Tafsir Cinema Engine - Topic-Agnostic (Gemini Helium + FFmpeg)")
    ap.add_argument("--video", required=True, help="Input speaker video path")
    ap.add_argument("--srt", default="", help="Optional SRT subtitle/transcript path")
    ap.add_argument("--output", default="cinema_duality_output.mp4", help="Output MP4 path")
    ap.add_argument("--plan", default="", help="Optional pre-generated tafsir_plan.json path")
    ap.add_argument("--save-plan", default="tafsir_plan.json", help="Where to save generated plan JSON")
    ap.add_argument("--bg-music", default="", help="Optional vocalless ambient music bed")
    ap.add_argument("--bgm-vol", type=float, default=DEFAULT_BGM_VOL, help="BG music volume (default 0.14)")
    ap.add_argument("--title", default="", help="Credit card title (optional; inferred from transcript if blank)")
    ap.add_argument("--subtitle", default="", help="Credit card subtitle (optional; inferred if blank)")
    ap.add_argument("--date", default="", help="Credit card date line (optional)")
    ap.add_argument("--model", default=DEFAULT_MODEL, help="Gemini model (default: gemini-helium)")
    ap.add_argument("--include-bumper", action="store_true", help="Append optional closing brand bumper (off by default)")
    ap.add_argument("--brand-logo", default="", help="Optional PNG logo path for the closing brand bumper")
    ap.add_argument("--brand-bg", default="#16202A", help="Background hex for optional closing brand bumper")
    ap.add_argument("--brand-accent", default="#F1C553", help="Accent hex for optional closing brand bumper")
    ap.add_argument("--no-ai", action="store_true", help="Explicitly skip Gemini Helium and use local heuristic pacing")
    ap.add_argument("--dump-prompt", action="store_true", help="Print the exact Gemini Helium prompt and exit")
    args = ap.parse_args()

    if not os.path.exists(args.video):
        print(f"[ERROR] Video not found: {args.video}", file=sys.stderr)
        return 1

    print("[ANALYZE] Probing video, speech pauses, scene cuts, and speaker position...")
    meta = _ffprobe_media(args.video)
    silences = _detect_silences(args.video)
    cuts = _detect_scene_cuts(args.video)
    speakers = _sample_speaker_sides(args.video, meta["duration"])
    cues = _parse_srt(args.srt or None)
    print(
        f"[ANALYZE] {meta['width']}x{meta['height']} @ {meta['fps']}fps | {meta['duration']:.1f}s | "
        f"{len(silences)} pauses | {len(cuts)} cuts | {len(cues)} SRT cues"
    )

    if args.dump_prompt:
        print(_build_director_prompt(meta, cues, silences, cuts, speakers, args.title, args.subtitle, args.date))
        return 0

    if args.plan and os.path.exists(args.plan):
        print(f"[PLAN] Loading existing editorial plan -> {args.plan}")
        raw_plan = json.loads(Path(args.plan).read_text(encoding="utf-8"))
    elif args.no_ai:
        print("[PLAN] Building local heuristic plan (--no-ai enabled)")
        raw_plan = _build_heuristic_plan(meta, cues, silences, cuts, speakers, args.title, args.subtitle, args.date)
    else:
        print(f"[HELIUM] Directing edit for this video's topic & language with {args.model}...")
        prompt = _build_director_prompt(meta, cues, silences, cuts, speakers, args.title, args.subtitle, args.date)
        raw_plan = _call_gemini_helium(prompt, args.model)

    plan = _sanitize_plan(raw_plan, meta["duration"], speakers)
    if args.save_plan:
        Path(args.save_plan).write_text(json.dumps(plan, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[PLAN] Saved editorial plan ({plan['topic_domain']} / {plan['language']} / {plan['direction']}) -> {args.save_plan}")

    render_tafsir_cinema(
        video_path=args.video,
        output_path=args.output,
        plan=plan,
        meta=meta,
        speaker_samples=speakers,
        bg_music_path=args.bg_music or None,
        bg_music_volume=max(0.0, min(0.8, args.bgm_vol)),
        include_bumper=bool(args.include_bumper or DEFAULT_INCLUDE_BUMPER),
        brand_bg=_parse_hex_rgb(args.brand_bg, DEFAULT_BRAND_BG),
        brand_accent=_parse_hex_rgb(args.brand_accent, DEFAULT_BRAND_ACCENT),
        brand_logo_path=args.brand_logo or None,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
`;
}

export function generateTafsirCinemaColabCell(opts: TafsirCinemaEngineOptions = {}): string {
  const py = generateTafsirCinemaPythonEngine(opts);
  const title = (opts.title || '').replace(/"/g, "'");
  const subtitle = (opts.subtitle || '').replace(/"/g, "'");
  const dateLabel = (opts.dateLabel || '').replace(/"/g, "'");
  const model = (opts.model || 'gemini-helium').replace(/[^a-zA-Z0-9._-]/g, '') || 'gemini-helium';
  const b64 =
    typeof btoa === 'function'
      ? btoa(unescape(encodeURIComponent(py)))
      : Buffer.from(py, 'utf8').toString('base64');

  return `#@title Tafsir Cinema Engine - Topic-Agnostic (Gemini Helium) { display-mode: "form" }
# Leave CREDIT_TITLE/SUBTITLE blank to let Gemini Helium infer them from your video's own transcript.
# GEMINI_API_KEY is read automatically from Colab Secrets.
VIDEO_PATH = "/content/drive/MyDrive/input.mp4" #@param {type:"string"}
SRT_PATH = "" #@param {type:"string"}
BG_MUSIC_PATH = "" #@param {type:"string"}
OUTPUT_PATH = "/content/drive/MyDrive/ai/EQ_ASS_Output/cinema_duality_out.mp4" #@param {type:"string"}
CREDIT_TITLE = "${title}" #@param {type:"string"}
CREDIT_SUBTITLE = "${subtitle}" #@param {type:"string"}
CREDIT_DATE = "${dateLabel}" #@param {type:"string"}
GEMINI_MODEL = "${model}" #@param ["gemini-helium", "gemini-4-neon", "gemini-3.5-flash-lite"]
INCLUDE_BRAND_BUMPER = ${opts.includeTealBumper === true ? 'True' : 'False'} #@param {type:"boolean"}
BRAND_LOGO_PATH = "" #@param {type:"string"}
BRAND_BG_HEX = "#16202A" #@param {type:"string"}
BRAND_ACCENT_HEX = "#F1C553" #@param {type:"string"}

import base64, os, subprocess, sys
from pathlib import Path

subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "-U", "google-genai", "pillow", "opencv-python-headless"])

try:
    from google.colab import userdata
    _k = (userdata.get("GEMINI_API_KEY") or "").strip()
    if _k:
        os.environ["GEMINI_API_KEY"] = _k
except Exception:
    pass

engine_path = Path("/content/tafsir_cinema_engine.py")
engine_path.write_bytes(base64.b64decode(${JSON.stringify(b64)}))

cmd = [
    sys.executable, str(engine_path),
    "--video", VIDEO_PATH,
    "--output", OUTPUT_PATH,
    "--model", GEMINI_MODEL,
]
if SRT_PATH.strip():
    cmd += ["--srt", SRT_PATH.strip()]
if BG_MUSIC_PATH.strip():
    cmd += ["--bg-music", BG_MUSIC_PATH.strip()]
if CREDIT_TITLE.strip():
    cmd += ["--title", CREDIT_TITLE.strip()]
if CREDIT_SUBTITLE.strip():
    cmd += ["--subtitle", CREDIT_SUBTITLE.strip()]
if CREDIT_DATE.strip():
    cmd += ["--date", CREDIT_DATE.strip()]
if INCLUDE_BRAND_BUMPER:
    cmd += ["--include-bumper", "--brand-bg", BRAND_BG_HEX.strip(), "--brand-accent", BRAND_ACCENT_HEX.strip()]
    if BRAND_LOGO_PATH.strip():
        cmd += ["--brand-logo", BRAND_LOGO_PATH.strip()]

print("[CINEMA ENGINE] Launching topic-agnostic Gemini Helium engine...")
subprocess.check_call(cmd)
`;
}
