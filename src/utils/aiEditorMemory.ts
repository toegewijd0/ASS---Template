import type {
  AiEditorCategory,
  AiEditorFeedbackEntry,
  AiEditorMemoryStore,
  AiEditorSuggestion,
} from '../types/transitions';
import { normalizeTransitionTag } from './transitionsBank';

export const MAX_MEMORY_ENTRIES = 200;

export const DEFAULT_AI_EDITOR_MEMORY: AiEditorMemoryStore = {
  entries: [],
  updatedAt: '2026-12-28T00:00:00.000Z',
};

const VALID_CATEGORIES = new Set<AiEditorCategory>([
  'transition',
  'zoom',
  'pacing',
  'audio',
  'framing',
  'subtitle',
]);

const VALID_PRIORITIES = new Set<'high' | 'medium' | 'low'>([
  'high',
  'medium',
  'low',
]);

const VALID_ZOOM_SPEEDS = new Set<'slow' | 'medium' | 'snappy' | 'instant'>([
  'slow',
  'medium',
  'snappy',
  'instant',
]);

export function sanitizeMemoryStore(raw: unknown): AiEditorMemoryStore {
  if (!raw || typeof raw !== 'object') {
    return { entries: [], updatedAt: new Date().toISOString() };
  }
  const obj = raw as Partial<AiEditorMemoryStore>;
  const rawEntries = Array.isArray(obj.entries) ? obj.entries : [];
  const entries: AiEditorFeedbackEntry[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Partial<AiEditorFeedbackEntry>;
    if (!e.id || !e.suggestion || (e.rating !== 'good' && e.rating !== 'bad')) continue;
    entries.push({
      id: String(e.id),
      createdAt: String(e.createdAt || new Date().toISOString()),
      suggestion: e.suggestion,
      rating: e.rating,
      note: e.note ? String(e.note).trim() : undefined,
      applied: Boolean(e.applied),
      projectContextSummary: e.projectContextSummary
        ? String(e.projectContextSummary).slice(0, 200)
        : undefined,
    });
  }
  return {
    entries: entries.slice(0, MAX_MEMORY_ENTRIES),
    updatedAt: String(obj.updatedAt || new Date().toISOString()),
  };
}

export function addFeedbackEntry(
  store: AiEditorMemoryStore,
  input: {
    suggestion: AiEditorSuggestion;
    rating: 'good' | 'bad';
    note?: string;
    applied?: boolean;
    projectContextSummary?: string;
  },
): AiEditorMemoryStore {
  const existingIdx = store.entries.findIndex(
    (e) => e.suggestion.id === input.suggestion.id,
  );
  const entry: AiEditorFeedbackEntry = {
    id:
      existingIdx >= 0
        ? store.entries[existingIdx].id
        : `fb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    suggestion: input.suggestion,
    rating: input.rating,
    note: input.note?.trim() || undefined,
    applied: Boolean(
      input.applied ?? (existingIdx >= 0 ? store.entries[existingIdx].applied : false),
    ),
    projectContextSummary: input.projectContextSummary,
  };
  const next =
    existingIdx >= 0
      ? store.entries.map((e, i) => (i === existingIdx ? entry : e))
      : [entry, ...store.entries];
  return {
    entries: next.slice(0, MAX_MEMORY_ENTRIES),
    updatedAt: entry.createdAt,
  };
}

export function removeFeedbackEntry(
  store: AiEditorMemoryStore,
  entryId: string,
): AiEditorMemoryStore {
  return {
    entries: store.entries.filter((e) => e.id !== entryId),
    updatedAt: new Date().toISOString(),
  };
}

export interface MemoryCategoryStat {
  category: AiEditorCategory;
  good: number;
  bad: number;
  total: number;
  approvalRate: number;
}

export interface AiEditorMemorySummary {
  total: number;
  goodCount: number;
  badCount: number;
  appliedCount: number;
  approvalRate: number;
  categoryStats: MemoryCategoryStat[];
  preferredTags: string[];
  avoidedTags: string[];
  preferredZoomSpeeds: string[];
  learnedRules: string[];
}

export function computeMemorySummary(store: AiEditorMemoryStore): AiEditorMemorySummary {
  const entries = store.entries ?? [];
  let goodCount = 0;
  let badCount = 0;
  let appliedCount = 0;

  const catMap = new Map<AiEditorCategory, { good: number; bad: number }>();
  const tagMap = new Map<string, { good: number; bad: number }>();
  const speedMap = new Map<string, { good: number; bad: number }>();

  for (const e of entries) {
    if (e.rating === 'good') goodCount += 1;
    else badCount += 1;
    if (e.applied) appliedCount += 1;

    const c = catMap.get(e.suggestion.category) ?? { good: 0, bad: 0 };
    c[e.rating] += 1;
    catMap.set(e.suggestion.category, c);

    if (e.suggestion.transitionTag) {
      const t = normalizeTransitionTag(e.suggestion.transitionTag);
      if (t) {
        const ts = tagMap.get(t) ?? { good: 0, bad: 0 };
        ts[e.rating] += 1;
        tagMap.set(t, ts);
      }
    }
    if (e.suggestion.zoomSpeed) {
      const sp = speedMap.get(e.suggestion.zoomSpeed) ?? { good: 0, bad: 0 };
      sp[e.rating] += 1;
      speedMap.set(e.suggestion.zoomSpeed, sp);
    }
  }

  const categoryStats: MemoryCategoryStat[] = Array.from(catMap.entries())
    .map(([category, st]) => {
      const total = st.good + st.bad;
      return {
        category,
        good: st.good,
        bad: st.bad,
        total,
        approvalRate: total > 0 ? Math.round((st.good / total) * 100) : 0,
      };
    })
    .sort((a, b) => b.total - a.total);

  const preferredTags = Array.from(tagMap.entries())
    .filter(([, s]) => s.good > s.bad)
    .sort((a, b) => b[1].good - a[1].good)
    .map(([t]) => t);

  const avoidedTags = Array.from(tagMap.entries())
    .filter(([, s]) => s.bad > s.good)
    .sort((a, b) => b[1].bad - a[1].bad)
    .map(([t]) => t);

  const preferredZoomSpeeds = Array.from(speedMap.entries())
    .filter(([, s]) => s.good >= s.bad && s.good > 0)
    .sort((a, b) => b[1].good - a[1].good)
    .map(([sp]) => sp);

  const learnedRules: string[] = [];
  for (const st of categoryStats) {
    if (st.total >= 2 && st.approvalRate >= 70) {
      learnedRules.push(`Favor "${st.category}" edits (${st.approvalRate}% liked across ${st.total} ratings).`);
    } else if (st.total >= 2 && st.approvalRate <= 35) {
      learnedRules.push(`Use "${st.category}" edits sparingly (${st.approvalRate}% liked across ${st.total} ratings).`);
    }
  }
  if (preferredTags.length > 0) {
    learnedRules.push(`Preferred transitions: ${preferredTags.join(', ')}.`);
  }
  if (avoidedTags.length > 0) {
    learnedRules.push(`Avoid overusing transitions: ${avoidedTags.join(', ')}.`);
  }
  if (preferredZoomSpeeds.length > 0) {
    learnedRules.push(`Preferred zoom speed: ${preferredZoomSpeeds.join(', ')}.`);
  }

  const total = goodCount + badCount;
  return {
    total,
    goodCount,
    badCount,
    appliedCount,
    approvalRate: total > 0 ? Math.round((goodCount / total) * 100) : 0,
    categoryStats,
    preferredTags,
    avoidedTags,
    preferredZoomSpeeds,
    learnedRules,
  };
}

/**
 * Builds a concise learning-memory block injected into Gemini's Ai-Editor prompt
 * so future suggestions adapt to the user's Good/Bad feedback history.
 */
export function buildMemoryPromptContext(store: AiEditorMemoryStore): string {
  const summary = computeMemorySummary(store);
  if (summary.total === 0) {
    return 'No past feedback ratings recorded yet. Give balanced, high-craft professional editing suggestions.';
  }

  const lines: string[] = [
    `USER EDITING TASTE MEMORY (${summary.total} past ratings · ${summary.approvalRate}% approval · ${summary.appliedCount} applied):`,
  ];
  for (const rule of summary.learnedRules) {
    lines.push(`- ${rule}`);
  }

  const recentGood = store.entries
    .filter((e) => e.rating === 'good')
    .slice(0, 6)
    .map(
      (e) =>
        `  [GOOD] ${e.suggestion.category} @ ${e.suggestion.timeSec.toFixed(1)}s: ${e.suggestion.title}${e.suggestion.transitionTag ? ` (${e.suggestion.transitionTag})` : ''}${e.suggestion.zoomSpeed ? ` [speed:${e.suggestion.zoomSpeed}]` : ''}${e.note ? ` — user note: "${e.note}"` : ''}`,
    );

  const recentBad = store.entries
    .filter((e) => e.rating === 'bad')
    .slice(0, 6)
    .map(
      (e) =>
        `  [BAD] ${e.suggestion.category} @ ${e.suggestion.timeSec.toFixed(1)}s: ${e.suggestion.title}${e.suggestion.transitionTag ? ` (${e.suggestion.transitionTag})` : ''}${e.suggestion.zoomSpeed ? ` [speed:${e.suggestion.zoomSpeed}]` : ''}${e.note ? ` — user note: "${e.note}"` : ''}`,
    );

  if (recentGood.length > 0) {
    lines.push('Recent LIKED edits (repeat this taste):', ...recentGood);
  }
  if (recentBad.length > 0) {
    lines.push('Recent DISLIKED edits (avoid repeating):', ...recentBad);
  }
  return lines.join('\n');
}

export function normalizeAiEditorSuggestions(
  rawJsonText: string,
  availableTags: string[],
  maxDurationSec = 60,
): { editorSummary: string; suggestions: AiEditorSuggestion[] } {
  const cleaned = rawJsonText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    return { editorSummary: '', suggestions: [] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error('Gemini returned malformed JSON for Ai-Editor suggestions.');
  }

  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  const editorSummary = typeof obj.editor_summary === 'string' ? obj.editor_summary.trim() : '';
  const rawList = Array.isArray(obj.suggestions) ? obj.suggestions : [];
  const safeMax = Math.max(1, Number.isFinite(maxDurationSec) ? maxDurationSec : 60);
  const tagLookup = new Map(availableTags.map((t) => [normalizeTransitionTag(t).toLowerCase(), normalizeTransitionTag(t)]));

  const suggestions: AiEditorSuggestion[] = [];
  rawList.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const s = item as Record<string, unknown>;
    const rawCat = String(s.category || 'pacing').toLowerCase() as AiEditorCategory;
    const category: AiEditorCategory = VALID_CATEGORIES.has(rawCat) ? rawCat : 'pacing';
    const rawPrio = String(s.priority || 'medium').toLowerCase() as 'high' | 'medium' | 'low';
    const priority = VALID_PRIORITIES.has(rawPrio) ? rawPrio : 'medium';
    const timeSec = Math.max(0, Math.min(safeMax, Number(s.time_sec ?? 0) || 0));
    const endRaw = s.end_sec !== undefined ? Number(s.end_sec) : undefined;
    const endSec =
      endRaw !== undefined && Number.isFinite(endRaw) && endRaw > timeSec
        ? Math.min(safeMax, Number(endRaw.toFixed(2)))
        : undefined;
    const rawTag = typeof s.transition_tag === 'string' ? normalizeTransitionTag(s.transition_tag) : '';
    const transitionTag = rawTag ? (tagLookup.get(rawTag.toLowerCase()) ?? rawTag) : undefined;
    const zoomRaw = s.zoom_target !== undefined ? Number(s.zoom_target) : undefined;
    const zoomTarget =
      zoomRaw !== undefined && Number.isFinite(zoomRaw) && zoomRaw >= 1
        ? Number(Math.max(1, Math.min(5, zoomRaw)).toFixed(2))
        : undefined;
    const speedRaw = typeof s.zoom_speed === 'string' ? s.zoom_speed.toLowerCase() : '';
    const zoomSpeed = VALID_ZOOM_SPEEDS.has(speedRaw as 'slow' | 'medium' | 'snappy' | 'instant')
      ? (speedRaw as 'slow' | 'medium' | 'snappy' | 'instant')
      : undefined;

    const title = String(s.title || '').trim();
    const action = String(s.action || '').trim();
    const reason = String(s.reason || '').trim();
    if (!title || !action) return;

    suggestions.push({
      id: `aied_${Date.now().toString(36)}_${idx}`,
      timeSec: Number(timeSec.toFixed(2)),
      endSec,
      category,
      title,
      action,
      reason: reason || 'Improves viewer retention and visual polish.',
      priority,
      transitionTag,
      zoomTarget,
      zoomSpeed,
    });
  });

  suggestions.sort((a, b) => a.timeSec - b.timeSec);
  return { editorSummary, suggestions };
}
