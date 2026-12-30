export interface TranscriptionWordEntry {
  word: string;
  start: number;
  end: number;
  duration: number;
  silence_before: number;
  silence_type: 'silence' | 'pause' | 'gap' | 'none';
  has_punctuation: boolean;
  is_speech_start: boolean;
  silence_intervals: Array<[number, number]>;
}

export interface TranscriptionJsonOutput {
  audio_path: string;
  total_duration: number;
  silence_intervals: Array<[number, number]>;
  words: TranscriptionWordEntry[];
  /** Optional raw chunk list when importing Script A outputs */
  chunks?: Array<{ text: string; timestamp: [number, number] }>;
}

export interface SrtGeneratorOptions {
  maxWordsPerLine?: number;
  maxCharsPerLine?: number;
  silenceBreakSec?: number;
}

export interface ComprehensionSegment {
  seg_id: string;
  start: number;
  end: number;
  role: 'setup' | 'core' | 'payoff' | 'callback';
  include_in_merge: boolean;
  text_preview?: string;
}

export interface ComprehensionTopic {
  folder_name: string;
  title_en: string;
  title_fa?: string;
  thesis_one_line: string;
  entry_check?: string;
  exit_check?: string;
  segments: ComprehensionSegment[];
  trim_silences?: Array<{ start: number; end: number }>;
  srt_lines?: Array<{
    seg_id: string;
    start_rel: number;
    end_rel: number;
    fa?: string;
    en?: string;
  }>;
}

export interface ComprehensionPlan {
  source_video: string;
  fps?: number;
  recommended_order?: string[];
  notes?: string;
  topics: ComprehensionTopic[];
}

export interface SurgeryRecordEntry {
  id: string;
  createdAt: string;
  category: 'visual' | 'clips' | 'comprehension' | 'transcription' | 'effects' | 'audio' | 'general';
  rating: 'good' | 'mixed' | 'bad';
  feedback: string;
  extractedParams: Record<string, string | number | boolean>;
  snippetPreview?: string;
}

export interface DeepLearningStore {
  version: number;
  updatedAt: string;
  recordCountAnalyzed: number;
  aiNativeRules: string[];
  parameterHeuristics: Record<string, string>;
  failurePatternsToAvoid: string[];
  provenWinningPatterns: string[];
  comprehensionGuidelines: string[];
  editingGuidelines: string[];
  summaryPromptBlock: string;
}

/**
 * Parses FFmpeg `silencedetect` stderr output into `[start, end]` intervals in seconds.
 */
export function parseFfmpegSilenceDetect(
  stderrText: string,
  totalDurationSec?: number,
): Array<[number, number]> {
  const intervals: Array<[number, number]> = [];
  let openStart: number | null = null;
  const re = /silence_(start|end):\s*([0-9]+(?:\.[0-9]+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stderrText)) !== null) {
    const kind = m[1];
    const val = Number.parseFloat(m[2]);
    if (!Number.isFinite(val)) continue;
    if (kind === 'start') {
      openStart = Math.max(0, val);
    } else if (kind === 'end' && openStart !== null) {
      if (val > openStart) {
        intervals.push([Number(openStart.toFixed(3)), Number(val.toFixed(3))]);
      }
      openStart = null;
    }
  }
  if (openStart !== null && totalDurationSec && totalDurationSec > openStart) {
    intervals.push([Number(openStart.toFixed(3)), Number(totalDurationSec.toFixed(3))]);
  }
  return intervals;
}

/**
 * Applies the exact silence-interval adjustment and metadata logic from the user's
 * Colab `transcribe_with_timing` cell to raw Gemini word timestamps.
 */
export function buildTranscriptionJson(params: {
  audioPath: string;
  rawWords: Array<{ word: string; start: number; end: number }>;
  silenceIntervals: Array<[number, number]>;
}): TranscriptionJsonOutput {
  const silences = params.silenceIntervals
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s)
    .map(([s, e]) => [Number(s.toFixed(3)), Number(e.toFixed(3))] as [number, number]);

  const wordsData: TranscriptionWordEntry[] = [];
  let previousEnd = 0;

  for (const raw of params.rawWords) {
    const text = String(raw.word || '').trim();
    if (!text) continue;
    let wordStart = Math.max(0, Number(raw.start) || 0);
    const wordEnd = Math.max(wordStart + 0.02, Number(raw.end) || wordStart + 0.12);

    // Adjust start time if it falls within a silence interval
    for (const [s, e] of silences) {
      if (s <= wordStart && wordStart < e) {
        wordStart = Math.min(e, wordEnd - 0.01);
        break;
      }
    }

    const silenceDuration = wordStart - previousEnd;
    const silenceType: TranscriptionWordEntry['silence_type'] =
      silenceDuration > 0.8
        ? 'silence'
        : silenceDuration > 0.2
          ? 'pause'
          : silenceDuration > 0.05
            ? 'gap'
            : 'none';

    wordsData.push({
      word: text,
      start: Number(wordStart.toFixed(3)),
      end: Number(wordEnd.toFixed(3)),
      duration: Number((wordEnd - wordStart).toFixed(3)),
      silence_before: Number(silenceDuration.toFixed(3)),
      silence_type: silenceType,
      has_punctuation: /[,.!?;:؟،]/.test(text),
      is_speech_start: silenceDuration > 0.1,
      silence_intervals: silences.filter(([s, e]) => s <= wordEnd && e >= wordStart),
    });

    previousEnd = wordEnd;
  }

  const totalDuration = wordsData.length > 0 ? wordsData[wordsData.length - 1].end : 0;
  return {
    audio_path: params.audioPath,
    total_duration: Number(totalDuration.toFixed(3)),
    silence_intervals: silences,
    words: wordsData,
  };
}

function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const remAfterHours = totalMs % 3_600_000;
  const minutes = Math.floor(remAfterHours / 60_000);
  const remAfterMinutes = remAfterHours % 60_000;
  const secs = Math.floor(remAfterMinutes / 1000);
  const ms = remAfterMinutes % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/**
 * Exact TypeScript port of the user's Colab `SRTGenerator` class.
 * Supports both `words` schema and Script A `chunks` schema.
 */
export function generateSrtFromTranscriptionJson(
  rawData: Partial<TranscriptionJsonOutput>,
  options: SrtGeneratorOptions = {},
): string {
  const maxWords = Math.max(1, Math.min(20, Math.round(options.maxWordsPerLine ?? 4)));
  const maxChars = Math.max(8, Math.min(120, Math.round(options.maxCharsPerLine ?? 20)));
  const silenceBreakSec = Math.max(0.05, Number(options.silenceBreakSec ?? 0.15) || 0.15);

  let words: Array<{
    start: number;
    end: number;
    word: string;
    has_punctuation: boolean;
    silence_before: number;
  }> = [];

  if (Array.isArray(rawData.words) && rawData.words.length > 0) {
    words = rawData.words.map((w) => ({
      start: Number(w.start) || 0,
      end: Number(w.end) || 0,
      word: String(w.word || '').trim(),
      has_punctuation: Boolean(w.has_punctuation),
      silence_before: Number(w.silence_before) || 0,
    }));
  } else if (Array.isArray(rawData.chunks) && rawData.chunks.length > 0) {
    let prevEnd = 0;
    rawData.chunks.forEach((chunk, i) => {
      const start = Number(chunk.timestamp?.[0]) || 0;
      const end = Number(chunk.timestamp?.[1]) || start + 0.1;
      const text = String(chunk.text || '').trim();
      const hasPunc = text.length > 0 && /[.?!؟]$/.test(text);
      const silenceBefore = i > 0 ? start - prevEnd : start;
      words.push({ start, end, word: text, has_punctuation: hasPunc, silence_before: silenceBefore });
      prevEnd = end;
    });
  }

  words = words.filter((w) => w.word.length > 0);
  if (words.length === 0) return '';

  const shouldBreakLine = (currentIdx: number, lineWords: typeof words): boolean => {
    if (currentIdx >= words.length - 1) return false;
    const current = words[currentIdx];
    const next = words[currentIdx + 1];

    if (current.has_punctuation && /[.!?؟]$/.test(current.word)) return true;
    if (next.silence_before > silenceBreakSec) return true;
    if (['are', 'is', 'was', 'were', 'the', 'a', 'an'].includes(current.word.toLowerCase())) {
      if (lineWords.length >= 3) return true;
    }
    return false;
  };

  const subtitles: Array<{ index: number; start: number; end: number; text: string }> = [];
  let counter = 1;
  let i = 0;

  while (i < words.length) {
    const lineWords: typeof words = [];
    let charCount = 0;

    while (i < words.length) {
      const current = words[i];
      const newChars = current.word.length + (lineWords.length > 0 ? 1 : 0);
      if ((lineWords.length >= maxWords || charCount + newChars > maxChars) && lineWords.length > 0) {
        break;
      }
      lineWords.push(current);
      charCount += newChars;
      if (shouldBreakLine(i, lineWords)) {
        i += 1;
        break;
      }
      i += 1;
    }

    if (lineWords.length > 0) {
      const first = lineWords[0];
      const last = lineWords[lineWords.length - 1];
      let startTime = first.start;
      if (first.silence_before > 0.05) {
        const adj = first.silence_before > 0.3 ? 0.18 : Math.min(first.silence_before * 0.4, 0.13);
        startTime = Math.max(0, first.start - adj);
      }
      const endTime = Math.max(startTime + 0.05, last.end);
      subtitles.push({
        index: counter++,
        start: startTime,
        end: endTime,
        text: lineWords.map((w) => w.word).join(' ').trim(),
      });
    }
  }

  // Second pass: eliminate overlaps (+0.001s)
  for (let j = 1; j < subtitles.length; j++) {
    const prev = subtitles[j - 1];
    const curr = subtitles[j];
    if (curr.start < prev.end) {
      curr.start = prev.end + 0.001;
    }
    if (j < subtitles.length - 1) {
      const nextStart = subtitles[j + 1].start;
      if (curr.end > nextStart) {
        curr.end = Math.max(curr.start + 0.001, nextStart - 0.001);
      }
    }
  }

  return subtitles
    .map(
      (sub) =>
        `${sub.index}\n${formatSrtTimestamp(sub.start)} --> ${formatSrtTimestamp(sub.end)}\n${sub.text}\n`,
    )
    .join('\n')
    .trimEnd() + '\n';
}

/**
 * Extracts key `CONFIG` fields from a pasted ONE-GO Colab Python cell
 * so feedback records automatically capture the exact render parameters used.
 */
export function parseOneGoSnippetSummary(rawCode: string): Record<string, string | number | boolean> {
  const code = String(rawCode || '');
  const out: Record<string, string | number | boolean> = {};
  if (!code.trim()) return out;

  const stringKeys = [
    'video_style_id',
    'video_style_name',
    'bg_mode',
    'ass_burn_mode',
    'main_preset',
    'style_preset',
    'bg_music_smart_mode',
    'output_mp4',
    'project_id',
    'main_video_path',
    'video_frame_mode',
  ];
  for (const key of stringKeys) {
    const m = code.match(new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`));
    if (m) out[key] = m[1];
  }

  const numKeys = [
    'main_crf',
    'style_crf',
    'video_zoom',
    'bg_music_volume',
    'bg_music_duck_level',
    'main_audio_volume',
    'vhs_glitch_sfx_volume',
    'fps',
    'width',
    'height',
  ];
  for (const key of numKeys) {
    const m = code.match(new RegExp(`"${key}"\\s*:\\s*(-?[0-9]+(?:\\.[0-9]+)?)`));
    if (m) out[key] = Number(m[1]);
  }

  const boolKeys = [
    'burn_eq_ass',
    'burn_subtitles',
    'show_handle',
    'bg_music_loop',
    'rtl_correction_all_lines',
    'disable_background',
  ];
  for (const key of boolKeys) {
    const m = code.match(new RegExp(`"${key}"\\s*:\\s*(True|False|true|false)`));
    if (m) out[key] = m[1].toLowerCase() === 'true';
  }

  // Count transition markers if present
  const markerMatch = code.match(/"transition_markers"\s*:\s*\[([\s\S]*?)\]/);
  if (markerMatch) {
    const tags = markerMatch[1].match(/#[a-zA-Z0-9_-]+/g) || [];
    out.transition_marker_count = tags.length;
    if (tags.length > 0) out.transition_tags = Array.from(new Set(tags)).join(', ');
  }

  return out;
}

/**
 * Generates the Colab/Python script that trims topic segments from the raw source video
 * and merges multi-part topics using the user's Robust Original-Format Video Folder Merger
 * (with optional lossless `-c:v copy` fast path when codecs match, falling back to veryslow/CRF).
 */
export function generateComprehensionTrimMergeScript(
  plan: ComprehensionPlan,
  options: {
    sourceDrivePath?: string;
    outputBaseDir?: string;
    preset?: string;
    crf?: number;
    audioMode?: 'copy' | 'encode';
    tryStreamCopyMergeFirst?: boolean;
  } = {},
): string {
  const sourceVideo = options.sourceDrivePath?.trim() || `/content/drive/MyDrive/ai/ai_video_pipeline/raw/${plan.source_video || 'source.mp4'}`;
  const explicitOutputBaseDir = options.outputBaseDir?.trim() || '';
  const preset = options.preset || 'veryslow';
  const crf = Number.isFinite(options.crf) ? Number(options.crf) : 20;
  const audioMode = options.audioMode || 'copy';
  const tryCopyFirst = options.tryStreamCopyMergeFirst !== false;

  const pyPlan = JSON.stringify(plan, null, 2)
    .replace(/\btrue\b/g, 'True')
    .replace(/\bfalse\b/g, 'False')
    .replace(/\bnull\b/g, 'None');

  return `#@title Surgery Comprehension — Topic Trimmer & Robust Original-Format Merger
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

SOURCE_VIDEO = ${JSON.stringify(sourceVideo)}
# Leave empty to automatically target the mother folder (one directory back from SOURCE_VIDEO's folder).
# Example: /MyDrive/Project/raw/video.mp4 -> /MyDrive/Project
OUTPUT_BASE_DIR = ${JSON.stringify(explicitOutputBaseDir)}
PRESET = ${JSON.stringify(preset)}
CRF = ${JSON.stringify(String(crf))}
AUDIO_MODE = ${JSON.stringify(audioMode)}
TRY_STREAM_COPY_MERGE_FIRST = ${tryCopyFirst ? 'True' : 'False'}

PLAN = ${pyPlan}


def natural_key(s):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\\d+)", s)]


def probe_duration_sec(path: Path) -> float:
    res = subprocess.run(
        [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        capture_output=True, text=True, check=True,
    )
    return float(res.stdout.strip())


def render_bar(pct: float, width: int = 28) -> str:
    pct = max(0.0, min(100.0, pct))
    filled = int(round((pct / 100.0) * width))
    return "[" + "#" * filled + "-" * (width - filled) + f"] {pct:5.1f}%"


def run_ffmpeg_live(cmd, tag: str, label: str, expected_sec=None):
    t0 = time.monotonic()
    print(f"[{tag}] START -> {label}")
    proc = subprocess.Popen(
        cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1
    )
    tail = []
    last_draw = 0.0
    time_re = re.compile(r"time=(\\d+):(\\d+):(\\d+(?:\\.\\d+)?)")
    speed_re = re.compile(r"speed=\\s*([0-9.]+x|N/A)")
    last_speed = "?"
    assert proc.stdout is not None
    for line in proc.stdout:
        line = line.rstrip()
        if not line:
            continue
        tail.append(line)
        tail = tail[-25:]
        sp = speed_re.search(line)
        if sp:
            last_speed = sp.group(1)
        tm = time_re.search(line)
        if tm and expected_sec and expected_sec > 0:
            cur_sec = int(tm.group(1)) * 3600 + int(tm.group(2)) * 60 + float(tm.group(3))
            pct = (cur_sec / expected_sec) * 100.0
            now = time.monotonic()
            if now - last_draw >= 0.4 or pct >= 99.9:
                elapsed = now - t0
                sys.stdout.write(f"\\r  {tag} {render_bar(pct)}  {cur_sec:5.1f}/{expected_sec:5.1f}s  speed={last_speed}  elapsed={elapsed:4.1f}s")
                sys.stdout.flush()
                last_draw = now
    rc = proc.wait()
    elapsed = time.monotonic() - t0
    if expected_sec:
        sys.stdout.write(f"\\r  {tag} {render_bar(100.0 if rc == 0 else 0.0)}  elapsed={elapsed:4.1f}s\\n")
        sys.stdout.flush()
    if rc != 0:
        print("\\n".join(tail[-12:]))
        raise RuntimeError(f"FFmpeg failed on {label} (rc={rc})")
    print(f"[{tag}] DONE ({elapsed:.2f}s) -> {label}")
    return elapsed


def trim_segment(src: Path, start_sec: float, end_sec: float, out_path: Path):
    dur = max(0.2, end_sec - start_sec)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "warning", "-stats",
        "-ss", f"{start_sec:.3f}", "-i", str(src), "-t", f"{dur:.3f}",
        "-c", "copy",
        "-avoid_negative_ts", "make_zero", "-movflags", "+faststart", str(out_path),
    ]
    run_ffmpeg_live(cmd, "TRIM", out_path.name, expected_sec=dur)


def merge_parts_folder(parts_dir: Path, out_path: Path):
    exts = {".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v", ".ts", ".mts"}
    files = sorted(
        [f for f in parts_dir.iterdir() if f.is_file() and f.suffix.lower() in exts],
        key=lambda p: natural_key(p.name),
    )
    if not files:
        raise FileNotFoundError(f"No video parts found in {parts_dir}")
    concat_list = parts_dir / "concat_parts.txt"
    concat_lines = [f"file '{p.as_posix().replace(chr(39), chr(39) + chr(92) + chr(39) + chr(39))}'" for p in files]
    concat_list.write_text("\\n".join(concat_lines) + "\\n", encoding="utf-8")
    probed_total = sum(probe_duration_sec(p) for p in files)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    # Try ultra-fast lossless stream-copy concat first when parts share identical stream params
    if TRY_STREAM_COPY_MERGE_FIRST:
        try:
            copy_cmd = [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "warning", "-stats",
                "-f", "concat", "-safe", "0", "-i", str(concat_list),
                "-c", "copy", "-movflags", "+faststart", str(out_path),
            ]
            run_ffmpeg_live(copy_cmd, "COPY-MERGE", f"{out_path.name} (lossless stream copy)", expected_sec=probed_total)
            return
        except Exception as _copy_err:
            print(f"[COPY-MERGE] Falling back to video re-encode merge (audio stays -c:a copy): {_copy_err}")

    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "warning", "-stats",
        "-f", "concat", "-safe", "0", "-i", str(concat_list),
        "-c:v", "libx264", "-crf", str(CRF), "-preset", PRESET,
        "-c:a", "copy",
        "-movflags", "+faststart", str(out_path),
    ]
    run_ffmpeg_live(cmd, "ENCODE", f"{out_path.name} (preset={PRESET}, crf={CRF}, audio=copy)", expected_sec=probed_total)


def main():
    try:
        from google.colab import drive
        if not os.path.exists("/content/drive/MyDrive"):
            drive.mount("/content/drive")
    except Exception:
        pass

    src = Path(SOURCE_VIDEO)
    # Mother folder sits one directory back from the input video's folder (created earlier in pipeline)
    base_dir = Path(OUTPUT_BASE_DIR) if OUTPUT_BASE_DIR.strip() else src.resolve().parent.parent
    base_dir.mkdir(parents=True, exist_ok=True)
    print(f"[SOURCE] {src}")
    print(f"[MOTHER FOLDER] {base_dir}")

    # Save machine-readable comprehension plan inside the mother folder next to topic folders
    (base_dir / "comprehension_plan.json").write_text(json.dumps(PLAN, indent=2, ensure_ascii=False), encoding="utf-8")

    for idx, topic in enumerate(PLAN.get("topics") or [], 1):
        prefix = f"{idx:02d}"
        folder_name = str(topic.get("folder_name") or f"{prefix}_topic").strip()
        folder_name = re.sub(r"[\\\\/:*?\\"<>|]+", "_", folder_name).strip(" .") or f"{prefix}_topic"
        if not re.match(r"^\\d{2}_", folder_name):
            folder_name = f"{prefix}_{folder_name}"
        topic_dir = base_dir / folder_name
        topic_dir.mkdir(parents=True, exist_ok=True)

        segs = [s for s in (topic.get("segments") or []) if s.get("include_in_merge", True)]
        if not segs:
            print(f"[SKIP] {folder_name}: no included segments")
            continue

        # Merged output (or single trimmed clip) always carries the folder name and lives OUTSIDE Parts/
        final_mp4 = topic_dir / f"{folder_name}.mp4"
        if len(segs) == 1:
            s = segs[0]
            trim_segment(src, float(s["start"]), float(s["end"]), final_mp4)
        else:
            # Multi-clip topic: trimmed parts carry the folder name inside topic_dir/Parts; merged file is outside Parts/
            parts_dir = topic_dir / "Parts"
            parts_dir.mkdir(parents=True, exist_ok=True)
            for p_idx, s in enumerate(segs, 1):
                seg_id = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(s.get("seg_id") or f"SEG_{p_idx:03d}")).strip("_") or f"SEG_{p_idx:03d}"
                part_file = parts_dir / f"{folder_name}_{p_idx:02d}_{seg_id}_{float(s['start']):.2f}-{float(s['end']):.2f}.mp4"
                trim_segment(src, float(s["start"]), float(s["end"]), part_file)
            merge_parts_folder(parts_dir, final_mp4)

        print(f"[TOPIC DONE] {final_mp4}")


if __name__ == "__main__":
    main()
`;
}

export const DEFAULT_DEEP_LEARNING_STORE: DeepLearningStore = {
  version: 0,
  updatedAt: '2026-12-28T00:00:00.000Z',
  recordCountAnalyzed: 0,
  aiNativeRules: [],
  parameterHeuristics: {},
  failurePatternsToAvoid: [],
  provenWinningPatterns: [],
  comprehensionGuidelines: [],
  editingGuidelines: [],
  summaryPromptBlock: 'No learned rules yet in DeepLearning.json.',
};

export const COMPREHENSION_JSON_CHAR_LIMIT = 120_000;

export interface CompactedComprehensionResult {
  text: string;
  wasCompacted: boolean;
  originalChars: number;
  compactedChars: number;
  stillExceedsLimit: boolean;
}

/**
 * Compacts verbose Whisper/Surgery transcription JSON (which often repeats
 * silence_intervals on every word) when it exceeds the server's 120 KB prompt
 * slice so long videos don't silently lose their ending.
 */
export function compactTranscriptionJsonForComprehension(
  rawJson: string,
  maxChars = COMPREHENSION_JSON_CHAR_LIMIT,
): CompactedComprehensionResult {
  const trimmed = rawJson.trim();
  const originalChars = trimmed.length;
  if (originalChars <= maxChars) {
    return {
      text: trimmed,
      wasCompacted: false,
      originalChars,
      compactedChars: originalChars,
      stillExceedsLimit: false,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      text: trimmed,
      wasCompacted: false,
      originalChars,
      compactedChars: originalChars,
      stillExceedsLimit: originalChars > maxChars,
    };
  }

  const round2 = (n: unknown) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;

  let compactObj: Record<string, unknown> | null = null;
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const rec = parsed as Record<string, unknown>;
    if (Array.isArray(rec.words)) {
      // Group words into short pause-delimited phrase lines to drastically reduce JSON overhead.
      const lines: Array<{ s: number; e: number; t: string }> = [];
      let curStart = 0;
      let curEnd = 0;
      let curWords: string[] = [];

      const flush = () => {
        if (curWords.length === 0) return;
        lines.push({ s: round2(curStart), e: round2(curEnd), t: curWords.join(' ') });
        curWords = [];
      };

      for (const item of rec.words) {
        if (!item || typeof item !== 'object') continue;
        const w = item as Record<string, unknown>;
        const word = String(w.word ?? w.w ?? '').trim();
        if (!word) continue;
        const s = typeof w.start === 'number' ? w.start : typeof w.s === 'number' ? w.s : curEnd;
        const e = typeof w.end === 'number' ? w.end : typeof w.e === 'number' ? w.e : s;
        const gap = curWords.length > 0 ? s - curEnd : 0;
        const sb = typeof w.silence_before === 'number' ? w.silence_before : gap;
        if (curWords.length > 0 && (sb >= 0.45 || curWords.length >= 18)) {
          flush();
        }
        if (curWords.length === 0) curStart = s;
        curEnd = e;
        curWords.push(word);
      }
      flush();

      compactObj = {
        total_duration: round2(rec.total_duration),
        ...(typeof rec.audio_path === 'string' ? { audio_path: rec.audio_path } : {}),
        phrases: lines,
      };
    } else if (Array.isArray(rec.segments)) {
      compactObj = {
        ...(typeof rec.total_duration === 'number' ? { total_duration: round2(rec.total_duration) } : {}),
        segments: rec.segments
          .filter((seg): seg is Record<string, unknown> => Boolean(seg && typeof seg === 'object'))
          .map((seg) => ({
            s: round2(seg.start ?? seg.s),
            e: round2(seg.end ?? seg.e),
            t: String(seg.text ?? seg.t ?? '').trim(),
          })),
      };
    } else if (Array.isArray(rec.chunks)) {
      compactObj = {
        chunks: rec.chunks
          .filter((ch): ch is Record<string, unknown> => Boolean(ch && typeof ch === 'object'))
          .map((ch) => {
            const ts = Array.isArray(ch.timestamp) ? ch.timestamp : [];
            return {
              s: round2(ts[0]),
              e: round2(ts[1]),
              t: String(ch.text ?? '').trim(),
            };
          }),
      };
    }
  }

  const candidate = compactObj ? JSON.stringify(compactObj) : JSON.stringify(parsed);
  return {
    text: candidate,
    wasCompacted: candidate.length < originalChars,
    originalChars,
    compactedChars: candidate.length,
    stillExceedsLimit: candidate.length > maxChars,
  };
}

