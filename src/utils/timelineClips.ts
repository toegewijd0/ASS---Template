export interface TimelineClipMedia {
  name: string;
  url: string;
  type: 'image' | 'video';
  fallbackImageUrl?: string;
  width?: number;
  height?: number;
  duration?: number;
  savedPath?: string;
  drivePath?: string;
  driveId?: string;
}

export interface TimelineClipMusic {
  name: string;
  url?: string;
  savedPath?: string;
  drivePath?: string;
  driveId?: string;
  file?: File;
}

export interface TimelineClip {
  id: string;
  label: string;
  durationSec: number;
  trimStartSec: number;
  video: TimelineClipMedia | null;
  bgMode: 'inherit' | 'none' | 'custom';
  bg: TimelineClipMedia | null;
  bgMusicOverride: TimelineClipMusic | null;
  faceJsonName?: string;
  faceJsonText?: string;
  note?: string;
}

export interface TimelineClipRange {
  clip: TimelineClip;
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface ActiveTimelinePosition {
  clip: TimelineClip;
  index: number;
  startSec: number;
  endSec: number;
  localTimeSec: number;
  mediaTimeSec: number;
}

export function createTimelineClip(
  index: number,
  overrides: Partial<TimelineClip> = {},
): TimelineClip {
  const id = overrides.id || `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    label: overrides.label || `Clip ${index + 1}`,
    durationSec: Math.max(0.5, Number.isFinite(overrides.durationSec) ? Number(overrides.durationSec) : 8),
    trimStartSec: Math.max(0, Number.isFinite(overrides.trimStartSec) ? Number(overrides.trimStartSec) : 0),
    video: overrides.video ?? null,
    bgMode: overrides.bgMode ?? 'inherit',
    bg: overrides.bg ?? null,
    bgMusicOverride: overrides.bgMusicOverride ?? null,
    faceJsonName: overrides.faceJsonName,
    faceJsonText: overrides.faceJsonText,
    note: overrides.note ?? '',
  };
}

export function computeTimelineRanges(clips: TimelineClip[]): {
  ranges: TimelineClipRange[];
  totalDurationSec: number;
} {
  let cursor = 0;
  const ranges: TimelineClipRange[] = [];
  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    const dur = Math.max(0.5, Number.isFinite(clip.durationSec) ? clip.durationSec : 8);
    const startSec = Number(cursor.toFixed(3));
    const endSec = Number((cursor + dur).toFixed(3));
    ranges.push({ clip, index: i, startSec, endSec, durationSec: dur });
    cursor += dur;
  }
  return { ranges, totalDurationSec: Number(cursor.toFixed(3)) };
}

export function findActiveClipAtTime(
  ranges: TimelineClipRange[],
  timeSec: number,
): ActiveTimelinePosition | null {
  if (!ranges.length) return null;
  const safeT = Math.max(0, Number.isFinite(timeSec) ? timeSec : 0);
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i];
    const isLast = i === ranges.length - 1;
    if (safeT < r.endSec || isLast) {
      const localTimeSec = Math.max(0, Math.min(r.durationSec, safeT - r.startSec));
      return {
        clip: r.clip,
        index: r.index,
        startSec: r.startSec,
        endSec: r.endSec,
        localTimeSec,
        mediaTimeSec: Math.max(0, (r.clip.trimStartSec || 0) + localTimeSec),
      };
    }
  }
  const last = ranges[ranges.length - 1];
  return {
    clip: last.clip,
    index: last.index,
    startSec: last.startSec,
    endSec: last.endSec,
    localTimeSec: last.durationSec,
    mediaTimeSec: Math.max(0, (last.clip.trimStartSec || 0) + last.durationSec),
  };
}

export function reorderTimelineClip(
  clips: TimelineClip[],
  fromIndex: number,
  toIndex: number,
): TimelineClip[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= clips.length ||
    toIndex >= clips.length ||
    fromIndex === toIndex
  ) {
    return clips;
  }
  const next = [...clips];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function removeTimelineClip(clips: TimelineClip[], clipId: string): TimelineClip[] {
  if (clips.length <= 1) return clips;
  const next = clips.filter((c) => c.id !== clipId);
  return next.length > 0 ? next : clips;
}

export function formatTimelineTimecode(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}
