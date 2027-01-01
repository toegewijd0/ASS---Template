import {
  AI_CARD_KINDS,
  AI_CARD_LAYERS,
  AI_CARD_MOODS,
  AI_CARD_ROLES,
  EDL_ZOOM_SPEEDS,
  type AiCardKind,
  type AiCardLayer,
  type AiCardMood,
  type AiCardRole,
  type AiCatalogCard,
  type DirectorEdlPlan,
  type EdlAudioChange,
  type EdlCutSegment,
  type EdlModuleLayer,
  type EdlThemeScene,
  type EdlTransitionCue,
  type EdlZoomKeyframe,
  type EdlZoomSpeed,
} from '../types/aiCatalog.ts';

function isEnumValue<T extends readonly string[]>(arr: T, value: unknown): value is T[number] {
  return typeof value === 'string' && arr.includes(value);
}

function cleanStringArray(value: unknown, maxItems = 16): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const s = String(item ?? '').trim();
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function normalizeIdSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

export function validateAiCard(
  raw: unknown,
): { ok: true; card: AiCatalogCard } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['Card must be a JSON object ({ ... }).'] };
  }
  const obj = raw as Record<string, unknown>;

  const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
  if (!rawId) errors.push('Missing required string field "id".');
  else if (!/^[a-zA-Z0-9._-]+$/.test(rawId)) {
    errors.push(`"id" ("${rawId}") must contain only letters, numbers, ".", "_", or "-".`);
  }

  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) errors.push('Missing required string field "name".');

  if (!isEnumValue(AI_CARD_KINDS, obj.kind)) {
    errors.push(`Invalid "kind" (${JSON.stringify(obj.kind)}). Allowed: ${AI_CARD_KINDS.join(', ')}.`);
  }

  const moodRaw = Array.isArray(obj.mood) ? obj.mood : typeof obj.mood === 'string' ? [obj.mood] : [];
  const mood: AiCardMood[] = [];
  if (moodRaw.length === 0) {
    errors.push(`Missing required array field "mood". Allowed: ${AI_CARD_MOODS.join(', ')}.`);
  } else {
    for (const m of moodRaw) {
      if (isEnumValue(AI_CARD_MOODS, m)) {
        if (!mood.includes(m)) mood.push(m);
      } else {
        errors.push(`Invalid mood "${String(m)}". Allowed: ${AI_CARD_MOODS.join(', ')}.`);
      }
    }
  }

  const energyNum = Number(obj.energy);
  if (!Number.isInteger(energyNum) || energyNum < 1 || energyNum > 5) {
    errors.push('Field "energy" must be an integer from 1 to 5.');
  }

  const roleRaw = Array.isArray(obj.role) ? obj.role : typeof obj.role === 'string' ? [obj.role] : [];
  const role: AiCardRole[] = [];
  if (roleRaw.length === 0) {
    errors.push(`Missing required array field "role". Allowed: ${AI_CARD_ROLES.join(', ')}.`);
  } else {
    for (const r of roleRaw) {
      if (isEnumValue(AI_CARD_ROLES, r)) {
        if (!role.includes(r)) role.push(r);
      } else {
        errors.push(`Invalid role "${String(r)}". Allowed: ${AI_CARD_ROLES.join(', ')}.`);
      }
    }
  }

  if (!isEnumValue(AI_CARD_LAYERS, obj.layer)) {
    errors.push(`Invalid "layer" (${JSON.stringify(obj.layer)}). Allowed: ${AI_CARD_LAYERS.join(', ')}.`);
  }

  const when = typeof obj.when === 'string' ? obj.when.trim() : '';
  if (!when) errors.push('Missing required short rule field "when" (max ~18 words).');
  else if (when.length > 180) errors.push('"when" is too long (max 180 chars to save AI quota).');

  const avoid = typeof obj.avoid === 'string' ? obj.avoid.trim().slice(0, 140) : undefined;
  const tag = typeof obj.tag === 'string' && obj.tag.trim() ? obj.tag.trim() : undefined;

  let durSec: number | undefined;
  if (obj.dur_sec !== undefined && obj.dur_sec !== null && obj.dur_sec !== '') {
    const d = Number(obj.dur_sec);
    if (!Number.isFinite(d) || d < 0 || d > 600) {
      errors.push('"dur_sec" must be a number between 0 and 600.');
    } else {
      durSec = Number(d.toFixed(2));
    }
  }

  let pacing: AiCatalogCard['pacing'];
  if (obj.pacing && typeof obj.pacing === 'object' && !Array.isArray(obj.pacing)) {
    const p = obj.pacing as Record<string, unknown>;
    pacing = {};
    if (Array.isArray(p.cut_every_sec) && p.cut_every_sec.length === 2) {
      const a = Number(p.cut_every_sec[0]);
      const b = Number(p.cut_every_sec[1]);
      if (Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b >= a) {
        pacing.cut_every_sec = [Number(a.toFixed(1)), Number(b.toFixed(1))];
      } else {
        errors.push('"pacing.cut_every_sec" must be [minSec, maxSec] with minSec <= maxSec.');
      }
    }
    if (p.max_transitions_per_min !== undefined) {
      const n = Number(p.max_transitions_per_min);
      if (Number.isFinite(n) && n >= 0 && n <= 60) pacing.max_transitions_per_min = n;
      else errors.push('"pacing.max_transitions_per_min" must be 0–60.');
    }
    if (p.min_transition_gap_sec !== undefined) {
      const n = Number(p.min_transition_gap_sec);
      if (Number.isFinite(n) && n >= 0 && n <= 120) pacing.min_transition_gap_sec = n;
      else errors.push('"pacing.min_transition_gap_sec" must be 0–120.');
    }
    if (Array.isArray(p.zoom_on)) {
      pacing.zoom_on = cleanStringArray(p.zoom_on, 8);
    }
  }

  let musicMeta: AiCatalogCard['music_meta'];
  if (obj.music_meta && typeof obj.music_meta === 'object' && !Array.isArray(obj.music_meta)) {
    const mm = obj.music_meta as Record<string, unknown>;
    musicMeta = {};
    if (typeof mm.title === 'string' && mm.title.trim()) musicMeta.title = mm.title.trim().slice(0, 80);
    if (typeof mm.album === 'string' && mm.album.trim()) musicMeta.album = mm.album.trim().slice(0, 80);
    if (typeof mm.genre === 'string' && mm.genre.trim()) musicMeta.genre = mm.genre.trim().slice(0, 60);
    if (typeof mm.instrumental === 'boolean') musicMeta.instrumental = mm.instrumental;
    if (mm.bpm !== undefined && Number.isFinite(Number(mm.bpm))) musicMeta.bpm = Number(mm.bpm);
    if (typeof mm.stereo === 'string' && mm.stereo.trim()) musicMeta.stereo = mm.stereo.trim().slice(0, 32);
    if (typeof mm.dynamics === 'string' && mm.dynamics.trim()) musicMeta.dynamics = mm.dynamics.trim().slice(0, 32);
    if (typeof mm.voice_clearance_hz === 'string' && mm.voice_clearance_hz.trim()) {
      musicMeta.voice_clearance_hz = mm.voice_clearance_hz.trim().slice(0, 32);
    }
    if (Array.isArray(mm.energy_bands_hz)) musicMeta.energy_bands_hz = cleanStringArray(mm.energy_bands_hz, 6);
    if (Array.isArray(mm.exclusions)) musicMeta.exclusions = cleanStringArray(mm.exclusions, 10);
    if (typeof mm.sections === 'string' && mm.sections.trim()) musicMeta.sections = mm.sections.trim().slice(0, 420);
  }

  if (errors.length > 0) return { ok: false, errors };

  const card: AiCatalogCard = {
    id: rawId,
    name: name.slice(0, 80),
    kind: obj.kind as AiCardKind,
    ...(tag ? { tag } : {}),
    mood,
    energy: energyNum as 1 | 2 | 3 | 4 | 5,
    role,
    layer: obj.layer as AiCardLayer,
    ...(durSec !== undefined ? { dur_sec: durSec } : {}),
    when,
    ...(avoid ? { avoid } : {}),
    ...(Array.isArray(obj.pairs_with) ? { pairs_with: cleanStringArray(obj.pairs_with, 12) } : {}),
    ...(Array.isArray(obj.conflicts_with) ? { conflicts_with: cleanStringArray(obj.conflicts_with, 12) } : {}),
    ...(typeof obj.parent_theme === 'string' && obj.parent_theme.trim()
      ? { parent_theme: obj.parent_theme.trim() }
      : {}),
    ...(Array.isArray(obj.local_media) ? { local_media: cleanStringArray(obj.local_media, 8) } : {}),
    ...(Array.isArray(obj.drive_ids) ? { drive_ids: cleanStringArray(obj.drive_ids, 8) } : {}),
    ...(pacing && Object.keys(pacing).length > 0 ? { pacing } : {}),
    ...(musicMeta && Object.keys(musicMeta).length > 0 ? { music_meta: musicMeta } : {}),
  };

  return { ok: true, card };
}

export function validateAiCardsBatch(rawTextOrValue: unknown): {
  ok: boolean;
  cards: AiCatalogCard[];
  errors: string[];
} {
  let parsed: unknown = rawTextOrValue;
  if (typeof rawTextOrValue === 'string') {
    const cleaned = rawTextOrValue.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    if (!cleaned) return { ok: false, cards: [], errors: ['Paste a JSON AI Card object or array first.'] };
    try {
      parsed = JSON.parse(cleaned);
    } catch (err) {
      return {
        ok: false,
        cards: [],
        errors: [`Invalid JSON: ${err instanceof Error ? err.message : 'Check quotes and commas.'}`],
      };
    }
  }

  let items: unknown[];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { cards?: unknown[] }).cards)) {
    items = (parsed as { cards: unknown[] }).cards;
  } else {
    items = [parsed];
  }

  const cards: AiCatalogCard[] = [];
  const errors: string[] = [];
  items.forEach((item, idx) => {
    const res = validateAiCard(item);
    if (res.ok) cards.push(res.card);
    else errors.push(...res.errors.map((e) => `Card #${idx + 1}: ${e}`));
  });

  return { ok: errors.length === 0 && cards.length > 0, cards, errors };
}

/**
 * Compiles compact catalog lines (~25-40 tokens per card) so Step 1 can inspect the entire
 * asset library with minimal quota usage.
 */
export function compileCompactCatalogPrompt(
  cards: AiCatalogCard[],
  opts?: { kinds?: AiCardKind[]; includeAvoid?: boolean; includeRelations?: boolean },
): string {
  const kindFilter = opts?.kinds ? new Set(opts.kinds) : null;
  const filtered = kindFilter ? cards.filter((c) => kindFilter.has(c.kind)) : cards;
  const lines = filtered.map((c) => {
    const bits = [
      c.id,
      c.kind,
      c.tag ? c.tag : '-',
      `e${c.energy}`,
      c.mood.join('/'),
      c.role.join('/'),
      c.dur_sec ? `${c.dur_sec}s` : '-',
      c.when,
    ];
    if (opts?.includeAvoid !== false && c.avoid) bits.push(`avoid:${c.avoid}`);
    if (opts?.includeRelations !== false) {
      if (c.pairs_with?.length) bits.push(`pairs:${c.pairs_with.join(',')}`);
      if (c.conflicts_with?.length) bits.push(`conflicts:${c.conflicts_with.join(',')}`);
    }
    if (c.pacing) {
      const pBits: string[] = [];
      if (c.pacing.cut_every_sec) pBits.push(`cut=${c.pacing.cut_every_sec[0]}-${c.pacing.cut_every_sec[1]}s`);
      if (c.pacing.max_transitions_per_min !== undefined) pBits.push(`maxTr=${c.pacing.max_transitions_per_min}/m`);
      if (c.pacing.min_transition_gap_sec !== undefined) pBits.push(`minGap=${c.pacing.min_transition_gap_sec}s`);
      if (pBits.length) bits.push(`pacing:${pBits.join(',')}`);
    }
    if (c.music_meta) {
      const mBits: string[] = [];
      if (c.music_meta.bpm) mBits.push(`bpm=${c.music_meta.bpm}`);
      if (c.music_meta.voice_clearance_hz) mBits.push(`voiceClear=${c.music_meta.voice_clearance_hz}`);
      if (c.music_meta.sections) mBits.push(`sections=${c.music_meta.sections}`);
      if (mBits.length) bits.push(`music:${mBits.join(';')}`);
    }
    return bits.join('|');
  });
  return `id|kind|tag|energy|mood|role|dur|when\n${lines.join('\n')}`;
}

export function estimateTokens(text: string): number {
  return Math.max(0, Math.ceil(text.length / 4));
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeTag(raw: string): string {
  const s = raw.trim().replace(/^#+/, '').replace(/\s+/g, '');
  return s ? `#${s}` : '#Bokeh';
}

export function validateAndNormalizeEdl(
  rawTextOrObj: unknown,
  ctx: {
    durationSec: number;
    mode: 'text' | 'vision';
    catalogCards: AiCatalogCard[];
    fallbackThemeId?: string;
    fallbackGenre?: string;
  },
): DirectorEdlPlan {
  const durationSec = Math.max(1, Number(ctx.durationSec) || 10);
  let parsed: Record<string, unknown> = {};
  if (typeof rawTextOrObj === 'string') {
    const cleaned = rawTextOrObj.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try {
      const val = JSON.parse(cleaned);
      if (val && typeof val === 'object' && !Array.isArray(val)) parsed = val as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  } else if (rawTextOrObj && typeof rawTextOrObj === 'object' && !Array.isArray(rawTextOrObj)) {
    parsed = rawTextOrObj as Record<string, unknown>;
  }

  const cardById = new Map<string, AiCatalogCard>();
  const cardByTag = new Map<string, AiCatalogCard>();
  const themeCards = ctx.catalogCards.filter((c) => c.kind === 'theme');
  for (const c of ctx.catalogCards) {
    cardById.set(c.id, c);
    if (c.tag) cardByTag.set(c.tag.toLowerCase(), c);
  }

  const warnings: string[] = [];
  const defaultThemeId =
    (ctx.fallbackThemeId && cardById.has(ctx.fallbackThemeId) ? ctx.fallbackThemeId : themeCards[0]?.id) ||
    'music_player_eq_card';

  const reqPrimaryTheme = String(parsed.primary_theme_id || parsed.primaryThemeId || defaultThemeId).trim();
  const primaryThemeId = cardById.has(reqPrimaryTheme) ? reqPrimaryTheme : defaultThemeId;
  if (reqPrimaryTheme !== primaryThemeId && reqPrimaryTheme) {
    warnings.push(`Unknown primary theme "${reqPrimaryTheme}" mapped to "${primaryThemeId}".`);
  }

  const stamp = Date.now().toString(36);

  // Scene-level theme switches: intentionally ALLOWED so Gemini decides whether/when to switch themes
  const rawScenes = Array.isArray(parsed.theme_scenes || parsed.themeScenes)
    ? ((parsed.theme_scenes || parsed.themeScenes) as Array<Record<string, unknown>>)
    : [];
  const themeScenes: EdlThemeScene[] = [];
  rawScenes.slice(0, 12).forEach((s, i) => {
    const startSec = Number(clampNum(s.start_sec ?? s.startSec, 0, Math.max(0, durationSec - 0.5), 0).toFixed(2));
    const endSec = Number(clampNum(s.end_sec ?? s.endSec, startSec + 0.5, durationSec, durationSec).toFixed(2));
    const rawTid = String(s.theme_id ?? s.themeId ?? primaryThemeId).trim();
    if (!cardById.has(rawTid) && themeCards.length > 0) {
      warnings.push(`Skipped unknown scene theme "${rawTid}" at ${startSec.toFixed(1)}s.`);
      return;
    }
    const sceneGenre = typeof s.genre === 'string' && s.genre.trim() ? s.genre.trim().slice(0, 48) : undefined;
    themeScenes.push({
      id: `edl_sc_${stamp}_${i}`,
      startSec,
      endSec,
      themeId: rawTid,
      ...(sceneGenre ? { genre: sceneGenre } : {}),
      reason: String(s.reason || 'Director theme choice').slice(0, 180),
    });
  });
  themeScenes.sort((a, b) => a.startSec - b.startSec);

  const rawModules = Array.isArray(parsed.module_layers || parsed.moduleLayers)
    ? ((parsed.module_layers || parsed.moduleLayers) as Array<Record<string, unknown>>)
    : [];
  const moduleLayers: EdlModuleLayer[] = [];
  rawModules.slice(0, 16).forEach((m, i) => {
    const cardId = String(m.card_id ?? m.cardId ?? '').trim();
    if (!cardId || (ctx.catalogCards.length > 0 && !cardById.has(cardId))) {
      if (cardId) warnings.push(`Skipped unknown module "${cardId}".`);
      return;
    }
    const startSec = Number(clampNum(m.start_sec ?? m.startSec, 0, Math.max(0, durationSec - 0.2), 0).toFixed(2));
    const endSec = Number(clampNum(m.end_sec ?? m.endSec, startSec + 0.2, durationSec, durationSec).toFixed(2));
    moduleLayers.push({
      id: `edl_mod_${stamp}_${i}`,
      cardId,
      startSec,
      endSec,
      intensity: Number(clampNum(m.intensity, 0.1, 1.0, 0.75).toFixed(2)),
      reason: String(m.reason || '').slice(0, 160),
    });
  });
  moduleLayers.sort((a, b) => a.startSec - b.startSec);

  const rawZooms = Array.isArray(parsed.zooms) ? (parsed.zooms as Array<Record<string, unknown>>) : [];
  const zooms: EdlZoomKeyframe[] = [];
  rawZooms.slice(0, 20).forEach((z, i) => {
    const startSec = Number(clampNum(z.start_sec ?? z.startSec ?? z.time_sec, 0, Math.max(0, durationSec - 0.3), 0).toFixed(2));
    const endSec = Number(clampNum(z.end_sec ?? z.endSec, startSec + 0.4, durationSec, Math.min(durationSec, startSec + 2.5)).toFixed(2));
    const speedRaw = String(z.speed || z.zoom_speed || 'medium');
    const speed: EdlZoomSpeed = isEnumValue(EDL_ZOOM_SPEEDS, speedRaw) ? speedRaw : 'medium';
    zooms.push({
      id: `edl_zm_${stamp}_${i}`,
      startSec,
      endSec,
      targetZoom: Number(clampNum(z.target_zoom ?? z.targetZoom ?? z.zoom, 1.02, 1.85, 1.15).toFixed(2)),
      speed,
      reason: String(z.reason || '').slice(0, 160),
    });
  });
  zooms.sort((a, b) => a.startSec - b.startSec);

  const rawTransitions = Array.isArray(parsed.transitions)
    ? (parsed.transitions as Array<Record<string, unknown>>)
    : [];
  const transitions: EdlTransitionCue[] = [];
  rawTransitions.slice(0, 18).forEach((t, i) => {
    const timeSec = Number(clampNum(t.time_sec ?? t.timeSec, 0.05, Math.max(0.1, durationSec - 0.05), 0.5).toFixed(2));
    const cid = String(t.card_id ?? t.cardId ?? '').trim();
    const matchedCard = cid ? cardById.get(cid) : undefined;
    const rawTag = String(t.tag ?? matchedCard?.tag ?? '').trim();
    const tag = rawTag ? normalizeTag(rawTag) : matchedCard?.tag || '#Bokeh';
    const byTag = matchedCard ?? cardByTag.get(tag.toLowerCase());
    const duration = Number(clampNum(t.duration_sec ?? t.durationSec ?? byTag?.dur_sec, 0.2, 4.5, 0.7).toFixed(2));
    const sfxCardId = String(t.sfx_card_id ?? t.sfxCardId ?? '').trim() || undefined;
    transitions.push({
      id: `edl_tr_${stamp}_${i}`,
      timeSec,
      ...(byTag ? { cardId: byTag.id } : {}),
      tag,
      durationSec: duration,
      ...(sfxCardId && cardById.has(sfxCardId) ? { sfxCardId } : {}),
      reason: String(t.reason || '').slice(0, 160),
    });
  });
  transitions.sort((a, b) => a.timeSec - b.timeSec);

  const rawCuts = Array.isArray(parsed.cuts) ? (parsed.cuts as Array<Record<string, unknown>>) : [];
  const cuts: EdlCutSegment[] = [];
  rawCuts.slice(0, 24).forEach((c, i) => {
    const startSec = Number(clampNum(c.start_sec ?? c.startSec, 0, Math.max(0, durationSec - 0.1), 0).toFixed(2));
    const endSec = Number(clampNum(c.end_sec ?? c.endSec, startSec + 0.1, durationSec, Math.min(durationSec, startSec + 1)).toFixed(2));
    const actionRaw = String(c.action || 'trim');
    const action: EdlCutSegment['action'] =
      actionRaw === 'keep' || actionRaw === 'speed' ? actionRaw : 'trim';
    cuts.push({
      id: `edl_cut_${stamp}_${i}`,
      startSec,
      endSec,
      action,
      ...(action === 'speed' ? { speedFactor: Number(clampNum(c.speed_factor ?? c.speedFactor, 0.5, 2.0, 1.25).toFixed(2)) } : {}),
      reason: String(c.reason || '').slice(0, 160),
    });
  });
  cuts.sort((a, b) => a.startSec - b.startSec);

  const rawAudio = Array.isArray(parsed.audio_changes || parsed.audioChanges)
    ? ((parsed.audio_changes || parsed.audioChanges) as Array<Record<string, unknown>>)
    : [];
  const audioChanges: EdlAudioChange[] = [];
  rawAudio.slice(0, 12).forEach((a, i) => {
    const timeSec = Number(clampNum(a.time_sec ?? a.timeSec, 0, durationSec, 0).toFixed(2));
    const endRaw = a.end_sec ?? a.endSec;
    const endSec = endRaw !== undefined && endRaw !== null
      ? Number(clampNum(endRaw, timeSec, durationSec, durationSec).toFixed(2))
      : undefined;
    const actionRaw = String(a.action || 'set_preset');
    const action: EdlAudioChange['action'] =
      actionRaw === 'duck_deep' || actionRaw === 'swell' || actionRaw === 'sfx_hit'
        ? actionRaw
        : 'set_preset';
    audioChanges.push({
      id: `edl_aud_${stamp}_${i}`,
      timeSec,
      ...(endSec !== undefined ? { endSec } : {}),
      presetOrCardId: String(a.preset_or_card_id ?? a.presetOrCardId ?? 'warm_mix').trim() || 'warm_mix',
      action,
      ...(a.level !== undefined ? { level: Number(clampNum(a.level, 0, 1.5, 0.3).toFixed(2)) } : {}),
      reason: String(a.reason || '').slice(0, 160),
    });
  });
  audioChanges.sort((a, b) => a.timeSec - b.timeSec);

  // Soft advisory warnings only — never silently delete intentional AI theme decisions
  for (let i = 1; i < transitions.length; i++) {
    const gap = transitions[i].timeSec - transitions[i - 1].timeSec;
    if (gap < 1.8) {
      warnings.push(`Tight transition gap (${gap.toFixed(1)}s) between ${transitions[i - 1].tag} and ${transitions[i].tag}.`);
    }
  }
  const uniqueSceneThemes = new Set(themeScenes.map((s) => s.themeId));
  if (uniqueSceneThemes.size > 1) {
    warnings.push(`Director chose ${uniqueSceneThemes.size} themes across scenes (${Array.from(uniqueSceneThemes).join(', ')}).`);
  }

  const dominantGenre =
    String(parsed.dominant_genre || parsed.dominantGenre || ctx.fallbackGenre || '').trim().slice(0, 48) || undefined;

  return {
    version: '1.0',
    createdAt: new Date().toISOString(),
    mode: ctx.mode,
    primaryThemeId,
    ...(dominantGenre ? { dominantGenre } : {}),
    directorNotes: String(parsed.director_notes || parsed.directorNotes || '').slice(0, 600),
    selectedPaletteIds: cleanStringArray(parsed.selected_palette_ids || parsed.selectedPaletteIds, 24),
    themeScenes,
    moduleLayers,
    zooms,
    transitions,
    cuts,
    audioChanges,
    preflight: {
      primaryThemeId,
      themeScenes: themeScenes.length,
      moduleLayers: moduleLayers.length,
      zooms: zooms.length,
      transitions: transitions.length,
      cuts: cuts.length,
      audioChanges: audioChanges.length,
      warnings,
    },
  };
}

/**
 * Evaluates active dynamic zoom scale at a given playback timestamp (shared between
 * UI canvas preview and unit tests so preview matches FFmpeg zoom curves!).
 */
export function evaluateEdlZoomAtTime(zooms: EdlZoomKeyframe[], tSec: number, baseZoom = 1): number {
  let factor = 1;
  for (const z of zooms) {
    if (tSec < z.startSec || tSec > z.endSec) continue;
    const rampSec =
      z.speed === 'instant' ? 0.01 : z.speed === 'snappy' ? 0.14 : z.speed === 'medium' ? 0.4 : 0.9;
    const dur = Math.max(0.05, z.endSec - z.startSec);
    const r = Math.min(rampSec, dur * 0.4);
    const inT = Math.min(1, Math.max(0, (tSec - z.startSec) / r));
    const outT = Math.min(1, Math.max(0, (z.endSec - tSec) / r));
    const env = Math.min(inT, outT);
    const eased = env * env * (3 - 2 * env); // smoothstep
    const zVal = 1 + (Math.max(1, z.targetZoom) - 1) * eased;
    if (zVal > factor) factor = zVal;
  }
  return Number((Math.max(1, baseZoom) * factor).toFixed(4));
}

export function getActiveEdlThemeAtTime(
  plan: DirectorEdlPlan | null | undefined,
  tSec: number,
): string | null {
  if (!plan) return null;
  for (const s of plan.themeScenes) {
    if (tSec >= s.startSec && tSec <= s.endSec) return s.themeId;
  }
  return plan.primaryThemeId || null;
}
