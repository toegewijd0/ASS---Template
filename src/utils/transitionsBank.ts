import type {
  EffectCategory,
  SavedTransitionPreset,
  TimelineTransitionMarker,
} from '../types/transitions';

export const BOKEH_1_DRIVE_URL =
  'https://drive.google.com/file/d/1ZL1XauMD-jI0qcvoxF1J4b_-Ta2Pk7Qv/view?usp=sharing';
export const BOKEH_2_DRIVE_URL =
  'https://drive.google.com/file/d/1q0rDGYVYAavaI--fp0-aCzWttUh_EI5k/view?usp=sharing';
export const BOKEH_PREVIEW_URL =
  'https://assets.mixkit.co/video-templates/471/mixkit-471-360.mp4';

export const GLITCH_PACK_DRIVE_URL =
  'https://drive.google.com/file/d/1F9kTkJjbsuWPcbxfA1dPnOPgP7FIKwjE/view?usp=sharing';
export const STROBE_PACK_DRIVE_URL =
  'https://drive.google.com/file/d/1iZSZD8cuKlnc3xhiIJyLcULV4UhQp0-I/view?usp=sharing';

export function inferPreviewType(url?: string): 'video' | 'image' | undefined {
  const clean = (url || '').trim().toLowerCase().split('?')[0].split('#')[0];
  if (!clean) return undefined;
  if (/\.(png|jpe?g|webp|gif|avif|svg|bmp)$/.test(clean)) return 'image';
  return 'video';
}

export function extractGoogleDriveFileId(url: string): string | undefined {
  const trimmed = (url || '').trim();
  if (!trimmed) return undefined;
  const m1 = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
  if (m1) return m1[1];
  const m2 = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (m2) return m2[1];
  return undefined;
}

export function normalizeTransitionTag(raw: string): string {
  const cleaned = (raw || '')
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '')
    .replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned) return '';
  return `#${cleaned}`;
}

export const DEFAULT_BOKEH_TRANSITION: SavedTransitionPreset = {
  id: 'builtin-bokeh-03',
  name: 'Bokeh Transition 03',
  tag: '#Bokeh',
  effectKind: 'transition',
  kind: 'bokeh-overlay',
  description:
    'Reverse-engineered from mixkit-471.prproj (1920×1080 @ 29.97 fps): V2 adjustment layer with Brightness flash (0→100→0, ±20f), Contrast 50, Gaussian Blur ramp (0→50→1, ±15f), plus Screen-blended Bokeh 01 (100%) and Bokeh 02 (0→100% over 15f).',
  previewUrl: BOKEH_PREVIEW_URL,
  previewType: 'video',
  sourceFile: 'mixkit-471.prproj',
  effectChain: ['Brightness & Contrast', 'Gaussian Blur', 'Screen Blend Bokeh 01', 'Screen Blend Bokeh 02'],
  durationSec: 3.67,
  cutOffsetSec: 1.668,
  params: {
    brightnessPeak: 100,
    brightnessHalfFrames: 20,
    contrast: 50,
    blurPeak: 50,
    blurEnd: 1,
    blurHalfFrames: 15,
    repeatEdgePixels: true,
    fps: 29.97,
  },
  assets: [
    {
      id: 'bokeh-01',
      label: 'Bokeh 01 (V4)',
      url: BOKEH_1_DRIVE_URL,
      driveFileId: extractGoogleDriveFileId(BOKEH_1_DRIVE_URL),
      blendMode: 'screen',
      blendModeCode: 22,
      opacityStart: 100,
      opacityEnd: 100,
      role: 'overlay',
    },
    {
      id: 'bokeh-02',
      label: 'Bokeh 02 (V3)',
      url: BOKEH_2_DRIVE_URL,
      driveFileId: extractGoogleDriveFileId(BOKEH_2_DRIVE_URL),
      blendMode: 'screen',
      blendModeCode: 22,
      opacityStart: 0,
      opacityEnd: 100,
      fadeInFrames: 15,
      role: 'overlay',
    },
  ],
  builtIn: true,
  createdAt: '2026-12-28T00:00:00.000Z',
};

const GLITCH_PACK_SPECS: Array<{ num: string; fx: string[]; desc: string }> = [
  { num: '01', fx: ['PR.ADBE Color Balance'], desc: '3-layer RGB channel split glitch with motion push.' },
  { num: '02', fx: ['PR.ADBE Color Balance', 'AE.ADBE Fast Blur'], desc: 'RGB split glitch paired with directional Fast Blur spike.' },
  { num: '03', fx: ['PR.ADBE Color Balance', 'AE.ADBE Offset'], desc: 'RGB split glitch with wrapped horizontal Offset jump.' },
  { num: '04', fx: ['PR.ADBE Color Balance', 'AE.ADBE Wave Warp'], desc: 'RGB split glitch with high-frequency Wave Warp tear.' },
  { num: '05', fx: ['AE.ADBE Offset'], desc: 'Clean wrapped frame Offset jump glitch cut.' },
  { num: '06', fx: ['PR.ADBE Color Balance', 'AE.ADBE Geometry'], desc: 'RGB split combined with multi-track Transform/Geometry slam.' },
  { num: '07', fx: ['AE.ADBE Venetian Blinds', 'AE.ADBE Fast Blur', 'PR.ADBE Levels'], desc: 'Scanline Venetian Blinds slice with Add/Screen glow levels.' },
  { num: '08', fx: ['AE.ADBE Noise', 'AE.ADBE Venetian Blinds', 'AE.ADBE Geometry'], desc: 'Noisy scanline slice glitch with stepped Geometry jolt.' },
  { num: '09', fx: ['AE.ADBE Fast Blur', 'PR.ADBE Levels', 'AE.ADBE Wave Warp'], desc: 'Multi-layer Add/Screen glow blur with intense Wave Warp distortion.' },
  { num: '10', fx: ['PR.ADBE Color Balance', 'AE.ADBE Geometry'], desc: 'Stacked RGB chromatic split + triple Geometry punch.' },
];

export const GLITCH_PACK_TRANSITIONS: SavedTransitionPreset[] = GLITCH_PACK_SPECS.map((s) => ({
  id: `builtin-glitch-${s.num}`,
  name: `Glitch Transition ${s.num}`,
  tag: `#Glitch${s.num}`,
  effectKind: 'transition',
  kind: 'glitch-procedural',
  description: `Reverse-engineered from Glitch Transitions.prproj (29.97 fps): ${s.desc}`,
  sourceFile: 'Glitch Transitions.prproj',
  effectChain: s.fx,
  durationSec: 0.75,
  cutOffsetSec: 0.37,
  assets: [
    {
      id: `glitch-${s.num}-prproj`,
      label: 'Source .prproj (Drive)',
      url: GLITCH_PACK_DRIVE_URL,
      driveFileId: extractGoogleDriveFileId(GLITCH_PACK_DRIVE_URL),
      blendMode: 'normal',
      opacityStart: 100,
      opacityEnd: 100,
      role: 'overlay',
    },
  ],
  builtIn: true,
  createdAt: '2026-12-28T00:00:00.000Z',
}));

const STROBE_PACK_SPECS: Array<{ num: string; fx: string[]; desc: string }> = [
  { num: '01', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Geometry'], desc: 'Fast Basic 3D tilt strobe with Geometry snap.' },
  { num: '02', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Fast Blur', 'AE.ADBE Geometry'], desc: '3D tilt strobe with Fast Blur flash.' },
  { num: '03', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Fast Blur', 'AE.ADBE Offset', 'AE.ADBE Geometry'], desc: '3D tilt + Fast Blur + wrapped Offset strobe.' },
  { num: '04', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Fast Blur', 'AE.ADBE Offset', 'AE.ADBE Geometry'], desc: 'Alternate 3D Offset pulse strobe.' },
  { num: '05', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Fast Blur', 'AE.ADBE Circle', 'AE.ADBE Geometry'], desc: 'Dual Circle iris strobe with 3D blur punch.' },
  { num: '06', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Fast Blur', 'AE.ADBE Venetian Blinds', 'AE.ADBE Offset', 'AE.ADBE Circle', 'AE.ADBE Geometry'], desc: 'Venetian Blinds + Circle + Offset strobe composite.' },
  { num: '07', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Fast Blur', 'AE.ADBE Geometry'], desc: 'Rapid zoom-blur Basic 3D strobe cut.' },
  { num: '08', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Fast Blur', 'AE.ADBE Offset', 'AE.ADBE Geometry'], desc: 'Vertical/horizontal Offset strobe with blur smear.' },
  { num: '09', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Fast Blur', 'AE.ADBE Venetian Blinds', 'AE.ADBE Offset', 'AE.ADBE Geometry'], desc: 'Blinds shutter strobe with Offset jitter.' },
  { num: '10', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Fast Blur', 'AE.ADBE Circle', 'AE.ADBE Offset', 'AE.ADBE Geometry'], desc: 'Double Circle flash strobe with Offset whip.' },
  { num: '11', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Fast Blur', 'AE.ADBE Geometry'], desc: 'Tight Basic 3D flip-flash strobe.' },
  { num: '12', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Blend', 'AE.ADBE Fast Blur', 'AE.ADBE Offset', 'AE.ADBE Geometry'], desc: 'Double-exposure Blend + Offset strobe.' },
  { num: '13', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Blend', 'AE.ADBE Fast Blur', 'AE.ADBE Offset', 'AE.ADBE Circle', 'AE.ADBE Geometry'], desc: 'Blend pulse + Circle iris + Offset strobe.' },
  { num: '14', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Circle', 'AE.ADBE Blend', 'AE.ADBE Fast Blur', 'AE.ADBE Offset', 'AE.ADBE Geometry'], desc: 'Circle-lead Blend flash strobe.' },
  { num: '15', fx: ['AE.ADBE Basic 3D', 'AE.ADBE Blend', 'AE.ADBE Fast Blur', 'AE.ADBE Offset', 'AE.ADBE Venetian Blinds', 'AE.ADBE Circle', 'AE.ADBE Geometry'], desc: 'Full-stack Blend + Blinds + Circle + Offset strobe.' },
];

export const STROBE_PACK_TRANSITIONS: SavedTransitionPreset[] = STROBE_PACK_SPECS.map((s) => ({
  id: `builtin-strobe-${s.num}`,
  name: `Strobe Transition ${s.num}`,
  tag: `#Strobe${s.num}`,
  effectKind: 'transition',
  kind: 'strobe-procedural',
  description: `Reverse-engineered from Strobe Transitions.prproj (29.97 fps): ${s.desc}`,
  sourceFile: 'Strobe Transitions.prproj',
  effectChain: s.fx,
  durationSec: 0.6,
  cutOffsetSec: 0.3,
  assets: [
    {
      id: `strobe-${s.num}-prproj`,
      label: 'Source .prproj (Drive)',
      url: STROBE_PACK_DRIVE_URL,
      driveFileId: extractGoogleDriveFileId(STROBE_PACK_DRIVE_URL),
      blendMode: 'normal',
      opacityStart: 100,
      opacityEnd: 100,
      role: 'overlay',
    },
  ],
  builtIn: true,
  createdAt: '2026-12-28T00:00:00.000Z',
}));

export const BUILT_IN_TRANSITIONS: SavedTransitionPreset[] = [
  DEFAULT_BOKEH_TRANSITION,
  ...GLITCH_PACK_TRANSITIONS,
  ...STROBE_PACK_TRANSITIONS,
];

function inferKind(
  candidate: Partial<SavedTransitionPreset>,
): SavedTransitionPreset['kind'] {
  if (
    candidate.kind === 'bokeh-overlay' ||
    candidate.kind === 'glitch-procedural' ||
    candidate.kind === 'strobe-procedural' ||
    candidate.kind === 'overlay-footage' ||
    candidate.kind === 'custom'
  ) {
    return candidate.kind;
  }
  return candidate.effectKind === 'overlay' ? 'overlay-footage' : 'custom';
}

function inferEffectKind(candidate: Partial<SavedTransitionPreset>): EffectCategory {
  if (candidate.effectKind === 'overlay' || candidate.kind === 'overlay-footage') {
    return 'overlay';
  }
  return 'transition';
}

/**
 * Merges built-in effects (preserving any saved hidden `aiDescription` for Gemini)
 * with custom user-saved transitions and overlays from disk/localStorage.
 */
export function mergeTransitionsBanks(stored: unknown): SavedTransitionPreset[] {
  const map = new Map<string, SavedTransitionPreset>();
  for (const preset of BUILT_IN_TRANSITIONS) {
    map.set(preset.id, { ...preset });
  }
  if (Array.isArray(stored)) {
    for (const item of stored) {
      if (!item || typeof item !== 'object') continue;
      const candidate = item as Partial<SavedTransitionPreset>;
      if (!candidate.id || !candidate.name || !candidate.tag) continue;
      const existingBuiltIn = map.get(candidate.id);
      if (existingBuiltIn?.builtIn) {
        // Keep built-in definition intact while preserving Gemini AI description and user preview URL
        const hasAiDesc = typeof candidate.aiDescription === 'string' && candidate.aiDescription.trim().length > 0;
        const hasPreviewUrl = typeof candidate.previewUrl === 'string' && candidate.previewUrl.trim().length > 0;
        if (hasAiDesc || hasPreviewUrl) {
          const nextPreviewUrl = hasPreviewUrl
            ? candidate.previewUrl!.trim()
            : existingBuiltIn.previewUrl;
          map.set(candidate.id, {
            ...existingBuiltIn,
            aiDescription: hasAiDesc ? candidate.aiDescription!.trim() : existingBuiltIn.aiDescription,
            aiDescriptionUpdatedAt: hasAiDesc && candidate.aiDescriptionUpdatedAt
              ? String(candidate.aiDescriptionUpdatedAt)
              : existingBuiltIn.aiDescriptionUpdatedAt,
            previewUrl: nextPreviewUrl,
            previewType: nextPreviewUrl
              ? (candidate.previewType === 'image' || candidate.previewType === 'video'
                  ? candidate.previewType
                  : inferPreviewType(nextPreviewUrl))
              : undefined,
          });
        }
        continue;
      }
      const tag = normalizeTransitionTag(candidate.tag);
      if (!tag) continue;
      const customPreviewUrl =
        typeof candidate.previewUrl === 'string' && candidate.previewUrl.trim()
          ? candidate.previewUrl.trim()
          : undefined;
      map.set(candidate.id, {
        id: String(candidate.id),
        name: String(candidate.name).trim(),
        tag,
        effectKind: inferEffectKind(candidate),
        kind: inferKind(candidate),
        description: String(candidate.description || '').trim(),
        aiDescription:
          typeof candidate.aiDescription === 'string' && candidate.aiDescription.trim()
            ? candidate.aiDescription.trim()
            : undefined,
        aiDescriptionUpdatedAt: candidate.aiDescriptionUpdatedAt
          ? String(candidate.aiDescriptionUpdatedAt)
          : undefined,
        previewUrl: customPreviewUrl,
        previewType: customPreviewUrl
          ? (candidate.previewType === 'image' || candidate.previewType === 'video'
              ? candidate.previewType
              : inferPreviewType(customPreviewUrl))
          : undefined,
        sourceFile: candidate.sourceFile ? String(candidate.sourceFile) : undefined,
        effectChain: Array.isArray(candidate.effectChain)
          ? candidate.effectChain.map(String).filter(Boolean)
          : undefined,
        durationSec: Math.max(0.1, Number(candidate.durationSec) || 1.2),
        cutOffsetSec: Math.max(0, Number(candidate.cutOffsetSec) || 0.6),
        params: candidate.params,
        assets: Array.isArray(candidate.assets) ? candidate.assets : [],
        builtIn: Boolean(candidate.builtIn),
        createdAt: String(candidate.createdAt || new Date().toISOString()),
      });
    }
  }
  return Array.from(map.values());
}

export function resolveTransitionByTag(
  transitions: SavedTransitionPreset[],
  rawTag: string,
): SavedTransitionPreset | undefined {
  const normalized = normalizeTransitionTag(rawTag).toLowerCase();
  if (!normalized) return undefined;
  return transitions.find((t) => normalizeTransitionTag(t.tag).toLowerCase() === normalized);
}

export function sortTransitionMarkers(
  markers: TimelineTransitionMarker[],
): TimelineTransitionMarker[] {
  return [...markers].sort((a, b) => a.timeSec - b.timeSec);
}

export function createTransitionMarker(
  timeSec: number,
  rawTag: string,
  transitions: SavedTransitionPreset[],
  note?: string,
): TimelineTransitionMarker {
  const safeTime = Math.max(0, Number((Number.isFinite(timeSec) ? timeSec : 0).toFixed(2)));
  const tag = normalizeTransitionTag(rawTag) || DEFAULT_BOKEH_TRANSITION.tag;
  const matched = resolveTransitionByTag(transitions, tag);
  return {
    id: `trm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timeSec: safeTime,
    tag: matched ? matched.tag : tag,
    transitionId: matched?.id,
    note: note?.trim() || undefined,
  };
}

export function formatMarkerTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}
