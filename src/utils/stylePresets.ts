import {
  adaptTemplateForResolution,
  DEFAULT_SHORTS_TEMPLATE,
  type ShortsTemplateConfig,
} from '../types/template';

export const STYLE_PRESETS_STORAGE_KEY = 'ass_eq_style_presets_v1';

export interface SavedStylePreset {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  values: ShortsTemplateConfig;
}

export interface StylePresetBucket {
  /** User-edited default preset for this style (JSON snapshot). */
  defaultPreset?: ShortsTemplateConfig;
  /** Additional named presets saved under this style. */
  customPresets: SavedStylePreset[];
}

export type StylePresetStore = Record<string, StylePresetBucket>;

export type SidebarSectionId =
  | 'outro'
  | 'canvas'
  | 'eqLayout'
  | 'card'
  | 'mainVideo'
  | 'playerUi'
  | 'handle'
  | 'background'
  | 'audio'
  | 'eqPlacement';

export const SIDEBAR_SECTION_KEYS: Record<SidebarSectionId, Array<keyof ShortsTemplateConfig>> = {
  outro: ['outroSpeaker', 'outroTitle', 'outroHighlight', 'outroDate'],
  canvas: ['width', 'height'],
  eqLayout: ['showEqualizer', 'eqXOffset', 'eqY', 'eqScale'],
  card: [
    'cardY',
    'cardWidth',
    'cardHeight',
    'cardRadius',
    'cardOpacity',
    'cardBlur',
    'cardTint',
    'cardBorderOpacity',
  ],
  mainVideo: [
    'videoPadding',
    'videoWidthRatio',
    'videoRadius',
    'videoFit',
    'videoFrameMode',
    'videoZoom',
    'videoOffsetX',
    'videoOffsetY',
    'faceHeadroomBias',
    'autoFaceScaleMatch',
    'faceScaleMode',
    'faceTargetHeightRatio',
    'faceMinZoom',
    'faceMaxZoom',
    'faceScaleSensitivity',
    'faceTransitionMode',
    'showFaceGuide',
  ],
  playerUi: [
    'showPlayerControls',
    'deviceLabel',
    'showAirplayIcon',
    'showProgressBar',
    'showTransportButtons',
    'showVolumeSlider',
    'volumeLevel',
    'controlColor',
    'controlOpacity',
  ],
  handle: [
    'showHandle',
    'handleText',
    'handleY',
    'handleSize',
    'handleSpacing',
    'handleColor',
    'handleOpacity',
    'handleFont',
  ],
  background: [
    'bgMode',
    'motionBgStyle',
    'motionBgBaseColor',
    'motionBgAccentColor',
    'motionBgSpeed',
    'motionBgIntensity',
    'motionBgAudioReactive',
    'bgDim',
    'bgBlur',
    'bgFit',
  ],
  audio: [
    'bgMusicVolume',
    'mainAudioVolume',
    'bgMusicFadeInSec',
    'bgMusicFadeOutSec',
    'bgMusicLoop',
  ],
  eqPlacement: ['showEqualizer', 'eqXOffset', 'eqY', 'eqScale', 'showSubtitleGuide'],
};

export function createBaseTemplateForStyle(
  styleId: string,
  width = DEFAULT_SHORTS_TEMPLATE.width,
  height = DEFAULT_SHORTS_TEMPLATE.height,
): ShortsTemplateConfig {
  const base: ShortsTemplateConfig = { ...DEFAULT_SHORTS_TEMPLATE, videoStyleId: styleId };
  if (width !== base.width || height !== base.height) {
    return adaptTemplateForResolution(base, width, height);
  }
  return base;
}

export function cloneTemplateSnapshot(
  template: ShortsTemplateConfig,
  styleId?: string,
): ShortsTemplateConfig {
  return {
    ...template,
    ...(styleId ? { videoStyleId: styleId } : {}),
  };
}

export function loadStylePresetsFromStorage(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined' ? window.localStorage : null,
): StylePresetStore {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STYLE_PRESETS_STORAGE_KEY);
    if (!raw) return {};
    return normalizeStylePresetStore(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveStylePresetsToStorage(
  store: StylePresetStore,
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined' ? window.localStorage : null,
): void {
  if (!storage) return;
  try {
    storage.setItem(STYLE_PRESETS_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

function normalizeStylePresetStore(raw: unknown): StylePresetStore {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: StylePresetStore = {};
  for (const [styleId, bucket] of Object.entries(raw as Record<string, unknown>)) {
    if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) continue;
    const b = bucket as Record<string, unknown>;
    const defaultPreset =
      b.defaultPreset && typeof b.defaultPreset === 'object' && !Array.isArray(b.defaultPreset)
        ? { ...createBaseTemplateForStyle(styleId), ...(b.defaultPreset as Partial<ShortsTemplateConfig>), videoStyleId: styleId }
        : undefined;
    const customPresets: SavedStylePreset[] = Array.isArray(b.customPresets)
      ? b.customPresets
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
          .map((item, idx) => {
            const values =
              item.values && typeof item.values === 'object' && !Array.isArray(item.values)
                ? { ...createBaseTemplateForStyle(styleId), ...(item.values as Partial<ShortsTemplateConfig>), videoStyleId: styleId }
                : createBaseTemplateForStyle(styleId);
            const now = Date.now();
            return {
              id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `preset-${styleId}-${idx}-${now}`,
              name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : `Preset ${idx + 1}`,
              createdAt: typeof item.createdAt === 'number' ? item.createdAt : now,
              updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : now,
              values,
            };
          })
      : [];
    result[styleId] = { defaultPreset, customPresets };
  }
  return result;
}

export function getEffectiveDefaultForStyle(
  store: StylePresetStore,
  styleId: string,
  width = DEFAULT_SHORTS_TEMPLATE.width,
  height = DEFAULT_SHORTS_TEMPLATE.height,
): ShortsTemplateConfig {
  const customDefault = store[styleId]?.defaultPreset;
  if (customDefault) {
    return { ...createBaseTemplateForStyle(styleId, width, height), ...customDefault, videoStyleId: styleId };
  }
  return createBaseTemplateForStyle(styleId, width, height);
}

export function upsertDefaultPreset(
  store: StylePresetStore,
  styleId: string,
  values: ShortsTemplateConfig,
): StylePresetStore {
  const existing = store[styleId] ?? { customPresets: [] };
  return {
    ...store,
    [styleId]: {
      ...existing,
      defaultPreset: cloneTemplateSnapshot(values, styleId),
    },
  };
}

export function resetDefaultPreset(
  store: StylePresetStore,
  styleId: string,
): StylePresetStore {
  const existing = store[styleId];
  if (!existing) return store;
  return {
    ...store,
    [styleId]: {
      customPresets: existing.customPresets,
    },
  };
}

export function addCustomPreset(
  store: StylePresetStore,
  styleId: string,
  name: string,
  values: ShortsTemplateConfig,
  now = Date.now(),
): { store: StylePresetStore; preset: SavedStylePreset } {
  const trimmedName = name.trim() || `Preset ${(store[styleId]?.customPresets.length ?? 0) + 1}`;
  const preset: SavedStylePreset = {
    id: `preset_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: trimmedName,
    createdAt: now,
    updatedAt: now,
    values: cloneTemplateSnapshot(values, styleId),
  };
  const existing = store[styleId] ?? { customPresets: [] };
  return {
    preset,
    store: {
      ...store,
      [styleId]: {
        ...existing,
        customPresets: [...existing.customPresets, preset],
      },
    },
  };
}

export function updateCustomPreset(
  store: StylePresetStore,
  styleId: string,
  presetId: string,
  values: ShortsTemplateConfig,
  name?: string,
  now = Date.now(),
): StylePresetStore {
  const existing = store[styleId];
  if (!existing) return store;
  return {
    ...store,
    [styleId]: {
      ...existing,
      customPresets: existing.customPresets.map((p) =>
        p.id === presetId
          ? {
              ...p,
              name: name !== undefined && name.trim() ? name.trim() : p.name,
              updatedAt: now,
              values: cloneTemplateSnapshot(values, styleId),
            }
          : p,
      ),
    },
  };
}

export function deleteCustomPreset(
  store: StylePresetStore,
  styleId: string,
  presetId: string,
): StylePresetStore {
  const existing = store[styleId];
  if (!existing) return store;
  return {
    ...store,
    [styleId]: {
      ...existing,
      customPresets: existing.customPresets.filter((p) => p.id !== presetId),
    },
  };
}

export function buildSectionResetPatch(
  sectionId: SidebarSectionId,
  store: StylePresetStore,
  styleId: string,
  currentWidth: number,
  currentHeight: number,
): Partial<ShortsTemplateConfig> {
  const target = getEffectiveDefaultForStyle(store, styleId, currentWidth, currentHeight);
  const patch: Partial<ShortsTemplateConfig> = {};
  for (const key of SIDEBAR_SECTION_KEYS[sectionId]) {
    (patch as Record<string, unknown>)[key] = target[key];
  }
  return patch;
}

export function exportStylePresetsJson(store: StylePresetStore): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      styles: store,
    },
    null,
    2,
  );
}

export function importStylePresetsJson(
  rawJson: string,
  currentStore: StylePresetStore = {},
): StylePresetStore {
  const parsed = JSON.parse(rawJson) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Preset JSON must be an object.');
  }
  const obj = parsed as Record<string, unknown>;
  const source = obj.styles && typeof obj.styles === 'object' ? obj.styles : obj;
  const incoming = normalizeStylePresetStore(source);
  const merged: StylePresetStore = { ...currentStore };
  for (const [styleId, bucket] of Object.entries(incoming)) {
    const existing = merged[styleId] ?? { customPresets: [] };
    const existingIds = new Set(existing.customPresets.map((p) => p.id));
    const added = bucket.customPresets.filter((p) => !existingIds.has(p.id));
    merged[styleId] = {
      defaultPreset: bucket.defaultPreset ?? existing.defaultPreset,
      customPresets: [...existing.customPresets, ...added],
    };
  }
  return merged;
}
