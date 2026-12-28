// `npm run load` (spec-0018 AC-13..15). Yalıtılmış çocuk sunucuda yük ölçümü. Hızlı CI'da ÇAĞRILMAZ.
// Çıkış: 0 geçti · 1 eşik aşıldı · 2 geçersiz koşu (yük çekirdek başına eşik üstü) · 130/143 SIGINT/SIGTERM ile kesildi · 3 beklenmeyen hata.
import { spawn, execFileSync } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, loadavg, totalmem, platform, release } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { EXIT, REPO, THRESHOLDS, buildChildEnv, cleanup, devLogin, evaluate, exitCode, freePort, makeSandbox, pct, request, writeP95 } from './lib.mjs'
import { SCALES, seedDatabase } from './seed.mjs'

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? '1'] }))
const scaleName = args.scale ?? 'full'
if (!SCALES[scaleName]) { console.error(`bilinmeyen --scale=${scaleName} (full|small)`); process.exit(EXIT.INVALID) }
const scale = SCALES[scaleName]
const reportPath = resolve(args.report ?? join(REPO, 'e2e/reports', scaleName === 'full' ? 'yuk-testi.md' : `yuk-testi-${scaleName}.md`))
const mixedSeconds = Number(args['mixed-seconds'] ?? (scaleName === 'full' ? 20 : 3))
const SAMPLES = 30 // >= thresholds.minSamples
const say = (m) => console.log(m)
const perCore = () => loadavg()[0] / cpus().length

// ---- 1. makine yükü (geçersiz koşu) ----
const startLoad = args['assume-load-per-core'] !== undefined ? Number(args['assume-load-per-core']) : perCore()
if (startLoad > THRESHOLDS.maxLoadPerCore) {
  say(`GEÇERSİZ KOŞU: yük/çekirdek ${startLoad.toFixed(2)} > ${THRESHOLDS.maxLoadPerCore}. Makineyi boşaltıp yeniden çalıştırın.`)
  process.exit(EXIT.INVALID)
}

// ---- 2. sandbox + çocuk ----
const sb = makeSandbox()
say(`sandbox: ${sb.root}`)
let child = null
const killChild = () => { try { if (child && child.exitCode === null) child.kill('SIGKILL') } catch { /* yok */ } }
process.on('exit', () => { killChild(); cleanup(sb.root) })
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.on(sig, () => { killChild(); cleanup(sb.root); process.exit(code) })

const port = await freePort() // config.ts PORT>=1 ister: port 0 yerine bağla-bırak
const env = buildChildEnv({ root: sb.root, port })
const logFile = join(sb.root, 'server.log')

async function startServer() {
  const fd = openSync(logFile, 'a')
  child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], { cwd: join(REPO, 'apps/server'), env, stdio: ['ignore', fd, fd] })
  closeSync(fd)
  say(`server pid: ${child.pid} 127.0.0.1:${port}`)
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`sunucu çıktı (${child.exitCode}): ${readFileSync(logFile, 'utf8').slice(-600)}`)
    const r = await request(port, 'GET', '/healthz')
    if (r.status === 200) return
    await new Promise((r2) => setTimeout(r2, 500))
  }
  throw new Error('sunucu 60 sn içinde hazır olmadı')
}
async function stopServer() {
  if (!child || child.exitCode !== null) return
  const done = new Promise((r) => child.once('exit', r))
  child.kill('SIGTERM')
  await Promise.race([done, new Promise((r) => setTimeout(r, 10000))])
  killChild()
}

let code = 3
try {
  // ---- 3. projeler (API), 4. tohum (SQL) ----
  await startServer()
  let auth = await devLogin(port)
  const projects = []
  const every = Math.floor(scale.projects / scale.archived)
  for (let i = 0; i < scale.projects; i++) {
    const pc = 'P' + String.fromCharCode(65 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26))
    const r = await request(port, 'POST', '/api/v1/projects', { ...auth, body: { code: pc, title: 'Proje ' + pc, startDate: '2026-01-01', targetDate: '2027-12-31' } })
    if (r.status !== 201) throw new Error(`proje açılamadı ${r.status} ${r.text().slice(0, 200)}`)
    projects.push({ id: JSON.parse(r.text()).id, code: pc, archived: i % every === every - 1 })
  }
  await stopServer()
  say(`tohum başlıyor (${scaleName}): ${scale.projects} proje (${scale.archived} arşivli), ${scale.questions} soru, ${scale.issues} iş`)
  const seeded = await seedDatabase(env.TABTAB_DB_FILE, projects, scale, say)
  const meta = seeded.meta
  await startServer()
  auth = await devLogin(port)
  say(`tek harf (CB-7): "${meta.oneLetter}" (${meta.oneLetterWords} farklı sözcüğe önek)`)

  // ---- 5. ölçüm ----
  const active = projects.filter((p) => !p.archived)
  const enc = encodeURIComponent
  let rot = 0
  const nextProj = () => active[rot++ % active.length]
  const W = meta.words
  const get = (p) => request(port, 'GET', p, auth)
  const rows = []
  async function measure(name, threshold, mk, extra = {}) {
    for (let i = 0; i < THRESHOLDS.warmup; i++) await get(mk())
    const lat = []
    const codes = {}
    let errors = 0
    let last
    for (let i = 0; i < SAMPLES; i++) {
      last = await get(mk())
      lat.push(last.ms)
      codes[last.status] = (codes[last.status] ?? 0) + 1
      if (last.status < 200 || last.status >= 300) errors++
    }
    let capped
    try { const j = JSON.parse(last.text()); if (j && typeof j === 'object' && 'capped' in j) capped = j.capped } catch { /* json değil */ }
    rows.push({ name, threshold, n: lat.length, p50: pct(lat, 0.5), p95: pct(lat, 0.95), max: Math.max(...lat), errors, codes, capped, ...extra })
    say(`${name.padEnd(28)} p50 ${rows.at(-1).p50.toFixed(1).padStart(8)} p95 ${rows.at(-1).p95.toFixed(1).padStart(8)} ms  ${errors ? 'HATA ' + JSON.stringify(codes) : ''}`)
  }
  // ---- denetim (spec 0020 CB-4). Sunucu tohumdan sonra yeni başladı: ilk facets isteği önbellek soğukken ölçülür (tek örnek) ----
  const A = meta.audit
  {
    const first = await get('/api/v1/audit/facets')
    rows.push({ name: 'audit_facets_first', threshold: 'audit_facets_first', n: 1, p50: first.ms, p95: first.ms, max: first.ms, errors: first.status === 200 ? 0 : 1, codes: { [first.status]: 1 } })
    say(`audit_facets_first           ${first.ms.toFixed(1)} ms`)
    const v = await get('/api/v1/audit/verify') // tam zincir (tohum geçerli mi): ok:true ve tüm satırlar
    const vj = JSON.parse(v.text())
    if (v.status !== 200 || vj.ok !== true || vj.checked < A.rows) throw new Error(`tohum zinciri geçersiz ya da eksik: ${v.status} ${v.text().slice(0, 200)}`)
    say(`audit_verify (tek, rapor)    ${v.ms.toFixed(0)} ms, ${vj.checked} satır, ok`)
    rows.push({ name: 'audit_verify_full', threshold: undefined, n: 1, p50: v.ms, p95: v.ms, max: v.ms, errors: 0, codes: { 200: 1 } })
  }
  await measure('audit_page', 'audit_page', () => '/api/v1/audit?limit=50')
  await measure('audit_actor', 'audit_actor', () => `/api/v1/audit?actor=${enc(A.actor)}&limit=50`)
  await measure('audit_search', 'audit_search', () => `/api/v1/audit?q=${enc(A.word)}&limit=50`)
  await measure('audit_rare_action', 'audit_rare_action', () => `/api/v1/audit?action=${A.rareAction}&limit=50`)
  await measure('audit_facets', 'audit_facets', () => '/api/v1/audit/facets')
  await measure('questions_list', 'questions_list', () => '/api/v1/questions?limit=50')
  await measure('questions_list_project', 'questions_list', () => `/api/v1/questions?project=${nextProj().code}&limit=50`)
  await measure('questions_list_open', 'questions_list', () => '/api/v1/questions?f.status=open&limit=50')
  await measure('counters', 'counters', () => '/api/v1/counters')
  await measure('dashboard', 'dashboard', () => '/api/v1/dashboard/summary')
  await measure('projects_summary', 'projects_summary', () => '/api/v1/projects/summary')
  await measure('issues_list', 'issues_list', () => '/api/v1/issues?limit=50')
  await measure('issues_list_project', 'issues_list', () => `/api/v1/issues?project=${nextProj().code}&limit=50`)
  await measure('issues_by_status', 'issues_by_status', () => '/api/v1/issues?f.status=doing&limit=50')
  await measure('doc_links', 'doc_links', () => `/api/v1/documents/${meta.docs[rot++ % meta.docs.length]}/links`)
  await measure('questions_text_common', 'questions_text_filter', () => `/api/v1/questions?f.q=${enc(W.common)}&limit=50`)
  await measure('questions_text_rare', 'questions_text_filter', () => `/api/v1/questions?f.q=${meta.rare}&limit=50`)
  await measure('search_rare', undefined, () => `/api/v1/search?q=${meta.rare}`)
  await measure('search_mid', undefined, () => `/api/v1/search?q=${enc(W.mid)}`)
  await measure('search_common', 'search_common', () => `/api/v1/search?q=${enc(W.common)}`)
  await measure('search_one_letter', 'search_one_letter', () => `/api/v1/search?q=${enc(meta.oneLetter)}`) // CB-7
  await measure('search_two_words_one_letter', undefined, () => `/api/v1/search?q=${enc(W.mid + ' ' + meta.oneLetter)}`) // yalnız rapor: iki sözcük, sonuncusu tek harf

  // /healthz p95 en yaygın kelime aranırken (AC-14)
  {
    const hz = []
    let hzErr = 0
    let stop = false
    const prober = (async () => {
      while (!stop) {
        const t = performance.now()
        const r = await request(port, 'GET', '/healthz')
        if (r.status !== 200) hzErr++
        hz.push(r.ms)
        const w = 20 - (performance.now() - t)
        if (w > 0) await new Promise((r2) => setTimeout(r2, w))
      }
    })()
    await new Promise((r2) => setTimeout(r2, 100))
    const t0 = performance.now()
    let searches = 0
    while (searches < 10 || performance.now() - t0 < 3000) { await get(`/api/v1/search?q=${enc(W.common)}`); searches++ }
    stop = true
    await prober
    rows.push({ name: 'healthz_during_search', threshold: 'healthz_during_search', n: hz.length, p50: pct(hz, 0.5), p95: pct(hz, 0.95), max: Math.max(...hz), errors: hzErr, codes: {}, searches })
    say(`healthz_during_search        p95 ${pct(hz, 0.95).toFixed(1)} ms (${hz.length} örnek, ${searches} arama)`)
  }
  // /healthz p95 tam zincir doğrulanırken (CB-4): doğrulama işçide koşar, ana iş parçacığı serbest kalmalı
  {
    const hz = []
    let hzErr = 0
    let stop = false
    const prober = (async () => {
      while (!stop) {
        const t = performance.now()
        const r = await request(port, 'GET', '/healthz')
        if (r.status !== 200) hzErr++
        hz.push(r.ms)
        const w = 20 - (performance.now() - t)
        if (w > 0) await new Promise((r2) => setTimeout(r2, w))
      }
    })()
    await new Promise((r2) => setTimeout(r2, 100))
    let verifies = 0
    let verifyBad = 0
    const t0 = performance.now()
    while (verifies < 2 || performance.now() - t0 < 3000) {
      const v = await get('/api/v1/audit/verify')
      verifies++
      if (v.status !== 200 || JSON.parse(v.text()).ok !== true) verifyBad++
    }
    stop = true
    await prober
    rows.push({ name: 'healthz_during_audit_verify', threshold: 'healthz_during_audit_verify', n: hz.length, p50: pct(hz, 0.5), p95: pct(hz, 0.95), max: Math.max(...hz), errors: hzErr + verifyBad, codes: {}, searches: verifies })
    say(`healthz_during_audit_verify  p95 ${pct(hz, 0.95).toFixed(1)} ms (${hz.length} örnek, ${verifies} doğrulama)`)
  }
  const evaluated = evaluate(rows).map((r) => (r.errors > 0 ? { ...r, pass: false } : r))

  // ---- 6. karma koşu (10 istemci; p95 eşiksiz; 5xx çıkış 1) ----
  const mixed = await (async () => {
    const C = 10
    const per = {}
    const codes = {}
    let total = 0
    let openIdx = 0
    const pick = (a) => a[Math.floor(Math.random() * a.length)]
    const createQ = () => ['POST', '/api/v1/questions', { projectId: pick(active).id, title: 'Yük testi sorusu ' + Math.random().toString(36).slice(2), body: 'gövde', options: [{ label: 'A' }, { label: 'B' }] }]
    const answerQ = () => { const o = meta.open[openIdx++]; return o ? ['ANSWER', o[0], o[1]] : createQ() } // her açık soru en çok bir kez
    const W2 = [['questions_list', 12, () => ['GET', '/api/v1/questions?limit=50']], ['question_detail', 18, () => ['GET', `/api/v1/questions/${pick(meta.questions)}`]], ['dashboard', 5, () => ['GET', '/api/v1/dashboard/summary']], ['counters', 6, () => ['GET', '/api/v1/counters']], ['issues_list', 8, () => ['GET', '/api/v1/issues?limit=50']], ['search_rare', 4, () => ['GET', `/api/v1/search?q=${meta.rare}`]], ['question_create', 8, createQ], ['question_answer', 5, answerQ], ['issue_comment', 3, () => ['POST', `/api/v1/issues/${pick(meta.issues)}/comments`, { text: 'yük testi yorumu' }]]]
    const tot = W2.reduce((s, x) => s + x[1], 0)
    const choose = () => { let x = Math.random() * tot; for (const w of W2) if ((x -= w[1]) < 0) return w; return W2[0] }
    const run = async (spec) => {
      if (spec[0] === 'ANSWER') {
        const g = await request(port, 'GET', `/api/v1/questions/${spec[1]}`, auth)
        if (g.status >= 500) codes[g.status] = (codes[g.status] ?? 0) + 1
        const r = await request(port, 'POST', `/api/v1/questions/${spec[1]}/answer`, { ...auth, body: { optionId: spec[2] }, headers: { 'if-match': g.headers.etag ?? '' } })
        r.ms += g.ms
        return r
      }
      return request(port, spec[0], spec[1], { ...auth, body: spec[2] })
    }
    const end = performance.now() + mixedSeconds * 1000
    const t0 = performance.now()
    await Promise.all(Array.from({ length: C }, async () => {
      while (performance.now() < end) {
        const [n, , mk] = choose()
        const r = await run(mk())
        total++
        ;(per[n] ??= []).push(r.ms)
        codes[r.status] = (codes[r.status] ?? 0) + 1
      }
    }))
    const all = Object.values(per).flat()
    return { clients: C, seconds: (performance.now() - t0) / 1000, requests: total, rps: total / ((performance.now() - t0) / 1000), p50: pct(all, 0.5), p95: pct(all, 0.95), codes, answersUsed: Math.min(openIdx, meta.open.length), per: Object.fromEntries(Object.entries(per).map(([k, v]) => [k, { n: v.length, p50: pct(v, 0.5), p95: pct(v, 0.95) }])) }
  })()
  say(`karma (10 istemci): ${mixed.requests} istek, ${mixed.rps.toFixed(1)}/sn, p95 ${mixed.p95.toFixed(1)} ms, kodlar ${JSON.stringify(mixed.codes)}`)
  say(`karma yazma p95: ${writeP95(mixed.per)}`)
  await stopServer()

  // ---- 7. karar ve rapor ----
  const endLoad = args['assume-load-per-core'] !== undefined ? Number(args['assume-load-per-core']) : perCore()
  const loadPerCore = Math.max(startLoad, endLoad)
  code = exitCode({ rows: evaluated, loadPerCore, codes: mixed.codes })
  const sh = (a) => { try { return execFileSync('git', a, { cwd: REPO, encoding: 'utf8' }).trim() } catch { return 'bilinmiyor' } }
  const commit = sh(['rev-parse', 'HEAD'])
  const dirty = sh(['status', '--porcelain']) !== ''
  const f = (x) => (Number.isFinite(x) ? x.toFixed(1) : '-')
  const md = [
    `# Yük testi raporu (spec 0018)`,
    '',
    `- Sonuç: **${code === 0 ? 'GEÇTİ' : code === 1 ? 'EŞİK AŞILDI' : 'GEÇERSİZ KOŞU'}** (çıkış ${code})`,
    `- Baş commit: \`${commit}\`${dirty ? ' (çalışma ağacı kirli: kaydedilmemiş değişiklik var)' : ''}`,
    `- Tarih: ${new Date().toISOString()} · ölçek: ${scaleName}`,
    `- Makine: ${cpus()[0]?.model ?? '?'}, ${cpus().length} çekirdek, ${(totalmem() / 1024 ** 3).toFixed(0)} GB, ${platform()} ${release()}, Node ${process.version}; Docker dışı`,
    `- Yük/çekirdek: başta ${startLoad.toFixed(2)}, sonda ${endLoad.toFixed(2)} (sınır ${THRESHOLDS.maxLoadPerCore})`,
    `- Tohum: ${seeded.rows.question} soru, ${seeded.rows.issue} iş, ${seeded.rows.decision} karar, ${seeded.counts.comments} yorum, ${seeded.counts.options} şık, ${scale.projects} proje (${seeded.rows.archivedProjects} arşivli), sözlük ${seeded.distinctWords} kelime (Zipf 1,05), arama belgesi ${seeded.rows.searchDocs}`,
    `- Denetim tohumu: ${meta.audit.rows} satır, geçerli zincir (sealAuditRecord; tam doğrulama ok); ölçüm aktörü ${meta.audit.actor}, arama sözcüğü ${meta.audit.word}, nadir eylem ${meta.audit.rareAction}`,
    `- Tek harf (CB-7): \`${meta.oneLetter}\` (tohumda ${meta.oneLetterWords} farklı sözcüğe önek; en çok sözcüğe önek olan harf)`,
    `- Ölçüm: ${THRESHOLDS.warmup} ısınma + ${SAMPLES} örnek, tek istemci HTTP, 127.0.0.1; p95 eşik dosyası \`scripts/load/thresholds.json\`.`,
    '',
    '| Uç nokta | Eşik anahtarı | Örnek | p50 ms | p95 ms | Eşik ms | Sonuç | Not |',
    '|---|---|---|---|---|---|---|---|',
    ...evaluated.map((r) => `| ${r.name} | ${r.threshold ?? '-'} | ${r.n} | ${f(r.p50)} | ${f(r.p95)} | ${r.limit ?? '-'} | ${r.pass === null ? 'eşiksiz' : r.pass ? 'geçti' : 'AŞILDI'} | ${r.errors ? 'hata ' + JSON.stringify(r.codes) : r.capped !== undefined ? 'capped=' + r.capped : r.searches ? r.searches + (r.name.includes('verify') ? ' doğrulama' : ' arama') : ''} |`),
    '',
    `## Karma koşu (${mixed.clients} istemci, ${mixed.seconds.toFixed(0)} sn; p95 eşiksiz, 5xx çıkış 1)`,
    '',
    `${mixed.requests} istek, ${mixed.rps.toFixed(1)} istek/sn, p50 ${f(mixed.p50)} ms, p95 ${f(mixed.p95)} ms, durum kodları ${JSON.stringify(mixed.codes)}; cevaplanan farklı açık soru: ${mixed.answersUsed}.`,
    '',
    `Yazma p95: ${writeP95(mixed.per)}.`,
    '',
    '| İşlem | Örnek | p50 ms | p95 ms |',
    '|---|---|---|---|',
    ...Object.entries(mixed.per).map(([k, v]) => `| ${k} | ${v.n} | ${f(v.p50)} | ${f(v.p95)} |`),
    '',
  ].join('\n')
  mkdirSync(dirname(reportPath), { recursive: true })
  writeFileSync(reportPath, md)
  say(`rapor: ${reportPath}`)
  say(code === 0 ? 'GEÇTİ' : code === 1 ? 'EŞİK AŞILDI' : 'GEÇERSİZ KOŞU')
} catch (e) {
  console.error('yük testi hatası:', e instanceof Error ? e.stack : e)
  code = 3
} finally {
  await stopServer().catch(() => {})
}
process.exit(code)
