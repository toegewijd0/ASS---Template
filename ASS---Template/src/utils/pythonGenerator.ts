import { type EqualizerConfig, THEME_PRESETS } from '../types/equalizer';
import type { ShortsTemplateConfig } from '../types/template';

function pyStr(value: string): string {
  return JSON.stringify(value);
}

function pyBool(value: boolean): string {
  return value ? 'True' : 'False';
}

function pyNum(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(decimals);
}

/**
 * Generates a single self-contained Google Colab cell with #@param form controls
 * for EVERY equalizer and Phase 2 Shorts template setting, inline PNG preview,
 * FFmpeg -c:a copy extraction, .ass generation, transparent overlay PNG, and MP4 render.
 */
export function generateColabCell(
  eq: EqualizerConfig,
  tpl: ShortsTemplateConfig,
): string {
  return `#@title ASS EQ Studio — Phase 1 (Equalizer .ass) + Phase 2 (Shorts Glass Card Template) { display-mode: "form" }
# Run this single cell in Google Colab. No GitHub clone required.
# Every parameter below matches your current settings from ASS EQ Studio.

#@markdown ### 1. Media Sources (Leave blank to upload interactively or use built-in demo beat)
audio_or_video_path = "" #@param {type:"string"}
background_image_or_video_path = "" #@param {type:"string"}
main_frame_video_or_image_path = "" #@param {type:"string"}
general_data_json_path = "" #@param {type:"string"}
use_colab_upload_dialog = False #@param {type:"boolean"}
output_prefix = "shorts_project" #@param {type:"string"}
render_final_mp4 = False #@param {type:"boolean"}
auto_download_outputs = False #@param {type:"boolean"}

#@markdown ### 2. Equalizer Preset, Style & Geometry
theme_preset = "custom" #@param ["custom", ${THEME_PRESETS.map((t) => pyStr(t.id)).join(', ')}]
eq_style = ${pyStr(eq.style)} #@param ["horizon", "mirror", "bars", "peaks", "waveform", "radial", "diamonds", "arc"]
show_horizon_line = ${pyBool(eq.showHorizonLine)} #@param {type:"boolean"}
play_res_x = ${Math.round(eq.playResX)} #@param {type:"integer"}
play_res_y = ${Math.round(eq.playResY)} #@param {type:"integer"}
fps = ${pyNum(eq.fps, 3)} #@param {type:"number"}
band_count = ${Math.round(eq.bandCount)} #@param {type:"slider", min:8, max:64, step:2}
bar_width = ${Math.round(eq.barWidth)} #@param {type:"slider", min:4, max:48, step:1}
bar_gap = ${Math.round(eq.barGap)} #@param {type:"slider", min:0, max:24, step:1}
max_height = ${Math.round(eq.maxHeight)} #@param {type:"slider", min:40, max:540, step:10}
min_height = ${Math.round(eq.minHeight)} #@param {type:"slider", min:2, max:40, step:1}
corner_radius = ${Math.round(eq.cornerRadius)} #@param {type:"slider", min:0, max:16, step:1}
radial_inner_radius = ${Math.round(eq.radialInnerRadius)} #@param {type:"slider", min:50, max:600, step:10}
pos_x = ${Math.round(eq.posX)} #@param {type:"integer"}
pos_y = ${Math.round(eq.posY)} #@param {type:"integer"}

#@markdown ### 3. Equalizer Colors & Appearance
primary_color = ${pyStr(eq.primaryColor)} #@param {type:"string"}
secondary_color = ${pyStr(eq.secondaryColor)} #@param {type:"string"}
use_secondary_color = ${pyBool(eq.useSecondaryColor)} #@param {type:"boolean"}
opacity_percent = ${Math.round(eq.opacity)} #@param {type:"slider", min:20, max:100, step:5}
blur_amount = ${pyNum(eq.blur, 1)} #@param {type:"slider", min:0, max:6, step:0.2}
border_width = ${pyNum(eq.borderWidth, 1)} #@param {type:"slider", min:0, max:4, step:0.5}
border_color = ${pyStr(eq.borderColor)} #@param {type:"string"}
ass_style_name = ${pyStr(eq.styleName)} #@param {type:"string"}
ass_layer = ${Math.round(eq.layer)} #@param {type:"integer"}

#@markdown ### 4. Audio Analysis & Export
sensitivity = ${pyNum(eq.sensitivity, 2)} #@param {type:"slider", min:0.5, max:2.4, step:0.05}
min_freq_hz = ${Math.round(eq.minFreq)} #@param {type:"integer"}
max_freq_hz = ${Math.round(eq.maxFreq)} #@param {type:"integer"}
attack = ${pyNum(eq.attack, 2)} #@param {type:"slider", min:0.1, max:1.0, step:0.02}
release = ${pyNum(eq.release, 2)} #@param {type:"slider", min:0.05, max:0.95, step:0.02}
noise_gate = ${pyNum(eq.noiseGate, 2)} #@param {type:"slider", min:0, max:0.35, step:0.01}
trim_start_sec = ${pyNum(eq.trimStart, 2)} #@param {type:"number"}
trim_end_sec = ${pyNum(eq.trimEnd, 2)} #@param {type:"number"}
time_offset_sec = ${pyNum(eq.timeOffset, 2)} #@param {type:"number"}
export_mode = ${pyStr(eq.exportMode)} #@param ["compact", "per-bar"]
merge_identical_frames = ${pyBool(eq.mergeIdentical)} #@param {type:"boolean"}
quantize_step = ${Math.round(eq.quantizeStep)} #@param {type:"slider", min:1, max:4, step:1}

#@markdown ### 5. Phase 2 — Shorts 9:16 Frosted Glass Card Template
enable_shorts_template = True #@param {type:"boolean"}
tpl_width = ${Math.round(tpl.width)} #@param {type:"integer"}
tpl_height = ${Math.round(tpl.height)} #@param {type:"integer"}
bg_dim = ${pyNum(tpl.bgDim, 2)} #@param {type:"slider", min:0, max:0.85, step:0.02}
bg_blur = ${Math.round(tpl.bgBlur)} #@param {type:"slider", min:0, max:30, step:1}
bg_fit = ${pyStr(tpl.bgFit)} #@param ["cover", "contain"]
card_x = ${Math.round(tpl.cardX)} #@param {type:"integer"}
card_y = ${Math.round(tpl.cardY)} #@param {type:"slider", min:360, max:1420, step:4}
card_width = ${Math.round(tpl.cardWidth)} #@param {type:"slider", min:640, max:1050, step:4}
card_height = ${Math.round(tpl.cardHeight)} #@param {type:"slider", min:340, max:780, step:4}
card_radius = ${Math.round(tpl.cardRadius)} #@param {type:"slider", min:0, max:88, step:2}
card_opacity = ${pyNum(tpl.cardOpacity, 2)} #@param {type:"slider", min:0.05, max:0.95, step:0.02}
card_tint = ${pyStr(tpl.cardTint)} #@param {type:"string"}
card_blur = ${Math.round(tpl.cardBlur)} #@param {type:"slider", min:0, max:45, step:1}
card_border_opacity = ${pyNum(tpl.cardBorderOpacity, 2)} #@param {type:"slider", min:0, max:0.6, step:0.02}
video_padding = ${Math.round(tpl.videoPadding)} #@param {type:"slider", min:16, max:72, step:2}
video_width_ratio = ${pyNum(tpl.videoWidthRatio, 2)} #@param {type:"slider", min:0.34, max:0.58, step:0.01}
video_radius = ${Math.round(tpl.videoRadius)} #@param {type:"slider", min:0, max:36, step:2}
video_fit = ${pyStr(tpl.videoFit)} #@param ["cover", "contain"]
video_frame_mode = ${pyStr(tpl.videoFrameMode)} #@param ["manual", "auto-face"]
video_zoom = ${pyNum(tpl.videoZoom, 2)} #@param {type:"slider", min:1.0, max:5.0, step:0.05}
video_offset_x_pct = ${Math.round(tpl.videoOffsetX)} #@param {type:"slider", min:-100, max:100, step:2}
video_offset_y_pct = ${Math.round(tpl.videoOffsetY)} #@param {type:"slider", min:-100, max:100, step:2}
face_headroom_bias = ${pyNum(tpl.faceHeadroomBias, 2)} #@param {type:"slider", min:0.2, max:0.55, step:0.02}
show_face_marker = ${pyBool(tpl.showFaceGuide)} #@param {type:"boolean"}
show_player_controls = ${pyBool(tpl.showPlayerControls)} #@param {type:"boolean"}
device_label = ${pyStr(tpl.deviceLabel)} #@param {type:"string"}
show_airplay_icon = ${pyBool(tpl.showAirplayIcon)} #@param {type:"boolean"}
show_progress_bar = ${pyBool(tpl.showProgressBar)} #@param {type:"boolean"}
show_transport_buttons = ${pyBool(tpl.showTransportButtons)} #@param {type:"boolean"}
show_volume_slider = ${pyBool(tpl.showVolumeSlider)} #@param {type:"boolean"}
volume_level = ${pyNum(tpl.volumeLevel, 2)} #@param {type:"slider", min:0, max:1, step:0.02}
control_color = ${pyStr(tpl.controlColor)} #@param {type:"string"}
control_opacity = ${pyNum(tpl.controlOpacity, 2)} #@param {type:"slider", min:0.2, max:1, step:0.04}
tpl_show_equalizer = ${pyBool(tpl.showEqualizer)} #@param {type:"boolean"}
tpl_eq_y = ${Math.round(tpl.eqY)} #@param {type:"slider", min:980, max:1720, step:4}
tpl_eq_scale = ${pyNum(tpl.eqScale, 2)} #@param {type:"slider", min:0.35, max:1.35, step:0.03}
show_subtitle_guide = ${pyBool(tpl.showSubtitleGuide)} #@param {type:"boolean"}
show_handle = ${pyBool(tpl.showHandle)} #@param {type:"boolean"}
handle_text = ${pyStr(tpl.handleText)} #@param {type:"string"}
handle_y = ${Math.round(tpl.handleY)} #@param {type:"slider", min:1120, max:1840, step:4}
handle_size = ${Math.round(tpl.handleSize)} #@param {type:"slider", min:18, max:64, step:2}
handle_spacing = ${Math.round(tpl.handleSpacing)} #@param {type:"slider", min:0, max:16, step:1}
handle_color = ${pyStr(tpl.handleColor)} #@param {type:"string"}
handle_opacity = ${pyNum(tpl.handleOpacity, 2)} #@param {type:"slider", min:0.1, max:1, step:0.02}

# ─────────────────────────────────────────────────────────────────────────────
# Engine (FFmpeg -c:a copy + numpy FFT + Aegisub .ass + Pillow Shorts template)
# ─────────────────────────────────────────────────────────────────────────────
import json, math, os, shutil, subprocess, tempfile, wave
import numpy as np
from pathlib import Path

# Apply selected theme preset when theme_preset != "custom"
_THEME_PRESETS = ${JSON.stringify(
    Object.fromEntries(
      THEME_PRESETS.map((t) => [
        t.id,
        {
          eq_style: t.patch.style,
          show_horizon_line: t.patch.showHorizonLine,
          band_count: t.patch.bandCount,
          bar_width: t.patch.barWidth,
          bar_gap: t.patch.barGap,
          max_height: t.patch.maxHeight,
          min_height: t.patch.minHeight,
          corner_radius: t.patch.cornerRadius,
          radial_inner_radius: t.patch.radialInnerRadius,
          primary_color: t.patch.primaryColor,
          secondary_color: t.patch.secondaryColor,
          use_secondary_color: t.patch.useSecondaryColor,
          opacity_percent: t.patch.opacity,
          border_width: t.patch.borderWidth,
          blur_amount: t.patch.blur,
          sensitivity: t.patch.sensitivity,
        },
      ]),
    ),
    null,
    2,
  )
    .replace(/\btrue\b/g, 'True')
    .replace(/\bfalse\b/g, 'False')
    .replace(/\bnull\b/g, 'None')}

if theme_preset != "custom" and theme_preset in _THEME_PRESETS:
    _p = _THEME_PRESETS[theme_preset]
    for _k, _v in _p.items():
        if _v is not None:
            globals()[_k] = _v
    print(f"Applied theme preset: {theme_preset}")

try:
    from PIL import Image, ImageDraw, ImageFilter, ImageFont
except ImportError:
    subprocess.check_call(["pip", "install", "-q", "pillow", "numpy"])
    from PIL import Image, ImageDraw, ImageFilter, ImageFont

try:
    from IPython.display import Image as IPyImage, display
    IN_COLAB_DISPLAY = True
except Exception:
    IN_COLAB_DISPLAY = False

if use_colab_upload_dialog:
    try:
        from google.colab import files
        print("Upload audio/video (optional)...")
        up = files.upload()
        if up and not audio_or_video_path:
            audio_or_video_path = list(up.keys())[0]
    except Exception as e:
        print("Colab upload skipped:", e)

def _hex_rgb(h):
    h = (h or "#FFFFFF").strip().lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    h = h.ljust(6, "0")[:6]
    return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))

def _hex_ass(h):
    r, g, b = _hex_rgb(h)
    return f"&H{b:02X}{g:02X}{r:02X}&"

def _hex_ass_style(h, op_pct):
    r, g, b = _hex_rgb(h)
    a = int(round(((100 - max(0, min(100, op_pct))) / 100.0) * 255))
    return f"&H{a:02X}{b:02X}{g:02X}{r:02X}"

def _fmt_time(sec):
    cs = max(0, int(round(sec * 100)))
    s, cs = divmod(cs, 100)
    m, s = divmod(s, 60)
    h, m = divmod(m, 60)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"

def _q(v, step):
    s = max(1, int(step))
    return int(round(v / s) * s)

def _extract_audio_copy(src_path, work_dir):
    if not shutil.which("ffmpeg"):
        raise RuntimeError("ffmpeg not found. Install ffmpeg or run in Google Colab.")
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a:0",
         "-show_entries", "stream=codec_name",
         "-of", "default=noprint_wrappers=1:nokey=1", src_path],
        capture_output=True, text=True
    )
    codec = (probe.stdout.strip().splitlines() or ["audio"])[0]
    ext_map = {"aac": ".m4a", "alac": ".m4a", "mp3": ".mp3", "opus": ".opus", "vorbis": ".ogg", "flac": ".flac"}
    ext = ext_map.get(codec, ".mka")
    out_audio = str(Path(work_dir) / f"extracted_copy{ext}")
    res = subprocess.run(["ffmpeg", "-y", "-i", src_path, "-vn", "-map", "0:a:0", "-c:a", "copy", out_audio],
                         capture_output=True, text=True)
    if res.returncode != 0:
        out_audio = str(Path(work_dir) / "extracted_copy.mka")
        subprocess.check_call(["ffmpeg", "-y", "-i", src_path, "-vn", "-map", "0:a:0", "-c:a", "copy", out_audio])
    print(f"Extracted audio ({codec}) via: ffmpeg -vn -c:a copy -> {out_audio}")
    return out_audio

def _decode_mono_pcm(audio_path, work_dir, sr=44100):
    if audio_path and os.path.exists(audio_path):
        src = audio_path
        if Path(audio_path).suffix.lower() in {".mp4", ".mkv", ".mov", ".webm", ".avi", ".m4v", ".ts"}:
            src = _extract_audio_copy(audio_path, work_dir)
        wav_path = str(Path(work_dir) / "analysis.wav")
        subprocess.check_call([
            "ffmpeg", "-y", "-i", src, "-ac", "1", "-ar", str(sr),
            "-f", "wav", wav_path
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        with wave.open(wav_path, "rb") as wf:
            raw = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
            return raw, wf.getframerate()
    # Deterministic 120 BPM demo synth beat when no audio uploaded
    dur = 8.0
    t = np.linspace(0, dur, int(sr * dur), endpoint=False, dtype=np.float32)
    beat = (t * 2.0) % 1.0
    kick = np.sin(2 * np.pi * (48 + 90 * np.exp(-beat * 18)) * t) * np.exp(-beat * 8)
    snare_t = ((t * 2.0 + 0.5) % 1.0)
    rng = np.random.default_rng(42)
    noise = rng.normal(0, 1, t.shape).astype(np.float32)
    snare = noise * np.exp(-snare_t * 22) * 0.45
    hat = noise * np.exp(-(((t * 8.0) % 1.0) * 32)) * 0.25
    chord = (np.sin(2 * np.pi * 220 * t) + 0.6 * np.sin(2 * np.pi * 330 * t) + 0.4 * np.sin(2 * np.pi * 660 * t)) * 0.16
    sig = np.clip(kick * 0.65 + snare + hat + chord, -1.0, 1.0)
    return sig, sr

def _analyze_frames(samples, sr):
    dur = len(samples) / float(sr)
    t0 = max(0.0, min(dur, float(trim_start_sec)))
    t1 = max(t0 + 0.2, min(dur, float(trim_end_sec) if trim_end_sec > 0 else dur))
    fft_size = 2048
    win = np.hanning(fft_size).astype(np.float32)
    n_frames = max(1, int(math.floor((t1 - t0) * fps)))
    edges = np.geomspace(max(20.0, min_freq_hz), min(sr * 0.49, max(min_freq_hz + 200, max_freq_hz)), band_count + 1)
    prev = np.zeros(band_count, dtype=np.float32)
    peaks = np.zeros(band_count, dtype=np.float32)
    frames = []
    for fi in range(n_frames):
        cur_t = t0 + fi / float(fps)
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
    return frames

def _rect_path(x, y, w, h, r):
    r = max(0, min(int(r), min(int(w), int(h)) // 2))
    x2, y2 = x + w, y + h
    if r <= 1:
        return f"m {x} {y} l {x2} {y} {x2} {y2} {x} {y2}"
    k = max(1, int(round(r * 0.45)))
    return (f"m {x+r} {y} l {x2-r} {y} b {x2-k} {y} {x2} {y+k} {x2} {y+r} "
            f"l {x2} {y2-r} b {x2} {y2-k} {x2-k} {y2} {x2-r} {y2} "
            f"l {x+r} {y2} b {x+k} {y2} {x} {y2-k} {x} {y2-r} "
            f"l {x} {y+r} b {x} {y+k} {x+k} {y} {x+r} {y}")

def _horizon_line(half_span, cy, half_thick, step):
    xl, xr = _q(-half_span, step), _q(half_span, step)
    ml, mr = _q(-half_span * 0.42, step), _q(half_span * 0.42, step)
    yt, yb, yc = _q(cy - half_thick, step), _q(cy + half_thick, step), _q(cy, step)
    return f"m {xl} {yc} b {ml} {yt} {mr} {yt} {xr} {yc} b {mr} {yb} {ml} {yb} {xl} {yc}"

def _build_ass_text(frames, target_res_x, target_res_y, target_x, target_y, scale_factor=1.0):
    bw = max(2, _q(bar_width * scale_factor, quantize_step))
    gap = max(0, _q(bar_gap * scale_factor, quantize_step))
    mxh = max(10, int(round(max_height * scale_factor)))
    mnh = max(2, int(round(min_height * scale_factor)))
    n = band_count
    total_w = n * bw + max(0, n - 1) * gap
    left0 = -total_w / 2.0
    st = max(1, int(quantize_step))
    style_name = "".join(c for c in ass_style_name if c.isalnum() or c in "_-") or "AudioEQ"
    p_ass, s_ass, b_ass = _hex_ass(primary_color), _hex_ass(secondary_color), _hex_ass(border_color)
    alpha_int = int(round(((100 - max(0, min(100, opacity_percent))) / 100.0) * 255))
    alpha_tag = f"\\1a&H{alpha_int:02X}&" if alpha_int > 0 else ""
    blur_tag = f"\\blur{blur_amount:.1f}" if blur_amount > 0 else ""
    bc_tag = f"\\3c{b_ass}" if border_width > 0 else ""
    base_tags = f"\\an5\\pos({int(target_x)},{int(target_y)})\\bord{border_width}{bc_tag}{blur_tag}{alpha_tag}\\shad0"
    style_line = f"Style: {style_name},Arial,20,{_hex_ass_style(primary_color, opacity_percent)},&H000000FF,{_hex_ass_style(border_color, opacity_percent)},&H00000000,0,0,0,0,100,100,0,0,1,{border_width},0,5,0,0,0,1"
    header = [
        "[Script Info]",
        "; Generated by ASS EQ Studio (Colab / Python)",
        "ScriptType: v4.00+",
        f"PlayResX: {int(target_res_x)}",
        f"PlayResY: {int(target_res_y)}",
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
    fd = 1.0 / max(1.0, float(fps))
    t_base = frames[0][0] if frames else 0.0
    entries = []
    for t_cur, vals, pks in frames:
        prim, sec = [], []
        if eq_style == "horizon":
            pr = max(corner_radius, bw // 2)
            for i in range(n):
                h = max(bw, _q(mnh + vals[i] * (mxh - mnh), st))
                x = _q(left0 + i * (bw + gap), st)
                prim.append(_rect_path(x, _q(-6 - h, st), bw, h, pr))
            if show_horizon_line:
                sec.append(_horizon_line(total_w * 0.56, _q(14 * scale_factor, st), max(2, int(round(3.5 * scale_factor))), st))
        elif eq_style in ("bars", "peaks"):
            by = mxh // 2
            for i in range(n):
                h = max(mnh, _q(mnh + vals[i] * (mxh - mnh), st))
                x = _q(left0 + i * (bw + gap), st)
                prim.append(_rect_path(x, _q(by - h, st), bw, h, corner_radius))
                if eq_style == "peaks" and use_secondary_color:
                    ch = max(3, min(8, int(round(bw * 0.32))))
                    py = _q(by - max(mnh, pks[i] * mxh) - ch - 4, st)
                    sec.append(_rect_path(x, py, bw, ch, min(2, corner_radius)))
            if show_horizon_line:
                sec.append(_horizon_line(total_w * 0.54, by + 12, 2.5, st))
        elif eq_style == "mirror":
            for i in range(n):
                h = max(mnh, _q(mnh + vals[i] * (mxh - mnh), st))
                hh = max(2, h // 2)
                x = _q(left0 + i * (bw + gap), st)
                prim.append(_rect_path(x, -hh, bw, hh * 2, corner_radius))
                if use_secondary_color:
                    ch = max(2, min(6, int(round(bw * 0.25))))
                    ph = max(hh, _q(pks[i] * (mxh / 2), st))
                    sec.append(_rect_path(x, -ph - ch - 3, bw, ch, 1))
                    sec.append(_rect_path(x, ph + 3, bw, ch, 1))
            if show_horizon_line:
                sec.append(_horizon_line(total_w * 0.54, 0, 2, st))
        elif eq_style == "diamonds":
            for i in range(n):
                cx = _q(left0 + i * (bw + gap) + bw / 2, st)
                hh = max(mnh // 2, _q((mnh + vals[i] * (mxh - mnh)) / 2, st))
                hw = max(3, _q(bw * 0.65, st))
                prim.append(f"m {cx} {-hh} l {cx+hw} 0 {cx} {hh} {cx-hw} 0")
            if show_horizon_line:
                sec.append(_horizon_line(total_w * 0.55, 0, 2, st))
        elif eq_style == "waveform":
            by = mxh // 2
            pts = [(_q(left0 + (0 if n <= 1 else i / (n - 1) * total_w), st),
                    _q(by - max(mnh, mnh + vals[i] * (mxh - mnh)), st)) for i in range(n)]
            if len(pts) >= 2:
                prim.append(" ".join([f"m {pts[0][0]} {by}"] + [f"l {px} {py}" for px, py in pts] + [f"l {pts[-1][0]} {by}"]))
        else:
            # radial or arc
            ir = max(120 if eq_style == "arc" else 30, int(round(radial_inner_radius * scale_factor)))
            hw = max(1.5, bw * 0.42)
            for i in range(n):
                ang = ((-math.pi/2 - math.pi*0.34 + i / max(1, n-1) * math.pi*0.68)
                       if eq_style == "arc" else (i / max(1, n) * math.pi * 2 - math.pi / 2))
                cs, sn = math.cos(ang), math.sin(ang)
                px, py = -sn * hw, cs * hw
                sy = ir * 0.72 if eq_style == "arc" else 0
                out_r = ir + max(mnh, mnh + vals[i] * mxh * (0.78 if eq_style == "arc" else 0.65))
                prim.append(
                    f"m {_q(cs*ir+px, st)} {_q(sn*ir+py+sy, st)} "
                    f"l {_q(cs*out_r+px, st)} {_q(sn*out_r+py+sy, st)} "
                    f"{_q(cs*out_r-px, st)} {_q(sn*out_r-py+sy, st)} "
                    f"{_q(cs*ir-px, st)} {_q(sn*ir-py+sy, st)}"
                )
        p_str, s_str = " ".join(prim), " ".join(sec)
        st_sec = time_offset_sec + (t_cur - t_base)
        en_sec = st_sec + fd
        if export_mode == "compact" and merge_identical_frames and entries and entries[-1][2] == p_str and entries[-1][3] == s_str:
            entries[-1][1] = en_sec
        else:
            entries.append([st_sec, en_sec, p_str, s_str])
    events = []
    for st_s, en_s, p_str, s_str in entries:
        ss, es = _fmt_time(st_s), _fmt_time(en_s)
        events.append(f"Dialogue: {ass_layer},{ss},{es},{style_name},,0,0,0,eq-main,{{{base_tags}\\1c{p_ass}\\p1}}{p_str}{{\\p0}}")
        if s_str:
            events.append(f"Dialogue: {ass_layer+1},{ss},{es},{style_name},,0,0,0,eq-peak,{{{base_tags}\\1c{s_ass}\\p1}}{s_str}{{\\p0}}")
    return "\\n".join(header + events) + "\\n"

def _compute_card_layout():
    cw = max(240, min(tpl_width - 24, card_width))
    ch = max(180, min(tpl_height - 80, card_height))
    cx = max(0, min(tpl_width - cw, int(round(card_x - cw / 2))))
    cy = max(0, min(tpl_height - ch, int(round(card_y - ch / 2))))
    pad = max(12, min(80, video_padding))
    inner_h = max(80, ch - pad * 2)
    avail_w = max(160, cw - pad * 2)
    vw = int(round(min(inner_h, avail_w * max(0.32, min(0.60, video_width_ratio)))))
    vh = int(round(inner_h))
    vx, vy = cx + pad, cy + int(round((ch - vh) / 2))
    cl, cr = vx + vw + int(round(pad * 0.72)), cx + cw - int(round(pad * 0.85))
    cw_ctrl = max(120, cr - cl)
    ct, ch_ctrl = vy + int(round(vh * 0.04)), int(round(vh * 0.92))
    return {
        "card": (cx, cy, cw, ch), "video": (vx, vy, vw, vh),
        "ctrl": (cl, ct, cw_ctrl, ch_ctrl, cr),
    }

def _num(v):
    if isinstance(v, (int, float)) and math.isfinite(v):
        return float(v)
    if isinstance(v, str) and v.strip():
        try:
            f = float(v)
            return f if math.isfinite(f) else None
        except Exception:
            return None
    return None

def _parse_box_norm(raw, ref_w=None, ref_h=None):
    if isinstance(raw, list) and len(raw) >= 4:
        a, b, c, d = _num(raw[0]), _num(raw[1]), _num(raw[2]), _num(raw[3])
        if None in (a, b, c, d):
            return None
        looks_norm = max(a, b, c, d) <= 1.2
        is_xyxy = (c > a and d > b and (c - a > 20 and d > b + 20)) if not looks_norm else (c > a and d > b and a > 0 and b > 0 and (c - a) < 0.95)
        x, y, w, h = (a, b, c - a, d - b) if is_xyxy else (a, b, c, d)
        if w <= 0 or h <= 0:
            return None
        rw = 1.0 if looks_norm else float(ref_w or 1920)
        rh = 1.0 if looks_norm else float(ref_h or 1080)
        return (max(0.0, min(1.0, (x + w / 2) / rw)), max(0.0, min(1.0, (y + h / 2) / rh)), (w * h) / (rw * rh))
    if isinstance(raw, dict):
        cx, cy = _num(raw.get("cx", raw.get("center_x", raw.get("centerX")))), _num(raw.get("cy", raw.get("center_y", raw.get("centerY"))))
        if cx is not None and cy is not None:
            is_norm = max(cx, cy) <= 1.2
            rw = 1.0 if is_norm else float(ref_w or 1920)
            rh = 1.0 if is_norm else float(ref_h or 1080)
            return (max(0.0, min(1.0, cx / rw)), max(0.0, min(1.0, cy / rh)), 0.04)
        x1, y1 = _num(raw.get("x1", raw.get("left"))), _num(raw.get("y1", raw.get("top")))
        x2, y2 = _num(raw.get("x2", raw.get("right"))), _num(raw.get("y2", raw.get("bottom")))
        if None not in (x1, y1, x2, y2) and x2 > x1 and y2 > y1:
            is_norm = max(x2, y2) <= 1.2
            rw = 1.0 if is_norm else float(ref_w or 1920)
            rh = 1.0 if is_norm else float(ref_h or 1080)
            return (max(0.0, min(1.0, (x1 + x2) / (2 * rw))), max(0.0, min(1.0, (y1 + y2) / (2 * rh))), ((x2 - x1) * (y2 - y1)) / (rw * rh))
        x, y = _num(raw.get("x")), _num(raw.get("y"))
        w, h = _num(raw.get("w", raw.get("width"))), _num(raw.get("h", raw.get("height")))
        if None not in (x, y, w, h) and w > 0 and h > 0:
            is_norm = max(x, y, w, h) <= 1.2
            rw = 1.0 if is_norm else float(ref_w or 1920)
            rh = 1.0 if is_norm else float(ref_h or 1080)
            return (max(0.0, min(1.0, (x + w / 2) / rw)), max(0.0, min(1.0, (y + h / 2) / rh)), (w * h) / (rw * rh))
    return None

def _load_face_targets(json_path):
    if not json_path or not os.path.exists(json_path):
        return []
    raw = json.loads(Path(json_path).read_text(encoding="utf-8"))
    ref_w, ref_h, def_fps = None, None, float(fps)
    items = []
    if isinstance(raw, list):
        items = raw
    elif isinstance(raw, dict):
        ref_w = _num(raw.get("width", raw.get("video_width", raw.get("videoWidth"))))
        ref_h = _num(raw.get("height", raw.get("video_height", raw.get("videoHeight"))))
        def_fps = _num(raw.get("fps", raw.get("frame_rate"))) or def_fps
        for k in ("scenes", "shots", "segments", "frames", "tracks", "data", "crops", "results"):
            if isinstance(raw.get(k), list):
                items = raw[k]
                break
        if not items:
            items = [raw]
    targets = []
    for i, it in enumerate(items):
        if not isinstance(it, dict):
            continue
        chosen = None
        for fk in ("speaker_box", "speaker", "best_face", "crop", "target_box", "face", "bbox", "box"):
            if fk in it:
                chosen = _parse_box_norm(it[fk], ref_w, ref_h)
                if chosen:
                    break
        if not chosen:
            chosen = _parse_box_norm(it, ref_w, ref_h)
        if not chosen:
            for lk in ("faces", "detections", "speakers", "tracks", "objects"):
                lst = it.get(lk)
                if isinstance(lst, list):
                    best_rank = -1.0
                    for cand in lst:
                        box = _parse_box_norm(cand.get("bbox", cand.get("box", cand.get("rect", cand))) if isinstance(cand, dict) else cand, ref_w, ref_h)
                        if not box:
                            continue
                        boost = 10.0 if isinstance(cand, dict) and (cand.get("is_speaker") or cand.get("active") or cand.get("speaking")) else 0.0
                        conf = float(_num(cand.get("score", cand.get("confidence", 1.0))) or 1.0) if isinstance(cand, dict) else 1.0
                        rank = boost + box[2] * max(0.2, conf)
                        if rank > best_rank:
                            best_rank, chosen = rank, box
                    if chosen:
                        break
        if not chosen:
            continue
        t0 = _num(it.get("start", it.get("start_time", it.get("startTime", it.get("t0", it.get("time", it.get("timestamp")))))))
        t1 = _num(it.get("end", it.get("end_time", it.get("endTime", it.get("t1")))))
        fi = _num(it.get("frame", it.get("frame_index")))
        if t0 is None and fi is not None:
            t0 = fi / max(1.0, def_fps)
        if t0 is None:
            t0 = targets[-1]["end"] if targets else 0.0
        if t1 is None:
            t1 = t0 + (1.0 / max(1.0, def_fps))
        targets.append({"start": max(0.0, t0), "end": max(t0 + 0.02, t1), "cx": chosen[0], "cy": chosen[1]})
    targets.sort(key=lambda x: x["start"])
    if targets:
        print(f"Loaded {len(targets)} speaker face target(s) from {json_path}")
    return targets

def _compute_crop_rect(src_w, src_h, dst_w, dst_h, face_target=None):
    zm = max(1.0, min(3.0, float(video_zoom)))
    sr, dr = src_w / max(1.0, src_h), dst_w / max(1.0, dst_h)
    base_w, base_h = (src_h * dr, src_h) if sr > dr else (src_w, src_w / dr)
    sw, sh = max(2, int(round(base_w / zm))), max(2, int(round(base_h / zm)))
    max_sx, max_sy = max(0, src_w - sw), max(0, src_h - sh)
    if face_target is not None:
        raw_sx = face_target["cx"] * src_w - sw / 2.0
        raw_sy = face_target["cy"] * src_h - sh * max(0.15, min(0.6, float(face_headroom_bias)))
        return int(max(0, min(max_sx, round(raw_sx)))), int(max(0, min(max_sy, round(raw_sy)))), sw, sh
    ox = max(-100.0, min(100.0, float(video_offset_x_pct))) / 100.0
    oy = max(-100.0, min(100.0, float(video_offset_y_pct))) / 100.0
    sx = int(max(0, min(max_sx, round(max_sx * 0.5 + ox * max_sx * 0.5))))
    sy = int(max(0, min(max_sy, round(max_sy * 0.5 + oy * max_sy * 0.5))))
    return sx, sy, sw, sh

def _fit_image(img, w, h, fit="cover", face_target=None):
    img = img.convert("RGB")
    sw, sh = img.size
    sr, dr = sw / max(1, sh), w / max(1, h)
    if fit == "contain":
        out = Image.new("RGB", (w, h), (15, 18, 22))
        dw, dh = (w, int(round(w / sr))) if sr > dr else (int(round(h * sr)), h)
        out.paste(img.resize((dw, dh), Image.LANCZOS), ((w - dw) // 2, (h - dh) // 2))
        return out
    cx, cy, cw, ch = _compute_crop_rect(sw, sh, w, h, face_target=face_target)
    return img.crop((cx, cy, cx + cw, cy + ch)).resize((w, h), Image.LANCZOS)

def _load_frame_from_path(path, w, h, fit, work_dir, face_target=None):
    if not path or not os.path.exists(path):
        return None
    if Path(path).suffix.lower() in {".mp4", ".mkv", ".mov", ".webm", ".avi", ".m4v"}:
        tmp_png = str(Path(work_dir) / f"frame_{abs(hash(path))}.png")
        subprocess.run(["ffmpeg", "-y", "-i", path, "-frames:v", "1", tmp_png],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if os.path.exists(tmp_png):
            return _fit_image(Image.open(tmp_png), w, h, fit, face_target=face_target)
        return None
    return _fit_image(Image.open(path), w, h, fit, face_target=face_target)

def _load_font(size, serif=False):
    candidates = (
        ["/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf", "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf"]
        if serif else
        ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"]
    )
    for fp in candidates:
        if os.path.exists(fp):
            return ImageFont.truetype(fp, int(size))
    return ImageFont.load_default()

def _render_shorts_png(frames, work_dir, mode="preview"):
    W, H = int(tpl_width), int(tpl_height)
    lay = _compute_card_layout()
    cx, cy, cw, ch = lay["card"]
    vx, vy, vw, vh = lay["video"]
    cl, ct, ctrl_w, ctrl_h, cr = lay["ctrl"]

    if mode == "overlay":
        canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    else:
        bg = _load_frame_from_path(background_image_or_video_path, W, H, bg_fit, work_dir)
        if bg is None:
            y_arr = np.linspace(0, 1, H)[:, None]
            x_arr = np.linspace(0, 1, W)[None, :]
            beam = np.exp(-((x_arr - 0.65) ** 2) / 0.032) * 0.42
            floor = np.exp(-((y_arr - 0.90) ** 2) / 0.05) * beam * 1.4
            r = np.clip(18 + 205 * (beam * 0.6 + floor), 0, 255)
            g = np.clip(22 + 160 * (beam * 0.6 + floor), 0, 255)
            b = np.clip(28 + 108 * (beam * 0.55 + floor), 0, 255)
            bg = Image.fromarray(np.stack([r, g, b], axis=-1).astype(np.uint8), "RGB")
        if bg_blur > 0:
            bg = bg.filter(ImageFilter.GaussianBlur(radius=bg_blur))
        canvas = bg.convert("RGBA")
        if bg_dim > 0:
            canvas = Image.alpha_composite(canvas, Image.new("RGBA", (W, H), (0, 0, 0, int(255 * bg_dim))))

    # Frosted glass card
    mask = Image.new("L", (cw, ch), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, cw, ch], radius=card_radius, fill=255)
    card_bg = canvas.crop((cx, cy, cx + cw, cy + ch))
    if mode == "preview" and card_blur > 0:
        card_bg = card_bg.filter(ImageFilter.GaussianBlur(radius=card_blur))
    tr, tg, tb = _hex_rgb(card_tint)
    tint_layer = Image.new("RGBA", (cw, ch), (tr, tg, tb, int(255 * card_opacity)))
    frosted = Image.alpha_composite(card_bg, tint_layer) if mode == "preview" else tint_layer
    canvas.paste(frosted, (cx, cy), mask)

    draw = ImageDraw.Draw(canvas, "RGBA")
    if card_border_opacity > 0:
        draw.rounded_rectangle([cx, cy, cx + cw, cy + ch], radius=card_radius,
                               outline=(255, 255, 255, int(255 * card_border_opacity)), width=2)

    # Video rectangle slot
    if mode == "overlay":
        hole = Image.new("L", (vw, vh), 255)
        hole_draw = ImageDraw.Draw(hole)
        hole_draw.rounded_rectangle([0, 0, vw, vh], radius=video_radius, fill=0)
        sub_alpha = canvas.split()[3].crop((vx, vy, vx + vw, vy + vh))
        combined = Image.fromarray(np.minimum(np.array(sub_alpha), np.array(hole)), "L")
        canvas.putalpha(canvas.split()[3])
        alpha_band = canvas.split()[3]
        alpha_band.paste(combined, (vx, vy))
        canvas.putalpha(alpha_band)
    else:
        fg_target = face_targets[0] if (video_frame_mode == "auto-face" and face_targets) else None
        fg = _load_frame_from_path(main_frame_video_or_image_path, vw, vh, video_fit, work_dir, face_target=fg_target)
        vmask = Image.new("L", (vw, vh), 0)
        ImageDraw.Draw(vmask).rounded_rectangle([0, 0, vw, vh], radius=video_radius, fill=255)
        if fg is not None:
            canvas.paste(fg.convert("RGBA"), (vx, vy), vmask)
            if show_face_marker and fg_target is not None:
                fd_m = ImageDraw.Draw(canvas, "RGBA")
                mx, my = vx + vw // 2, vy + int(vh * max(0.15, min(0.6, float(face_headroom_bias))))
                fd_m.ellipse([mx - 18, my - 18, mx + 18, my + 18], outline=(232, 106, 51, 220), width=3)
        else:
            ph = Image.new("RGBA", (vw, vh), (30, 34, 40, 255))
            pd = ImageDraw.Draw(ph)
            f_ph = _load_font(22)
            pd.text((vw // 2, vh // 2 - 12), "Main Video Frame", fill=(220, 226, 232, 160), font=f_ph, anchor="mm")
            pd.text((vw // 2, vh // 2 + 18), f"{vw} x {vh}", fill=(140, 148, 160, 180), font=_load_font(18), anchor="mm")
            canvas.paste(ph, (vx, vy), vmask)

    draw = ImageDraw.Draw(canvas, "RGBA")
    if show_player_controls:
        cr_r, cr_g, cr_b = _hex_rgb(control_color)
        op = control_opacity
        if device_label.strip():
            draw.text((cl, ct + int(ctrl_h * 0.04)), device_label.strip(),
                      fill=(cr_r, cr_g, cr_b, int(255 * op * 0.72)), font=_load_font(int(ch * 0.044)))
        if show_airplay_icon:
            ar = max(18, int(ch * 0.056))
            ax, ay = cr - ar, ct + int(ar * 1.15)
            for rf in (0.46, 0.72, 0.98):
                rad = int(ar * rf)
                draw.arc([ax - rad, ay - rad, ax + rad, ay + rad], 130, 410,
                         fill=(cr_r, cr_g, cr_b, int(255 * op * 0.78)), width=max(2, int(ar * 0.085)))
            draw.ellipse([ax - 4, ay - 4, ax + 4, ay + 4], fill=(cr_r, cr_g, cr_b, int(255 * op * 0.85)))
        if show_progress_bar:
            py = ct + int(ctrl_h * 0.23)
            ph = max(5, int(ch * 0.014))
            draw.rounded_rectangle([cl, py, cr, py + ph], radius=ph // 2,
                                   fill=(cr_r, cr_g, cr_b, int(255 * op * 0.36)))
            draw.rounded_rectangle([cl, py, cl + int(ctrl_w * 0.28), py + ph], radius=ph // 2,
                                   fill=(cr_r, cr_g, cr_b, int(255 * op * 0.92)))
        if show_transport_buttons:
            ty = ct + int(ctrl_h * 0.56)
            sz = int(ch * 0.115)
            bw_p, bh_p, gap_p = int(sz * 0.3), int(sz * 1.15), int(sz * 0.26)
            mx = cl + ctrl_w // 2
            draw.rounded_rectangle([mx - gap_p // 2 - bw_p, ty - bh_p // 2, mx - gap_p // 2, ty + bh_p // 2],
                                   radius=6, fill=(cr_r, cr_g, cr_b, int(255 * op * 0.85)))
            draw.rounded_rectangle([mx + gap_p // 2, ty - bh_p // 2, mx + gap_p // 2 + bw_p, ty + bh_p // 2],
                                   radius=6, fill=(cr_r, cr_g, cr_b, int(255 * op * 0.85)))
            spread = int(ctrl_w * 0.29)
            for dir_s, bx in ((-1, mx - spread), (1, mx + spread)):
                tw, th = int(sz * 0.42), int(sz * 0.34)
                for off in (-tw // 2, tw // 2):
                    ox = bx + dir_s * off
                    pts = [(ox - dir_s * (tw // 2), ty - th), (ox + dir_s * (tw // 2), ty), (ox - dir_s * (tw // 2), ty + th)]
                    draw.polygon(pts, fill=(cr_r, cr_g, cr_b, int(255 * op * 0.65)))
        if show_volume_slider:
            vy_s = ct + int(ctrl_h * 0.89)
            ipad = max(24, int(ctrl_w * 0.10))
            tl, tr_x = cl + ipad, cr - ipad
            th_s = max(4, int(ch * 0.009))
            draw.rounded_rectangle([tl, vy_s - th_s // 2, tr_x, vy_s + th_s // 2], radius=th_s // 2,
                                   fill=(cr_r, cr_g, cr_b, int(255 * op * 0.34)))
            kx = tl + int((tr_x - tl) * max(0.0, min(1.0, volume_level)))
            draw.rounded_rectangle([tl, vy_s - th_s // 2, kx, vy_s + th_s // 2], radius=th_s // 2,
                                   fill=(cr_r, cr_g, cr_b, int(255 * op * 0.88)))
            kr = max(10, int(ch * 0.032))
            draw.ellipse([kx - kr, vy_s - kr, kx + kr, vy_s + kr],
                         fill=(cr_r, cr_g, cr_b, int(255 * min(1.0, op + 0.1))))

    if mode == "preview" and tpl_show_equalizer and frames:
        mid_vals = frames[min(len(frames) - 1, len(frames) // 4)][1]
        eq_r, eq_g, eq_b = _hex_rgb(primary_color)
        sr, sg, sb = _hex_rgb(secondary_color)
        sc = tpl_eq_scale
        bw, gap = max(2, int(bar_width * sc)), max(0, int(bar_gap * sc))
        mxh, mnh = max(10, int(max_height * sc)), max(2, int(min_height * sc))
        tw = band_count * bw + max(0, band_count - 1) * gap
        l0 = W / 2.0 - tw / 2.0
        for i in range(band_count):
            bh = max(bw if eq_style == "horizon" else mnh, int(mnh + mid_vals[i] * (mxh - mnh)))
            bx = int(l0 + i * (bw + gap))
            by = int(tpl_eq_y - 6 * sc - bh) if eq_style == "horizon" else int(tpl_eq_y - bh / 2)
            draw.rounded_rectangle([bx, by, bx + bw, by + bh],
                                   radius=max(corner_radius, bw // 2) if eq_style == "horizon" else corner_radius,
                                   fill=(eq_r, eq_g, eq_b, int(255 * opacity_percent / 100)))
        if show_horizon_line:
            hy = int(tpl_eq_y + 14 * sc)
            draw.rounded_rectangle([int(W / 2 - tw * 0.56), hy - 2, int(W / 2 + tw * 0.56), hy + 2],
                                   radius=2, fill=(sr, sg, sb, int(255 * 0.9)))

    if show_handle and handle_text.strip():
        hr, hg, hb = _hex_rgb(handle_color)
        font_h = _load_font(handle_size, serif=True)
        txt = handle_text.strip()
        if handle_spacing > 0:
            widths = [draw.textlength(ch_i, font=font_h) for ch_i in txt]
            total = sum(widths) + handle_spacing * max(0, len(txt) - 1)
            cur_x = W / 2.0 - total / 2.0
            for ch_i, w_i in zip(txt, widths):
                draw.text((cur_x + w_i / 2.0, handle_y), ch_i,
                          fill=(hr, hg, hb, int(255 * handle_opacity)), font=font_h, anchor="mm")
                cur_x += w_i + handle_spacing
        else:
            draw.text((W // 2, handle_y), txt,
                      fill=(hr, hg, hb, int(255 * handle_opacity)), font=font_h, anchor="mm")
    return canvas

with tempfile.TemporaryDirectory() as work_dir:
    face_targets = _load_face_targets(general_data_json_path) if video_frame_mode == "auto-face" else []
    samples, sr = _decode_mono_pcm(audio_or_video_path, work_dir)
    frames = _analyze_frames(samples, sr)

    ass_out = f"{output_prefix}_equalizer.ass"
    if enable_shorts_template:
        ass_text = _build_ass_text(frames, tpl_width, tpl_height, tpl_width // 2, tpl_eq_y, tpl_eq_scale)
    else:
        ass_text = _build_ass_text(frames, play_res_x, play_res_y, pos_x, pos_y, 1.0)
    Path(ass_out).write_text(ass_text, encoding="utf-8")
    print(f"Saved equalizer ASS: {ass_out} ({len(frames)} frames)")

    if enable_shorts_template:
        prev_png = f"{output_prefix}_preview.png"
        ov_png = f"{output_prefix}_overlay_transparent.png"
        _render_shorts_png(frames, work_dir, "preview").save(prev_png)
        _render_shorts_png(frames, work_dir, "overlay").save(ov_png)
        print(f"Saved preview PNG: {prev_png}")
        print(f"Saved transparent card overlay PNG: {ov_png}")
        if IN_COLAB_DISPLAY:
            display(IPyImage(filename=prev_png, width=320))

    if render_final_mp4 and enable_shorts_template and main_frame_video_or_image_path and os.path.exists(main_frame_video_or_image_path):
        lay = _compute_card_layout()
        vx, vy, vw, vh = lay["video"]
        out_mp4 = f"{output_prefix}_final.mp4"
        bg_in = background_image_or_video_path if background_image_or_video_path and os.path.exists(background_image_or_video_path) else prev_png
        dur = max(1.0, len(frames) / float(fps))
        pr_wh = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", main_frame_video_or_image_path],
            capture_output=True, text=True
        ).stdout.strip().split("x")
        src_w, src_h = (int(pr_wh[0]), int(pr_wh[1])) if len(pr_wh) == 2 else (1920, 1080)
        if video_frame_mode == "auto-face" and len(face_targets) > 1:
            seg_filters = []
            seg_labels = []
            for si, ft in enumerate(face_targets):
                if ft["start"] >= dur:
                    break
                se = min(dur, ft["end"])
                if se <= ft["start"] + 0.02:
                    continue
                csx, csy, csw, csh = _compute_crop_rect(src_w, src_h, vw, vh, face_target=ft)
                lbl = f"fg{si}"
                seg_filters.append(f"[1:v]trim=start={ft['start']:.3f}:end={se:.3f},setpts=PTS-STARTPTS,crop={csw}:{csh}:{csx}:{csy},scale={vw}:{vh}[{lbl}]")
                seg_labels.append(f"[{lbl}]")
            if seg_labels:
                fg_graph = ";".join(seg_filters) + f";{''.join(seg_labels)}concat=n={len(seg_labels)}:v=1:a=0[fg]"
            else:
                csx, csy, csw, csh = _compute_crop_rect(src_w, src_h, vw, vh, face_target=face_targets[0])
                fg_graph = f"[1:v]crop={csw}:{csh}:{csx}:{csy},scale={vw}:{vh}[fg]"
        else:
            ft0 = face_targets[0] if (video_frame_mode == "auto-face" and face_targets) else None
            csx, csy, csw, csh = _compute_crop_rect(src_w, src_h, vw, vh, face_target=ft0)
            fg_graph = f"[1:v]crop={csw}:{csh}:{csx}:{csy},scale={vw}:{vh}[fg]"
        cmd = [
            "ffmpeg", "-y",
            "-loop", "1", "-t", f"{dur:.2f}", "-i", bg_in,
            "-i", main_frame_video_or_image_path,
            "-loop", "1", "-t", f"{dur:.2f}", "-i", ov_png,
            "-filter_complex",
            f"[0:v]scale={tpl_width}:{tpl_height}:force_original_aspect_ratio=increase,crop={tpl_width}:{tpl_height}[bg];"
            f"{fg_graph};"
            f"[bg][fg]overlay={vx}:{vy}:shortest=1[mid];"
            f"[mid][2:v]overlay=0:0:shortest=1,ass={ass_out}[v]",
            "-map", "[v]", "-map", "1:a?", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out_mp4
        ]
        subprocess.check_call(cmd)
        print(f"Rendered final MP4: {out_mp4}")

    if auto_download_outputs:
        try:
            from google.colab import files
            files.download(ass_out)
            if enable_shorts_template:
                files.download(f"{output_prefix}_overlay_transparent.png")
                files.download(f"{output_prefix}_preview.png")
        except Exception:
            pass
`;
}

/**
 * Wraps the Colab cell into a valid nbformat 4 .ipynb notebook ready to upload to Google Colab.
 */
export function generateColabNotebook(
  eq: EqualizerConfig,
  tpl: ShortsTemplateConfig,
  /** Optional pre-built unified-engine cell (defaults to the legacy generateColabCell output). */
  cellCode?: string,
): string {
  const code = cellCode ?? generateColabCell(eq, tpl);
  const notebook = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      colab: { name: 'ASS_EQ_Studio_Shorts_Template.ipynb', provenance: [] },
      kernelspec: { name: 'python3', display_name: 'Python 3' },
      language_info: { name: 'python' },
    },
    cells: [
      {
        cell_type: 'markdown',
        metadata: {},
        source: [
          '# ASS EQ Studio — Phase 1 (Equalizer `.ass`) + Phase 2 (Shorts Glass Card Template)\n',
          '\n',
          'Adjust any parameter in the `#@param` form below and run the cell.\n',
          '- Extracts audio losslessly from videos with `ffmpeg -vn -c:a copy`.\n',
          '- Generates frame-accurate Aegisub `.ass` equalizer lines.\n',
          '- Generates a 1080×1920 preview PNG and transparent frosted-card overlay PNG (with cutout hole for your main video).\n',
          '- Optionally renders the final 9:16 `.mp4` with FFmpeg.\n',
        ],
      },
      {
        cell_type: 'code',
        metadata: { cellView: 'form' },
        execution_count: null,
        outputs: [],
        source: code.split('\n').map((line, i, arr) => (i < arr.length - 1 ? `${line}\n` : line)),
      },
      {
        cell_type: 'markdown',
        metadata: {},
        source: [
          '## Phase 3: Subtitles (Coming Next)\n',
          'Reserve the space right above the equalizer (`show_subtitle_guide = True` to check alignment) and paste your subtitle `.ass` cell here later.\n',
        ],
      },
    ],
  };
  return JSON.stringify(notebook, null, 2);
}

/**
 * Generates a standalone Python Flask web app for the user's PC (no Node.js required!).
 * Serves a sleek dark HTML studio UI at http://127.0.0.1:5000 with full EQ + Phase 2 Shorts settings.
 */
export function generateFlaskApp(
  eq: EqualizerConfig,
  tpl: ShortsTemplateConfig,
): string {
  return `#!/usr/bin/env python3
"""
ASS EQ Studio — Standalone PC Flask App (Python + FFmpeg)
Run on your PC with no Node.js required:
    pip install flask pillow numpy
    python ass_eq_flask.py
Then open http://127.0.0.1:5000
"""
import io, json, math, os, shutil, subprocess, tempfile, wave
from pathlib import Path
from flask import Flask, Response, jsonify, request, send_file
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 200 * 1024 * 1024

DEFAULTS = ${JSON.stringify(
    {
      eq_style: eq.style,
      show_horizon_line: eq.showHorizonLine,
      band_count: eq.bandCount,
      bar_width: eq.barWidth,
      bar_gap: eq.barGap,
      max_height: eq.maxHeight,
      min_height: eq.minHeight,
      corner_radius: eq.cornerRadius,
      primary_color: eq.primaryColor,
      secondary_color: eq.secondaryColor,
      use_secondary_color: eq.useSecondaryColor,
      opacity_percent: eq.opacity,
      blur_amount: eq.blur,
      sensitivity: eq.sensitivity,
      fps: eq.fps,
      min_freq_hz: eq.minFreq,
      max_freq_hz: eq.maxFreq,
      noise_gate: eq.noiseGate,
      tpl_width: tpl.width,
      tpl_height: tpl.height,
      card_y: tpl.cardY,
      card_width: tpl.cardWidth,
      card_height: tpl.cardHeight,
      card_radius: tpl.cardRadius,
      card_opacity: tpl.cardOpacity,
      card_tint: tpl.cardTint,
      card_blur: tpl.cardBlur,
      video_padding: tpl.videoPadding,
      video_width_ratio: tpl.videoWidthRatio,
      video_radius: tpl.videoRadius,
      device_label: tpl.deviceLabel,
      volume_level: tpl.volumeLevel,
      tpl_eq_y: tpl.eqY,
      tpl_eq_scale: tpl.eqScale,
      handle_text: tpl.handleText,
      handle_y: tpl.handleY,
      handle_size: tpl.handleSize,
      handle_color: tpl.handleColor,
      bg_dim: tpl.bgDim,
    },
    null,
    2,
  ).replace(/\btrue\b/g, 'True').replace(/\bfalse\b/g, 'False')}

WORK = Path(tempfile.gettempdir()) / "ass_eq_flask"
WORK.mkdir(parents=True, exist_ok=True)
STATE = {"audio_path": None, "bg_path": None, "main_path": None}

def _hex_rgb(h):
    h = (h or "#FFFFFF").strip().lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    h = h.ljust(6, "0")[:6]
    return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))

def _hex_ass(h):
    r, g, b = _hex_rgb(h)
    return f"&H{b:02X}{g:02X}{r:02X}&"

def _fmt_time(sec):
    cs = max(0, int(round(sec * 100)))
    s, cs = divmod(cs, 100)
    m, s = divmod(s, 60)
    h, m = divmod(m, 60)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"

def _extract_copy(src):
    out = WORK / "audio_copy.mka"
    subprocess.check_call(["ffmpeg", "-y", "-i", str(src), "-vn", "-map", "0:a:0", "-c:a", "copy", str(out)],
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return out

def _decode_pcm(path=None, sr=44100):
    if path and Path(path).exists():
        wav = WORK / "decode.wav"
        subprocess.check_call(["ffmpeg", "-y", "-i", str(path), "-ac", "1", "-ar", str(sr), "-f", "wav", str(wav)],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        with wave.open(str(wav), "rb") as wf:
            return np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0, wf.getframerate()
    t = np.linspace(0, 8.0, int(sr * 8.0), endpoint=False, dtype=np.float32)
    beat = (t * 2.0) % 1.0
    sig = np.sin(2 * np.pi * (50 + 80 * np.exp(-beat * 18)) * t) * np.exp(-beat * 8) * 0.7
    return sig.astype(np.float32), sr

def _analyze(cfg):
    samples, sr = _decode_pcm(STATE["audio_path"])
    fps = max(10.0, float(cfg.get("fps", 30)))
    bands = max(8, min(64, int(cfg.get("band_count", 52))))
    sens = float(cfg.get("sensitivity", 1.25))
    gate = float(cfg.get("noise_gate", 0.04))
    dur = min(20.0, len(samples) / float(sr))
    fft_size = 2048
    win = np.hanning(fft_size).astype(np.float32)
    edges = np.geomspace(max(20.0, float(cfg.get("min_freq_hz", 45))), min(sr * 0.49, float(cfg.get("max_freq_hz", 10000))), bands + 1)
    prev = np.zeros(bands, dtype=np.float32)
    frames = []
    for fi in range(max(1, int(dur * fps))):
        ct = fi / fps
        start = int(ct * sr) - fft_size // 2
        chunk = np.zeros(fft_size, dtype=np.float32)
        s0, s1 = max(0, start), min(len(samples), start + fft_size)
        if s1 > s0:
            chunk[s0 - start : s1 - start] = samples[s0:s1]
        spec = np.abs(np.fft.rfft(chunk * win)) / (fft_size * 0.25)
        vals = np.zeros(bands, dtype=np.float32)
        for b in range(bands):
            lo = max(1, int(edges[b] * fft_size / sr))
            hi = max(lo + 1, min(len(spec), int(math.ceil(edges[b + 1] * fft_size / sr))))
            raw_v = float(np.sqrt(np.mean(spec[lo:hi] ** 2)))
            v = max(0.0, min(1.0, (raw_v * (1.0 + (b / max(1, bands - 1)) ** 1.1 * 4.6) * sens - gate) / max(0.01, 1.0 - gate)))
            sm = v * 0.78 + prev[b] * 0.22 if v >= prev[b] else v * 0.66 + prev[b] * 0.34
            prev[b] = sm
            vals[b] = sm
        frames.append((ct, vals))
    return frames

def _render_png(cfg, mode="preview"):
    W, H = int(cfg.get("tpl_width", 1080)), int(cfg.get("tpl_height", 1920))
    cw, ch = int(cfg.get("card_width", 964)), int(cfg.get("card_height", 540))
    cx, cy = (W - cw) // 2, int(cfg.get("card_y", 822)) - ch // 2
    pad = int(cfg.get("video_padding", 44))
    vh = ch - pad * 2
    vw = int(min(vh, (cw - pad * 2) * float(cfg.get("video_width_ratio", 0.48))))
    vx, vy = cx + pad, cy + pad
    cl, cr = vx + vw + int(pad * 0.72), cx + cw - int(pad * 0.85)
    if mode == "overlay":
        canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    elif STATE["bg_path"] and Path(STATE["bg_path"]).exists():
        img = Image.open(STATE["bg_path"]).convert("RGB")
        sw, sh = img.size
        sr, dr = sw / sh, W / H
        nw, nh = (int(H * sr), H) if sr > dr else (W, int(W / sr))
        canvas = img.resize((nw, nh), Image.LANCZOS).crop(((nw - W)//2, (nh - H)//2, (nw + W)//2, (nh + H)//2)).convert("RGBA")
    else:
        y_a = np.linspace(0, 1, H)[:, None]
        x_a = np.linspace(0, 1, W)[None, :]
        beam = np.exp(-((x_a - 0.65) ** 2) / 0.032) * 0.42
        canvas = Image.fromarray(np.stack([
            np.clip(18 + 205 * beam * 0.6, 0, 255),
            np.clip(22 + 160 * beam * 0.6, 0, 255),
            np.clip(28 + 108 * beam * 0.55, 0, 255),
        ], axis=-1).astype(np.uint8), "RGB").convert("RGBA")
    mask = Image.new("L", (cw, ch), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, cw, ch], radius=int(cfg.get("card_radius", 48)), fill=255)
    tr, tg, tb = _hex_rgb(cfg.get("card_tint", "#7A756E"))
    tint = Image.new("RGBA", (cw, ch), (tr, tg, tb, int(255 * float(cfg.get("card_opacity", 0.38)))))
    card_bg = canvas.crop((cx, cy, cx + cw, cy + ch))
    if mode == "preview":
        card_bg = card_bg.filter(ImageFilter.GaussianBlur(radius=int(cfg.get("card_blur", 24))))
        canvas.paste(Image.alpha_composite(card_bg, tint), (cx, cy), mask)
    else:
        canvas.paste(tint, (cx, cy), mask)
    draw = ImageDraw.Draw(canvas, "RGBA")
    draw.rounded_rectangle([cx, cy, cx + cw, cy + ch], radius=int(cfg.get("card_radius", 48)), outline=(255, 255, 255, 42), width=2)
    if mode == "overlay":
        a = canvas.split()[3]
        hole = Image.new("L", (vw, vh), 255)
        ImageDraw.Draw(hole).rounded_rectangle([0, 0, vw, vh], radius=int(cfg.get("video_radius", 4)), fill=0)
        a.paste(Image.fromarray(np.minimum(np.array(a.crop((vx, vy, vx+vw, vy+vh))), np.array(hole)), "L"), (vx, vy))
        canvas.putalpha(a)
    else:
        ph = Image.new("RGBA", (vw, vh), (26, 30, 36, 255))
        pd = ImageDraw.Draw(ph)
        pd.text((vw // 2, vh // 2), f"Video Slot {vw}x{vh}", fill=(210, 216, 224, 180), anchor="mm")
        canvas.paste(ph, (vx, vy))
    draw = ImageDraw.Draw(canvas, "RGBA")
    draw.text((cl, vy + 18), str(cfg.get("device_label", "AirPods")), fill=(255, 255, 255, 175))
    py = vy + int(vh * 0.25)
    draw.rounded_rectangle([cl, py, cr, py + 7], radius=3, fill=(255, 255, 255, 90))
    draw.rounded_rectangle([cl, py, cl + int((cr - cl) * 0.28), py + 7], radius=3, fill=(255, 255, 255, 220))
    vy_s = vy + int(vh * 0.88)
    draw.rounded_rectangle([cl + 24, vy_s - 2, cr - 24, vy_s + 2], radius=2, fill=(255, 255, 255, 90))
    kx = cl + 24 + int(((cr - 24) - (cl + 24)) * float(cfg.get("volume_level", 0.72)))
    draw.ellipse([kx - 14, vy_s - 14, kx + 14, vy_s + 14], fill=(255, 255, 255, 235))
    if mode == "preview":
        frames = _analyze(cfg)
        vals = frames[min(len(frames)-1, len(frames)//4)][1]
        sc = float(cfg.get("tpl_eq_scale", 0.68))
        bw, gap = max(2, int(cfg.get("bar_width", 8) * sc)), max(0, int(cfg.get("bar_gap", 14) * sc))
        mxh, mnh = max(10, int(cfg.get("max_height", 84) * sc)), max(2, int(cfg.get("min_height", 8) * sc))
        tw = len(vals) * bw + (len(vals) - 1) * gap
        l0, eq_y = W / 2 - tw / 2, int(cfg.get("tpl_eq_y", 1384))
        pr, pg, pb = _hex_rgb(cfg.get("primary_color", "#FFFFFF"))
        for i, v in enumerate(vals):
            bh = max(bw, int(mnh + v * (mxh - mnh)))
            bx = int(l0 + i * (bw + gap))
            draw.rounded_rectangle([bx, eq_y - 6 - bh, bx + bw, eq_y - 6], radius=bw // 2, fill=(pr, pg, pb, 240))
        if cfg.get("show_horizon_line", True):
            draw.rounded_rectangle([int(W/2 - tw*0.56), eq_y + 10, int(W/2 + tw*0.56), eq_y + 14], radius=2, fill=(237, 230, 216, 220))
    ht = str(cfg.get("handle_text", "")).strip()
    if ht:
        hr, hg, hb = _hex_rgb(cfg.get("handle_color", "#EDE3CD"))
        draw.text((W // 2, int(cfg.get("handle_y", 1474))), ht, fill=(hr, hg, hb, 200), anchor="mm")
    buf = io.BytesIO()
    canvas.save(buf, format="PNG")
    buf.seek(0)
    return buf

HTML = r"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>ASS EQ Studio — Local PC (Flask)</title>
<style>
body{margin:0;font-family:system-ui,sans-serif;background:#111315;color:#e6e9ed}
header{padding:14px 24px;border-bottom:1px solid #262a30;display:flex;justify-content:space-between;align-items:center}
main{max-width:1280px;margin:0 auto;padding:20px;display:grid;grid-template-columns:1fr 340px;gap:20px}
.card{background:#181b1f;border:1px solid #262a30;border-radius:10px;padding:16px}
img{max-height:660px;max-width:100%;display:block;margin:0 auto;border-radius:8px;border:1px solid #2e343d}
label{display:block;font-size:12px;color:#9aa2ae;margin:10px 0 4px}
input,select{width:100%;box-sizing:border-box;background:#111315;color:#e6e9ed;border:1px solid #2f353f;border-radius:6px;padding:7px;font-size:12px}
button,.btn{background:#e86a33;color:#111315;border:0;border-radius:6px;padding:9px 14px;font-weight:600;cursor:pointer;font-size:12px;margin-top:10px;margin-right:6px}
.sec{background:#22262c;color:#e6e9ed;border:1px solid #323842}
</style></head><body>
<header><strong>ASS EQ Studio — Local Python/Flask</strong><span style="font-size:12px;color:#8b939e">FFmpeg -c:a copy + 9:16 Shorts Template</span></header>
<main>
  <div class="card">
    <img id="prev" src="/api/preview" alt="Preview"/>
    <div style="margin-top:12px;text-align:center">
      <button onclick="dl('/api/export-ass','shorts_equalizer.ass')">Download .ass</button>
      <button class="sec" onclick="dl('/api/export-overlay','shorts_overlay_transparent.png')">Overlay PNG (Cutout)</button>
      <button class="sec" onclick="refresh()">Refresh Preview</button>
    </div>
  </div>
  <div class="card">
    <label>Upload Audio / Video (auto ffmpeg -c:a copy)</label><input type="file" id="aud" accept="audio/*,video/*" onchange="upload('audio',this)"/>
    <label>Background Image</label><input type="file" id="bg" accept="image/*" onchange="upload('bg',this)"/>
    <label>Device Label</label><input id="device_label" value="" oninput="refreshSoon()"/>
    <label>Handle / Watermark</label><input id="handle_text" value="" oninput="refreshSoon()"/>
    <label>Card Y (px)</label><input type="range" id="card_y" min="360" max="1420" oninput="refreshSoon()"/>
    <label>Card Opacity</label><input type="range" id="card_opacity" min="0.05" max="0.92" step="0.02" oninput="refreshSoon()"/>
    <label>Volume Knob</label><input type="range" id="volume_level" min="0" max="1" step="0.02" oninput="refreshSoon()"/>
    <label>Equalizer Y (px)</label><input type="range" id="tpl_eq_y" min="980" max="1720" oninput="refreshSoon()"/>
    <label>Bands</label><input type="range" id="band_count" min="8" max="64" step="2" oninput="refreshSoon()"/>
    <label>Sensitivity</label><input type="range" id="sensitivity" min="0.5" max="2.4" step="0.05" oninput="refreshSoon()"/>
  </div>
</main>
<script>
const CFG = __DEFAULTS__;
for (const [k,v] of Object.entries(CFG)) { const el = document.getElementById(k); if (el) el.value = v; }
let timer = null;
function currentCfg(){ const out={...CFG}; for (const k of Object.keys(CFG)){ const el=document.getElementById(k); if(el) out[k]=el.type==='range'?Number(el.value):el.value; } return out; }
function refreshSoon(){ clearTimeout(timer); timer=setTimeout(refresh, 180); }
async function refresh(){ const r=await fetch('/api/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(currentCfg())}); document.getElementById('prev').src=URL.createObjectURL(await r.blob()); }
async function upload(slot,input){ if(!input.files[0])return; const fd=new FormData(); fd.append('file',input.files[0]); fd.append('slot',slot); await fetch('/api/upload',{method:'POST',body:fd}); refresh(); }
async function dl(url,name){ const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(currentCfg())}); const a=document.createElement('a'); a.href=URL.createObjectURL(await r.blob()); a.download=name; a.click(); }
</script></body></html>"""

@app.get("/")
def index():
    return Response(HTML.replace("__DEFAULTS__", json.dumps(DEFAULTS)), mimetype="text/html")

@app.post("/api/upload")
def upload():
    f = request.files.get("file")
    slot = request.form.get("slot", "audio")
    if not f:
        return jsonify({"error": "No file"}), 400
    ext = Path(f.filename or "file").suffix or ".bin"
    dst = WORK / f"{slot}{ext}"
    f.save(dst)
    if slot == "audio" and ext.lower() in {".mp4", ".mkv", ".mov", ".webm", ".avi"}:
        STATE["audio_path"] = str(_extract_copy(dst))
    elif slot == "audio":
        STATE["audio_path"] = str(dst)
    elif slot == "bg":
        STATE["bg_path"] = str(dst)
    return jsonify({"ok": True})

@app.route("/api/preview", methods=["GET", "POST"])
def preview():
    cfg = {**DEFAULTS, **(request.get_json(silent=True) or {})}
    return send_file(_render_png(cfg, "preview"), mimetype="image/png")

@app.post("/api/export-overlay")
def export_overlay():
    cfg = {**DEFAULTS, **(request.get_json(silent=True) or {})}
    return send_file(_render_png(cfg, "overlay"), mimetype="image/png", as_attachment=True, download_name="shorts_overlay_transparent.png")

@app.post("/api/export-ass")
def export_ass():
    cfg = {**DEFAULTS, **(request.get_json(silent=True) or {})}
    frames = _analyze(cfg)
    W, H = int(cfg["tpl_width"]), int(cfg["tpl_height"])
    eq_y = int(cfg["tpl_eq_y"])
    sc = float(cfg["tpl_eq_scale"])
    bw, gap = max(2, int(cfg["bar_width"] * sc)), max(0, int(cfg["bar_gap"] * sc))
    mxh, mnh = max(10, int(cfg["max_height"] * sc)), max(2, int(cfg["min_height"] * sc))
    fps = float(cfg["fps"])
    lines = [
        "[Script Info]", "; Generated by ASS EQ Studio (PC Flask)", "ScriptType: v4.00+",
        f"PlayResX: {W}", f"PlayResY: {H}", "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: AudioEQ,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1",
        "", "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    p_ass = _hex_ass(cfg["primary_color"])
    for t_cur, vals in frames:
        tw = len(vals) * bw + max(0, len(vals) - 1) * gap
        l0 = -tw / 2.0
        parts = []
        for i, v in enumerate(vals):
            h = max(bw, int(round(mnh + v * (mxh - mnh))))
            x = int(round(l0 + i * (bw + gap)))
            y = int(round(-6 - h))
            parts.append(f"m {x} {y} l {x+bw} {y} {x+bw} {y+h} {x} {y+h}")
        lines.append(f"Dialogue: 0,{_fmt_time(t_cur)},{_fmt_time(t_cur + 1/fps)},AudioEQ,,0,0,0,eq-main,{{\\an5\\pos({W//2},{eq_y})\\bord0\\shad0\\1c{p_ass}\\p1}}{' '.join(parts)}{{\\p0}}")
    return Response("\\n".join(lines) + "\\n", mimetype="text/plain", headers={"Content-Disposition": "attachment; filename=shorts_equalizer.ass"})

if __name__ == "__main__":
    print("ASS EQ Studio (Flask) running at http://127.0.0.1:5000")
    app.run(host="127.0.0.1", port=5000, debug=False)
`;
}

export function generateRequirementsTxt(): string {
  return `flask>=3.0.0\npillow>=10.0.0\nnumpy>=1.26.0\n`;
}

export function generateRunPcBat(): string {
  return `@echo off\r\necho Starting ASS EQ Studio (Python / Flask)...\r\npip install -r requirements.txt\r\nstart http://127.0.0.1:5000\r\npython ass_eq_flask.py\r\npause\r\n`;
}
