export type BgMusicSmartMode = 'static' | 'python' | 'warm_mix' | 'gemini' | 'both';

export interface MusicAutomationSegment {
  start_sec: number;
  end_sec: number;
  gain: number; // multiplier on top of base bgMusicVolume (0.05..1.6)
  mood_cue: string;
  reason: string;
}

export interface MusicDynamicsPlan {
  strategySummary: string;
  segments: MusicAutomationSegment[];
  updatedAt: string;
  durationSec?: number;
}

export function clampSmartMusicMode(value: unknown): BgMusicSmartMode {
  if (
    value === 'static' ||
    value === 'python' ||
    value === 'warm_mix' ||
    value === 'gemini' ||
    value === 'both'
  ) {
    return value;
  }
  return 'python';
}

export function clampDuckLevel(value: unknown, fallback = 0.3): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Number(Math.max(0.05, Math.min(0.95, n)).toFixed(2));
}

export function normalizeMusicDynamicsPlan(
  rawJsonText: string,
  maxDurationSec?: number,
): MusicDynamicsPlan {
  const cleaned = rawJsonText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    throw new Error('Gemini returned empty JSON for music dynamics.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error('Gemini returned malformed JSON for music dynamics. Please try again.');
  }

  const obj = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
  const rawList = Array.isArray(obj.segments)
    ? obj.segments
    : Array.isArray(parsed)
      ? parsed
      : [];

  const durationCap =
    typeof maxDurationSec === 'number' && Number.isFinite(maxDurationSec) && maxDurationSec > 0
      ? maxDurationSec
      : undefined;

  const valid: MusicAutomationSegment[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const seg = item as Record<string, unknown>;
    const startRaw = Number(seg.start_sec);
    const endRaw = Number(seg.end_sec);
    const gainRaw = Number(seg.gain);
    if (!Number.isFinite(startRaw) || !Number.isFinite(endRaw) || !Number.isFinite(gainRaw)) {
      continue;
    }
    const startSec = Math.max(0, startRaw);
    let endSec = Math.max(startSec + 0.5, endRaw);
    if (durationCap !== undefined) {
      if (startSec >= durationCap) continue;
      endSec = Math.min(durationCap, endSec);
      if (endSec - startSec < 0.25) continue;
    }
    valid.push({
      start_sec: Number(startSec.toFixed(2)),
      end_sec: Number(endSec.toFixed(2)),
      gain: Number(Math.max(0.08, Math.min(1.5, gainRaw)).toFixed(2)),
      mood_cue: String(seg.mood_cue || 'underscore').trim().slice(0, 48) || 'underscore',
      reason: String(seg.reason || '').trim().slice(0, 140),
    });
  }

  valid.sort((a, b) => a.start_sec - b.start_sec);

  // Make segments monotonic & non-overlapping so FFmpeg ramp expressions stay deterministic
  const segments: MusicAutomationSegment[] = [];
  for (const seg of valid.slice(0, 32)) {
    if (segments.length > 0) {
      const prev = segments[segments.length - 1];
      if (seg.start_sec < prev.end_sec) {
        if (seg.start_sec > prev.start_sec + 0.25) {
          prev.end_sec = Number(seg.start_sec.toFixed(2));
        } else {
          continue;
        }
      }
    }
    segments.push(seg);
  }

  return {
    strategySummary:
      String(obj.strategy_summary || obj.strategySummary || '').trim().slice(0, 260) ||
      'Dynamic speech-aware music curve calibrated to transcript pacing.',
    segments,
    updatedAt: new Date().toISOString(),
    durationSec: durationCap ? Number(durationCap.toFixed(2)) : undefined,
  };
}

/**
 * Mirrors Python's `_build_music_automation_volume_expr` so tests can verify the
 * exact FFmpeg piecewise-linear volume expression emitted for Gemini / Hybrid modes.
 */
export function buildFfmpegAutomationVolumeExpr(
  segments: MusicAutomationSegment[],
  baseVolume: number,
  rampSec = 0.6,
): string {
  const base = Math.max(0.001, Math.min(2.0, baseVolume * 2.0));
  if (!segments.length) {
    return base.toFixed(4);
  }
  const clean = segments
    .filter((s) => Number.isFinite(s.start_sec) && Number.isFinite(s.end_sec) && s.end_sec > s.start_sec)
    .sort((a, b) => a.start_sec - b.start_sec);
  if (!clean.length) {
    return base.toFixed(4);
  }
  const safeRamp = Math.max(0.05, Math.min(2.0, rampSec));
  let expr = (base * Math.max(0.08, Math.min(1.5, clean[clean.length - 1].gain))).toFixed(4);
  for (let i = clean.length - 1; i >= 0; i--) {
    const seg = clean[i];
    const target = base * Math.max(0.08, Math.min(1.5, seg.gain));
    const prevVol =
      i > 0
        ? base * Math.max(0.08, Math.min(1.5, clean[i - 1].gain))
        : target;
    const st = seg.start_sec;
    const en = seg.end_sec;
    const r = Math.min(safeRamp, (en - st) * 0.45);
    const valExpr =
      i > 0 && Math.abs(target - prevVol) > 0.001 && r > 0.02
        ? `if(lt(t,${(st + r).toFixed(3)}),${prevVol.toFixed(4)}+(${(target - prevVol).toFixed(4)})*(t-${st.toFixed(3)})/${r.toFixed(3)},${target.toFixed(4)})`
        : target.toFixed(4);
    expr = `if(between(t,${st.toFixed(3)},${en.toFixed(3)}),${valExpr},${expr})`;
  }
  return expr;
}
