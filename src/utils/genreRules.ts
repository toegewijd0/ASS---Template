import type {
  GenreFeedbackPatch,
  GenreRuleProfile,
  GenreRulesFile,
} from '../types/genreRules.ts';

function cleanList(value: unknown, maxItems = 20, maxLen = 180): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const s = String(item ?? '').trim().replace(/\s+/g, ' ').slice(0, maxLen);
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function normalizeGenreId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

export function validateGenreProfile(
  raw: unknown,
): { ok: true; profile: GenreRuleProfile } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['Genre profile must be a JSON object ({ ... }).'] };
  }
  const obj = raw as Record<string, unknown>;
  const id = normalizeGenreId(String(obj.id ?? ''));
  if (!id) errors.push('Missing required field "id".');

  const name = String(obj.name ?? '').trim().slice(0, 80);
  if (!name) errors.push('Missing required field "name".');

  const defaultFor = String(obj.default_for ?? '').trim().slice(0, 180);
  if (!defaultFor) errors.push('Missing required field "default_for".');

  const switchSignals = cleanList(obj.switch_signals, 12, 80);
  const musts = cleanList(obj.musts, 20, 200);
  const mustNots = cleanList(obj.must_nots, 20, 200);
  if (musts.length === 0 && mustNots.length === 0) {
    errors.push('Provide at least one rule in "musts" or "must_nots".');
  }

  let shotSec: [number, number] = [4, 10];
  let maxTrPerMin = 4;
  let pauseTrim: [number, number] | undefined;

  if (obj.pacing && typeof obj.pacing === 'object' && !Array.isArray(obj.pacing)) {
    const p = obj.pacing as Record<string, unknown>;
    if (Array.isArray(p.shot_sec) && p.shot_sec.length === 2) {
      const a = Number(p.shot_sec[0]);
      const b = Number(p.shot_sec[1]);
      if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b >= a && b <= 60) {
        shotSec = [Number(a.toFixed(1)), Number(b.toFixed(1))];
      } else {
        errors.push('"pacing.shot_sec" must be [minSec, maxSec] with 0 < min <= max <= 60.');
      }
    }
    if (p.max_transitions_per_min !== undefined) {
      const n = Number(p.max_transitions_per_min);
      if (Number.isFinite(n) && n >= 0 && n <= 30) {
        maxTrPerMin = Number(n.toFixed(1));
      } else {
        errors.push('"pacing.max_transitions_per_min" must be 0–30.');
      }
    }
    if (Array.isArray(p.pause_trim_sec) && p.pause_trim_sec.length === 2) {
      const trig = Number(p.pause_trim_sec[0]);
      const tgt = Number(p.pause_trim_sec[1]);
      if (Number.isFinite(trig) && Number.isFinite(tgt) && tgt >= 0 && trig >= tgt && trig <= 5) {
        pauseTrim = [Number(trig.toFixed(2)), Number(tgt.toFixed(2))];
      } else {
        errors.push('"pacing.pause_trim_sec" must be [triggerSec, targetSec] with 0 <= target <= trigger <= 5.');
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const preferredFx = cleanList(obj.preferred_fx, 12, 48);
  return {
    ok: true,
    profile: {
      id,
      name,
      default_for: defaultFor,
      switch_signals: switchSignals,
      pacing: {
        shot_sec: shotSec,
        max_transitions_per_min: maxTrPerMin,
        ...(pauseTrim ? { pause_trim_sec: pauseTrim } : {}),
      },
      musts,
      must_nots: mustNots,
      ...(preferredFx.length ? { preferred_fx: preferredFx } : {}),
      updated_at: typeof obj.updated_at === 'string' ? obj.updated_at : new Date().toISOString(),
    },
  };
}

export function sanitizeGenreRulesFile(raw: unknown): GenreRulesFile {
  const defaultPolicy =
    'Select one dominant_genre as the baseline tendency for the whole video, then dynamically borrow rules from any secondary genre ONLY for moments whose tone shifts (e.g., a joke inside a serious talk), returning cleanly to the dominant genre afterward.';
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      schema_version: '1.0',
      updated_at: new Date().toISOString(),
      switching_policy: defaultPolicy,
      genres: [],
    };
  }
  const obj = raw as Partial<GenreRulesFile>;
  const genres: GenreRuleProfile[] = [];
  if (Array.isArray(obj.genres)) {
    const seen = new Set<string>();
    for (const g of obj.genres) {
      const res = validateGenreProfile(g);
      if (res.ok && !seen.has(res.profile.id)) {
        seen.add(res.profile.id);
        genres.push(res.profile);
      }
    }
  }
  return {
    schema_version: '1.0',
    updated_at: typeof obj.updated_at === 'string' ? obj.updated_at : new Date().toISOString(),
    switching_policy:
      typeof obj.switching_policy === 'string' && obj.switching_policy.trim()
        ? obj.switching_policy.trim().slice(0, 600)
        : defaultPolicy,
    genres,
  };
}

/**
 * Merges an additive/subtractive feedback patch into an existing genre rules store
 * while deduplicating case-insensitively and keeping lists compact for AI quota efficiency.
 */
export function applyGenreFeedbackPatch(
  file: GenreRulesFile,
  patch: GenreFeedbackPatch,
): { ok: true; file: GenreRulesFile; updated: GenreRuleProfile } | { ok: false; error: string } {
  const targetId = normalizeGenreId(patch.genre_id || '');
  const idx = file.genres.findIndex((g) => g.id === targetId);
  if (idx < 0) {
    return { ok: false, error: `Unknown genre "${patch.genre_id}".` };
  }
  const current = file.genres[idx];
  const rmMusts = new Set((patch.remove_musts || []).map((s) => s.trim().toLowerCase()).filter(Boolean));
  const rmMustNots = new Set((patch.remove_must_nots || []).map((s) => s.trim().toLowerCase()).filter(Boolean));

  const nextMusts = cleanList(
    [
      ...current.musts.filter((m) => !rmMusts.has(m.trim().toLowerCase())),
      ...(patch.add_musts || []),
    ],
    20,
    200,
  );
  const nextMustNots = cleanList(
    [
      ...current.must_nots.filter((m) => !rmMustNots.has(m.trim().toLowerCase())),
      ...(patch.add_must_nots || []),
    ],
    20,
    200,
  );
  const nextSignals = cleanList(
    [...current.switch_signals, ...(patch.add_switch_signals || [])],
    12,
    80,
  );

  const now = new Date().toISOString();
  const updated: GenreRuleProfile = {
    ...current,
    switch_signals: nextSignals,
    musts: nextMusts,
    must_nots: nextMustNots,
    updated_at: now,
  };
  const genres = file.genres.map((g, i) => (i === idx ? updated : g));
  return {
    ok: true,
    updated,
    file: {
      ...file,
      updated_at: now,
      genres,
    },
  };
}

/**
 * Compiles compact token-efficient genre rules for Gemini prompts.
 * Pass primaryGenreId (optional) to keep full MUST/MUST_NOT detail for the dominant genre
 * plus switchable secondary genres so the AI can freely blend mid-video tone shifts.
 */
export function compileCompactGenreRulesPrompt(
  file: GenreRulesFile,
  opts?: { dominantGenreHint?: string; maxMustsPerSecondary?: number },
): string {
  if (!file.genres || file.genres.length === 0) return '';
  const hintNorm = normalizeGenreId(opts?.dominantGenreHint || '');
  const maxSec = opts?.maxMustsPerSecondary ?? 4;

  const lines: string[] = [
    `GENRE RULES & DYNAMIC SWITCHING POLICY:`,
    file.switching_policy,
  ];
  for (const g of file.genres) {
    const isHinted = hintNorm && (g.id === hintNorm || g.id.includes(hintNorm) || hintNorm.includes(g.id));
    const pauseTxt = g.pacing.pause_trim_sec
      ? `;trim=${g.pacing.pause_trim_sec[0]}s->${g.pacing.pause_trim_sec[1]}s`
      : '';
    const hdr = `[${g.id}] shot=${g.pacing.shot_sec[0]}-${g.pacing.shot_sec[1]}s;maxTr=${g.pacing.max_transitions_per_min}/m${pauseTxt} | for: ${g.default_for}`;
    const signals = g.switch_signals.length ? ` | switch_when: ${g.switch_signals.join(', ')}` : '';
    const musts = (isHinted || !hintNorm ? g.musts : g.musts.slice(0, maxSec)).join('; ');
    const mustNots = (isHinted || !hintNorm ? g.must_nots : g.must_nots.slice(0, maxSec)).join('; ');
    lines.push(`${hdr}${signals}`);
    if (musts) lines.push(`  MUST: ${musts}`);
    if (mustNots) lines.push(`  MUST_NOT: ${mustNots}`);
  }
  return lines.join('\n');
}
