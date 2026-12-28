// spec-0018 AC-15: yük testi yalıtımı, eşikler, çıkış kodları, temizlik ve statik kontroller. Çalıştırma: `node --test scripts/load/load.test.mjs` (ya da `npm run test:scripts`).
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHILD_ENV_KEYS, EXIT, HERE, IsolationError, REPO, THRESHOLDS, assertInside, buildChildEnv, cleanup, evaluate, exitCode, makeSandbox, pct, writeP95 } from './lib.mjs'
import { SCALES } from './seed.mjs'

const RUN = join(HERE, 'run.mjs')
const scratch = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), 'load-test-')))
test.after(() => rmSync(scratch, { recursive: true, force: true }))

test('eşikler spec §9 ile aynı', () => {
  assert.deepEqual(THRESHOLDS.p95Ms, {
    questions_list: 50, counters: 20, dashboard: 250, projects_summary: 100, issues_list: 50, issues_by_status: 50,
    questions_text_filter: 500, search_common: 300, healthz_during_search: 350, doc_links: 100,
    // spec 0020 CB-4 ve CB-7
    audit_page: 100, audit_actor: 100, audit_search: 300, audit_rare_action: 500, audit_facets: 50, audit_facets_first: 1500, healthz_during_audit_verify: 350, search_one_letter: 300,
  })
  assert.equal(THRESHOLDS.warmup, 1)
  assert.ok(THRESHOLDS.minSamples >= 20)
  assert.equal(THRESHOLDS.maxLoadPerCore, 1.5)
})

test('tohum ölçeği: 50 proje / 10 arşivli / 250 bin soru / 250 bin iş / >=5000 kelime', () => {
  assert.deepEqual({ ...SCALES.full }, { projects: 50, archived: 10, questions: 250000, issues: 250000, comments: 250000, words: 5000, audit: 500000 })
  assert.ok(SCALES.small.questions < 10000)
  assert.ok(SCALES.small.audit > 0 && SCALES.small.audit < 20000)
})

test('yalıtım: sandbox dışındaki dizin reddedilir (mutlak, .., symlink)', () => {
  const sb = makeSandbox()
  try {
    assert.equal(assertInside(sb.root, join(sb.root, 'data', 'yeni', 'dosya.db')), join(sb.root, 'data', 'yeni', 'dosya.db'))
    assert.throws(() => assertInside(sb.root, scratch), IsolationError)
    assert.throws(() => assertInside(sb.root, '/etc'), IsolationError)
    assert.throws(() => assertInside(sb.root, join(sb.root, '..', 'baska')), IsolationError)
    const link = join(sb.dirs.data, 'kacis')
    symlinkSync(scratch, link)
    assert.throws(() => assertInside(sb.root, join(link, 'x.db')), IsolationError)
    for (const k of ['TABTAB_DATA_DIR', 'TABTAB_DB_FILE', 'TABTAB_FILES_DIR', 'TABTAB_TRANSFER_DIR', 'TABTAB_ANCHOR_SPOOL_DIR', 'TABTAB_ANCHORS_DIR', 'TABTAB_BACKUP_DIR', 'TABTAB_GIT_ROOT']) {
      assert.throws(() => buildChildEnv({ root: sb.root, port: 4000, overrides: { [k]: join(scratch, 'disarida') } }), IsolationError, k)
    }
    assert.throws(() => buildChildEnv({ root: sb.root, port: 4000, overrides: { TABTAB_SMTP_HOST: 'x' } }), IsolationError)
    assert.throws(() => buildChildEnv({ root: sb.root, port: 4000, overrides: { HOST: '0.0.0.0' } }), IsolationError)
  } finally {
    cleanup(sb.root)
  }
})

test('yalıtım: devralınan ortam çocuğa sızmaz; dev login ve hız sınırı yalnız çocukta', () => {
  const sb = makeSandbox()
  const saved = { ...process.env }
  Object.assign(process.env, {
    GITHUB_TOKEN: 'gizli-1', TABTAB_SMTP_HOST: 'smtp.example', TABTAB_NTFY_TOPIC: 'konu', TABTAB_PENPOT_TOKEN: 'gizli-2', TABTAB_GITHUB_TOKEN_FILE: '/x', AWS_SECRET_ACCESS_KEY: 'gizli-3',
    TABTAB_DATA_DIR: '/canli/veri', NODE_OPTIONS: '--inspect', PATH: '/usr/bin',
  })
  try {
    const env = buildChildEnv({ root: sb.root, port: 4321 })
    for (const k of Object.keys(env)) assert.ok(CHILD_ENV_KEYS.includes(k), `izin listesi dışı: ${k}`)
    assert.ok(!Object.keys(env).some((k) => /SMTP|NTFY|GITHUB|PENPOT|AWS|TOKEN|NODE_OPTIONS|^PATH$/.test(k)))
    assert.ok(!Object.values(env).some((v) => /gizli|smtp\.example|\/canli\/veri|--inspect/.test(v)))
    assert.equal(env.HOST, '127.0.0.1')
    assert.equal(env.NODE_ENV, 'development')
    assert.equal(env.TABTAB_JOBS, 'off')
    assert.equal(env.TABTAB_DIGEST, 'off')
    assert.equal(env.TABTAB_GIT_EXECUTOR, 'fake')
    assert.equal(env.TABTAB_DEV_LOGIN, '1')
    assert.equal(env.TABTAB_CEO_RATE_PER_MIN, '100000')
    assert.equal(env.PORT, '4321')
    for (const k of ['TABTAB_DATA_DIR', 'TABTAB_DB_FILE', 'TABTAB_FILES_DIR', 'TABTAB_TRANSFER_DIR', 'TABTAB_ANCHOR_SPOOL_DIR', 'TABTAB_ANCHORS_DIR', 'TABTAB_BACKUP_DIR', 'TABTAB_GIT_ROOT', 'HOME', 'TMPDIR']) assertInside(sb.root, env[k])
    // ebeveyn ortamına dokunulmadı
    assert.equal(process.env.TABTAB_DEV_LOGIN, saved.TABTAB_DEV_LOGIN)
    assert.equal(process.env.TABTAB_CEO_RATE_PER_MIN, saved.TABTAB_CEO_RATE_PER_MIN)
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
    Object.assign(process.env, saved)
    cleanup(sb.root)
  }
})

test('çıkış kodları: 0 geçti, 1 eşik aşıldı, 2 geçersiz koşu', () => {
  const ok = evaluate([{ name: 'a', threshold: 'counters', p95: 19.9, errors: 0 }, { name: 'b', p95: 9999 }])
  assert.equal(exitCode({ rows: ok, loadPerCore: 0.3 }), EXIT.PASS)
  assert.equal(exitCode({ rows: evaluate([{ name: 'a', threshold: 'counters', p95: 20.1 }]), loadPerCore: 0.3 }), EXIT.THRESHOLD)
  assert.equal(exitCode({ rows: evaluate([{ name: 'a', threshold: 'counters', p95: NaN }]), loadPerCore: 0.3 }), EXIT.THRESHOLD)
  assert.equal(exitCode({ rows: ok, loadPerCore: 1.51 }), EXIT.INVALID)
  assert.equal(exitCode({ rows: evaluate([{ name: 'a', threshold: 'counters', p95: 99 }]), loadPerCore: 2 }), EXIT.INVALID) // geçersiz koşu eşik aşımından önce gelir
  assert.equal(exitCode({ rows: ok, loadPerCore: 1.5 }), EXIT.PASS)
  assert.equal(pct([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 10)
  assert.equal(pct(Array.from({ length: 20 }, (_, i) => i + 1), 0.95), 19)
})

test('yük çekirdek başına 1,5 üstündeyse çıkış 2; sandbox açılmaz', () => {
  const r = spawnSync(process.execPath, [RUN, '--scale=small', '--assume-load-per-core=9', `--report=${join(scratch, 'x.md')}`], { encoding: 'utf8' })
  assert.equal(r.status, EXIT.INVALID)
  assert.ok(!r.stdout.includes('sandbox:'))
  assert.ok(!existsSync(join(scratch, 'x.md')))
})

test('küçük ölçekli uçtan uca koşu: çıkış 0, rapor yazıldı, sandbox ve çocuk süreç temizlendi', { timeout: 180000 }, () => {
  const report = join(scratch, 'rapor.md')
  const r = spawnSync(process.execPath, [RUN, '--scale=small', '--assume-load-per-core=0.1', '--mixed-seconds=2', `--report=${report}`], { encoding: 'utf8', timeout: 170000 })
  assert.equal(r.status, EXIT.PASS, r.stdout + r.stderr)
  const root = /sandbox: (\S+)/.exec(r.stdout)?.[1]
  assert.ok(root)
  assert.ok(!existsSync(root), 'sandbox silinmeli')
  const md = readFileSync(report, 'utf8')
  assert.match(md, /Baş commit: `[0-9a-f]{40}`/)
  assert.match(md, /Makine: /)
  assert.match(md, /healthz_during_search/)
  for (const n of ['audit_page', 'audit_actor', 'audit_search', 'audit_rare_action', 'audit_facets_first', 'audit_facets ', 'healthz_during_audit_verify', 'search_one_letter', 'search_two_words_one_letter', 'audit_verify_full']) assert.ok(md.includes('| ' + n.trim() + ' |'), n)
  assert.match(md, /Denetim tohumu: \d+ satır, geçerli zincir/)
  assert.match(md, /Tek harf \(CB-7\)/)
  assert.match(md, /Karma koşu \(10 istemci/)
  for (const m of r.stdout.matchAll(/server pid: (\d+) 127\.0\.0\.1:(\d+)/g)) assert.throws(() => process.kill(Number(m[1]), 0), /ESRCH/)
})

test('SIGTERM: sandbox silinir, çocuk süreç ölür, çıkış 143', { timeout: 120000 }, async () => {
  const p = spawn(process.execPath, [RUN, '--scale=small', '--assume-load-per-core=0.1', `--report=${join(scratch, 'kesik.md')}`], { stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  p.stdout.on('data', (d) => { out += d })
  for (let i = 0; i < 240 && !/server pid: \d+/.test(out); i++) await new Promise((r) => setTimeout(r, 250))
  const pid = Number(/server pid: (\d+)/.exec(out)?.[1])
  const root = /sandbox: (\S+)/.exec(out)?.[1]
  assert.ok(pid && root, out)
  assert.ok(existsSync(root))
  // Sunucu hazır olmadan kesilirse, öldürülmese de silinen sandbox yüzünden kendi çıkar ve test bunu göremez.
  const port = /server pid: \d+ 127\.0\.0\.1:(\d+)/.exec(out)?.[1]
  let ready = false
  for (let i = 0; i < 240 && !ready; i++) {
    ready = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok, () => false)
    if (!ready) await new Promise((r) => setTimeout(r, 250))
  }
  assert.ok(ready, out)
  const exited = new Promise((r) => p.on('exit', (code) => r(code)))
  p.kill('SIGTERM')
  assert.equal(await exited, 143)
  assert.ok(!existsSync(root), 'sandbox silinmeli')
  // run.mjs SIGKILL sonrası hemen çıkar; yetim kalan çocuğu init henüz toplamamış olabilir, en çok ~5 sn bekle.
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid, 0) } catch { break }
    await new Promise((r) => setTimeout(r, 50))
  }
  assert.throws(() => process.kill(pid, 0), /ESRCH/)
})

// ---- statik kontroller (izlenen dosyalar) ----
const tracked = () => execFileSync('git', ['ls-files', '-z'], { cwd: REPO, encoding: 'utf8' }).split('\0').filter(Boolean).filter((f) => existsSync(join(REPO, f)))
const FORBIDDEN = /TABTAB_DEV_LOGIN|TABTAB_CEO_RATE_PER_MIN/

test('statik: .env örnekleri, compose dosyaları ve package.json dev login / yükseltilmiş hız sınırı ayarlamaz', () => {
  const files = tracked().filter((f) => /(^|\/)\.env([^/]*)$/.test(f) || /\.env(\.example)?$/.test(f) || /(^|\/)(docker-)?compose[^/]*\.ya?ml$/.test(f) || /(^|\/)package\.json$/.test(f))
  assert.ok(files.some((f) => f === 'package.json'))
  assert.ok(files.some((f) => /compose/.test(f)))
  assert.ok(files.some((f) => /\.env/.test(f)))
  for (const f of files) assert.ok(!FORBIDDEN.test(readFileSync(join(REPO, f), 'utf8')), `${f} yasak değişken içeriyor`)
})

test('statik: verify:quick, test betiği ve hızlı CI işi `npm run load` çağırmaz', () => {
  const pkgs = tracked().filter((f) => /(^|\/)package\.json$/.test(f))
  for (const f of pkgs) {
    const scripts = JSON.parse(readFileSync(join(REPO, f), 'utf8')).scripts ?? {}
    for (const [name, cmd] of Object.entries(scripts)) {
      if (f === 'package.json' && name === 'load') { assert.equal(cmd, 'node scripts/load/run.mjs'); continue }
      assert.ok(!/npm run load|scripts\/load\/run/.test(cmd), `${f} "${name}" yük testini çağırıyor`)
    }
  }
  // verify:quick zincirinin dolaylı çağrıları da dahil: alt betiklerin hiçbiri "load" adını taşımıyor
  const root = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).scripts
  const chain = new Set()
  const walk = (cmd) => { for (const m of cmd.matchAll(/npm run ([\w:-]+)/g)) { if (chain.has(m[1])) continue; chain.add(m[1]); if (root[m[1]]) walk(root[m[1]]) } }
  walk(root['verify:quick'])
  walk(root.test)
  assert.ok(!chain.has('load'))
  const wf = tracked().filter((f) => /^\.github\/workflows\/.+\.ya?ml$/.test(f))
  assert.ok(wf.some((f) => f.endsWith('ci.yml')))
  for (const f of wf) assert.ok(!/npm run load|scripts\/load\/run/.test(readFileSync(join(REPO, f), 'utf8')), `${f} yük testini çağırıyor`)
})

test('spec 0031: karma koşuda 5xx çıkış 1 verir, geçersiz koşu (2) önceliklidir', () => {
  const ok = { rows: [{ pass: true }], loadPerCore: 0.1 }
  assert.equal(exitCode({ ...ok, codes: { 200: 5, 201: 1, 409: 2, 412: 1 } }), EXIT.PASS)
  assert.equal(exitCode({ ...ok, codes: { 200: 5, 500: 1 } }), EXIT.THRESHOLD)
  assert.equal(exitCode({ ...ok, codes: { 503: 1 } }), EXIT.THRESHOLD)
  assert.equal(exitCode({ ...ok, loadPerCore: 99, codes: { 500: 1 } }), EXIT.INVALID)
})

test('spec 0031: karma koşunun yazma p95 satırı üç işlemi de yazar', () => {
  assert.equal(writeP95({ question_create: { p95: 12.34 }, question_answer: { p95: 5 } }), 'question_create 12.3 ms, question_answer 5.0 ms, issue_comment - ms')
})

test('spec 0031: run.mjs karma kodlarını çıkış koduna verir ve cevabın ön GET 5xx sayılır', () => {
  const src = readFileSync(RUN, 'utf8')
  assert.match(src, /exitCode\(\{ rows: evaluated, loadPerCore, codes: mixed\.codes \}\)/)
  assert.match(src, /if \(g\.status >= 500\) codes\[g\.status\]/)
  assert.match(src, /writeP95\(mixed\.per\)/)
})
