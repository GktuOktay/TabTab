// Isolation gate (spec 0016): fails when a tracked file leaks a project-isolation violation.
//   node scripts/isolation-gate.mjs [--strict]
// Rules: path (forbidden dirs), file (forbidden file kinds), name (private name list, never printed).
// List source: env TABTAB_ISOLATION_NAMES > file TABTAB_ISOLATION_NAMES_FILE > <repo root>/.isolation-names.local.
// Exit: 0 clean, 1 violation, 2 config error, 3 --strict and no list.
// Output never contains a name, a normalized name or line content; all paths are masked and escaped.
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PREFIX = 'isolation-gate: ';
const MAX_BYTES = 5 * 1024 * 1024;
const FORBIDDEN_DIRS = ['.dev-data/', 'specs/', 'docs/kanit/', 'docs/specs/', '_yerel/', 'graphify-out/', '.agency/', '.claude/worktrees/', 'demo/', 'docs/denetim/', 'docs/checklists/'];
const INVISIBLE = new Set([0x200b, 0x200c, 0x200d, 0x2060, 0xfeff, 0xad]);
const SEPARATOR = /^[\s._\-‐-―−﹘﹣－]$/u;
const MARK = /^\p{M}$/u;
const ALNUM = /^[\p{L}\p{N}\p{M}]$/u;
const ENTRY_CHARS = /^[\p{L}\p{N} ._-]+$/u;

// Normalized text plus a map from each normalized UTF-16 unit to its source index.
// No regular expression is built from list input; matching is indexOf plus a boundary check.
export function normalize(text) {
  const out = [];
  const map = [];
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i);
    const len = cp > 0xffff ? 2 : 1;
    if (cp < 128) {
      const drop = cp <= 32 || cp === 46 || cp === 45 || cp === 95 || cp === 127;
      if (!drop) { out.push(cp >= 65 && cp <= 90 ? String.fromCharCode(cp + 32) : text[i]); map.push(i); }
    } else if (!INVISIBLE.has(cp)) {
      const ch = text.slice(i, i + len);
      const nfkd = ch === 'İ' || ch === 'ı' ? 'i' : ch.normalize('NFKD');
      for (const c of nfkd) {
        if (MARK.test(c) || SEPARATOR.test(c)) continue;
        for (const u of c.toLowerCase()) for (let k = 0; k < u.length; k++) { out.push(u[k]); map.push(i); }
      }
    }
    i += len;
  }
  return { norm: out.join(''), map };
}

// Returns {key, wide} or null when invalid. Index checks use normalized length.
export function parseEntry(raw) {
  let s = raw.trim();
  let wide = false;
  if (s.endsWith(' *')) { wide = true; s = s.slice(0, -2).trim(); }
  if (s.length === 0 || s.length > 64 || !ENTRY_CHARS.test(s)) return null;
  const key = normalize(s).norm;
  return key.length < 4 ? null : { key, wide: wide || key.length >= 8 };
}

const isUpper = (c) => c !== c.toLowerCase();
const isLower = (c) => c !== c.toUpperCase();
function charBefore(text, i) {
  let j = i;
  while (j > 0) {
    let k = j - 1;
    if (k > 0 && /[\uDC00-\uDFFF]/.test(text[k]) && /[\uD800-\uDBFF]/.test(text[k - 1])) k--;
    const c = text.slice(k, j);
    if (INVISIBLE.has(c.codePointAt(0))) { j = k; continue; }
    return c;
  }
  return '';
}
function charAfter(text, i) {
  let j = i;
  while (j < text.length) {
    const cp = text.codePointAt(j);
    const c = String.fromCodePoint(cp);
    if (INVISIBLE.has(cp)) { j += c.length; continue; }
    return c;
  }
  return '';
}
function firstOf(text, i) { return String.fromCodePoint(text.codePointAt(i)); }

export function matches(entry, text) {
  const { norm, map } = normalize(text);
  const { key, wide } = entry;
  for (let at = norm.indexOf(key); at !== -1; at = norm.indexOf(key, at + 1)) {
    if (wide) return true;
    const s = map[at];
    const e = map[at + key.length - 1];
    const first = firstOf(text, s);
    const last = firstOf(text, e);
    const before = charBefore(text, s);
    const after = charAfter(text, e + last.length);
    const okBefore = !before || !ALNUM.test(before) || (isLower(before) && isUpper(first));
    const okAfter = !after || !ALNUM.test(after) || (isLower(last) && isUpper(after));
    if (okBefore && okAfter) return true;
  }
  return false;
}

export function parseList(content) {
  const entries = [];
  const bad = [];
  let n = 0;
  for (const line of content.replace(/^﻿/, '').split('\n')) {
    const t = line.replace(/\r$/, '').trim();
    if (!t || t.startsWith('#')) continue;
    n++;
    const e = parseEntry(t);
    if (e) entries.push({ ...e, n }); else bad.push(n);
  }
  return { entries, bad, count: n };
}

function escapePath(p) {
  let s = '';
  for (const c of p) {
    const cp = c.codePointAt(0);
    const ctl = cp < 32 || (cp >= 127 && cp <= 159) || cp === 0x2028 || cp === 0x2029 ||
      (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2060 && cp <= 0x2069) || cp === 0xfeff;
    s += c === '%' || ctl ? [...Buffer.from(c)].map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join('') : c;
  }
  return s.replaceAll('::', ':%3A');
}
// Segments that match a list entry become [#n]; then control characters and :: are escaped.
function safePath(p, entries) {
  const parts = p.split('/').map((seg) => {
    const e = entries.find((x) => matches(x, seg));
    return e ? `[#${e.n}]` : seg;
  });
  return escapePath(parts.join('/'));
}

function fileRule(path) {
  const lowerPath = path.toLowerCase();
  const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  if (base === '.env' || (base.startsWith('.env.') && !base.endsWith('.example'))) return true;
  if (/\.(db|dump)$/.test(base) || base.includes('.sqlite') || base.endsWith('.sql.gz')) return true;
  if (base.endsWith('.sql') && !path.startsWith('apps/server/migrations/')) return true;
  return base.startsWith('.isolation-names');
}

function loadList(env, root) {
  const blank = (v) => v === undefined || v.trim() === '';
  if (!blank(env.TABTAB_ISOLATION_NAMES)) return { content: env.TABTAB_ISOLATION_NAMES };
  const candidates = [];
  if (env.TABTAB_ISOLATION_NAMES_FILE) candidates.push({ path: env.TABTAB_ISOLATION_NAMES_FILE, required: true });
  candidates.push({ path: join(root, '.isolation-names.local'), required: false });
  for (const c of candidates) {
    let content;
    try { content = readFileSync(c.path, 'utf8'); } catch (err) {
      if (!c.required && err?.code === 'ENOENT') continue;
      return { error: 'liste okunamadı' };
    }
    if (!blank(content)) return { content };
  }
  return { content: '' };
}

export function main(argv, env, cwd) {
  const strict = argv.includes('--strict');
  const log = (s) => process.stdout.write(`${PREFIX}${s}\n`);
  const err = (s) => process.stderr.write(`${PREFIX}${s}\n`);
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
  if (top.status !== 0 || top.error || !top.stdout) { err('git deposu bulunamadı'); return 2; }
  const root = top.stdout.replace(/\n$/, '');
  const loaded = loadList(env, root);
  if (loaded.error) { err(loaded.error); return 2; }
  let entries = [];
  if (loaded.content.trim() === '') {
    if (strict) { err('liste yok (--strict)'); return 3; }
    log('uyarı: liste yok, yalnız genel kurallar koşuyor');
  } else {
    const list = parseList(loaded.content);
    if (list.bad.length) { for (const n of list.bad) err(`liste#${n} geçersiz`); return 2; }
    if (list.count === 0) { err('liste girdisi yok'); return 2; }
    entries = list.entries;
  }
  const g = spawnSync('git', ['ls-files', '-z', '--stage'], { cwd: root, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
  if (g.status !== 0 || g.error) { err('git çalışmadı'); return 2; }
  const seen = new Set();
  const skipped = { binary: 0, large: 0, deleted: 0 };
  let violations = 0;
  const report = (path, line, rule, n) => {
    violations++;
    err(`${safePath(path, entries)}${line ? `:${line}` : ''} kural=${rule}${n ? ` liste#${n}` : ''}`);
  };
  const scanText = (path, text) => {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length < 4) continue;
      for (const e of entries) if (matches(e, lines[i])) report(path, i + 1, 'name', e.n);
    }
  };
  for (const rec of g.stdout.toString('utf8').split('\0')) {
    const tab = rec.indexOf('\t');
    if (tab < 0) continue;
    const mode = rec.slice(0, 6);
    const path = rec.slice(tab + 1);
    const lower = path.toLowerCase();
    if (seen.has(path)) continue;
    seen.add(path);
    if (FORBIDDEN_DIRS.some((d) => lower.startsWith(d))) report(path, 0, 'path');
    if (fileRule(path)) report(path, 0, 'file');
    for (const seg of path.split('/')) {
      const e = entries.find((x) => matches(x, seg));
      if (e) { report(path, 0, 'name', e.n); break; }
    }
    if (mode === '160000') continue;
    const abs = join(root, path);
    try {
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) { scanText(path, readlinkSync(abs)); continue; }
      if (!st.isFile()) continue;
      if (st.size > MAX_BYTES) { skipped.large++; continue; }
      const buf = readFileSync(abs);
      if (buf.includes(0)) { skipped.binary++; continue; }
      if (entries.length) scanText(path, buf.toString('utf8'));
    } catch (e) {
      if (e?.code === 'ENOENT') skipped.deleted++; else { err('dosya okunamadı'); return 2; }
    }
  }
  log(`atlandı binary=${skipped.binary} büyük=${skipped.large} silinmiş=${skipped.deleted}`);
  log(violations ? `ihlal=${violations}` : 'temiz');
  return violations ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let code;
  try { code = main(process.argv.slice(2), process.env, process.cwd()); } catch { process.stderr.write(`${PREFIX}beklenmeyen hata\n`); code = 2; }
  process.exit(code);
}
