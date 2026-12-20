export type VideoFrameMode = 'manual' | 'auto-face';

export interface FaceCropTarget {
  startTime: number; // seconds
  endTime: number; // seconds
  /** Normalized center X (0..1) of the speaker face in source video */
  cx: number;
  /** Normalized center Y (0..1) of the speaker face in source video */
  cy: number;
  /** Optional normalized face width/height (0..1) */
  fw?: number;
  fh?: number;
  score?: number;
  sceneIndex: number;
}

export interface ParsedFaceTrack {
  sourceName: string;
  videoWidth?: number;
  videoHeight?: number;
  targets: FaceCropTarget[];
  sceneCount: number;
  warning?: string;
}

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const parsed = Number(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function parseBoxToNorm(
  rawBox: unknown,
  refW?: number,
  refH?: number,
): { cx: number; cy: number; fw?: number; fh?: number; area: number } | null {
  if (Array.isArray(rawBox) && rawBox.length >= 4) {
    const a = num(rawBox[0]);
    const b = num(rawBox[1]);
    const c = num(rawBox[2]);
    const d = num(rawBox[3]);
    if (a === null || b === null || c === null || d === null) return null;

    // Heuristic: distinguish [x1, y1, x2, y2] vs [x, y, w, h]
    const looksNormalized = a <= 1.2 && b <= 1.2 && c <= 1.2 && d <= 1.2;
    const isXyxy = !looksNormalized
      ? c > a && d > b && (refW ? c <= refW * 1.05 : true) && (c > a + 20 && d > b + 20)
      : c > a && d > b && c <= 1.05 && d <= 1.05 && (c - a) < 0.95 && (d - b) < 0.95 && a > 0 && b > 0;

    let x: number;
    let y: number;
    let w: number;
    let h: number;
    if (isXyxy && (rawBox.length === 4)) {
      // Only treat as xyxy if coordinates imply corner bounds
      x = a;
      y = b;
      w = c - a;
      h = d - b;
    } else {
      x = a;
      y = b;
      w = c;
      h = d;
    }
    if (w <= 0 || h <= 0) return null;

    if (looksNormalized) {
      return {
        cx: Math.max(0, Math.min(1, x + w / 2)),
        cy: Math.max(0, Math.min(1, y + h / 2)),
        fw: Math.min(1, w),
        fh: Math.min(1, h),
        area: w * h,
      };
    }
    if (refW && refH && refW > 0 && refH > 0) {
      return {
        cx: Math.max(0, Math.min(1, (x + w / 2) / refW)),
        cy: Math.max(0, Math.min(1, (y + h / 2) / refH)),
        fw: Math.min(1, w / refW),
        fh: Math.min(1, h / refH),
        area: (w * h) / (refW * refH),
      };
    }
    // Fallback assume 1920x1080 if pixel coords have no metadata
    return {
      cx: Math.max(0, Math.min(1, (x + w / 2) / 1920)),
      cy: Math.max(0, Math.min(1, (y + h / 2) / 1080)),
      fw: Math.min(1, w / 1920),
      fh: Math.min(1, h / 1080),
      area: (w * h) / (1920 * 1080),
    };
  }

  if (isRecord(rawBox)) {
    // Center point style: { cx, cy } or { center_x, center_y } or { x_center, y_center }
    const cxRaw = num(rawBox.cx ?? rawBox.center_x ?? rawBox.centerX ?? rawBox.x_center);
    const cyRaw = num(rawBox.cy ?? rawBox.center_y ?? rawBox.centerY ?? rawBox.y_center);
    if (cxRaw !== null && cyRaw !== null) {
      const fwRaw = num(rawBox.w ?? rawBox.width);
      const fhRaw = num(rawBox.h ?? rawBox.height);
      const isNorm = cxRaw <= 1.2 && cyRaw <= 1.2;
      const rw = isNorm ? 1 : refW || 1920;
      const rh = isNorm ? 1 : refH || 1080;
      const fw = fwRaw !== null ? Math.min(1, fwRaw / rw) : undefined;
      const fh = fhRaw !== null ? Math.min(1, fhRaw / rh) : undefined;
      return {
        cx: Math.max(0, Math.min(1, cxRaw / rw)),
        cy: Math.max(0, Math.min(1, cyRaw / rh)),
        fw,
        fh,
        area: (fw ?? 0.2) * (fh ?? 0.2),
      };
    }

    // Corner box style: { x1, y1, x2, y2 } or { left, top, right, bottom }
    const x1 = num(rawBox.x1 ?? rawBox.left ?? rawBox.xmin);
    const y1 = num(rawBox.y1 ?? rawBox.top ?? rawBox.ymin);
    const x2 = num(rawBox.x2 ?? rawBox.right ?? rawBox.xmax);
    const y2 = num(rawBox.y2 ?? rawBox.bottom ?? rawBox.ymax);
    if (x1 !== null && y1 !== null && x2 !== null && y2 !== null && x2 > x1 && y2 > y1) {
      const isNorm = x2 <= 1.2 && y2 <= 1.2;
      const rw = isNorm ? 1 : refW || 1920;
      const rh = isNorm ? 1 : refH || 1080;
      const w = (x2 - x1) / rw;
      const h = (y2 - y1) / rh;
      return {
        cx: Math.max(0, Math.min(1, (x1 + x2) / (2 * rw))),
        cy: Math.max(0, Math.min(1, (y1 + y2) / (2 * rh))),
        fw: Math.min(1, w),
        fh: Math.min(1, h),
        area: w * h,
      };
    }

    // Standard xywh style: { x, y, w/width, h/height }
    const x = num(rawBox.x);
    const y = num(rawBox.y);
    const w = num(rawBox.w ?? rawBox.width);
    const h = num(rawBox.h ?? rawBox.height);
    if (x !== null && y !== null && w !== null && h !== null && w > 0 && h > 0) {
      const isNorm = x <= 1.2 && y <= 1.2 && w <= 1.2 && h <= 1.2;
      const rw = isNorm ? 1 : refW || 1920;
      const rh = isNorm ? 1 : refH || 1080;
      const nw = w / rw;
      const nh = h / rh;
      return {
        cx: Math.max(0, Math.min(1, (x + w / 2) / rw)),
        cy: Math.max(0, Math.min(1, (y + h / 2) / rh)),
        fw: Math.min(1, nw),
        fh: Math.min(1, nh),
        area: nw * nh,
      };
    }
  }

  return null;
}

function pickBestFaceFromEntry(
  entry: Record<string, unknown>,
  refW?: number,
  refH?: number,
): { cx: number; cy: number; fw?: number; fh?: number; score?: number } | null {
  // Check explicit single-target fields first
  for (const key of ['speaker_box', 'speaker', 'best_face', 'crop', 'target_box', 'face', 'bbox', 'box']) {
    if (key in entry) {
      const parsed = parseBoxToNorm(entry[key], refW, refH);
      if (parsed) {
        return {
          cx: parsed.cx,
          cy: parsed.cy,
          fw: parsed.fw,
          fh: parsed.fh,
          score: num(entry.score ?? entry.confidence) ?? undefined,
        };
      }
    }
  }

  // Direct center coords on entry itself
  const direct = parseBoxToNorm(entry, refW, refH);
  if (direct) {
    return {
      cx: direct.cx,
      cy: direct.cy,
      fw: direct.fw,
      fh: direct.fh,
      score: num(entry.score ?? entry.confidence) ?? undefined,
    };
  }

  // Array of faces / detections inside a scene or frame
  for (const listKey of ['faces', 'detections', 'speakers', 'tracks', 'objects']) {
    const list = entry[listKey];
    if (!Array.isArray(list) || list.length === 0) continue;

    let best: { cx: number; cy: number; fw?: number; fh?: number; score?: number; rank: number } | null = null;
    for (const candidate of list) {
      if (!isRecord(candidate)) {
        const parsed = parseBoxToNorm(candidate, refW, refH);
        if (parsed && (!best || parsed.area > best.rank)) {
          best = { cx: parsed.cx, cy: parsed.cy, fw: parsed.fw, fh: parsed.fh, rank: parsed.area };
        }
        continue;
      }
      const parsed =
        parseBoxToNorm(candidate.bbox ?? candidate.box ?? candidate.rect ?? candidate, refW, refH);
      if (!parsed) continue;
      const isSpeaker = candidate.is_speaker === true || candidate.active === true || candidate.speaking === true;
      const conf = num(candidate.score ?? candidate.confidence ?? candidate.weight) ?? 1;
      const rank = (isSpeaker ? 10 : 0) + parsed.area * Math.max(0.2, conf);
      if (!best || rank > best.rank) {
        best = { cx: parsed.cx, cy: parsed.cy, fw: parsed.fw, fh: parsed.fh, score: conf, rank };
      }
    }
    if (best) {
      return { cx: best.cx, cy: best.cy, fw: best.fw, fh: best.fh, score: best.score };
    }
  }

  return null;
}

/**
 * Parses a user-supplied general_data.json file into normalized speaker face-crop targets
 * across scenes/shots/frames. Supports common auto-reframe and face-detection schemas.
 */
export function parseGeneralDataJson(rawJson: unknown, sourceName = 'general_data.json'): ParsedFaceTrack {
  let root: unknown = rawJson;
  if (typeof rawJson === 'string') {
    root = JSON.parse(rawJson);
  }

  let refW: number | undefined;
  let refH: number | undefined;
  let fps = 30;
  let list: unknown[] = [];

  if (Array.isArray(root)) {
    list = root;
  } else if (isRecord(root)) {
    refW = num(root.width ?? root.video_width ?? root.videoWidth ?? root.frame_width) ?? undefined;
    refH = num(root.height ?? root.video_height ?? root.videoHeight ?? root.frame_height) ?? undefined;
    fps = num(root.fps ?? root.frame_rate) ?? 30;
    if (Array.isArray(root.scenes)) list = root.scenes;
    else if (Array.isArray(root.shots)) list = root.shots;
    else if (Array.isArray(root.segments)) list = root.segments;
    else if (Array.isArray(root.frames)) list = root.frames;
    else if (Array.isArray(root.tracks)) list = root.tracks;
    else if (Array.isArray(root.data)) list = root.data;
    else if (Array.isArray(root.crops)) list = root.crops;
    else if (Array.isArray(root.results)) list = root.results;
    else {
      // Single-object fallback
      list = [root];
    }
  }

  const targets: FaceCropTarget[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!isRecord(item)) continue;
    const face = pickBestFaceFromEntry(item, refW, refH);
    if (!face) continue;

    let start = num(item.start ?? item.start_time ?? item.startTime ?? item.t0 ?? item.time ?? item.timestamp);
    let end = num(item.end ?? item.end_time ?? item.endTime ?? item.t1);
    const frameIdx = num(item.frame ?? item.frame_index ?? item.frameIndex);
    if (start === null && frameIdx !== null) {
      start = frameIdx / Math.max(1, fps);
    }
    if (start === null) {
      start = targets.length > 0 ? targets[targets.length - 1].endTime : 0;
    }
    if (end === null) {
      const nextItem = list[i + 1];
      const nextStart = isRecord(nextItem)
        ? num(nextItem.start ?? nextItem.start_time ?? nextItem.time ?? nextItem.timestamp) ??
          (num(nextItem.frame ?? nextItem.frame_index) !== null
            ? Number(num(nextItem.frame ?? nextItem.frame_index)) / Math.max(1, fps)
            : null)
        : null;
      end = nextStart !== null && nextStart > start ? nextStart : start + 1 / Math.max(1, fps);
    }

    targets.push({
      startTime: Math.max(0, start),
      endTime: Math.max(start + 0.01, end),
      cx: face.cx,
      cy: face.cy,
      fw: face.fw,
      fh: face.fh,
      score: face.score,
      sceneIndex: num(item.scene ?? item.scene_id ?? item.sceneIndex) ?? i,
    });
  }

  targets.sort((a, b) => a.startTime - b.startTime);

  const uniqueScenes = new Set(targets.map((t) => t.sceneIndex));
  return {
    sourceName,
    videoWidth: refW,
    videoHeight: refH,
    targets,
    sceneCount: uniqueScenes.size,
    warning:
      targets.length === 0
        ? 'No recognized face/crop coordinates found in this JSON. Attach your general_data.json so the field mapping can be matched exactly.'
        : undefined,
  };
}

/**
 * Returns the active face target at playback time `tSec` (holds the active scene crop cleanly).
 */
export function resolveFaceTargetAtTime(
  track: ParsedFaceTrack | null,
  tSec: number,
): FaceCropTarget | null {
  if (!track || track.targets.length === 0) return null;
  for (const target of track.targets) {
    if (tSec >= target.startTime && tSec < target.endTime) {
      return target;
    }
  }
  if (tSec < track.targets[0].startTime) return track.targets[0];
  return track.targets[track.targets.length - 1];
}

/**
 * Computes the exact source-pixel crop rectangle for cover-fitting a video into `(dstW, dstH)`
 * using either auto face-center tracking or manual X/Y offset percentages + zoom.
 */
export function computeVideoCropRect(params: {
  srcW: number;
  srcH: number;
  dstW: number;
  dstH: number;
  zoom: number;
  offsetXPercent: number; // -100..100
  offsetYPercent: number; // -100..100
  autoFaceTarget?: FaceCropTarget | null;
  headroomBias?: number; // 0..0.5, default 0.38 places face eyes slightly above vertical center
}): CropRect {
  const { srcW, srcH, dstW, dstH, autoFaceTarget } = params;
  const safeZoom = Math.max(1.0, Math.min(3.0, params.zoom || 1.0));
  const dstRatio = dstW / Math.max(1, dstH);
  const srcRatio = srcW / Math.max(1, srcH);

  let baseW = srcW;
  let baseH = srcH;
  if (srcRatio > dstRatio) {
    baseW = srcH * dstRatio;
  } else {
    baseH = srcW / dstRatio;
  }

  const sw = Math.max(1, baseW / safeZoom);
  const sh = Math.max(1, baseH / safeZoom);
  const maxSx = Math.max(0, srcW - sw);
  const maxSy = Math.max(0, srcH - sh);

  if (autoFaceTarget) {
    const headroom = params.headroomBias ?? 0.38;
    const rawSx = autoFaceTarget.cx * srcW - sw / 2;
    const rawSy = autoFaceTarget.cy * srcH - sh * headroom;
    return {
      sx: Math.max(0, Math.min(maxSx, rawSx)),
      sy: Math.max(0, Math.min(maxSy, rawSy)),
      sw,
      sh,
    };
  }

  // Manual pan: 0% centered, -100% left/top edge, +100% right/bottom edge
  const ox = Math.max(-100, Math.min(100, params.offsetXPercent || 0)) / 100;
  const oy = Math.max(-100, Math.min(100, params.offsetYPercent || 0)) / 100;
  return {
    sx: Math.max(0, Math.min(maxSx, maxSx * 0.5 + ox * (maxSx * 0.5))),
    sy: Math.max(0, Math.min(maxSy, maxSy * 0.5 + oy * (maxSy * 0.5))),
    sw,
    sh,
  };
}
