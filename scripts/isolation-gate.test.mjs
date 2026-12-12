// Spec 0016: isolation gate tests. The CLI is spawned with a cleaned env in temporary git repos.
// Fictional names only (Foo.Bar, Zorg, Quuxlandia, Izmirx).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, realpathSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GATE = fileURLToPath(new URL('./isolation-gate.mjs', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
let base;
let home;
let seq = 0;

before(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'isolation-gate-')));
  home = join(base, 'home');
  mkdirSync(home);
});
after(() => rmSync(base, { recursive: true, force: true }));

const cleanEnv = (extra = {}) => ({
  PATH: process.env.PATH,
  HOME: home,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  ...extra,
});
const git = (cwd, ...args) => spawnSync('git', args, { cwd, env: cleanEnv(), encoding: 'utf8' });

function mkRepo(files = {}) {
  const dir = join(base, `r${seq++}`);
  mkdirSync(dir);
  git(dir, 'init', '-q');
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
  git(dir, 'add', '-A', '-f');
  return dir;
}

function run(cwd, { args = [], env = {} } = {}) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [GATE, ...args], { cwd, env: cleanEnv(env), encoding: 'utf8', timeout: 60000 });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const lines = out.split('\n').filter(Boolean);
  assert.ok(lines.length > 0, 'gate printed nothing (missing or crashed)');
  for (const l of lines) assert.ok(l.startsWith('isolation-gate: '), 'unprefixed output line');
  return { status: r.status, out, lines, ms: Date.now() - t0 };
}
const names = (...n) => ({ TABTAB_ISOLATION_NAMES: n.join('\n') });
// line numbers reported for one path under rule=name
const hits = (res, path) => res.lines
  .map((l) => l.match(/^isolation-gate: (.*):(\d+) kural=name liste#\d+$/))
  .filter((m) => m && m[1] === path)
  .map((m) => Number(m[2]));

// AC-1
test('AC-1: forbidden dirs and file kinds fail with the right rule', () => {
  const dirs = ['.dev-data', 'specs', 'docs/kanit', 'docs/specs', '_yerel', 'graphify-out', '.agency', '.claude/worktrees', 'demo', 'docs/denetim', 'docs/checklists'];
  const bad = ['.env', '.env.local', 'a.db', 'a.sqlite', 'a.sqlite3', 'a.dump', 'a.sql.gz', 'db/x.sql', 'apps/server/other/0001.sql', '.isolation-names.local', '.isolation-names'];
  const ok = ['.env.example', 'x.plist.example', 'apps/server/migrations/0001_a.sql', 'src/ok.ts'];
  const files = {};
  for (const d of dirs) files[`${d}/x.txt`] = 'a\n';
  for (const f of [...bad, ...ok]) files[f] = f === '.isolation-names.local' ? 'Zorgonly\n' : 'a\n'; // the local list is read by the gate, so it must be valid
  const r = run(mkRepo(files));
  assert.equal(r.status, 1);
  for (const d of dirs) assert.ok(r.lines.includes(`isolation-gate: ${d}/x.txt kural=path`), d);
  for (const f of bad) assert.ok(r.lines.includes(`isolation-gate: ${f} kural=file`), f);
  for (const f of ok) assert.ok(!r.out.includes(f), `${f} must pass`);
});
test('AC-1: clean tree passes', () => {
  assert.equal(run(mkRepo({ 'a.ts': 'x\n', '.env.example': 'A=\n' })).status, 0);
});

// AC-2
const lineCase = (entry, candidates) => {
  const files = { 't.txt': `${candidates.join('\n')}\n` };
  return hits(run(mkRepo(files), { env: names(entry) }), 't.txt');
};
test('AC-2: separators, case, unicode dash, zero-width', () => {
  const c = ['foo-bar', 'FOOBAR', 'Foo Bar', 'foo_bar', 'foo‐bar', 'f​oo bar', 'Foo.Bar', 'foobaz', 'fo obar x'];
  assert.deepEqual(lineCase('Foo.Bar', c), [1, 2, 3, 4, 5, 6, 7, 9]);
});
test('AC-2: 4-7 chars need word boundary', () => {
  assert.deepEqual(lineCase('Zorg', ['Zorg', 'zorg-api', 'ZorgClient', 'Zorgon', 'zorg2', 'myZorg', 'a zorg b', 'zorgclient']), [1, 2, 3, 6, 7]);
});
test('AC-2: trailing " *" makes it a substring match', () => {
  assert.deepEqual(lineCase('Zorg *', ['zorgclient', 'Zorgon', 'plain']), [1, 2]);
});
test('AC-2: 8+ chars are substring matches', () => {
  assert.deepEqual(lineCase('Quuxlandia', ['myquuxlandiasdk', 'nothing']), [1]);
});
test('AC-2: Turkish dotted/dotless i', () => {
  assert.deepEqual(lineCase('İzmirx', ['izmirx', 'İZMİRX', 'ızmirx', 'other']), [1, 2, 3]);
  assert.deepEqual(lineCase('izmirx', ['İzmirx', 'IZMIRX']), [1, 2]);
});
test('AC-2: invalid entries exit 2, only the index is printed', () => {
  for (const bad of ['abc', 'x'.repeat(65), 'Quux*bad', 'Quux/bad', 'a b']) {
    const r = run(mkRepo({ 'a.txt': 'x\n' }), { env: names('Quuxlandia', bad) });
    assert.equal(r.status, 2, bad);
    assert.ok(r.lines.some((l) => /liste#2\b/.test(l)));
    assert.ok(!r.out.includes('bad') && !r.out.includes('xxxx') && !r.out.includes('Quuxlandia'));
  }
});
test('AC-2: 1 MB single line finishes under 2 s', () => {
  const big = `${'zorgzorg '.repeat(120000)}\n`;
  const r = run(mkRepo({ 'big.txt': big }), { env: names('Quuxlandia', 'Zorgon') });
  assert.equal(r.status, 0);
  assert.ok(r.ms < 2000, `took ${r.ms} ms`);
});

// AC-3
const CANARY = /quuxlandia|foo[-. _]?bar|CONTENT-XYZ/i;
test('AC-3: no name, normalized form or line content in output', () => {
  const dir = mkRepo({
    'docs/kanit/quuxlandia-notes.txt': 'secret CONTENT-XYZ quuxlandia\n',
    'apps/Foo.Bar/a.ts': 'line1\nuses CONTENT-XYZ Foo Bar here\n',
    'src/b.ts': 'x quuxlandia y\n',
  });
  const r = run(dir, { env: names('Foo.Bar', 'Quuxlandia') });
  assert.equal(r.status, 1);
  assert.ok(!CANARY.test(r.out), 'canary leaked');
  assert.ok(r.lines.includes('isolation-gate: apps/[#1]/a.ts:2 kural=name liste#1'));
  assert.ok(r.lines.includes('isolation-gate: docs/kanit/[#2] kural=path'));
  assert.ok(r.lines.includes('isolation-gate: src/b.ts:1 kural=name liste#2'));
});
test('AC-3: unreadable list path and broken entry leak nothing', () => {
  const dir = mkRepo({ 'a.txt': 'x\n' });
  const r1 = run(dir, { env: { TABTAB_ISOLATION_NAMES_FILE: join(base, 'nope', 'quuxlandia-list') } });
  assert.equal(r1.status, 2);
  assert.ok(!/quuxlandia|nope|ENOENT|at /i.test(r1.out));
  const r2 = run(dir, { env: names('Quux*bad') });
  assert.equal(r2.status, 2);
  assert.ok(!/bad|Quux/.test(r2.out));
});
test('AC-3: hostile file names are escaped, no line starts with ::', () => {
  const dir = mkRepo({ 'specs/::stop-commands::x': 'a\n', 'specs/p%q\rr.txt': 'a\n', 'specs/l\nf.txt': 'a\n' });
  const r = run(dir);
  assert.equal(r.status, 1);
  assert.ok(!r.out.includes('::'));
  assert.ok(r.out.includes('specs/:%3Astop-commands:%3Ax'));
  assert.ok(r.out.includes('specs/p%25q%0Dr.txt'));
  assert.ok(r.out.includes('specs/l%0Af.txt'));
  assert.ok(!r.out.includes('\r'));
});

// AC-4
test('AC-4: priority env > FILE > local file', () => {
  const dir = mkRepo({ 'a.txt': 'alphaname\n', 'b.txt': 'bravoname\n', 'c.txt': 'charlieN\n' });
  writeFileSync(join(dir, '.isolation-names.local'), '# c\ncharlieN\n');
  writeFileSync(join(base, `f${seq}.txt`), 'bravoname\r\n');
  const file = join(base, `f${seq}.txt`);
  const hit = (env) => ['a.txt', 'b.txt', 'c.txt'].filter((p) => hits(run(dir, { env }), p).length);
  assert.deepEqual(hit({ ...names('alphaname'), TABTAB_ISOLATION_NAMES_FILE: file }), ['a.txt']);
  assert.deepEqual(hit({ TABTAB_ISOLATION_NAMES_FILE: file }), ['b.txt']);
  assert.deepEqual(hit({}), ['c.txt']);
  assert.deepEqual(hit({ ...names('  \n\t'), TABTAB_ISOLATION_NAMES_FILE: file }), ['b.txt']);
});
test('AC-4: no / empty / blank list: strict 3, otherwise warning and 0', () => {
  const dir = mkRepo({ 'a.txt': 'x\n' });
  for (const env of [{}, names(''), names('  \n \t')]) {
    assert.equal(run(dir, { args: ['--strict'], env }).status, 3);
    const r = run(dir, { env });
    assert.equal(r.status, 0);
    assert.ok(r.lines.some((l) => l.includes('uyarı')));
  }
  assert.equal(run(mkRepo({ 'specs/a.txt': 'x\n' })).status, 1, 'general rules still run without a list');
});
test('AC-4: comment-only list exits 2; comments, blanks and CRLF are ignored', () => {
  const dir = mkRepo({ 'a.txt': 'zorgonly\n' });
  assert.equal(run(dir, { env: names('# nothing', '', '# more') }).status, 2);
  const r = run(dir, { env: { TABTAB_ISOLATION_NAMES: '# c\r\n\r\nZorgonly\r\n' } });
  assert.equal(r.status, 1);
  assert.deepEqual(hits(r, 'a.txt'), [1]);
  assert.ok(r.lines.includes('isolation-gate: a.txt:1 kural=name liste#1'));
});

// AC-5
test('AC-5: spaces, newlines and unicode in file names', () => {
  const dir = mkRepo({ 'a b/ç ü.txt': 'x quuxlandia\n', 'nl\nname.txt': 'quuxlandia\n' });
  const r = run(dir, { env: names('Quuxlandia') });
  assert.equal(r.status, 1);
  assert.deepEqual(hits(r, 'a b/ç ü.txt'), [1]);
  assert.deepEqual(hits(r, 'nl%0Aname.txt'), [1]);
});
test('AC-5: symlink target scanned, not followed; submodule path only; deleted skipped', () => {
  const outside = join(base, `outside${seq}.txt`);
  writeFileSync(outside, 'quuxlandia\n');
  const dir = mkRepo({ 'gone.txt': 'x\n' });
  symlinkSync(`../outside${seq}.txt`, join(dir, 'ok-link'));
  symlinkSync('../quuxlandia-target', join(dir, 'bad-link'));
  git(dir, 'update-index', '--add', '--cacheinfo', `160000,${'a'.repeat(40)},vendor/sub`);
  git(dir, 'add', '-A');
  rmSync(join(dir, 'gone.txt'));
  const r = run(dir, { env: names('Quuxlandia') });
  assert.equal(r.status, 1);
  assert.deepEqual(hits(r, 'bad-link'), [1]);
  assert.ok(!r.out.includes('ok-link:'));
  assert.ok(!r.out.includes('vendor/sub'));
  assert.ok(r.lines.some((l) => /atlandı .*silinmiş=1/.test(l)));
  const r2 = run(mkRepo({ 'x.txt': 'a\n' }), { env: names('Quuxlandia') });
  assert.equal(r2.status, 0);
});
test('AC-5: NUL and >5 MB files skip content, path still scanned, counts printed', () => {
  const dir = mkRepo({
    'bin.dat': Buffer.from('a\0 quuxlandia\n'),
    'huge.txt': `${'y'.repeat(99)}\n`.repeat(55000) + 'quuxlandia\n',
    'quuxlandia-bin.dat': Buffer.from('\0'),
  });
  const r = run(dir, { env: names('Quuxlandia') });
  assert.equal(r.status, 1);
  assert.ok(r.lines.includes('isolation-gate: [#1] kural=name liste#1'));
  assert.equal(hits(r, 'bin.dat').length + hits(r, 'huge.txt').length, 0);
  assert.ok(r.lines.some((l) => /atlandı binary=2 büyük=1 silinmiş=0/.test(l)));
});

// AC-6, AC-8
test('AC-6: this repo passes without --strict; local list file is ignored by git and rejected if tracked', () => {
  assert.equal(run(REPO_ROOT).status, 0);
  assert.equal(git(REPO_ROOT, 'check-ignore', '.isolation-names.local').status, 0);
  const r = run(mkRepo({ '.isolation-names.local': 'Quuxlandia\n' }));
  assert.equal(r.status, 1);
  assert.ok(r.lines.includes('isolation-gate: .isolation-names.local kural=file'));
});

// AC-7: static checks on the workflow file (no YAML parser: Node built-ins only)
test('AC-7: isolation.yml is hardened and strict', () => {
  const y = readFileSync(join(REPO_ROOT, '.github/workflows/isolation.yml'), 'utf8');
  assert.match(y, /^ {2}isolation-gate:\s*$/m, 'job name');
  const on = y.slice(y.indexOf('\non:'), y.indexOf('\npermissions:'));
  assert.match(on, /push:\s*\n\s+branches: \[main, test, dev\]/);
  assert.match(on, /pull_request:\s*\n\s+branches: \[main, test, dev\]/);
  assert.ok(!/pull_request_target/.test(y));
  assert.match(y, /^permissions:\s*\n {2}contents: read\s*$/m);
  assert.match(y, /timeout-minutes: 5\b/);
  assert.match(y, /actions\/checkout@[0-9a-f]{40}\s+# v\d/);
  assert.match(y, /persist-credentials: false/);
  const uses = y.split('\n').filter((l) => /^\s*-?\s*uses:/.test(l));
  assert.ok(uses.length >= 1);
  for (const l of uses) assert.match(l, /uses: [\w./-]+@[0-9a-f]{40} +# v\d+/, l);
  const secretLines = y.split('\n').filter((l) => l.includes('secrets.'));
  assert.equal(secretLines.length, 1);
  const gateStep = y.slice(y.indexOf('node scripts/isolation-gate.mjs'));
  assert.ok(gateStep.includes('node scripts/isolation-gate.mjs --strict'));
  assert.ok(gateStep.indexOf('secrets.') > 0 && gateStep.indexOf('env:') > 0 && gateStep.indexOf('env:') < gateStep.indexOf('secrets.'));
  const calls = y.split('\n').filter((l) => /isolation-gate\.mjs(?!\.test)/.test(l) && !/\.test\.mjs/.test(l));
  for (const l of calls) assert.ok(l.includes('--strict'), 'gate call without --strict');
  assert.ok(y.includes('node --test scripts/isolation-gate.test.mjs'));
  assert.ok(!/e2e|playwright/i.test(y));
});

// AC-8: the doc is Turkish and mentions the CEO steps; it passes the gate through the repo-wide scan above.
test('AC-8: docs/yalitim-kapisi.md covers CEO steps, outside contributors and the optional pre-push example', () => {
  const d = readFileSync(join(REPO_ROOT, 'docs/yalitim-kapisi.md'), 'utf8');
  for (const k of ['TABTAB_ISOLATION_NAMES', '.isolation-names.local', 'TABTAB_ISOLATION_NAMES_FILE', '--strict', 'pre-push', 'isolation-gate']) assert.ok(d.includes(k), k);
  assert.match(d, /dış katkı/i);
});

// Fix round 1
test('F-1: forbidden dirs match case-insensitively; migrations exemption stays exact', () => {
  const files = { 'Specs/a.txt': 'a\n', 'DOCS/Kanit/x.txt': 'a\n', '.Agency/x.txt': 'a\n', 'Apps/Server/Migrations/0001.sql': 'a\n', 'apps/server/migrations/0002.sql': 'a\n' };
  const r = run(mkRepo(files));
  assert.equal(r.status, 1);
  for (const p of ['Specs/a.txt', 'DOCS/Kanit/x.txt', '.Agency/x.txt']) assert.ok(r.lines.includes(`isolation-gate: ${p} kural=path`), p);
  assert.ok(r.lines.includes('isolation-gate: Apps/Server/Migrations/0001.sql kural=file'));
  assert.ok(!r.out.includes('0002.sql'));
});
test('F-2: run from a subdirectory scans the whole repo and uses the root list', () => {
  const dir = mkRepo({ 'top.txt': 'quuxlandia\n', 'specs/s.txt': 'a\n', 'sub/deep/ok.txt': 'x\n' });
  const cwd = join(dir, 'sub', 'deep');
  const r = run(cwd, { env: names('Quuxlandia') });
  assert.equal(r.status, 1);
  assert.deepEqual(hits(r, 'top.txt'), [1]);
  assert.ok(r.lines.includes('isolation-gate: specs/s.txt kural=path'));
  writeFileSync(join(dir, '.isolation-names.local'), 'Quuxlandia\n');
  assert.deepEqual(hits(run(cwd), 'top.txt'), [1]);
});
test('F-2: outside a git repo exits 2 with a fixed message', () => {
  const r = run(join(base, 'home'));
  assert.equal(r.status, 2);
  assert.ok(!r.out.includes(base));
});
