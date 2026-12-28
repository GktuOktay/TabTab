// spec-0030 REQ-7 / Ek E: sayacın kendi testi. Her durum geçici bir git deposunda koşar; gerçek depoya dokunmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const SCRIPT = join(import.meta.dirname, 'count-tests.ts');
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
const FILE = 'apps/x/a.test.ts';
const LIST = 'scripts/test-tabani.json';
const BASE_SRC = `import { describe, expect, it } from 'vitest';
const HALLER = ['a', 'b', 'c'] as const;
describe('d', () => {
  it('bir', () => { expect(1).toBe(1); expect.assertions(1); });
  it('iki', () => { expect(2).toBe(2); });
  it.each([[1], [2], [3]])('satır %s', (n) => { expect(n).toBeTruthy(); });
  for (const h of HALLER) {
    it(h, () => { expect(h).toBeTruthy(); });
  }
});
`;
const OLD = { path: 'apps/x/eski.test.ts', reason: 'eski biçimli kayıt' };
const rec = (o = {}) => ({ path: FILE, reason: 'gerekçe', ...o });
const list = (...changed) => JSON.stringify({ changed });
const without = (...parts) => parts.reduce((s, p) => { assert.ok(s.includes(p), p); return s.replace(p, ''); }, BASE_SRC);
const IKI = `  it('iki', () => { expect(2).toBe(2); });\n`;
const NO_IKI = without(IKI);
const IKI_REC = { tests: 1, expects: 1 };

function repo(t, files = { [FILE]: BASE_SRC, [LIST]: list(OLD) }) {
  const dir = mkdtempSync(join(tmpdir(), 'sayac-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', a, { cwd: dir, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  const write = (f) => {
    for (const [p, body] of Object.entries(f)) {
      if (body === null) { rmSync(join(dir, p)); continue; }
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), body);
    }
  };
  const commit = (f) => { write(f); git('add', '--all'); git('commit', '-q', '--allow-empty', '-m', 'c'); return git('rev-parse', 'HEAD'); };
  git('init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.invalid'], ['commit.gpgsign', 'false'], ['core.hooksPath', '/dev/null']]) git('config', k, v);
  commit(files);
  const check = (base = 'HEAD') => {
    const r = spawnSync(process.execPath, [SCRIPT, '--check', '--base', base], { cwd: dir, env, encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  return { git, write, commit, check };
}

const is = (r, code, re) => { assert.equal(r.code, code, r.out); if (re) assert.match(r.out, re); };

// Tek değişiklik, taban HEAD: kırmızı durumlar.
const added = (line) => BASE_SRC.replace(IKI, IKI + line);
for (const [ad, src, re] of [
  ['silinen it', without(`  it('iki', () => { expect(2).toBe(2); });`).replace('describe(\'d\', () => {', 'describe(\'d\', () => {\n  expect(2).toBe(2);'), /tests/],
  ['silinen expect', without(' expect.assertions(1);'), /expects/],
  ['.each tablosundan silinen satır', without(', [3]'), /rows/],
  ['içinde it olan döngünün dizisinden silinen eleman', without(", 'c'"), /rows/],
  ['eklenen it.skip', added("  it.skip('s', () => {});\n"), /skips/],
  ['eklenen describe.skip', added("  describe.skip('s', () => {});\n"), /skips/],
  ['eklenen describe.only', added("  describe.only('s', () => {});\n"), /skips/],
  ['eklenen it.todo', added("  it.todo('s');\n"), /skips/],
  ['eklenen it.skipIf', added("  it.skipIf(true)('s', () => {});\n"), /skips/],
  ['eklenen it.runIf', added("  it.runIf(false)('s', () => {});\n"), /skips/],
  ['silinen dosya', null, /tests/],
]) {
  test(`çıkış 1: ${ad}`, (t) => {
    const r = repo(t);
    r.write({ [FILE]: src });
    is(r.check(), 1, re);
  });
}

test('çıkış 1: kayıttaki sayıdan bir fazla düşüş', (t) => {
  const r = repo(t);
  r.write({ [FILE]: without(IKI, ' expect.assertions(1);'), [LIST]: list(OLD, rec(IKI_REC)) });
  is(r.check(), 1, /expects/);
});
test('çıkış 1: daha önce birleşmiş kayda dayanan düşüş', (t) => {
  const r = repo(t, { [FILE]: BASE_SRC, [LIST]: list(rec(IKI_REC)) });
  r.write({ [FILE]: NO_IKI });
  is(r.check(), 1, /tests/);
});
test('çıkış 1: birleşmiş kaydın ikinci kopyasına dayanan düşüş', (t) => {
  const r = repo(t, { [FILE]: BASE_SRC, [LIST]: list(rec(IKI_REC)) });
  // Alan sırası ve yazılmayan sayı yerine 0 yazmak kaydı yeni yapmaz.
  r.write({ [FILE]: NO_IKI, [LIST]: list(rec(IKI_REC), { rows: 0, expects: 1, tests: 1, reason: 'gerekçe', path: FILE }) });
  is(r.check(), 1, /tests/);
});
test('çıkış 1: değiştirilmiş eski kayıt', (t) => {
  const r = repo(t);
  r.write({ [LIST]: list({ ...OLD, tests: 5 }) });
  is(r.check(), 1, /eski kayıt/);
});
test('çıkış 1: silinmiş eski kayıt', (t) => {
  const r = repo(t);
  r.write({ [LIST]: list() });
  is(r.check(), 1, /eski kayıt/);
});
test('çıkış 1: yalnız eski biçimli kayda dayanan düşüş', (t) => {
  const r = repo(t);
  r.write({ [FILE]: NO_IKI, [LIST]: list(OLD, rec()) });
  is(r.check(), 1, /tests/);
});
test('çıkış 1: boş gerekçe ya da eksi sayı', (t) => {
  const r = repo(t);
  r.write({ [LIST]: list(OLD, rec({ reason: ' ' })) });
  is(r.check(), 1, /geçersiz kayıt/);
  r.write({ [LIST]: list(OLD, rec({ tests: -1 })) });
  is(r.check(), 1, /geçersiz kayıt/);
});
test('çıkış 1: bulunamayan taban', (t) => {
  const r = repo(t);
  is(r.check('origin/yok'), 1, /taban bulunamadı/);
});
test('çıkış 1: sıfır commit taban', (t) => {
  const r = repo(t);
  is(r.check('0'.repeat(40)), 1, /taban bulunamadı/);
});
test('çıkış 1: boş ya da tire ile başlayan taban', (t) => {
  const r = repo(t);
  is(r.check(''), 1, /--base/);
  is(r.check('--all'), 1, /--base/);
});

test('çıkış 0: değişiklik yok', (t) => {
  is(repo(t).check(), 0);
});
test('çıkış 0: eklenen test', (t) => {
  const r = repo(t);
  r.write({ [FILE]: added("  it('üç', () => { expect(3).toBe(3); });\n"), 'packages/y/b.test.tsx': "it('y', () => {});\n" });
  is(r.check(), 0);
});
test('çıkış 0: tam kayıtlı düşüş', (t) => {
  const r = repo(t);
  r.write({ [FILE]: NO_IKI, [LIST]: list(OLD, rec(IKI_REC)) });
  is(r.check(), 0);
});
test('çıkış 0: tabanda eski biçimli test-tabani.json', (t) => {
  const r = repo(t, { [FILE]: BASE_SRC, [LIST]: JSON.stringify({ baseline: { [FILE]: 99 }, baselineTotal: 99, current: {}, changed: [OLD] }) });
  r.write({ [LIST]: list(OLD) });
  is(r.check(), 0);
});

// dev'de bir it silinmiş (eski biçimli E kaydıyla), dev -> test -> main yükseltilir.
function promotion(t, ...devRecords) {
  const r = repo(t);
  r.git('branch', 'test');
  r.git('switch', '-q', '-c', 'dev');
  r.commit({ [FILE]: NO_IKI, [LIST]: list(OLD, rec({ reason: 'eski biçimli E' }), ...devRecords) });
  const step = (target, source) => {
    r.git('switch', '-q', '-c', `yukselt-${target}`, target);
    r.git('merge', '-q', '--no-ff', '--no-edit', source);
    const result = r.check(target);
    r.git('switch', '-q', target);
    r.git('merge', '-q', '--ff-only', `yukselt-${target}`);
    return result;
  };
  return { ...r, step };
}
test('çıkış 0: eski biçimli kayıt ve geçiş kaydıyla dev -> test -> main yükseltmesi', (t) => {
  const r = promotion(t, rec(IKI_REC));
  is(r.step('test', 'dev'), 0);
  is(r.step('main', 'test'), 0);
});
test('çıkış 1: geçiş kaydı olmayan yükseltme', (t) => {
  is(promotion(t).step('test', 'dev'), 1, /tests/);
});
test("çıkış 0: hotfix kaydının dev'e eşitlenmesi ve ardından main'e yükseltme", (t) => {
  const H = { path: 'apps/x/h.test.ts', tests: 1, reason: 'hotfix H' };
  const B = rec({ ...IKI_REC, reason: 'B' });
  const r = repo(t, { [FILE]: BASE_SRC, 'apps/x/h.test.ts': "it('h', () => {});\n", [LIST]: list(OLD) });
  r.git('switch', '-q', '-c', 'dev');
  r.commit({ [FILE]: NO_IKI, [LIST]: list(OLD, B) });
  r.git('switch', '-q', 'main');
  r.commit({ 'apps/x/h.test.ts': '', [LIST]: list(OLD, H) });
  r.git('switch', '-q', '-c', 'esitle', 'dev');
  r.git('merge', '-q', '--no-ff', '--no-commit', '-s', 'ours', 'main');
  r.commit({ 'apps/x/h.test.ts': '', [LIST]: list(OLD, B, H) });
  is(r.check('dev'), 0);
  r.git('switch', '-q', '-c', 'yukselt', 'main');
  r.git('merge', '-q', '--no-ff', '--no-commit', '-s', 'ours', 'esitle');
  r.commit({ [FILE]: NO_IKI, [LIST]: list(OLD, B, H) });
  is(r.check('main'), 0);
});
test('çıkış 0: hesaplanan döngü adıyla listelenir', (t) => {
  const r = repo(t);
  r.write({ 'apps/x/c.test.ts': "for (const s of build()) {\n  it(s, () => {});\n}\n" });
  is(r.check(), 0, /sayılamayan[\s\S]*apps\/x\/c\.test\.ts:1/);
});
