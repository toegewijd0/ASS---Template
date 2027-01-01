import type {
  EnginePyBeatProposal,
  EnginePyHybridScores,
  EnginePyPlan,
  EnginePyResolvedCallout,
  EnginePyResolvedDissolve,
  EnginePyResolvedMono,
  EnginePyResolvedSplit,
} from '../types/enginePy';

export const ENGINE_PY_SCHEMA_VERSION = 'enginepy.v1' as const;
export const ENGINE_PY_DEFAULT_MODEL = 'gemini-helium';
export const ENGINE_PY_ECHO_ZOOM = 1.28;
export const ENGINE_PY_MAX_BW_SHARE = 0.3;
export const ENGINE_PY_MIN_SPLIT_DUR = 3.0;
export const ENGINE_PY_MIN_BW_DUR = 3.2;
export const ENGINE_PY_MIN_CALLOUT_DUR = 2.4;
export const ENGINE_PY_CALLOUT_COOLDOWN_SEC = 14.0;
export const ENGINE_PY_SNAP_TOLERANCE_SEC = 0.45;
export const ENGINE_PY_CUT_SNAP_TOLERANCE_SEC = 0.65;

const RTL_CHAR_RE = /[\u0590-\u08FF\uFB1D-\uFDFD\uFE70-\uFEFC]/;

export interface EnginePyRawCue {
  id: number;
  start: number;
  end: number;
  text: string;
}

export interface EnginePyAnnotatedCue extends EnginePyRawCue {
  rms: number;
  rms_ratio: number;
  wpm: number;
  gap_before: number;
  tags: string[];
}

export interface EnginePySilenceInterval {
  start: number;
  end: number;
  mid: number;
  dur: number;
}

export interface EnginePyWordTimestamp {
  word: string;
  start: number;
  end: number;
}

export interface EnginePySpeakerSample {
  t: number;
  face_cx: number;
  speaker_side: 'left' | 'right' | 'center';
}

export interface EnginePyMediaMeta {
  width: number;
  height: number;
  fps: number;
  duration: number;
  has_audio: boolean;
}

export interface EnginePyDirectorOutput {
  language?: string;
  direction?: 'rtl' | 'ltr' | string;
  topic_domain?: string;
  emotional_arc?: string;
  proposals?: EnginePyBeatProposal[];
  credit_card?: {
    duration?: number;
    title?: string;
    subtitle?: string;
    date_line?: string;
  };
}

export function hasRtlText(text: string): boolean {
  return RTL_CHAR_RE.test(text || '');
}

function roundN(val: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function clampScores(raw: unknown): EnginePyHybridScores {
  const d = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const clamp = (key: string, fallback: number): number => {
    const n = Number(d[key]);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(100, Math.round(n)));
  };
  return {
    intensity: clamp('intensity', 65),
    gravity: clamp('gravity', 60),
    contrast: clamp('contrast', 65),
  };
}

function overlaps(a0: number, a1: number, b0: number, b1: number, pad = 0): boolean {
  return !(a1 + pad <= b0 || b1 + pad <= a0);
}

/** Parses standard SRT text into numbered cues in seconds. */
export function parseSrtForEnginePy(srtText: string): EnginePyRawCue[] {
  const cleaned = String(srtText || '').replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];
  const blocks = cleaned.split(/\r?\n\r?\n+/);
  const timeRe = /(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/;
  const toSec = (h: string, m: string, s: string, ms: string) =>
    Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;

  const cues: EnginePyRawCue[] = [];
  for (const blk of blocks) {
    const lines = blk
      .split(/\r?\n/)
      .map((ln) => ln.trim())
      .filter(Boolean);
    if (!lines.length) continue;
    const tIdx = lines.findIndex((ln) => timeRe.test(ln));
    if (tIdx < 0) continue;
    const m = lines[tIdx].match(timeRe);
    if (!m) continue;
    const st = toSec(m[1], m[2], m[3], m[4]);
    const en = toSec(m[5], m[6], m[7], m[8]);
    const body = lines
      .slice(tIdx + 1)
      .map((ln) => ln.replace(/<[^>]+>/g, ''))
      .join(' ')
      .trim();
    if (!body) continue;
    cues.push({
      id: cues.length + 1,
      start: roundN(st, 3),
      end: roundN(Math.max(st + 0.1, en), 3),
      text: body,
    });
  }
  return cues;
}

/** Parses word-level transcription.json locally (never dumped to Gemini Helium). */
export function parseWordTimestampsJson(rawText: string): EnginePyWordTimestamp[] {
  const cleaned = String(rawText || '').trim();
  if (!cleaned) return [];
  let data: unknown;
  try {
    data = JSON.parse(cleaned);
  } catch {
    return [];
  }
  let rawWords: unknown[] = [];
  if (Array.isArray(data)) {
    rawWords = data;
  } else if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.words)) {
      rawWords = obj.words;
    } else if (Array.isArray(obj.segments)) {
      for (const seg of obj.segments) {
        if (seg && typeof seg === 'object' && Array.isArray((seg as Record<string, unknown>).words)) {
          rawWords.push(...((seg as Record<string, unknown>).words as unknown[]));
        }
      }
    }
  }
  const words: EnginePyWordTimestamp[] = [];
  for (const rw of rawWords) {
    if (!rw || typeof rw !== 'object') continue;
    const rec = rw as Record<string, unknown>;
    const st = Number(rec.start);
    const en = Number(rec.end);
    if (!Number.isFinite(st) || !Number.isFinite(en)) continue;
    const tok = String(rec.word ?? rec.text ?? '').trim();
    words.push({
      word: tok,
      start: roundN(st, 3),
      end: roundN(en, 3),
    });
  }
  words.sort((a, b) => a.start - b.start);
  return words;
}

/** Converts Studio ParsedFaceTrack targets into normalized speaker-side samples. */
export function buildSpeakerTimelineFromFaceTrack(faceTrack: unknown): EnginePySpeakerSample[] {
  if (!faceTrack || typeof faceTrack !== 'object') return [];
  const rec = faceTrack as Record<string, unknown>;
  const targets = Array.isArray(rec.targets) ? rec.targets : [];
  const samples: EnginePySpeakerSample[] = [];
  for (const raw of targets) {
    if (!raw || typeof raw !== 'object') continue;
    const t = raw as Record<string, unknown>;
    const st = Number(t.startTime ?? t.start ?? t.t);
    const en = Number(t.endTime ?? t.end ?? st);
    const cxRaw = Number(t.cx ?? t.face_cx ?? t.centerX);
    if (!Number.isFinite(st) || !Number.isFinite(cxRaw)) continue;
    const cx = Math.max(0.05, Math.min(0.95, cxRaw));
    const side: 'left' | 'right' | 'center' = cx < 0.48 ? 'left' : cx > 0.52 ? 'right' : 'center';
    const mid = Number.isFinite(en) && en > st ? (st + en) / 2 : st;
    samples.push({ t: roundN(st, 2), face_cx: roundN(cx, 3), speaker_side: side });
    if (mid > st + 0.5) {
      samples.push({ t: roundN(mid, 2), face_cx: roundN(cx, 3), speaker_side: side });
    }
  }
  samples.sort((a, b) => a.t - b.t);
  return samples;
}

function dominantSideAt(
  samples: EnginePySpeakerSample[],
  t: number,
  prevCalloutSide?: 'left' | 'right',
): { side: 'left' | 'right'; cx: number } {
  if (!samples.length) return { side: 'right', cx: 0.68 };
  let nearest = samples[0];
  let bestDist = Math.abs(samples[0].t - t);
  for (const s of samples) {
    const d = Math.abs(s.t - t);
    if (d < bestDist) {
      bestDist = d;
      nearest = s;
    }
  }
  const cx = nearest.face_cx;
  // Center-face damping prevents awkward flips when speaker sits near dead-center (0.46..0.54)
  if (cx >= 0.46 && cx <= 0.54 && prevCalloutSide) {
    const dampedSpeakerSide: 'left' | 'right' = prevCalloutSide === 'right' ? 'left' : 'right';
    return { side: dampedSpeakerSide, cx };
  }
  const side: 'left' | 'right' =
    nearest.speaker_side === 'left' || nearest.speaker_side === 'right'
      ? nearest.speaker_side
      : cx < 0.5
        ? 'left'
        : 'right';
  return { side, cx };
}

function medianFaceCxInRange(samples: EnginePySpeakerSample[], start: number, end: number): number {
  let inWin = samples.filter((s) => s.t >= start - 1.0 && s.t <= end + 1.0).map((s) => s.face_cx);
  if (!inWin.length) inWin = samples.map((s) => s.face_cx);
  if (!inWin.length) return 0.5;
  return Math.max(0.12, Math.min(0.88, median(inWin)));
}

/** Annotates SRT cues with compact acoustic/rhythm tags (RMS, WPM, pre-cue pause, scene cut). */
export function annotateEnginePyCues(
  cues: EnginePyRawCue[],
  rmsEnv: number[],
  silences: EnginePySilenceInterval[],
  cuts: number[],
  binSec = 0.25,
): EnginePyAnnotatedCue[] {
  if (!cues.length) return [];
  const cueRms: number[] = [];
  const cueWpm: number[] = [];
  for (const c of cues) {
    const dur = Math.max(0.25, c.end - c.start);
    const wc = Math.max(1, c.text.split(/\s+/).filter(Boolean).length);
    cueWpm.push((wc / dur) * 60);
    if (rmsEnv.length) {
      const b0 = Math.max(0, Math.floor(c.start / binSec));
      const b1 = Math.min(rmsEnv.length, Math.max(b0 + 1, Math.ceil(c.end / binSec)));
      const seg = rmsEnv.slice(b0, b1);
      cueRms.push(seg.reduce((a, b) => a + b, 0) / Math.max(1, seg.length));
    } else {
      cueRms.push(0);
    }
  }
  const hasRms = cueRms.some((v) => v > 0);
  const medRms = hasRms ? median(cueRms) : 0;
  const medWpm = cueWpm.length ? median(cueWpm) : 130;

  let prevEnd = 0;
  let prevRms = medRms;
  return cues.map((c, idx) => {
    const tags: string[] = [];
    const gap = Math.max(0, c.start - prevEnd);
    const hasSilBefore = silences.some(
      (s) => Math.abs(s.end - c.start) <= 0.45 || (s.start <= c.start && c.start <= s.end),
    );
    if (gap >= 0.65 || hasSilBefore) {
      tags.push(`pause_before=${gap.toFixed(1)}s`);
    }
    if (cuts.some((ct) => Math.abs(ct - c.start) <= 0.5)) {
      tags.push('scene_cut');
    }
    const rmsV = cueRms[idx];
    if (medRms > 0) {
      const ratio = rmsV / medRms;
      if (ratio <= 0.72) tags.push('soft');
      else if (ratio >= 1.28) tags.push('loud');
      if (prevRms > 0) {
        const delta = (rmsV - prevRms) / Math.max(1e-5, prevRms);
        if (delta <= -0.35) tags.push('energy_drop');
        else if (delta >= 0.4) tags.push('energy_rise');
      }
    }
    const wpmV = cueWpm[idx];
    if (medWpm > 0) {
      if (wpmV <= medWpm * 0.72) tags.push('slow');
      else if (wpmV >= medWpm * 1.32) tags.push('fast');
    }
    prevEnd = c.end;
    prevRms = rmsV;
    return {
      ...c,
      rms: roundN(rmsV, 5),
      rms_ratio: roundN(medRms > 0 ? rmsV / medRms : 1.0, 2),
      wpm: roundN(wpmV, 1),
      gap_before: roundN(gap, 2),
      tags,
    };
  });
}

/** Builds a bounded full-duration digest of annotated SRT cues (0%-100%). */
export function buildAnnotatedSrtDigest(cues: EnginePyAnnotatedCue[], maxCues = 360): string {
  if (!cues.length) {
    return '(No SRT provided - propose structural pacing beats only; leave callouts empty.)';
  }
  let chosen: EnginePyAnnotatedCue[];
  if (cues.length <= maxCues) {
    chosen = cues;
  } else {
    const headN = Math.floor(maxCues / 4);
    const tailN = Math.floor(maxCues / 4);
    const midN = maxCues - headN - tailN;
    const midPool = cues.slice(headN, cues.length - tailN);
    const step = Math.max(1, midPool.length / Math.max(1, midN));
    const midPick: EnginePyAnnotatedCue[] = [];
    for (let i = 0; i < midN; i++) {
      midPick.push(midPool[Math.min(midPool.length - 1, Math.floor(i * step))]);
    }
    chosen = [...cues.slice(0, headN), ...midPick, ...cues.slice(cues.length - tailN)];
  }
  return chosen
    .map((c) => {
      const tagStr = c.tags.length ? ` [${c.tags.join(', ')}]` : '';
      return `#${c.id} (${c.start.toFixed(1)}-${c.end.toFixed(1)}s)${tagStr}: ${c.text}`;
    })
    .join('\n');
}

export function buildEnginePyDirectorPrompt(args: {
  meta: EnginePyMediaMeta;
  annotatedCues: EnginePyAnnotatedCue[];
  silences: EnginePySilenceInterval[];
  cuts: number[];
  speakers: EnginePySpeakerSample[];
  titleHint?: string;
  subtitleHint?: string;
  dateHint?: string;
  signalModeLabel?: string;
}): string {
  const { meta, annotatedCues, silences, cuts, speakers } = args;
  const srtDigest = buildAnnotatedSrtDigest(annotatedCues, 360);
  const silStr = silences.length ? silences.slice(0, 45).map((s) => `${s.mid.toFixed(1)}s`).join(', ') : 'none';
  const cutStr = cuts.length ? cuts.slice(0, 35).map((c) => `${c.toFixed(1)}s`).join(', ') : 'none';
  const sideStr = speakers.length
    ? speakers
        .slice(0, 45)
        .map((s) => `${s.t.toFixed(0)}s:${s.speaker_side}(x=${s.face_cx.toFixed(2)})`)
        .join(', ')
    : 'none';

  return [
    "You are EnginePY's Film Director using Gemini Helium.",
    'You are filling EMPTY stylized visual archetypes (same visual DNA, zero copied text)',
    "for a NEW video. Every word, quote, topic, citation, and credit MUST come strictly",
    "from THIS video's transcript and acoustic tags below.",
    "IMPORTANT: Do NOT output guessed millisecond timestamps! Reference exact cue IDs",
    "(cue_start_id, cue_end_id from '#ID' below). Our solver will snap exact word timings",
    'locally from transcription.json + pauses + scene cuts.',
    'Return STRICT JSON ONLY. No markdown fences.',
    '',
    '=== EMPTY STYLIZED ARCHETYPES ===',
    "1. duality_split_slot: 14-deg slanted diagonal split pairing color against a zoomed B&W echo.",
    "   - Use for the OPENING HOOK ('color_left_bw_right') and one LATE CLIMAX/SYNTHESIS turn",
    "     ('bw_left_color_right'). Prefer cues with high contrast / tension / energy_rise.",
    '2. monochrome_beat_slot: Full-frame silver B&W cutaway (total <= 30% of runtime).',
    '   - Use for solemn, grave, reflective, or emotional moments (often tagged soft/slow/energy_drop/pause_before).',
    '3. concept_callout_slot: Empty two-tier gold (#F1C553) headline + cream (#EFE2C6) kicker',
    "   placed automatically opposite the speaker's face (solver decides left/right).",
    '   - Populate strictly from THIS transcript in the EXACT SAME language.',
    "   - headline <= 5 words, kicker 2-3 words, citation OPTIONAL (only if actually cited in the speech; else '').",
    '   - Propose ranked candidates spaced generously apart; never place over a duality_split_slot.',
    '4. credit_card_slot: Pure #000000 3-tier closing card (title, subtitle, date_line).',
    "   - Use user hints if given; otherwise infer accurately from THIS transcript (leave date_line '' if unmentioned).",
    '',
    '=== HYBRID SCORING ===',
    'On every beat proposal include scores: {intensity: 0-100, gravity: 0-100, contrast: 0-100}',
    'and confidence: 0.0-1.0 so the solver can rank conflicts and scale blur/glow intensity.',
    '',
    '=== MEDIA & ACOUSTIC TELEMETRY ===',
    `Duration: ${meta.duration.toFixed(2)}s | ${meta.width}x${meta.height} @ ${meta.fps}fps | Cues: ${annotatedCues.length}${args.signalModeLabel ? ` | Signals: ${args.signalModeLabel}` : ''}`,
    `Speech Pauses (midpoints): ${silStr}`,
    `Scene Cuts: ${cutStr}`,
    `Speaker Position Timeline: ${sideStr}`,
    `User Hints -> title: ${args.titleHint?.trim() || '(infer)'} | subtitle: ${args.subtitleHint?.trim() || '(infer)'} | date: ${args.dateHint?.trim() || '(none)'}`,
    '',
    '=== ANNOTATED SRT (#cue_id (start-end) [acoustic tags]: text) ===',
    srtDigest,
    '',
    '=== REQUIRED JSON SCHEMA ===',
    '{',
    '  "language": "en",',
    '  "direction": "ltr",',
    '  "topic_domain": "...",',
    '  "emotional_arc": "...",',
    '  "proposals": [',
    '    {"id": "p1", "archetype": "duality_split_slot", "cue_start_id": 1, "cue_end_id": 3, "split_mode": "color_left_bw_right", "confidence": 0.92, "scores": {"intensity": 88, "gravity": 62, "contrast": 94}, "reason": "..."},',
    '    {"id": "p2", "archetype": "monochrome_beat_slot", "cue_start_id": 12, "cue_end_id": 16, "confidence": 0.85, "scores": {"intensity": 55, "gravity": 91, "contrast": 70}, "reason": "..."},',
    '    {"id": "p3", "archetype": "concept_callout_slot", "cue_start_id": 6, "cue_end_id": 8, "kicker": "...", "headline": "...", "citation": "", "confidence": 0.88, "scores": {"intensity": 74, "gravity": 68, "contrast": 80}, "reason": "..."}',
    '  ],',
    '  "credit_card": {"duration": 2.8, "title": "...", "subtitle": "...", "date_line": "..."}',
    '}',
  ].join('\n');
}

export function extractEnginePyJsonBlock(rawText: string): EnginePyDirectorOutput {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as EnginePyDirectorOutput;
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error('Gemini Helium did not return valid JSON.');
    }
    return JSON.parse(match[0]) as EnginePyDirectorOutput;
  }
}

function snapTime(
  t: number,
  silences: EnginePySilenceInterval[],
  cuts: number[],
  pauseTol = ENGINE_PY_SNAP_TOLERANCE_SEC,
  cutTol = ENGINE_PY_CUT_SNAP_TOLERANCE_SEC,
): { time: number; source: 'none' | 'pause' | 'scene_cut' } {
  let bestT = t;
  let bestD = Infinity;
  let bestSrc: 'none' | 'pause' | 'scene_cut' = 'none';
  for (const ct of cuts) {
    const d = Math.abs(ct - t);
    if (d <= cutTol && d < bestD) {
      bestD = d;
      bestT = ct;
      bestSrc = 'scene_cut';
    }
  }
  for (const s of silences) {
    const d = Math.abs(s.mid - t);
    // Prefer a close pause within pauseTol, unless a scene cut is strictly closer
    if (d <= pauseTol && d < bestD) {
      bestD = d;
      bestT = s.mid;
      bestSrc = 'pause';
    }
  }
  return { time: roundN(bestT, 3), source: bestSrc };
}

function resolveCueWindowToMs(
  cueStartId: number,
  cueEndId: number,
  cueMap: Map<number, EnginePyAnnotatedCue>,
  words: EnginePyWordTimestamp[],
  duration: number,
): { start: number; end: number; snappedBy: 'transcription_json' | 'srt_cue' } {
  const cStart = cueMap.get(cueStartId);
  const cEnd = cueMap.get(cueEndId) ?? cStart;
  if (!cStart || !cEnd) {
    return { start: 0, end: Math.min(duration, 4.0), snappedBy: 'srt_cue' };
  }
  let st = cStart.start;
  let en = cEnd.end;
  if (en < st) {
    [st, en] = [en, st];
  }
  let snappedBy: 'transcription_json' | 'srt_cue' = 'srt_cue';
  if (words.length) {
    const inWin = words.filter((w) => w.end >= st - 0.35 && w.start <= en + 0.35);
    if (inWin.length) {
      st = inWin[0].start;
      en = inWin[inWin.length - 1].end;
      snappedBy = 'transcription_json';
    }
  }
  return {
    start: roundN(Math.max(0, st), 3),
    end: roundN(Math.min(duration, Math.max(st + 0.5, en)), 3),
    snappedBy,
  };
}

export function solveAndSnapEnginePyPlan(args: {
  rawDir: EnginePyDirectorOutput;
  meta: EnginePyMediaMeta;
  annotatedCues: EnginePyAnnotatedCue[];
  words: EnginePyWordTimestamp[];
  silences: EnginePySilenceInterval[];
  cuts: number[];
  speakers: EnginePySpeakerSample[];
  modelName: string;
  mode: 'helium' | 'heuristic_no_ai';
  includeBumper?: boolean;
  brandBgHex?: string;
  brandAccentHex?: string;
  brandLogoPath?: string;
  extraNotes?: string[];
}): EnginePyPlan {
  const { meta, annotatedCues, words, silences, cuts, speakers, rawDir } = args;
  const dur = Math.max(1, meta.duration);
  const cueMap = new Map<number, EnginePyAnnotatedCue>();
  for (const c of annotatedCues) cueMap.set(c.id, c);
  const proposals = Array.isArray(rawDir.proposals)
    ? rawDir.proposals.filter((p) => p && typeof p === 'object')
    : [];

  const audit = {
    bw_share_pct: 0,
    dropped_overlaps: 0,
    dropped_cooldowns: 0,
    dropped_short: 0,
    dropped_bw_cap: 0,
    snapped_to_words: 0,
    snapped_to_pauses: 0,
    snapped_to_cuts: 0,
    notes: [...(args.extraNotes || [])],
  };
  const rejected: Array<{ id: string; archetype: string; reason: string }> = [];

  const noteSnap = (src: string) => {
    if (src === 'transcription_json') audit.snapped_to_words += 1;
    else if (src === 'pause') audit.snapped_to_pauses += 1;
    else if (src === 'scene_cut') audit.snapped_to_cuts += 1;
  };

  // Priority 1: duality_split_slot (max 2, highest confidence first)
  const splits: EnginePyResolvedSplit[] = [];
  const splitProps = proposals
    .filter((p) => p.archetype === 'duality_split_slot')
    .sort((a, b) => Number(b.confidence ?? 0.5) - Number(a.confidence ?? 0.5));
  for (const p of splitProps) {
    if (splits.length >= 2) {
      rejected.push({ id: String(p.id || ''), archetype: 'duality_split_slot', reason: 'max_2_splits' });
      continue;
    }
    const win = resolveCueWindowToMs(Number(p.cue_start_id || 1), Number(p.cue_end_id || 1), cueMap, words, dur);
    noteSnap(win.snappedBy);
    let st = win.start;
    let en = win.end;
    const stS = snapTime(st, silences, cuts);
    const enS = snapTime(en, silences, cuts);
    if (stS.source !== 'none') {
      st = stS.time;
      noteSnap(stS.source);
    }
    if (enS.source !== 'none') {
      en = enS.time;
      noteSnap(enS.source);
    }
    if (en - st < ENGINE_PY_MIN_SPLIT_DUR) {
      en = Math.min(dur, st + ENGINE_PY_MIN_SPLIT_DUR);
    }
    if (splits.some((sp) => overlaps(st, en, sp.start, sp.end, 2.0))) {
      audit.dropped_overlaps += 1;
      rejected.push({ id: String(p.id || ''), archetype: 'duality_split_slot', reason: 'overlaps_existing_split' });
      continue;
    }
    const smode =
      p.split_mode === 'bw_left_color_right' ? 'bw_left_color_right' : 'color_left_bw_right';
    const scores = clampScores(p.scores);
    splits.push({
      id: String(p.id || `split_${splits.length + 1}`),
      archetype: 'duality_split_slot',
      start: roundN(st, 3),
      end: roundN(en, 3),
      mode: smode,
      echo_zoom: roundN(Math.min(1.42, Math.max(1.16, ENGINE_PY_ECHO_ZOOM + (scores.contrast - 70) * 0.002)), 2),
      focus_face_cx: roundN(medianFaceCxInRange(speakers, st, en), 3),
      snapped_by: enS.source !== 'none' ? enS.source : win.snappedBy,
      confidence: roundN(Number(p.confidence ?? 0.7), 2),
      scores,
      reason: String(p.reason || ''),
    });
  }
  splits.sort((a, b) => a.start - b.start);

  // Priority 2: monochrome_beat_slot (<= 30% runtime share, no split/bw overlap)
  const bwSegs: EnginePyResolvedMono[] = [];
  let bwTotal = 0;
  const bwProps = proposals
    .filter((p) => p.archetype === 'monochrome_beat_slot')
    .sort((a, b) => {
      const cd = Number(b.confidence ?? 0.5) - Number(a.confidence ?? 0.5);
      if (Math.abs(cd) > 1e-6) return cd;
      return clampScores(b.scores).gravity - clampScores(a.scores).gravity;
    });
  for (const p of bwProps) {
    const win = resolveCueWindowToMs(Number(p.cue_start_id || 1), Number(p.cue_end_id || 1), cueMap, words, dur);
    noteSnap(win.snappedBy);
    let st = win.start;
    let en = win.end;
    const stS = snapTime(st, silences, cuts);
    const enS = snapTime(en, silences, cuts);
    if (stS.source !== 'none') {
      st = stS.time;
      noteSnap(stS.source);
    }
    if (enS.source !== 'none') {
      en = enS.time;
      noteSnap(enS.source);
    }
    if (en - st < ENGINE_PY_MIN_BW_DUR) {
      audit.dropped_short += 1;
      rejected.push({ id: String(p.id || ''), archetype: 'monochrome_beat_slot', reason: `shorter_than_${ENGINE_PY_MIN_BW_DUR}s` });
      continue;
    }
    if (
      splits.some((sp) => overlaps(st, en, sp.start, sp.end, 0.8)) ||
      bwSegs.some((b) => overlaps(st, en, b.start, b.end, 1.0))
    ) {
      audit.dropped_overlaps += 1;
      rejected.push({ id: String(p.id || ''), archetype: 'monochrome_beat_slot', reason: 'overlaps_split_or_bw' });
      continue;
    }
    if (bwTotal + (en - st) > dur * ENGINE_PY_MAX_BW_SHARE) {
      audit.dropped_bw_cap += 1;
      rejected.push({ id: String(p.id || ''), archetype: 'monochrome_beat_slot', reason: 'exceeds_30pct_bw_cap' });
      continue;
    }
    bwSegs.push({
      id: String(p.id || `bw_${bwSegs.length + 1}`),
      archetype: 'monochrome_beat_slot',
      start: roundN(st, 3),
      end: roundN(en, 3),
      snapped_by: stS.source !== 'none' ? stS.source : win.snappedBy,
      confidence: roundN(Number(p.confidence ?? 0.7), 2),
      scores: clampScores(p.scores),
      reason: String(p.reason || ''),
    });
    bwTotal += en - st;
  }
  bwSegs.sort((a, b) => a.start - b.start);
  audit.bw_share_pct = roundN((bwTotal / Math.max(0.01, dur)) * 100, 1);

  // Priority 3: concept_callout_slot (opposite speaker face, cooldown enforced, no split overlap)
  const callouts: EnginePyResolvedCallout[] = [];
  const callProps = proposals
    .filter((p) => p.archetype === 'concept_callout_slot')
    .sort((a, b) => Number(b.confidence ?? 0.5) - Number(a.confidence ?? 0.5));
  for (const p of callProps) {
    const headline = String(p.headline || '').trim();
    if (!headline) continue;
    const win = resolveCueWindowToMs(Number(p.cue_start_id || 1), Number(p.cue_end_id || 1), cueMap, words, dur);
    noteSnap(win.snappedBy);
    let st = win.start;
    let en = win.end;
    if (en - st < ENGINE_PY_MIN_CALLOUT_DUR) {
      en = Math.min(Math.max(st + 0.5, dur - 0.5), st + Math.max(ENGINE_PY_MIN_CALLOUT_DUR, 3.6));
    }
    if (en - st > 7.5) en = st + 7.5;
    if (splits.some((sp) => overlaps(st, en, sp.start, sp.end, 0.6))) {
      audit.dropped_overlaps += 1;
      rejected.push({ id: String(p.id || ''), archetype: 'concept_callout_slot', reason: 'overlaps_duality_split' });
      continue;
    }
    if (
      callouts.some(
        (c) => Math.abs(st - c.start) < ENGINE_PY_CALLOUT_COOLDOWN_SEC || overlaps(st, en, c.start, c.end, 2.0),
      )
    ) {
      audit.dropped_cooldowns += 1;
      rejected.push({
        id: String(p.id || ''),
        archetype: 'concept_callout_slot',
        reason: `cooldown_${ENGINE_PY_CALLOUT_COOLDOWN_SEC}s`,
      });
      continue;
    }
    const lastPlaced = callouts.length
      ? callouts.reduce((a, b) => (Math.abs(a.start - st) < Math.abs(b.start - st) ? a : b))
      : undefined;
    const dom = dominantSideAt(speakers, (st + en) * 0.5, lastPlaced?.side);
    const callSide: 'left' | 'right' = dom.side === 'right' ? 'left' : 'right';
    const kicker = String(p.kicker || '').trim();
    const citation = String(p.citation || '').trim();
    const dir: 'rtl' | 'ltr' = hasRtlText(`${kicker} ${headline} ${citation}`) ? 'rtl' : 'ltr';
    callouts.push({
      id: String(p.id || `call_${callouts.length + 1}`),
      archetype: 'concept_callout_slot',
      start: roundN(st, 3),
      end: roundN(en, 3),
      cue_start_id: Number(p.cue_start_id || 1),
      cue_end_id: Number(p.cue_end_id || 1),
      snapped_by: win.snappedBy,
      kicker,
      headline,
      citation,
      side: callSide,
      face_cx: roundN(dom.cx, 3),
      direction: dir,
      confidence: roundN(Number(p.confidence ?? 0.7), 2),
      scores: clampScores(p.scores),
      reason: String(p.reason || ''),
    });
  }
  callouts.sort((a, b) => a.start - b.start);

  // Priority 4: ramped blur dissolves at split/B&W boundaries (adaptive duration so short splits stay sharp)
  const dissolves: EnginePyResolvedDissolve[] = [];
  const addDissolve = (tRaw: number, trigger: string, intensity: number, segDur: number) => {
    if (tRaw <= 0.35 || tRaw >= dur - 0.35) return;
    const snap = snapTime(tRaw, silences, cuts, 0.35, 0.55);
    if (snap.source !== 'none') noteSnap(snap.source);
    if (dissolves.some((d) => Math.abs(snap.time - d.at) < 1.2)) return;
    const sigma = Math.max(14, Math.min(30, Math.round(16 + (intensity / 100) * 12)));
    const baseDur = Math.max(0.32, Math.min(0.55, roundN(segDur * 0.11, 2)));
    const adaptiveDur = snap.source === 'scene_cut' ? Math.min(0.34, baseDur) : baseDur;
    dissolves.push({
      at: roundN(snap.time, 3),
      dur: roundN(adaptiveDur, 2),
      sigma,
      snapped_by: snap.source !== 'none' ? snap.source : 'boundary',
      trigger,
    });
  };
  for (const sp of splits) {
    const segDur = Math.max(0.5, sp.end - sp.start);
    addDissolve(sp.start, `${sp.id}_in`, sp.scores.intensity, segDur);
    addDissolve(sp.end, `${sp.id}_out`, sp.scores.intensity, segDur);
  }
  for (const bw of bwSegs) {
    const segDur = Math.max(0.5, bw.end - bw.start);
    addDissolve(bw.start, `${bw.id}_in`, bw.scores.gravity, segDur);
    addDissolve(bw.end, `${bw.id}_out`, bw.scores.gravity, segDur);
  }
  dissolves.sort((a, b) => a.at - b.at);

  const ccRaw = rawDir.credit_card || {};
  const ccTitle = String(ccRaw.title || '').trim();
  const ccSub = String(ccRaw.subtitle || '').trim();
  const ccDate = String(ccRaw.date_line || '').trim();
  const ccDir: 'rtl' | 'ltr' = hasRtlText(`${ccTitle} ${ccSub} ${ccDate}`) ? 'rtl' : 'ltr';
  const allText = [...callouts.map((c) => `${c.headline} ${c.kicker}`), ccTitle, ccSub].join(' ');
  const rawDirStr = String(rawDir.direction || '').toLowerCase();
  const direction: 'rtl' | 'ltr' =
    rawDirStr === 'rtl' || rawDirStr === 'ltr' ? rawDirStr : hasRtlText(allText) ? 'rtl' : 'ltr';

  if (words.length) {
    audit.notes.push(
      `Word-level transcription.json active (${words.length} words kept local, never sent to Helium).`,
    );
  } else {
    audit.notes.push('No transcription.json provided; timings snapped to SRT cues + pauses/cuts.');
  }

  return {
    schema_version: ENGINE_PY_SCHEMA_VERSION,
    generator: 'EnginePY (Studio Server)',
    model: args.modelName,
    mode: args.mode,
    media: {
      ...meta,
      silence_count: silences.length,
      scene_cut_count: cuts.length,
      cue_count: annotatedCues.length,
      word_count: words.length,
    },
    profile: {
      language: String(rawDir.language || (direction === 'rtl' ? 'rtl' : 'en')),
      direction,
      topic_domain: String(rawDir.topic_domain || 'general'),
      emotional_arc: String(rawDir.emotional_arc || ''),
    },
    archetypes: {
      concept_callout_slot: { empty_slot: true, style_locked: true },
      duality_split_slot: { empty_slot: true, style_locked: true },
      monochrome_beat_slot: { empty_slot: true, style_locked: true },
      whip_focus_slot: { empty_slot: true, style_locked: true },
      credit_card_slot: { empty_slot: true, style_locked: true },
      brand_bumper_slot: { empty_slot: true, style_locked: true },
    },
    timeline: {
      split_screen_segments: splits,
      bw_segments: bwSegs,
      gold_callouts: callouts,
      blur_dissolves: dissolves,
      credit_card: {
        archetype: 'credit_card_slot',
        enabled: Boolean(ccTitle),
        duration: Math.max(1.5, Math.min(5.0, Number(ccRaw.duration ?? 2.8) || 2.8)),
        title: ccTitle,
        subtitle: ccSub,
        date_line: ccDate,
        direction: ccDir,
      },
      brand_bumper: {
        archetype: 'brand_bumper_slot',
        enabled: Boolean(args.includeBumper),
        duration: 2.4,
        bg_hex: args.brandBgHex || '#16202A',
        accent_hex: args.brandAccentHex || '#F1C553',
        logo_path: args.brandLogoPath || '',
      },
    },
    rejected_proposals: rejected,
    audit,
  };
}

export function formatEnginePySummary(plan: EnginePyPlan): string {
  const tl = plan.timeline;
  const aud = plan.audit;
  const lines = [
    `[ENGINEPY] Plan Ready (${plan.schema_version} | mode=${plan.mode} | model=${plan.model})`,
    `  Profile : domain=${plan.profile.topic_domain} | lang=${plan.profile.language} | dir=${plan.profile.direction}`,
  ];
  if (plan.profile.emotional_arc) lines.push(`  Arc     : ${plan.profile.emotional_arc}`);
  lines.push(
    `  Media   : ${plan.media.width}x${plan.media.height} @ ${plan.media.fps}fps | ${plan.media.duration.toFixed(1)}s`,
    `  Signals : ${plan.media.silence_count} pauses | ${plan.media.scene_cut_count} cuts | ${plan.media.cue_count} cues | ${plan.media.word_count} local words`,
    `  Splits  : ${tl.split_screen_segments.length} | B&W: ${tl.bw_segments.length} (${aud.bw_share_pct}%) | Callouts: ${tl.gold_callouts.length} | Dissolves: ${tl.blur_dissolves.length}`,
    `  Snaps   : words=${aud.snapped_to_words} | pauses=${aud.snapped_to_pauses} | cuts=${aud.snapped_to_cuts}`,
    `  Pruned  : overlaps=${aud.dropped_overlaps} | cooldowns=${aud.dropped_cooldowns} | short=${aud.dropped_short} | bw_cap=${aud.dropped_bw_cap}`,
  );
  for (const s of tl.split_screen_segments) {
    lines.push(
      `    [SPLIT]   ${s.start.toFixed(2)}s -> ${s.end.toFixed(2)}s | ${s.mode} | face_cx=${s.focus_face_cx.toFixed(2)} | zoom=${s.echo_zoom}`,
    );
  }
  for (const b of tl.bw_segments) {
    lines.push(`    [B&W]     ${b.start.toFixed(2)}s -> ${b.end.toFixed(2)}s | gravity=${b.scores.gravity}`);
  }
  for (const c of tl.gold_callouts) {
    lines.push(
      `    [CALLOUT] ${c.start.toFixed(2)}s -> ${c.end.toFixed(2)}s | side=${c.side} (${c.direction}) | ${c.kicker} / ${c.headline}`,
    );
  }
  if (tl.credit_card.enabled) {
    lines.push(
      `    [CREDIT]  ${tl.credit_card.duration.toFixed(1)}s | ${tl.credit_card.title} | ${tl.credit_card.subtitle}`,
    );
  }
  return lines.join('\n');
}
