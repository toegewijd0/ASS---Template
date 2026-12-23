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

export type FaceScaleMode = 'auto-first' | 'manual-ratio';
export type FaceTransitionMode = 'cut' | 'smooth';

export interface AdaptiveZoomResult {
  zoom: number;
  scaleRatio: number; // detectedFh / targetFh (>1 close-up, <1 wide shot)
  detectedFh: number | null;
  targetFh: number | null;
  clamped: boolean;
}

export interface RecordedFaceKeyframe {
  sceneIndex: number;
  startTime: number;
  endTime: number;
  durationSec: number;
  cx: number;
  cy: number;
  fw: number | null;
  fh: number | null;
  detectedFaceHeight: number | null;
  targetFaceHeight: number | null;
  scaleRatio: number;
  adaptiveZoom: number;
  clamped: boolean;
  headroomBias: number;
  transition: FaceTransitionMode;
  cropRectPx: CropRect;
  normalizedCrop: { x: number; y: number; w: number; h: number };
  note: string;
}

export interface RecordedFaceTrackPlan {
  version: 'ass-eq-studio-face-track/v1';
  sourceJson: string;
  sourceResolution: { width: number; height: number };
  targetFrame: { width: number; height: number };
  durationSec: number;
  autoScaleMatch: boolean;
  scaleMode: FaceScaleMode;
  baselineFaceHeight: number | null;
  targetFaceHeight: number | null;
  baseZoom: number;
  minZoom: number;
  maxZoom: number;
  sensitivity: number;
  headroomBias: number;
  transitionMode: FaceTransitionMode;
  zoomRange: { min: number; max: number };
  sceneCount: number;
  keyframes: RecordedFaceKeyframe[];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function roundTo(v: number, decimals = 4): number {
  const f = Math.pow(10, decimals);
  return Math.round(v * f) / f;
}

/**
 * Returns the first valid detected normalized face height (`fh`) in the track,
 * used as the baseline reference scale when `scaleMode === 'auto-first'`.
 */
export function getBaselineFaceHeight(track: ParsedFaceTrack | null): number | null {
  if (!track || track.targets.length === 0) return null;
  for (const t of track.targets) {
    if (typeof t.fh === 'number' && Number.isFinite(t.fh) && t.fh > 0.02 && t.fh <= 1.0) {
      return t.fh;
    }
  }
  return null;
}

/**
 * Computes a scale-aware adaptive zoom factor so close-up scenes zoom OUT
 * (down to minZoom, >= 1.0) and wide-shot scenes zoom IN (up to maxZoom)
 * to hold the speaker's face height consistent with the user's chosen framing.
 */
export function computeAdaptiveFaceZoom(params: {
  target: FaceCropTarget | null;
  baselineFaceHeight: number | null;
  baseZoom: number;
  autoScaleMatch?: boolean;
  scaleMode?: FaceScaleMode;
  targetHeightRatio?: number;
  minZoom?: number;
  maxZoom?: number;
  sensitivity?: number;
}): AdaptiveZoomResult {
  const minZ = clamp(params.minZoom ?? 1.0, 1.0, 5.0);
  const maxZ = Math.max(minZ, clamp(params.maxZoom ?? 5.0, 1.0, 6.0));
  const baseZ = clamp(params.baseZoom || 1.0, 1.0, 6.0);
  const detectedFh =
    params.target && typeof params.target.fh === 'number' && params.target.fh > 0.02 && params.target.fh <= 1.0
      ? params.target.fh
      : null;

  if (params.autoScaleMatch === false || !detectedFh) {
    const safe = clamp(baseZ, minZ, maxZ);
    return {
      zoom: roundTo(safe, 3),
      scaleRatio: 1,
      detectedFh,
      targetFh: params.scaleMode === 'manual-ratio'
        ? clamp(params.targetHeightRatio ?? 0.28, 0.08, 0.75)
        : params.baselineFaceHeight,
      clamped: Math.abs(safe - baseZ) > 0.001,
    };
  }

  const mode = params.scaleMode ?? 'auto-first';
  const targetFh =
    mode === 'manual-ratio'
      ? clamp(params.targetHeightRatio ?? 0.28, 0.08, 0.75)
      : (params.baselineFaceHeight && params.baselineFaceHeight > 0.02
          ? params.baselineFaceHeight
          : detectedFh);

  const sens = clamp(params.sensitivity ?? 1.0, 0.0, 1.5);
  const scaleRatio = detectedFh / Math.max(0.01, targetFh);
  const mult = Math.pow(targetFh / detectedFh, sens);
  const rawZoom = baseZ * mult;
  const finalZoom = clamp(rawZoom, minZ, maxZ);

  return {
    zoom: roundTo(finalZoom, 3),
    scaleRatio: roundTo(scaleRatio, 3),
    detectedFh: roundTo(detectedFh, 4),
    targetFh: roundTo(targetFh, 4),
    clamped: Math.abs(rawZoom - finalZoom) > 0.005,
  };
}

/**
 * Computes the exact source-pixel crop rectangle for cover-fitting a video into `(dstW, dstH)`
 * using either auto face-center tracking (with optional adaptive zoom override) or manual X/Y offset percentages + zoom.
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
  effectiveZoom?: number; // optional pre-computed scale-aware zoom
}): CropRect {
  const { srcW, srcH, dstW, dstH, autoFaceTarget } = params;
  const rawZ = params.effectiveZoom ?? params.zoom ?? 1.0;
  const safeZoom = Math.max(1.0, Math.min(6.0, rawZ));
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

/**
 * Computes an FFmpeg-safe, aspect-ratio-preserving, even-aligned integer crop rectangle
 * matching `computeVideoCropRect` 1:1 (eliminates vertical squish/distortion bugs).
 */
export function computeExactEvenCropRect(params: {
  srcW: number;
  srcH: number;
  dstW: number;
  dstH: number;
  zoom: number;
  cx: number;
  cy: number;
  headroomBias?: number;
}): { sx: number; sy: number; sw: number; sh: number } {
  const srcW = Math.max(2, Math.round(params.srcW));
  const srcH = Math.max(2, Math.round(params.srcH));
  const dstW = Math.max(2, Math.round(params.dstW));
  const dstH = Math.max(2, Math.round(params.dstH));
  const zoom = clamp(params.zoom || 1, 1, 6);
  const dstRatio = dstW / dstH;
  const srcRatio = srcW / srcH;

  const baseW = srcRatio > dstRatio ? srcH * dstRatio : srcW;
  const baseH = srcRatio > dstRatio ? srcH : srcW / dstRatio;

  let sw = Math.max(2, Math.round(baseW / zoom / 2) * 2);
  let sh = Math.max(2, Math.round(baseH / zoom / 2) * 2);
  sw = Math.min(sw, srcW - (srcW % 2));
  sh = Math.min(sh, srcH - (srcH % 2));

  const maxSx = Math.max(0, srcW - sw);
  const maxSy = Math.max(0, srcH - sh);
  const headroom = clamp(params.headroomBias ?? 0.38, 0.15, 0.6);

  let sx = Math.round(clamp(params.cx, 0, 1) * srcW - sw / 2);
  let sy = Math.round(clamp(params.cy, 0, 1) * srcH - sh * headroom);
  sx = clamp(sx, 0, maxSx);
  sy = clamp(sy, 0, maxSy);
  // Even-align offsets for yuv420p chroma stability
  sx -= sx % 2;
  sy -= sy % 2;
  return { sx: Math.max(0, sx), sy: Math.max(0, sy), sw, sh };
}

export interface EvaluableVideoKeyframe {
  timeSec: number;
  cx: number;
  cy: number;
  zoom: number;
  headroom: number;
  interpolation: 'hold' | 'linear' | 'ease';
}

/**
 * Evaluates Premiere Pro-style transform keyframes at `timeSec` with hold / linear / smooth ease-in-out interpolation.
 */
export function evaluateManualKeyframesAtTime(
  keyframes: EvaluableVideoKeyframe[],
  timeSec: number,
): { cx: number; cy: number; zoom: number; headroom: number } | null {
  if (!keyframes || keyframes.length === 0) return null;
  const sorted = [...keyframes].sort((a, b) => a.timeSec - b.timeSec);
  if (timeSec <= sorted[0].timeSec) {
    const k = sorted[0];
    return { cx: k.cx, cy: k.cy, zoom: k.zoom, headroom: k.headroom };
  }
  const last = sorted[sorted.length - 1];
  if (timeSec >= last.timeSec) {
    return { cx: last.cx, cy: last.cy, zoom: last.zoom, headroom: last.headroom };
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (timeSec >= a.timeSec && timeSec <= b.timeSec) {
      if (a.interpolation === 'hold' || b.timeSec <= a.timeSec) {
        return { cx: a.cx, cy: a.cy, zoom: a.zoom, headroom: a.headroom };
      }
      const rawT = clamp((timeSec - a.timeSec) / (b.timeSec - a.timeSec), 0, 1);
      const t = a.interpolation === 'ease' ? rawT * rawT * (3 - 2 * rawT) : rawT;
      return {
        cx: a.cx + (b.cx - a.cx) * t,
        cy: a.cy + (b.cy - a.cy) * t,
        zoom: a.zoom + (b.zoom - a.zoom) * t,
        headroom: a.headroom + (b.headroom - a.headroom) * t,
      };
    }
  }
  return { cx: last.cx, cy: last.cy, zoom: last.zoom, headroom: last.headroom };
}

/**
 * Records the complete scale-aware face-tracking timeline across all scenes so it can
 * be inspected, exported as JSON, or embedded directly into FFmpeg / Python render engines.
 */
export function buildRecordedFaceTrackPlan(params: {
  track: ParsedFaceTrack | null;
  srcW: number;
  srcH: number;
  dstW: number;
  dstH: number;
  durationSec: number;
  baseZoom: number;
  headroomBias: number;
  autoScaleMatch: boolean;
  scaleMode: FaceScaleMode;
  targetHeightRatio: number;
  minZoom: number;
  maxZoom: number;
  sensitivity: number;
  transitionMode: FaceTransitionMode;
}): RecordedFaceTrackPlan | null {
  const { track } = params;
  if (!track || track.targets.length === 0) return null;

  const srcW = Math.max(64, Math.round(params.srcW || track.videoWidth || 1920));
  const srcH = Math.max(64, Math.round(params.srcH || track.videoHeight || 1080));
  const dstW = Math.max(64, Math.round(params.dstW || 460));
  const dstH = Math.max(64, Math.round(params.dstH || 452));
  const durLimit = Math.max(0.5, Number((params.durationSec || 60).toFixed(2)));
  const baselineFh = getBaselineFaceHeight(track);
  const targetFh =
    params.scaleMode === 'manual-ratio'
      ? clamp(params.targetHeightRatio, 0.08, 0.75)
      : baselineFh;

  const activeTargets = track.targets.filter((t) => t.startTime < durLimit);
  if (activeTargets.length === 0) return null;

  const keyframes: RecordedFaceKeyframe[] = [];
  let minZSeen = Infinity;
  let maxZSeen = 0;

  for (let i = 0; i < activeTargets.length; i++) {
    const t = activeTargets[i];
    const startTime = Math.max(0, roundTo(t.startTime, 3));
    const endTime = roundTo(Math.min(durLimit, t.endTime), 3);
    if (endTime <= startTime + 0.02) continue;

    const az = computeAdaptiveFaceZoom({
      target: t,
      baselineFaceHeight: baselineFh,
      baseZoom: params.baseZoom,
      autoScaleMatch: params.autoScaleMatch,
      scaleMode: params.scaleMode,
      targetHeightRatio: params.targetHeightRatio,
      minZoom: params.minZoom,
      maxZoom: params.maxZoom,
      sensitivity: params.sensitivity,
    });

    const crop = computeVideoCropRect({
      srcW,
      srcH,
      dstW,
      dstH,
      zoom: params.baseZoom,
      effectiveZoom: az.zoom,
      offsetXPercent: 0,
      offsetYPercent: 0,
      autoFaceTarget: t,
      headroomBias: params.headroomBias,
    });

    const cropRectPx: CropRect = {
      sx: Math.round(crop.sx),
      sy: Math.round(crop.sy),
      sw: Math.max(2, Math.round(crop.sw)),
      sh: Math.max(2, Math.round(crop.sh)),
    };

    let note = 'static base zoom';
    if (params.autoScaleMatch && az.detectedFh && az.targetFh) {
      if (az.scaleRatio > 1.08) {
        note = az.clamped ? 'close-up: zoomed out (clamped)' : 'close-up: zoomed out to match scale';
      } else if (az.scaleRatio < 0.92) {
        note = az.clamped ? 'wide shot: zoomed in (clamped)' : 'wide shot: zoomed in to match scale';
      } else {
        note = i === 0 ? 'baseline reference face' : 'matches baseline scale';
      }
    } else if (params.autoScaleMatch && !az.detectedFh) {
      note = 'no face box height; kept base zoom';
    }

    minZSeen = Math.min(minZSeen, az.zoom);
    maxZSeen = Math.max(maxZSeen, az.zoom);

    keyframes.push({
      sceneIndex: t.sceneIndex,
      startTime,
      endTime,
      durationSec: roundTo(endTime - startTime, 3),
      cx: roundTo(t.cx, 4),
      cy: roundTo(t.cy, 4),
      fw: typeof t.fw === 'number' ? roundTo(t.fw, 4) : null,
      fh: typeof t.fh === 'number' ? roundTo(t.fh, 4) : null,
      detectedFaceHeight: az.detectedFh,
      targetFaceHeight: az.targetFh,
      scaleRatio: az.scaleRatio,
      adaptiveZoom: az.zoom,
      clamped: az.clamped,
      headroomBias: roundTo(params.headroomBias, 3),
      transition: params.transitionMode,
      cropRectPx,
      normalizedCrop: {
        x: roundTo(crop.sx / srcW, 4),
        y: roundTo(crop.sy / srcH, 4),
        w: roundTo(crop.sw / srcW, 4),
        h: roundTo(crop.sh / srcH, 4),
      },
      note,
    });
  }

  if (keyframes.length === 0) return null;

  return {
    version: 'ass-eq-studio-face-track/v1',
    sourceJson: track.sourceName,
    sourceResolution: { width: srcW, height: srcH },
    targetFrame: { width: dstW, height: dstH },
    durationSec: durLimit,
    autoScaleMatch: params.autoScaleMatch,
    scaleMode: params.scaleMode,
    baselineFaceHeight: baselineFh ? roundTo(baselineFh, 4) : null,
    targetFaceHeight: targetFh ? roundTo(targetFh, 4) : null,
    baseZoom: roundTo(params.baseZoom, 3),
    minZoom: roundTo(params.minZoom, 3),
    maxZoom: roundTo(params.maxZoom, 3),
    sensitivity: roundTo(params.sensitivity, 2),
    headroomBias: roundTo(params.headroomBias, 3),
    transitionMode: params.transitionMode,
    zoomRange: {
      min: Number.isFinite(minZSeen) ? roundTo(minZSeen, 3) : roundTo(params.baseZoom, 3),
      max: maxZSeen > 0 ? roundTo(maxZSeen, 3) : roundTo(params.baseZoom, 3),
    },
    sceneCount: new Set(keyframes.map((k) => k.sceneIndex)).size,
    keyframes,
  };
}

function toPyLiteral(value: unknown): string {
  return JSON.stringify(value, null, 2)
    .replace(/\btrue\b/g, 'True')
    .replace(/\bfalse\b/g, 'False')
    .replace(/\bnull\b/g, 'None');
}

/**
 * Generates a rich, heavily commented standalone Python + FFmpeg face-tracking engine
 * template with the recorded scale-aware keyframes embedded directly inside.
 */
export function generateFaceTrackEngineSnippet(
  plan: RecordedFaceTrackPlan,
  meta: {
    inputVideo?: string;
    outputVideo?: string;
    fps?: number;
    preset?: string;
    crf?: number;
  } = {},
): string {
  const inputVideo = meta.inputVideo?.trim() || 'main_video.mp4';
  const outputVideo = meta.outputVideo?.trim() || 'face_tracked_output.mp4';
  const fps = Math.max(15, Math.round(meta.fps ?? 30));
  const preset = meta.preset || 'veryslow';
  const crf = Math.round(meta.crf ?? 30);

  return `#!/usr/bin/env python3
"""
ASS EQ Studio — Recorded Scale-Aware Face-Track Engine (face_track_engine.py)
Generated automatically from your live auto-face tracking timeline.

What this engine does:
  1. Loads the recorded per-scene face-tracking plan below (${plan.keyframes.length} keyframes across ${plan.sceneCount} scenes).
  2. Probes the real input video resolution via ffprobe so crop rectangles adapt accurately
     even if the source clip resolution differs from the preview canvas (${plan.sourceResolution.width}x${plan.sourceResolution.height}).
  3. Applies scale-aware adaptive zoom (${plan.autoScaleMatch ? `ON · mode=${plan.scaleMode} · sensitivity=${plan.sensitivity} · clamp ${plan.minZoom.toFixed(2)}x..${plan.maxZoom.toFixed(2)}x` : 'OFF · fixed base zoom'}):
       - Close-up cuts (larger face box) automatically zoom OUT to match target scale.
       - Wide-shot cuts (smaller face box) automatically zoom IN up to maxZoom.
  4. Builds an exact FFmpeg filtergraph using:
       - "cut" mode: frame-accurate per-scene trim -> adaptive crop -> scale -> concat.
       - "smooth" mode: smooth eased pan/zoom ramps using per-scene interpolated expressions.
  5. Prints a full diagnostic table per scene before running FFmpeg.

CLI usage:
  python face_track_engine.py --input "${inputVideo}" --output "${outputVideo}"
  python face_track_engine.py --input "${inputVideo}" --transition smooth --dry-run
"""

import argparse
import json
import math
import os
import shutil
import subprocess
import sys
from pathlib import Path

# ── RECORDED FACE-TRACK TIMELINE (auto-inserted by ASS EQ Studio) ────────────
RECORDED_FACE_TRACK = ${toPyLiteral(plan)}

DEFAULT_CONFIG = {
    "input_video": ${JSON.stringify(inputVideo)},
    "output_video": ${JSON.stringify(outputVideo)},
    "fps": ${fps},
    "preset": ${JSON.stringify(preset)},
    "crf": ${crf},
    "max_segments_per_pass": 48,
}


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def probe_video_info(video_path: str):
    """Uses ffprobe to inspect actual source dimensions & duration."""
    if not shutil.which("ffprobe"):
        sr = RECORDED_FACE_TRACK["sourceResolution"]
        return int(sr["width"]), int(sr["height"]), float(RECORDED_FACE_TRACK["durationSec"])
    cmd = [
        "ffprobe", "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height:format=duration",
        "-of", "json",
        video_path,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if res.returncode != 0:
        sr = RECORDED_FACE_TRACK["sourceResolution"]
        return int(sr["width"]), int(sr["height"]), float(RECORDED_FACE_TRACK["durationSec"])
    data = json.loads(res.stdout or "{}")
    streams = data.get("streams") or []
    w = int(streams[0]["width"]) if streams else int(RECORDED_FACE_TRACK["sourceResolution"]["width"])
    h = int(streams[0]["height"]) if streams else int(RECORDED_FACE_TRACK["sourceResolution"]["height"])
    dur = float((data.get("format") or {}).get("duration") or RECORDED_FACE_TRACK["durationSec"])
    return w, h, dur


def compute_scene_crop(kf: dict, src_w: int, src_h: int, dst_w: int, dst_h: int) -> tuple[int, int, int, int]:
    """
    Computes exact integer (even-aligned) crop rectangle inside actual (src_w, src_h)
    honoring the recorded adaptiveZoom and normalized face center (cx, cy).
    """
    zoom = clamp(float(kf.get("adaptiveZoom") or RECORDED_FACE_TRACK["baseZoom"] or 1.0), 1.0, 6.0)
    dst_ratio = dst_w / max(1.0, float(dst_h))
    src_ratio = src_w / max(1.0, float(src_h))

    if src_ratio > dst_ratio:
        base_w, base_h = src_h * dst_ratio, float(src_h)
    else:
        base_w, base_h = float(src_w), src_w / dst_ratio

    sw = max(16.0, base_w / zoom)
    sh = max(16.0, base_h / zoom)
    # Keep even dimensions for libx264 yuv420p compatibility
    sw_i = max(2, int(round(sw / 2.0)) * 2)
    sh_i = max(2, int(round(sh / 2.0)) * 2)
    sw_i = min(sw_i, src_w - (src_w % 2))
    sh_i = min(sh_i, src_h - (src_h % 2))

    cx = float(kf["cx"])
    cy = float(kf["cy"])
    headroom = float(kf.get("headroomBias") or RECORDED_FACE_TRACK.get("headroomBias") or 0.38)
    raw_sx = cx * src_w - sw_i / 2.0
    raw_sy = cy * src_h - sh_i * headroom
    sx_i = int(round(clamp(raw_sx, 0.0, max(0.0, src_w - sw_i))))
    sy_i = int(round(clamp(raw_sy, 0.0, max(0.0, src_h - sh_i))))
    return sx_i, sy_i, sw_i, sh_i


def build_filtergraph(keyframes: list[dict], src_w: int, src_h: int, dst_w: int, dst_h: int, fps: int, transition: str, max_dur: float) -> tuple[str, list[dict]]:
    """
    Constructs the FFmpeg filter_complex string for either hard scene-cut framing
    or smooth damped pan/zoom interpolation across consecutive keyframes.
    """
    usable = []
    for kf in keyframes:
        st = max(0.0, float(kf["startTime"]))
        en = min(max_dur, float(kf["endTime"]))
        if en <= st + 0.03:
            continue
        sx, sy, sw, sh = compute_scene_crop(kf, src_w, src_h, dst_w, dst_h)
        usable.append({**kf, "_st": st, "_en": en, "_crop": (sx, sy, sw, sh)})

    if not usable:
        return f"[0:v]scale={dst_w}:{dst_h}:force_original_aspect_ratio=increase,crop={dst_w}:{dst_h},fps={fps},setsar=1,format=yuv420p[vout]", []

    segs = []
    labels = []
    for i, item in enumerate(usable):
        st, en = item["_st"], item["_en"]
        seg_dur = max(0.05, en - st)
        sx, sy, sw, sh = item["_crop"]
        lbl = f"fseg{i}"
        labels.append(f"[{lbl}]")

        if transition == "smooth" and i > 0:
            # Smooth ease-out pan & zoom from previous keyframe into current keyframe over 0.35s
            psx, psy, psw, psh = usable[i - 1]["_crop"]
            ramp = min(0.35, seg_dur * 0.45)
            p_expr = f"min(1\\,t/{ramp:.3f})"
            ease = f"({p_expr})*(2-({p_expr}))"
            # FFmpeg crop w/h are evaluated once per segment unless using zoompan;
            # keep constant adaptive size per scene and smoothly glide crop X/Y position.
            x_expr = f"max(0\\,min(iw-ow\\,{psx}+({sx}-{psx})*{ease}))"
            y_expr = f"max(0\\,min(ih-oh\\,{psy}+({sy}-{psy})*{ease}))"
            segs.append(
                f"[0:v]trim=start={st:.3f}:end={en:.3f},setpts=PTS-STARTPTS,"
                f"crop=w={sw}:h={sh}:x='{x_expr}':y='{y_expr}',"
                f"scale={dst_w}:{dst_h}:flags=lanczos,fps={fps},setsar=1[{lbl}]"
            )
        else:
            segs.append(
                f"[0:v]trim=start={st:.3f}:end={en:.3f},setpts=PTS-STARTPTS,"
                f"crop=w={sw}:h={sh}:x={sx}:y={sy},"
                f"scale={dst_w}:{dst_h}:flags=lanczos,fps={fps},setsar=1[{lbl}]"
            )

    graph = ";".join(segs) + ";" + "".join(labels) + f"concat=n={len(labels)}:v=1:a=0,format=yuv420p[vout]"
    return graph, usable


def print_diagnostics(usable: list[dict], src_w: int, src_h: int, dst_w: int, dst_h: int, transition: str) -> None:
    print("=" * 94)
    print(f"ASS EQ STUDIO — RECORDED FACE-TRACK PLAN  ({len(usable)} scenes · {transition.upper()} mode)")
    print(f"Source: {src_w}x{src_h}  ->  Target frame: {dst_w}x{dst_h}")
    base_fh = RECORDED_FACE_TRACK.get("targetFaceHeight")
    print(f"Scale match: {RECORDED_FACE_TRACK['autoScaleMatch']}  |  Mode: {RECORDED_FACE_TRACK['scaleMode']}  |  Target face H: {f'{base_fh*100:.1f}%' if base_fh else 'auto'}")
    print(f"Zoom bounds: {RECORDED_FACE_TRACK['minZoom']:.2f}x .. {RECORDED_FACE_TRACK['maxZoom']:.2f}x  |  Base: {RECORDED_FACE_TRACK['baseZoom']:.2f}x  |  Sensitivity: {RECORDED_FACE_TRACK['sensitivity']:.2f}")
    print("-" * 94)
    print(f"{'Scene':>5}  {'Time (s)':>13}  {'Face H%':>7}  {'Scale':>7}  {'Zoom':>6}  {'Crop (sx,sy,sw,sh)':>22}  Note")
    print("-" * 94)
    for item in usable:
        fh_str = f"{item['detectedFaceHeight']*100:.1f}%" if item.get("detectedFaceHeight") else "  n/a "
        sx, sy, sw, sh = item["_crop"]
        flag = "*" if item.get("clamped") else " "
        print(
            f"{int(item['sceneIndex']):>5}  "
            f"{item['_st']:>5.2f}-{item['_en']:<6.2f}  "
            f"{fh_str:>7}  "
            f"{float(item['scaleRatio']):>6.2f}x  "
            f"{float(item['adaptiveZoom']):>5.2f}{flag} "
            f"{f'{sx},{sy},{sw},{sh}':>22}  "
            f"{item.get('note', '')}"
        )
    print("=" * 94)


def run_face_track_render(
    input_video: str,
    output_video: str,
    fps: int,
    preset: str,
    crf: int,
    transition: str,
    duration_override: float | None = None,
    dry_run: bool = False,
) -> None:
    if not os.path.exists(input_video) and not dry_run:
        sys.exit(f"[ERROR] Input video not found: {input_video}")
    if not shutil.which("ffmpeg") and not dry_run:
        sys.exit("[ERROR] ffmpeg not found on PATH.")

    src_w, src_h, probed_dur = probe_video_info(input_video) if os.path.exists(input_video) else (
        int(RECORDED_FACE_TRACK["sourceResolution"]["width"]),
        int(RECORDED_FACE_TRACK["sourceResolution"]["height"]),
        float(RECORDED_FACE_TRACK["durationSec"]),
    )
    dst_w = int(RECORDED_FACE_TRACK["targetFrame"]["width"])
    dst_h = int(RECORDED_FACE_TRACK["targetFrame"]["height"])
    max_dur = float(duration_override) if duration_override and duration_override > 0 else min(
        probed_dur, float(RECORDED_FACE_TRACK["durationSec"])
    )
    keyframes = list(RECORDED_FACE_TRACK["keyframes"])[: int(DEFAULT_CONFIG["max_segments_per_pass"])]
    graph, usable = build_filtergraph(keyframes, src_w, src_h, dst_w, dst_h, fps, transition, max_dur)
    print_diagnostics(usable, src_w, src_h, dst_w, dst_h, transition)

    cmd = [
        "ffmpeg", "-y",
        "-i", input_video,
        "-filter_complex", graph,
        "-map", "[vout]",
        "-map", "0:a?",
        "-c:v", "libx264", "-preset", preset, "-crf", str(int(crf)),
        "-c:a", "aac", "-b:a", "192k",
        "-t", f"{max_dur:.2f}",
        "-movflags", "+faststart",
        output_video,
    ]
    if dry_run:
        print("\\n[DRY RUN] FFmpeg command:")
        print(" ".join(json.dumps(x) if " " in x or ";" in x else x for x in cmd))
        return

    Path(output_video).parent.mkdir(parents=True, exist_ok=True)
    print(f"\\nRendering -> {output_video} ...")
    subprocess.check_call(cmd)
    print(f"DONE -> {os.path.abspath(output_video)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="ASS EQ Studio Recorded Scale-Aware Face-Track Engine")
    parser.add_argument("--input", "-i", default=DEFAULT_CONFIG["input_video"])
    parser.add_argument("--output", "-o", default=DEFAULT_CONFIG["output_video"])
    parser.add_argument("--fps", type=int, default=DEFAULT_CONFIG["fps"])
    parser.add_argument("--preset", default=DEFAULT_CONFIG["preset"])
    parser.add_argument("--crf", type=int, default=DEFAULT_CONFIG["crf"])
    parser.add_argument("--duration", "-t", type=float, default=0.0)
    parser.add_argument("--transition", choices=["cut", "smooth"], default=RECORDED_FACE_TRACK["transitionMode"])
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    run_face_track_render(
        input_video=args.input,
        output_video=args.output,
        fps=args.fps,
        preset=args.preset,
        crf=args.crf,
        transition=args.transition,
        duration_override=args.duration if args.duration > 0 else None,
        dry_run=args.dry_run,
    )
`;
}

