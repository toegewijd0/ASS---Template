/**
 * Zero-dependency Aegisub Karaoke Templater engine for ASS EQ Studio.
 * Parses full `.ass` templates containing `code once`, `code line`, `code syl`,
 * `template line`, `template syl`, `template pre-line`, `repeat N`, `notext`, `noblank`,
 * and inline `!lua_expr!` blocks, evaluates them using a safe Lua-subset interpreter,
 * and rescales coordinates when merging into a target PlayRes (e.g. 720x1280 -> 1080x1920).
 */

export interface AssStyleDef {
  raw: string;
  name: string;
  fontname: string;
  fontsize: number;
  primaryColour: string;
  secondaryColour: string;
  outlineColour: string;
  backColour: string;
  bold: number;
  italic: number;
  underline: number;
  strikeOut: number;
  scaleX: number;
  scaleY: number;
  spacing: number;
  angle: number;
  borderStyle: number;
  outline: number;
  shadow: number;
  alignment: number;
  marginL: number;
  marginR: number;
  marginV: number;
  encoding: number;
}

export interface AssEventLine {
  kind: 'Dialogue' | 'Comment';
  layer: number;
  startSec: number;
  endSec: number;
  style: string;
  name: string;
  marginL: number;
  marginR: number;
  marginV: number;
  effect: string;
  text: string;
}

export interface ParsedAssDocument {
  title: string;
  playResX: number;
  playResY: number;
  wrapStyle: number;
  styles: AssStyleDef[];
  events: AssEventLine[];
  codeLines: AssEventLine[];
  templateLines: AssEventLine[];
  hasKaraokeTemplate: boolean;
  templateSummary: string;
  requiredFonts: string[];
}

export function fmtAssTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const totalCs = Math.round(safe * 100);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function parseAssTime(raw: string): number {
  const m = raw.trim().match(/^(\d+):(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/);
  if (!m) return 0;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const s = Number(m[3]);
  const fracStr = m[4] || '0';
  const frac = Number(`0.${fracStr}`);
  return h * 3600 + min * 60 + s + frac;
}

function splitAssCsv(str: string, maxParts: number): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < maxParts - 1; i++) {
    const idx = str.indexOf(',', start);
    if (idx === -1) break;
    parts.push(str.slice(start, idx));
    start = idx + 1;
  }
  parts.push(str.slice(start));
  return parts;
}

export function parseAssStyleLine(rawLine: string): AssStyleDef {
  const trimmed = rawLine.trim();
  const body = trimmed.replace(/^Style:\s*/i, '');
  const p = splitAssCsv(body, 23).map((x) => x.trim());
  return {
    raw: trimmed,
    name: p[0] || 'Default',
    fontname: p[1] || 'Arial',
    fontsize: Number(p[2]) || 48,
    primaryColour: p[3] || '&H00FFFFFF',
    secondaryColour: p[4] || '&H0000FFFF',
    outlineColour: p[5] || '&H00000000',
    backColour: p[6] || '&H00000000',
    bold: Number(p[7]) || 0,
    italic: Number(p[8]) || 0,
    underline: Number(p[9]) || 0,
    strikeOut: Number(p[10]) || 0,
    scaleX: Number(p[11]) || 100,
    scaleY: Number(p[12]) || 100,
    spacing: Number(p[13]) || 0,
    angle: Number(p[14]) || 0,
    borderStyle: Number(p[15]) || 1,
    outline: Number(p[16]) || 0,
    shadow: Number(p[17]) || 0,
    alignment: Number(p[18]) || 2,
    marginL: Number(p[19]) || 0,
    marginR: Number(p[20]) || 0,
    marginV: Number(p[21]) || 0,
    encoding: Number(p[22]) || 1,
  };
}

export function serializeAssStyleLine(s: AssStyleDef): string {
  return `Style: ${s.name},${s.fontname},${s.fontsize},${s.primaryColour},${s.secondaryColour},${s.outlineColour},${s.backColour},${s.bold},${s.italic},${s.underline},${s.strikeOut},${s.scaleX},${s.scaleY},${s.spacing},${s.angle},${s.borderStyle},${s.outline},${s.shadow},${s.alignment},${s.marginL},${s.marginR},${s.marginV},${s.encoding}`;
}

export function parseAssEventLine(rawLine: string): AssEventLine | null {
  const trimmed = rawLine.trim();
  const m = trimmed.match(/^(Dialogue|Comment):\s*(.*)$/i);
  if (!m) return null;
  const kind = m[1].toLowerCase() === 'comment' ? 'Comment' : 'Dialogue';
  const p = splitAssCsv(m[2], 10);
  if (p.length < 10) return null;
  return {
    kind,
    layer: Number(p[0].trim()) || 0,
    startSec: parseAssTime(p[1]),
    endSec: parseAssTime(p[2]),
    style: p[3].trim(),
    name: p[4].trim(),
    marginL: Number(p[5].trim()) || 0,
    marginR: Number(p[6].trim()) || 0,
    marginV: Number(p[7].trim()) || 0,
    effect: p[8].trim(),
    text: p[9],
  };
}

export function serializeAssEventLine(ev: AssEventLine): string {
  return `${ev.kind}: ${Math.round(ev.layer)},${fmtAssTime(ev.startSec)},${fmtAssTime(ev.endSec)},${ev.style},${ev.name},${Math.round(ev.marginL)},${Math.round(ev.marginR)},${Math.round(ev.marginV)},${ev.effect},${ev.text}`;
}

export function isKaraokeCodeEffect(effect: string): boolean {
  return /^code(?:\s|$)/i.test(effect.trim());
}

export function isKaraokeTemplateEffect(effect: string): boolean {
  return /^template(?:\s|$)/i.test(effect.trim());
}

export function extractRequiredFontsFromAss(assContent: string): string[] {
  const fonts = new Set<string>();
  const lines = assContent.replace(/^\uFEFF/, '').split(/\r?\n/);
  let inStyles = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^\[V4\+?\s*Styles\]$/i.test(line)) {
      inStyles = true;
      continue;
    }
    if (/^\[[^\]]+\]$/.test(line)) {
      inStyles = false;
      continue;
    }
    if (inStyles && /^Style:/i.test(line)) {
      const st = parseAssStyleLine(line);
      if (st.fontname.trim()) fonts.add(st.fontname.trim());
    }
    // Also detect inline {\fnFontName} override tags in Dialogue/Comment lines
    if (/^Dialogue:/i.test(line)) {
      const fnMatches = line.matchAll(/\\fn([^\\}]+)/g);
      for (const fm of fnMatches) {
        const fname = fm[1].trim();
        if (fname) fonts.add(fname);
      }
    }
  }
  return Array.from(fonts);
}

export function parseAssDocument(assContent: string): ParsedAssDocument {
  const lines = assContent.replace(/^\uFEFF/, '').split(/\r?\n/);
  let section = '';
  let title = '';
  let playResX = 0;
  let playResY = 0;
  let wrapStyle = 0;
  const styles: AssStyleDef[] = [];
  const events: AssEventLine[] = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith(';')) continue;
    if (/^\[Script Info\]$/i.test(line)) {
      section = 'info';
      continue;
    }
    if (/^\[V4\+?\s*Styles\]$/i.test(line)) {
      section = 'styles';
      continue;
    }
    if (/^\[Events\]$/i.test(line)) {
      section = 'events';
      continue;
    }
    if (/^\[[^\]]+\]$/.test(line)) {
      section = 'other';
      continue;
    }

    if (section === 'info') {
      const kv = line.match(/^([^:]+):\s*(.*)$/);
      if (!kv) continue;
      const key = kv[1].trim().toLowerCase();
      const val = kv[2].trim();
      if (key === 'title') title = val;
      else if (key === 'playresx') playResX = Number(val) || 0;
      else if (key === 'playresy') playResY = Number(val) || 0;
      else if (key === 'wrapstyle') wrapStyle = Number(val) || 0;
    } else if (section === 'styles' && /^Style:/i.test(line)) {
      styles.push(parseAssStyleLine(line));
    } else if (section === 'events' && /^(Dialogue|Comment):/i.test(line)) {
      const ev = parseAssEventLine(line);
      if (ev) events.push(ev);
    }
  }

  const codeLines = events.filter((e) => e.kind === 'Comment' && isKaraokeCodeEffect(e.effect));
  const templateLines = events.filter((e) => e.kind === 'Comment' && isKaraokeTemplateEffect(e.effect));
  const hasKaraokeTemplate = codeLines.length > 0 || templateLines.length > 0;

  let templateSummary = '';
  if (hasKaraokeTemplate) {
    const parts: string[] = [];
    if (codeLines.length > 0) parts.push(`${codeLines.length} code`);
    if (templateLines.length > 0) parts.push(`${templateLines.length} template`);
    templateSummary = `Karaoke FX (${parts.join(' + ')})`;
  }

  return {
    title,
    playResX: playResX || 1080,
    playResY: playResY || 1920,
    wrapStyle,
    styles,
    events,
    codeLines,
    templateLines,
    hasKaraokeTemplate,
    templateSummary,
    requiredFonts: extractRequiredFontsFromAss(assContent),
  };
}

// ── Minimal Safe Lua-Subset Interpreter (for Aegisub Karaoke Templater) ──────

interface LuaTable {
  [key: string]: LuaVal;
}
type LuaFn = (...args: LuaVal[]) => LuaVal;
type LuaVal = number | string | boolean | null | LuaTable | LuaFn;

class LuaReturnSignal {
  constructor(public value: LuaVal) {}
}

type TokKind = 'num' | 'str' | 'id' | 'kw' | 'op' | 'eof';
interface Tok {
  kind: TokKind;
  val: string;
}

const LUA_KEYWORDS = new Set([
  'and', 'or', 'not', 'true', 'false', 'nil',
  'local', 'function', 'end', 'if', 'then', 'elseif', 'else', 'return', 'do',
]);

function tokenizeLua(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    // Line comment --...
    if (ch === '-' && src[i + 1] === '-') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    // Strings "..." or '...'
    if (ch === '"' || ch === "'") {
      const q = ch;
      i++;
      let s = '';
      while (i < n && src[i] !== q) {
        if (src[i] === '\\' && i + 1 < n) {
          const esc = src[i + 1];
          if (esc === 'n') s += '\n';
          else if (esc === 't') s += '\t';
          else if (esc === 'r') s += '\r';
          else if (esc === '\\') s += '\\';
          else if (esc === '"') s += '"';
          else if (esc === "'") s += "'";
          else s += '\\' + esc; // Preserve ASS escapes like \an5 if ever inside Lua string
          i += 2;
        } else {
          s += src[i++];
        }
      }
      if (src[i] === q) i++;
      toks.push({ kind: 'str', val: s });
      continue;
    }
    // Numbers
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let num = '';
      while (i < n && /[0-9.]/.test(src[i])) num += src[i++];
      if (src[i] === 'e' || src[i] === 'E') {
        num += src[i++];
        if (src[i] === '+' || src[i] === '-') num += src[i++];
        while (i < n && /[0-9]/.test(src[i])) num += src[i++];
      }
      toks.push({ kind: 'num', val: num });
      continue;
    }
    // Identifiers / keywords
    if (/[a-zA-Z_]/.test(ch)) {
      let id = '';
      while (i < n && /[a-zA-Z0-9_]/.test(src[i])) id += src[i++];
      toks.push({ kind: LUA_KEYWORDS.has(id) ? 'kw' : 'id', val: id });
      continue;
    }
    // Multi-char operators
    const two = src.slice(i, i + 2);
    if (two === '==' || two === '~=' || two === '<=' || two === '>=' || two === '..') {
      toks.push({ kind: 'op', val: two });
      i += 2;
      continue;
    }
    toks.push({ kind: 'op', val: ch });
    i++;
  }
  toks.push({ kind: 'eof', val: '' });
  return toks;
}

class LuaEnv {
  vars = new Map<string, LuaVal>();
  constructor(public parent: LuaEnv | null = null) {}
  get(name: string): LuaVal {
    if (this.vars.has(name)) return this.vars.get(name)!;
    if (this.parent) return this.parent.get(name);
    return null;
  }
  setLocal(name: string, val: LuaVal) {
    this.vars.set(name, val);
  }
  set(name: string, val: LuaVal) {
    let cur: LuaEnv | null = this;
    let root: LuaEnv = this;
    while (cur) {
      if (cur.vars.has(name)) {
        cur.vars.set(name, val);
        return;
      }
      root = cur;
      cur = cur.parent;
    }
    root.vars.set(name, val);
  }
}

function luaTruthy(v: LuaVal): boolean {
  return v !== false && v !== null && v !== undefined;
}

function luaToNum(v: LuaVal): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function luaToStr(v: LuaVal): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return v;
  return '';
}

function luaStringFormat(fmt: string, args: LuaVal[]): string {
  let ai = 0;
  return fmt.replace(/%%|%([-+ #0]*)(\d*)(?:\.(\d+))?([diuxXfFgGsc])/g, (match, flags, width, prec, spec) => {
    if (match === '%%') return '%';
    const val = args[ai++];
    const zeroPad = flags.includes('0');
    const minW = width ? Number(width) : 0;
    let out = '';
    if (spec === 'd' || spec === 'i' || spec === 'u') {
      const n = Math.trunc(luaToNum(val));
      out = String(n);
      if (zeroPad && minW > out.length) out = out.padStart(minW, '0');
    } else if (spec === 'x' || spec === 'X') {
      const n = Math.trunc(luaToNum(val)) >>> 0;
      out = n.toString(16);
      if (spec === 'X') out = out.toUpperCase();
      if (zeroPad && minW > out.length) out = out.padStart(minW, '0');
    } else if (spec === 'f' || spec === 'F' || spec === 'g' || spec === 'G') {
      const p = prec !== undefined ? Number(prec) : 6;
      const n = luaToNum(val);
      out = spec === 'g' || spec === 'G' ? Number(n.toPrecision(p || 6)).toString() : n.toFixed(p);
    } else if (spec === 's') {
      out = luaToStr(val);
    } else if (spec === 'c') {
      out = String.fromCharCode(Math.trunc(luaToNum(val)));
    }
    if (minW > out.length) {
      out = flags.includes('-') ? out.padEnd(minW, ' ') : out.padStart(minW, ' ');
    }
    return out;
  });
}

function createLuaRootEnv(): LuaEnv {
  const env = new LuaEnv(null);
  env.setLocal('math', {
    floor: (x: LuaVal) => Math.floor(luaToNum(x)),
    ceil: (x: LuaVal) => Math.ceil(luaToNum(x)),
    abs: (x: LuaVal) => Math.abs(luaToNum(x)),
    min: (...xs: LuaVal[]) => Math.min(...xs.map(luaToNum)),
    max: (...xs: LuaVal[]) => Math.max(...xs.map(luaToNum)),
    sin: (x: LuaVal) => Math.sin(luaToNum(x)),
    cos: (x: LuaVal) => Math.cos(luaToNum(x)),
    tan: (x: LuaVal) => Math.tan(luaToNum(x)),
    sqrt: (x: LuaVal) => Math.sqrt(Math.max(0, luaToNum(x))),
    pow: (a: LuaVal, b: LuaVal) => Math.pow(luaToNum(a), luaToNum(b)),
    rad: (x: LuaVal) => (luaToNum(x) * Math.PI) / 180,
    deg: (x: LuaVal) => (luaToNum(x) * 180) / Math.PI,
    pi: Math.PI,
    huge: Infinity,
    random: (a?: LuaVal, b?: LuaVal) => {
      if (a === undefined) return Math.random();
      if (b === undefined) return Math.floor(Math.random() * luaToNum(a)) + 1;
      const lo = luaToNum(a);
      const hi = luaToNum(b);
      return Math.floor(Math.random() * (hi - lo + 1)) + lo;
    },
  });
  env.setLocal('string', {
    format: (fmt: LuaVal, ...args: LuaVal[]) => luaStringFormat(luaToStr(fmt), args),
    len: (s: LuaVal) => luaToStr(s).length,
    upper: (s: LuaVal) => luaToStr(s).toUpperCase(),
    lower: (s: LuaVal) => luaToStr(s).toLowerCase(),
    sub: (s: LuaVal, i: LuaVal, j?: LuaVal) => {
      const str = luaToStr(s);
      const len = str.length;
      let start = Math.trunc(luaToNum(i));
      if (start < 0) start = Math.max(1, len + start + 1);
      let end = j !== undefined ? Math.trunc(luaToNum(j)) : len;
      if (end < 0) end = len + end + 1;
      return str.slice(Math.max(0, start - 1), Math.max(0, end));
    },
    rep: (s: LuaVal, n: LuaVal) => luaToStr(s).repeat(Math.max(0, Math.trunc(luaToNum(n)))),
  });
  env.setLocal('tostring', (v: LuaVal) => luaToStr(v));
  env.setLocal('tonumber', (v: LuaVal) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  });
  env.setLocal('round', (v: LuaVal) => Math.floor(luaToNum(v) + 0.5));
  return env;
}

class LuaParser {
  pos = 0;
  constructor(private toks: Tok[]) {}

  peek(): Tok {
    return this.toks[this.pos] || { kind: 'eof', val: '' };
  }
  next(): Tok {
    return this.toks[this.pos++] || { kind: 'eof', val: '' };
  }
  match(kind: TokKind, val?: string): boolean {
    const t = this.peek();
    if (t.kind === kind && (val === undefined || t.val === val)) {
      this.pos++;
      return true;
    }
    return false;
  }
  expect(kind: TokKind, val?: string): Tok {
    const t = this.peek();
    if (t.kind !== kind || (val !== undefined && t.val !== val)) {
      throw new Error(`Lua syntax error near "${t.val || 'EOF'}" (expected ${val || kind})`);
    }
    return this.next();
  }

  evalBlock(env: LuaEnv, stopWords: Set<string>): LuaVal {
    let last: LuaVal = null;
    while (true) {
      while (this.match('op', ';')) {
        // skip empty semicolons
      }
      const t = this.peek();
      if (t.kind === 'eof' || (t.kind === 'kw' && stopWords.has(t.val))) break;
      last = this.evalStmt(env);
    }
    return last;
  }

  skipBlock(stopWords: Set<string>) {
    let depth = 0;
    while (this.peek().kind !== 'eof') {
      const t = this.peek();
      if (t.kind === 'kw') {
        if (depth === 0 && stopWords.has(t.val)) return;
        if (t.val === 'if' || t.val === 'function' || t.val === 'do') depth++;
        else if (t.val === 'end') {
          if (depth === 0) return;
          depth--;
        }
      }
      this.next();
    }
  }

  private captureFunction(defEnv: LuaEnv, params: string[]): LuaFn {
    const startPos = this.pos;
    this.skipBlock(new Set(['end']));
    const endPos = this.pos;
    this.expect('kw', 'end');
    const bodyToks = [...this.toks.slice(startPos, endPos), { kind: 'eof' as TokKind, val: '' }];
    return (...args: LuaVal[]): LuaVal => {
      const fnEnv = new LuaEnv(defEnv);
      params.forEach((p, idx) => fnEnv.setLocal(p, args[idx] ?? null));
      const p2 = new LuaParser(bodyToks);
      try {
        return p2.evalBlock(fnEnv, new Set());
      } catch (err) {
        if (err instanceof LuaReturnSignal) return err.value;
        throw err;
      }
    };
  }

  private evalStmt(env: LuaEnv): LuaVal {
    const t = this.peek();

    if (t.kind === 'kw' && t.val === 'return') {
      this.next();
      const nt = this.peek();
      if (nt.kind === 'eof' || nt.val === ';' || (nt.kind === 'kw' && (nt.val === 'end' || nt.val === 'else' || nt.val === 'elseif'))) {
        throw new LuaReturnSignal(null);
      }
      const val = this.evalExpr(env);
      // Skip extra comma-separated return values if any
      while (this.match('op', ',')) {
        this.evalExpr(env);
      }
      throw new LuaReturnSignal(val);
    }

    if (t.kind === 'kw' && t.val === 'local') {
      this.next();
      if (this.match('kw', 'function')) {
        const name = this.expect('id').val;
        this.expect('op', '(');
        const params: string[] = [];
        if (!this.match('op', ')')) {
          do {
            params.push(this.expect('id').val);
          } while (this.match('op', ','));
          this.expect('op', ')');
        }
        const fn = this.captureFunction(env, params);
        env.setLocal(name, fn);
        return fn;
      }
      const names: string[] = [this.expect('id').val];
      while (this.match('op', ',')) {
        names.push(this.expect('id').val);
      }
      const vals: LuaVal[] = [];
      if (this.match('op', '=')) {
        do {
          vals.push(this.evalExpr(env));
        } while (this.match('op', ','));
      }
      names.forEach((n, idx) => env.setLocal(n, vals[idx] ?? null));
      return vals[0] ?? null;
    }

    if (t.kind === 'kw' && t.val === 'function') {
      this.next();
      let name = this.expect('id').val;
      let targetObj: Record<string, LuaVal> | null = null;
      while (this.match('op', '.')) {
        const obj = targetObj ? targetObj[name] : env.get(name);
        if (obj && typeof obj === 'object') targetObj = obj as Record<string, LuaVal>;
        name = this.expect('id').val;
      }
      this.expect('op', '(');
      const params: string[] = [];
      if (!this.match('op', ')')) {
        do {
          params.push(this.expect('id').val);
        } while (this.match('op', ','));
        this.expect('op', ')');
      }
      const fn = this.captureFunction(env, params);
      if (targetObj) targetObj[name] = fn;
      else env.set(name, fn);
      return fn;
    }

    if (t.kind === 'kw' && t.val === 'if') {
      this.next();
      let matched = false;
      let result: LuaVal = null;
      let cond = this.evalExpr(env);
      this.expect('kw', 'then');
      if (luaTruthy(cond)) {
        matched = true;
        result = this.evalBlock(new LuaEnv(env), new Set(['elseif', 'else', 'end']));
      } else {
        this.skipBlock(new Set(['elseif', 'else', 'end']));
      }
      while (this.match('kw', 'elseif')) {
        cond = this.evalExpr(env);
        this.expect('kw', 'then');
        if (!matched && luaTruthy(cond)) {
          matched = true;
          result = this.evalBlock(new LuaEnv(env), new Set(['elseif', 'else', 'end']));
        } else {
          this.skipBlock(new Set(['elseif', 'else', 'end']));
        }
      }
      if (this.match('kw', 'else')) {
        if (!matched) {
          result = this.evalBlock(new LuaEnv(env), new Set(['end']));
        } else {
          this.skipBlock(new Set(['end']));
        }
      }
      this.expect('kw', 'end');
      return result;
    }

    // Assignment or expression statement (supports multi-assign like col,o = a,b)
    if (t.kind === 'id') {
      const savePos = this.pos;
      const targets: Array<{ base: string; fields: string[] }> = [];
      let isAssign = false;
      try {
        while (true) {
          if (this.peek().kind !== 'id') break;
          const base = this.next().val;
          const fields: string[] = [];
          while (this.match('op', '.')) {
            fields.push(this.expect('id').val);
          }
          targets.push({ base, fields });
          if (!this.match('op', ',')) break;
        }
        if (targets.length > 0 && this.match('op', '=')) {
          isAssign = true;
        }
      } catch {
        isAssign = false;
      }

      if (isAssign) {
        const vals: LuaVal[] = [];
        do {
          vals.push(this.evalExpr(env));
        } while (this.match('op', ','));
        targets.forEach((tgt, idx) => {
          const val = vals[idx] ?? null;
          if (tgt.fields.length === 0) {
            env.set(tgt.base, val);
          } else {
            let obj = env.get(tgt.base);
            for (let fi = 0; fi < tgt.fields.length - 1; fi++) {
              if (obj && typeof obj === 'object') obj = (obj as Record<string, LuaVal>)[tgt.fields[fi]];
            }
            if (obj && typeof obj === 'object') {
              (obj as Record<string, LuaVal>)[tgt.fields[tgt.fields.length - 1]] = val;
            }
          }
        });
        return vals[0] ?? null;
      }
      this.pos = savePos;
    }

    return this.evalExpr(env);
  }

  evalExpr(env: LuaEnv): LuaVal {
    return this.evalOr(env);
  }

  private evalOr(env: LuaEnv): LuaVal {
    let left = this.evalAnd(env);
    while (this.match('kw', 'or')) {
      const right = this.evalAnd(env);
      left = luaTruthy(left) ? left : right;
    }
    return left;
  }

  private evalAnd(env: LuaEnv): LuaVal {
    let left = this.evalCmp(env);
    while (this.match('kw', 'and')) {
      const right = this.evalCmp(env);
      left = luaTruthy(left) ? right : left;
    }
    return left;
  }

  private evalCmp(env: LuaEnv): LuaVal {
    let left = this.evalConcat(env);
    while (true) {
      if (this.match('op', '==')) left = left === this.evalConcat(env);
      else if (this.match('op', '~=')) left = left !== this.evalConcat(env);
      else if (this.match('op', '<')) left = luaToNum(left) < luaToNum(this.evalConcat(env));
      else if (this.match('op', '<=')) left = luaToNum(left) <= luaToNum(this.evalConcat(env));
      else if (this.match('op', '>')) left = luaToNum(left) > luaToNum(this.evalConcat(env));
      else if (this.match('op', '>=')) left = luaToNum(left) >= luaToNum(this.evalConcat(env));
      else break;
    }
    return left;
  }

  private evalConcat(env: LuaEnv): LuaVal {
    const left = this.evalAdd(env);
    if (this.match('op', '..')) {
      return luaToStr(left) + luaToStr(this.evalConcat(env));
    }
    return left;
  }

  private evalAdd(env: LuaEnv): LuaVal {
    let left = this.evalMul(env);
    while (true) {
      if (this.match('op', '+')) left = luaToNum(left) + luaToNum(this.evalMul(env));
      else if (this.match('op', '-')) left = luaToNum(left) - luaToNum(this.evalMul(env));
      else break;
    }
    return left;
  }

  private evalMul(env: LuaEnv): LuaVal {
    let left = this.evalUnary(env);
    while (true) {
      if (this.match('op', '*')) left = luaToNum(left) * luaToNum(this.evalUnary(env));
      else if (this.match('op', '/')) {
        const d = luaToNum(this.evalUnary(env));
        left = d === 0 ? 0 : luaToNum(left) / d;
      } else if (this.match('op', '%')) {
        const d = luaToNum(this.evalUnary(env));
        left = d === 0 ? 0 : luaToNum(left) % d;
      } else break;
    }
    return left;
  }

  private evalUnary(env: LuaEnv): LuaVal {
    if (this.match('op', '-')) return -luaToNum(this.evalUnary(env));
    if (this.match('kw', 'not')) return !luaTruthy(this.evalUnary(env));
    if (this.match('op', '#')) {
      const v = this.evalUnary(env);
      if (typeof v === 'string') return v.length;
      if (v && typeof v === 'object') return Object.keys(v).length;
      return 0;
    }
    return this.evalPow(env);
  }

  private evalPow(env: LuaEnv): LuaVal {
    const left = this.evalPrimary(env);
    if (this.match('op', '^')) {
      return Math.pow(luaToNum(left), luaToNum(this.evalUnary(env)));
    }
    return left;
  }

  private evalPrimary(env: LuaEnv): LuaVal {
    const t = this.peek();
    let val: LuaVal = null;
    if (t.kind === 'num') {
      this.next();
      val = Number(t.val);
    } else if (t.kind === 'str') {
      this.next();
      val = t.val;
    } else if (t.kind === 'kw' && t.val === 'true') {
      this.next();
      val = true;
    } else if (t.kind === 'kw' && t.val === 'false') {
      this.next();
      val = false;
    } else if (t.kind === 'kw' && t.val === 'nil') {
      this.next();
      val = null;
    } else if (t.kind === 'op' && t.val === '(') {
      this.next();
      val = this.evalExpr(env);
      this.expect('op', ')');
    } else if (t.kind === 'id') {
      this.next();
      val = env.get(t.val);
    } else {
      throw new Error(`Unexpected Lua token "${t.val || 'EOF'}"`);
    }

    // Postfix chaining: `.field`, `[expr]`, `(args)`
    while (true) {
      if (this.match('op', '.')) {
        const field = this.expect('id').val;
        val = val && typeof val === 'object' ? (val as Record<string, LuaVal>)[field] ?? null : null;
      } else if (this.match('op', '[')) {
        const key = this.evalExpr(env);
        this.expect('op', ']');
        val = val && typeof val === 'object' ? (val as Record<string, LuaVal>)[luaToStr(key)] ?? null : null;
      } else if (this.match('op', '(')) {
        const args: LuaVal[] = [];
        if (!this.match('op', ')')) {
          do {
            args.push(this.evalExpr(env));
          } while (this.match('op', ','));
          this.expect('op', ')');
        }
        if (typeof val === 'function') {
          val = (val as LuaFn)(...args);
        } else {
          val = null;
        }
      } else {
        break;
      }
    }
    return val;
  }
}

export function runLuaChunk(code: string, env: LuaEnv): LuaVal {
  const toks = tokenizeLua(code);
  const p = new LuaParser(toks);
  try {
    return p.evalBlock(env, new Set());
  } catch (err) {
    if (err instanceof LuaReturnSignal) return err.value;
    throw err;
  }
}

export function evalLuaInlineExpr(expr: string, env: LuaEnv): LuaVal {
  const toks = tokenizeLua(expr);
  const p = new LuaParser(toks);
  return p.evalExpr(env);
}

// ── Text Measurement (Canvas-backed when in browser, accurate fallback in Node) ─

export type TextWidthMeasurer = (text: string, style: AssStyleDef) => number;

let browserMeasureCanvas: HTMLCanvasElement | null = null;

export function createDefaultTextMeasurer(): TextWidthMeasurer {
  return (text: string, style: AssStyleDef): number => {
    const clean = text.replace(/\{[^}]*\}/g, '');
    if (!clean) return 0;
    const scaleX = (style.scaleX || 100) / 100;
    if (typeof document !== 'undefined') {
      try {
        if (!browserMeasureCanvas) browserMeasureCanvas = document.createElement('canvas');
        const ctx = browserMeasureCanvas.getContext('2d');
        if (ctx) {
          const weight = style.bold ? 'bold ' : '';
          const italic = style.italic ? 'italic ' : '';
          ctx.font = `${italic}${weight}${Math.max(8, style.fontsize)}px "${style.fontname}", Arial, sans-serif`;
          const m = ctx.measureText(clean);
          const spacingExtra = Math.max(0, clean.length - 1) * (style.spacing || 0);
          return (m.width + spacingExtra) * scaleX;
        }
      } catch {
        // Fallback below
      }
    }
    // Accurate heuristic for Node tests / headless environments (Arabic slightly narrower than Latin caps)
    let emTotal = 0;
    for (const ch of clean) {
      if (ch === ' ') emTotal += 0.28;
      else if (/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(ch)) emTotal += 0.44;
      else if (/[ilI.,;:'!|]/.test(ch)) emTotal += 0.26;
      else if (/[mwMW]/.test(ch)) emTotal += 0.82;
      else emTotal += 0.54;
    }
    const spacingExtra = Math.max(0, clean.length - 1) * (style.spacing || 0);
    return (emTotal * style.fontsize + spacingExtra) * scaleX;
  };
}

// ── Syllable Splitting (Supports existing `\k` tags OR auto-splits SRT words) ─

interface KaraokeSyl {
  i: number;
  start_time: number; // ms relative to line start
  end_time: number;   // ms relative to line start
  duration: number;   // ms
  text: string;
  text_stripped: string;
  text_spacestripped: string;
  left: number;       // px from left edge of line
  width: number;      // px
  center: number;     // px
  right: number;      // px
  inline_fx: string;
}

function splitLineIntoSyllables(
  text: string,
  lineDurationMs: number,
  style: AssStyleDef,
  measureWidth: TextWidthMeasurer,
): KaraokeSyl[] {
  const flat = text.replace(/\\N/g, ' ').replace(/\s+/g, ' ').trim();
  if (!flat) return [];

  // Check if line already has explicit \k / \kf / \ko tags
  const hasK = /\{\\k[fo]?\d+/i.test(flat);
  const rawSyls: Array<{ text: string; durationMs: number }> = [];

  if (hasK) {
    const regex = /\{\\k[fo]?(\d+)\}([^{]*)/gi;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(flat)) !== null) {
      rawSyls.push({ text: m[2] || '', durationMs: Math.max(10, Number(m[1]) * 10) });
    }
  } else {
    // Auto-split by words (preserving trailing space so line width matches Aegisub!)
    const words = flat.split(' ').filter(Boolean);
    const totalWeight = words.reduce((sum, w) => sum + Math.max(1, w.length), 0);
    let remaining = Math.max(100, Math.round(lineDurationMs));
    words.forEach((w, idx) => {
      const share =
        idx === words.length - 1
          ? remaining
          : Math.max(40, Math.round((Math.max(1, w.length) / Math.max(1, totalWeight)) * lineDurationMs));
      const d = Math.max(20, Math.min(remaining, share));
      remaining = Math.max(0, remaining - d);
      rawSyls.push({ text: idx < words.length - 1 ? `${w} ` : w, durationMs: d });
    });
  }

  let tCursor = 0;
  let xCursor = 0;
  return rawSyls.map((rs, idx) => {
    const stripped = rs.text.replace(/\{[^}]*\}/g, '');
    const spacestripped = stripped.trim();
    const w = measureWidth(stripped, style);
    const left = xCursor;
    xCursor += w;
    const startMs = tCursor;
    const endMs = startMs + rs.durationMs;
    tCursor = endMs;
    return {
      i: idx + 1,
      start_time: startMs,
      end_time: endMs,
      duration: rs.durationMs,
      text: rs.text,
      text_stripped: stripped,
      text_spacestripped: spacestripped,
      left,
      width: w,
      center: left + w / 2,
      right: left + w,
      inline_fx: '',
    };
  });
}

// ── PlayRes Coordinate Rescaler (e.g. 720x1280 -> 1080x1920) ─────────────────

function scaleNumberStr(raw: string, factor: number): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  const scaled = n * factor;
  return Number.isInteger(Number(raw)) ? String(Math.round(scaled)) : scaled.toFixed(1).replace(/\.0$/, '');
}

function rescaleOverrideTags(text: string, sx: number, sy: number): string {
  if (Math.abs(sx - 1) < 0.001 && Math.abs(sy - 1) < 0.001) return text;
  const uni = (sx + sy) / 2;
  let out = text.replace(/\{([^}]*)\}/g, (_whole, inside: string) => {
    let tag = inside;
    tag = tag.replace(/\\pos\(([^,]+),([^)]+)\)/g, (_m, x, y) => `\\pos(${scaleNumberStr(x, sx)},${scaleNumberStr(y, sy)})`);
    tag = tag.replace(/\\org\(([^,]+),([^)]+)\)/g, (_m, x, y) => `\\org(${scaleNumberStr(x, sx)},${scaleNumberStr(y, sy)})`);
    tag = tag.replace(
      /\\move\(([^,]+),([^,]+),([^,]+),([^,)]+)(,[^)]+)?\)/g,
      (_m, x1, y1, x2, y2, rest) =>
        `\\move(${scaleNumberStr(x1, sx)},${scaleNumberStr(y1, sy)},${scaleNumberStr(x2, sx)},${scaleNumberStr(y2, sy)}${rest || ''})`,
    );
    tag = tag.replace(
      /\\(i?clip)\(([^,]+),([^,]+),([^,]+),([^)]+)\)/g,
      (_m, cmd, x1, y1, x2, y2) =>
        `\\${cmd}(${scaleNumberStr(x1, sx)},${scaleNumberStr(y1, sy)},${scaleNumberStr(x2, sx)},${scaleNumberStr(y2, sy)})`,
    );
    tag = tag.replace(/\\fs([0-9.]+)/g, (_m, v) => `\\fs${scaleNumberStr(v, sy)}`);
    tag = tag.replace(/\\bord([0-9.]+)/g, (_m, v) => `\\bord${scaleNumberStr(v, uni)}`);
    tag = tag.replace(/\\shad([0-9.]+)/g, (_m, v) => `\\shad${scaleNumberStr(v, uni)}`);
    tag = tag.replace(/\\blur([0-9.]+)/g, (_m, v) => `\\blur${scaleNumberStr(v, uni)}`);
    return `{${tag}}`;
  });

  // Rescale vector drawing coordinates inside {\p1}... if present
  if (/\\p[1-9]\b/.test(out)) {
    out = out.replace(/(\{\\[^}]*\\p[1-9][^}]*\})([\s\S]*?)(\{\\p0\}|$)/g, (_m, open: string, path: string, close: string) => {
      let axis: 'x' | 'y' = 'x';
      const scaledPath = path.replace(/-?\d+(?:\.\d+)?/g, (num) => {
        const res = (Number(num) * (axis === 'x' ? sx : sy)).toFixed(1).replace(/\.0$/, '');
        axis = axis === 'x' ? 'y' : 'x';
        return res;
      });
      return `${open}${scaledPath}${close}`;
    });
  }
  return out;
}

export function rescaleStyleDef(style: AssStyleDef, sx: number, sy: number): AssStyleDef {
  if (Math.abs(sx - 1) < 0.001 && Math.abs(sy - 1) < 0.001) return style;
  const uni = (sx + sy) / 2;
  const next: AssStyleDef = {
    ...style,
    fontsize: Math.round(style.fontsize * sy),
    outline: Number((style.outline * uni).toFixed(2)),
    shadow: Number((style.shadow * uni).toFixed(2)),
    spacing: Number((style.spacing * sx).toFixed(2)),
    marginL: Math.round(style.marginL * sx),
    marginR: Math.round(style.marginR * sx),
    marginV: Math.round(style.marginV * sy),
  };
  next.raw = serializeAssStyleLine(next);
  return next;
}

/**
 * Updates hardcoded source-resolution literals (PlayResX, PlayResY, PlayResX/2)
 * inside Lua `code` / `template` chunks before evaluation so templates designed
 * for e.g. 1080x1920 stay centered when matched to 1920x1080 (or 720x1280 -> 1080x1920).
 */
function rescaleTemplateLuaSource(
  code: string,
  srcX: number,
  srcY: number,
  dstX: number,
  dstY: number,
): string {
  if (Math.abs(srcX - dstX) < 0.5 && Math.abs(srcY - dstY) < 0.5) return code;
  const halfSrcX = Math.round(srcX / 2);
  const halfDstX = Math.round(dstX / 2);
  const replacements: Array<[number, number]> = [];
  if (srcX >= 320 && Math.abs(srcX - dstX) >= 1) replacements.push([Math.round(srcX), Math.round(dstX)]);
  if (srcY >= 240 && Math.abs(srcY - dstY) >= 1) replacements.push([Math.round(srcY), Math.round(dstY)]);
  if (halfSrcX >= 160 && Math.abs(halfSrcX - halfDstX) >= 1 && halfSrcX !== Math.round(srcX) && halfSrcX !== Math.round(srcY)) {
    replacements.push([halfSrcX, halfDstX]);
  }
  if (replacements.length === 0) return code;
  const map = new Map<string, string>(replacements.map(([from, to]) => [String(from), String(to)]));
  // Replace exact standalone integers outside decimal numbers or identifiers
  return code.replace(/(?<![\w.])(\d{3,4})(?![\w.])/g, (m) => map.get(m) ?? m);
}

// ── Template Modifier Parser ─────────────────────────────────────────────────

interface TemplateSpec {
  layer: number;
  style: string;
  mode: 'line' | 'syl' | 'pre-line';
  notext: boolean;
  noblank: boolean;
  repeat: number;
  body: string;
}

function parseTemplateSpec(ev: AssEventLine): TemplateSpec {
  const tokens = ev.effect.trim().split(/\s+/).map((t) => t.toLowerCase());
  let mode: 'line' | 'syl' | 'pre-line' = 'line';
  let notext = false;
  let noblank = false;
  let repeat = 1;
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === 'syl') mode = 'syl';
    else if (tok === 'pre-line') mode = 'pre-line';
    else if (tok === 'line') mode = 'line';
    else if (tok === 'notext') notext = true;
    else if (tok === 'noblank') noblank = true;
    else if (tok === 'repeat' && i + 1 < tokens.length) {
      repeat = Math.max(1, Math.min(60, Number(tokens[++i]) || 1));
    } else if (tok === 'loop' && i + 1 < tokens.length) {
      repeat = Math.max(1, Math.min(60, Number(tokens[++i]) || 1));
    }
  }
  return {
    layer: ev.layer,
    style: ev.style,
    mode,
    notext,
    noblank,
    repeat,
    body: ev.text,
  };
}

function evalTemplateBody(body: string, env: LuaEnv): string {
  return body.replace(/!([^!]+)!/g, (_m, expr: string) => {
    try {
      const val = evalLuaInlineExpr(expr.trim(), env);
      return luaToStr(val);
    } catch {
      return '';
    }
  });
}

// ── Public Entry Point: Apply Aegisub Karaoke Template to SRT Cues ──────────

export interface ApplyKaraokeResult {
  fullAss: string;
  events: AssEventLine[];
  styles: AssStyleDef[];
  appliedFxCount: number;
  rescaledFrom?: { x: number; y: number };
}

export function applyKaraokeTemplateToCues(params: {
  rawAssTemplate: string;
  primaryStyleName: string;
  cues: Array<{ startSec: number; endSec: number; text: string }>;
  targetPlayResX: number;
  targetPlayResY: number;
  baseLayer?: number;
  timeOffsetSec?: number;
  measureWidth?: TextWidthMeasurer;
}): ApplyKaraokeResult {
  const { rawAssTemplate, cues, targetPlayResX, targetPlayResY } = params;
  const doc = parseAssDocument(rawAssTemplate);
  const measureWidth = params.measureWidth ?? createDefaultTextMeasurer();
  const baseLayer = params.baseLayer ?? 10;
  const offset = params.timeOffsetSec ?? 0;

  const rx = Math.round(targetPlayResX);
  const ry = Math.round(targetPlayResY);
  const srcX = doc.playResX || rx;
  const srcY = doc.playResY || ry;
  const sx = rx / srcX;
  const sy = ry / srcY;
  const needsRescale = Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001;

  // Step 1: "Set to video resolution" FIRST — rescale styles, PlayRes, meta, and template definitions
  // before running any `code once` / `code line` / `template` evaluations so coordinates & metrics match.
  const rescaledStyles = doc.styles.map((s) => rescaleStyleDef(s, sx, sy));
  const styleByName = new Map<string, AssStyleDef>();
  for (const st of rescaledStyles) {
    styleByName.set(st.name.toLowerCase(), st);
  }
  const fallbackStyle =
    styleByName.get(params.primaryStyleName.toLowerCase()) || rescaledStyles[0];

  const env = createLuaRootEnv();
  env.setLocal('meta', {
    res_x: rx,
    res_y: ry,
    video_x_correct: 1,
  });

  // 2. Run `code once` lines in target resolution
  for (const cl of doc.codeLines) {
    if (/^code\s+once\b/i.test(cl.effect)) {
      try {
        const adaptedCode = needsRescale
          ? rescaleTemplateLuaSource(cl.text, srcX, srcY, rx, ry)
          : cl.text;
        runLuaChunk(adaptedCode, env);
      } catch {
        // Continue gracefully if user script has an unsupported Lua extension
      }
    }
  }

  const lineCodeChunks = doc.codeLines
    .filter((c) => /^code\s+line\b/i.test(c.effect))
    .map((c) => ({
      ...c,
      text: needsRescale ? rescaleTemplateLuaSource(c.text, srcX, srcY, rx, ry) : c.text,
    }));
  const sylCodeChunks = doc.codeLines
    .filter((c) => /^code\s+syl\b/i.test(c.effect))
    .map((c) => ({
      ...c,
      text: needsRescale ? rescaleTemplateLuaSource(c.text, srcX, srcY, rx, ry) : c.text,
    }));
  const templates = doc.templateLines.map((ev) => {
    const spec = parseTemplateSpec(ev);
    if (!needsRescale) return spec;
    // Scale literal override tags (\pos, \clip, \move, \org, \fs, \bord, \shad, \blur, \p1)
    // BEFORE evaluating !expr! (non-numeric !expr! tokens pass through rescaleOverrideTags untouched).
    const scaledOverrides = rescaleOverrideTags(spec.body, sx, sy);
    const adaptedBody = scaledOverrides.replace(/!([^!]+)!/g, (_m, expr: string) => {
      return `!${rescaleTemplateLuaSource(expr, srcX, srcY, rx, ry)}!`;
    });
    return { ...spec, body: adaptedBody };
  });

  const generatedEvents: AssEventLine[] = [];

  for (const cue of cues) {
    const startSec = Math.max(0, cue.startSec + offset);
    const endSec = Math.max(startSec + 0.05, cue.endSec + offset);
    const durMs = Math.round((endSec - startSec) * 1000);
    const lineStyle = fallbackStyle;
    const rawText = cue.text.replace(/\{[^}]*\}/g, (m) => m);
    const cleanText = rawText.replace(/\{[^}]*\}/g, '').replace(/\\N/g, ' ').replace(/\s+/g, ' ').trim();
    const syls = splitLineIntoSyllables(rawText, durMs, lineStyle, measureWidth);
    const lineWidth = syls.length > 0 ? syls[syls.length - 1].right : measureWidth(cleanText, lineStyle);
    const lineHeight = lineStyle.fontsize;

    const lineObj: Record<string, LuaVal> = {
      start_time: Math.round(startSec * 1000),
      end_time: Math.round(endSec * 1000),
      duration: durMs,
      width: lineWidth,
      height: lineHeight,
      left: Math.round((rx - lineWidth) / 2),
      right: Math.round((rx + lineWidth) / 2),
      center: Math.round(rx / 2),
      middle: Math.round(ry / 2),
      top: Math.round(ry / 2 - lineHeight / 2),
      bottom: Math.round(ry / 2 + lineHeight / 2),
      text: rawText,
      text_stripped: cleanText,
      style: lineStyle.name,
      styleref: {
        name: lineStyle.name,
        fontname: lineStyle.fontname,
        fontsize: lineStyle.fontsize,
        color1: lineStyle.primaryColour,
        color2: lineStyle.secondaryColour,
        color3: lineStyle.outlineColour,
        color4: lineStyle.backColour,
        bold: lineStyle.bold !== 0,
        italic: lineStyle.italic !== 0,
        scale_x: lineStyle.scaleX,
        scale_y: lineStyle.scaleY,
        spacing: lineStyle.spacing,
        outline: lineStyle.outline,
        shadow: lineStyle.shadow,
        align: lineStyle.alignment,
        margin_l: lineStyle.marginL,
        margin_r: lineStyle.marginR,
        margin_t: lineStyle.marginV,
        margin_b: lineStyle.marginV,
      },
    };

    const lineEnv = new LuaEnv(env);
    lineEnv.setLocal('line', lineObj);
    lineEnv.setLocal('orgline', lineObj);
    lineEnv.setLocal('syl', syls[0]
      ? { ...syls[0] }
      : { i: 1, start_time: 0, end_time: durMs, duration: durMs, text: cleanText, text_stripped: cleanText, text_spacestripped: cleanText, left: 0, width: lineWidth, center: lineWidth / 2, right: lineWidth, inline_fx: '' });

    // Run `code line` chunks
    for (const lc of lineCodeChunks) {
      try {
        runLuaChunk(lc.text, lineEnv);
      } catch {
        // Keep moving
      }
    }

    // If no template lines exist, emit plain Dialogue line
    if (templates.length === 0) {
      generatedEvents.push({
        kind: 'Dialogue',
        layer: baseLayer,
        startSec,
        endSec,
        style: lineStyle.name,
        name: '',
        marginL: 0,
        marginR: 0,
        marginV: 0,
        effect: '',
        text: needsRescale ? rescaleOverrideTags(rawText, sx, sy) : rawText,
      });
      continue;
    }

    for (const tpl of templates) {
      if (tpl.mode === 'syl') {
        const useStyle =
          styleByName.get(tpl.style.toLowerCase())?.name || lineStyle.name;
        const activeSyls = syls.length > 0 ? syls : [];
        for (const syl of activeSyls) {
          if (tpl.noblank && !syl.text_spacestripped) continue;
          const sylEnv = new LuaEnv(lineEnv);
          sylEnv.setLocal('syl', { ...syl });
          for (const sc of sylCodeChunks) {
            try {
              runLuaChunk(sc.text, sylEnv);
            } catch {
              // ignore
            }
          }
          for (let j = 1; j <= tpl.repeat; j++) {
            sylEnv.setLocal('j', j);
            sylEnv.setLocal('maxj', tpl.repeat);
            const fxPrefix = evalTemplateBody(tpl.body, sylEnv);
            const textOut = tpl.notext ? fxPrefix : `${fxPrefix}${syl.text}`;
            if (!textOut.trim()) continue;
            generatedEvents.push({
              kind: 'Dialogue',
              layer: baseLayer + tpl.layer,
              startSec,
              endSec,
              style: useStyle,
              name: '',
              marginL: 0,
              marginR: 0,
              marginV: 0,
              effect: 'fx',
              text: textOut,
            });
          }
        }
      } else {
        // `template line` or `template pre-line` or bare `template`
        const useStyle =
          styleByName.get(tpl.style.toLowerCase())?.name || lineStyle.name;
        const lineTplEnv = new LuaEnv(lineEnv);
        // Bare `template` (like Center Wipe Subtitles) references `!syl.duration!`
        lineTplEnv.setLocal('syl', {
          i: 1,
          start_time: 0,
          end_time: durMs,
          duration: durMs,
          text: rawText,
          text_stripped: cleanText,
          text_spacestripped: cleanText,
          left: 0,
          width: lineWidth,
          center: lineWidth / 2,
          right: lineWidth,
          inline_fx: '',
        });
        for (let j = 1; j <= tpl.repeat; j++) {
          lineTplEnv.setLocal('j', j);
          lineTplEnv.setLocal('maxj', tpl.repeat);
          const fxPrefix = evalTemplateBody(tpl.body, lineTplEnv);
          const textOut = tpl.notext ? fxPrefix : `${fxPrefix}${rawText}`;
          if (!textOut.trim()) continue;
          generatedEvents.push({
            kind: 'Dialogue',
            layer: baseLayer + tpl.layer,
            startSec,
            endSec,
            style: useStyle,
            name: '',
            marginL: 0,
            marginR: 0,
            marginV: 0,
            effect: 'fx',
            text: textOut,
          });
        }
      }
    }
  }

  const header = [
    '[Script Info]',
    `; Generated by ASS EQ Studio — Resolution matched ${needsRescale ? `${srcX}x${srcY} -> ` : ''}${rx}x${ry}${doc.title ? ` (${doc.title})` : ''}`,
    'ScriptType: v4.00+',
    `PlayResX: ${rx}`,
    `PlayResY: ${ry}`,
    `LayoutResX: ${rx}`,
    `LayoutResY: ${ry}`,
    `WrapStyle: ${doc.wrapStyle}`,
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...rescaledStyles.map((s) => s.raw),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  // Keep original generated events sorted by layer so glass pill sits underneath text
  generatedEvents.sort((a, b) => a.layer - b.layer || a.startSec - b.startSec);

  const eventLines = generatedEvents.map(serializeAssEventLine);
  const fullAss = `${header.join('\n')}\n${eventLines.join('\n')}${eventLines.length ? '\n' : ''}`;

  return {
    fullAss,
    events: generatedEvents,
    styles: rescaledStyles,
    appliedFxCount: generatedEvents.length,
    rescaledFrom: needsRescale ? { x: srcX, y: srcY } : undefined,
  };
}
