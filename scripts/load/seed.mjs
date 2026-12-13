// Tohum: doğrudan SQL (sunucu DURMUŞ ve projeler API ile açılmış olmalı). Belirlenimli rastgelelik; geçerli ULID; Zipf dağılımlı sözlük.
import { createRequire } from 'node:module'
import { REPO } from './lib.mjs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const SCALES = Object.freeze({
  full: { projects: 50, archived: 10, questions: 250_000, issues: 250_000, comments: 250_000, words: 5000, audit: 500_000 },
  small: { projects: 6, archived: 2, questions: 3000, issues: 3000, comments: 3000, words: 5000, audit: 4000 },
})

const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export async function seedDatabase(dbFile, projects, scale, log = () => {}) {
  const require = createRequire(join(REPO, 'apps/server/package.json'))
  const Database = require('better-sqlite3')
  const N = scale.questions
  const db = new Database(dbFile)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = OFF')
  db.pragma('busy_timeout = 15000')
  let s = 12345
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
  const syl = ['ba', 'ka', 'mi', 'ro', 'tu', 'se', 'lan', 'dor', 've', 'nu', 'ça', 'şe', 'gü', 'ön', 'ıl', 'ar', 'em', 'ist', 'zor', 'pek', 'yal', 'hik', 'fer', 'tom']
  const words = []
  const seen = new Set()
  while (words.length < scale.words) {
    const n = 2 + Math.floor(rnd() * 4)
    let w = ''
    for (let i = 0; i < n; i++) w += syl[Math.floor(rnd() * syl.length)]
    if (!seen.has(w)) {
      seen.add(w)
      words.push(w)
    }
  }
  const cum = []
  let acc = 0
  for (let i = 0; i < words.length; i++) {
    acc += 1 / Math.pow(i + 1, 1.05)
    cum.push(acc)
  }
  const pick = () => {
    const x = rnd() * acc
    let lo = 0
    let hi = cum.length - 1
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (cum[m] < x) lo = m + 1
      else hi = m
    }
    return words[lo]
  }
  const txt = (a, b) => {
    const n = a + Math.floor(rnd() * (b - a + 1))
    const o = []
    for (let i = 0; i < n; i++) o.push(pick())
    return o.join(' ')
  }
  const ulid = (ms) => {
    let t = ''
    let x = ms
    for (let i = 0; i < 10; i++) {
      t = A[x % 32] + t
      x = Math.floor(x / 32)
    }
    let r = ''
    for (let i = 0; i < 16; i++) r += A[Math.floor(rnd() * 32)]
    return t + r
  }
  const T0 = Date.UTC(2025, 0, 1)
  const SPAN = Date.UTC(2026, 11, 1) - T0
  const iso = (ms) => new Date(ms).toISOString()
  const pidx = () => Math.min(projects.length - 1, Math.floor(projects.length * Math.pow(rnd(), 1.5)))
  const st = db.prepare('select id, slug from issue_state where project_id=?')
  const stateOf = projects.map((p) => Object.fromEntries(st.all(p.id).map((r) => [r.slug, r.id])))
  const cnt = projects.map(() => ({ q: 0, d: 0, i: 0, d2: 0 }))
  const iq = db.prepare("insert into question(id,key,project_id,title,status,created_at,updated_at,created_by,body,asked_by) values(?,?,?,?,?,?,?,'agent',?,?)")
  const io = db.prepare('insert into question_option(id,question_id,label,pros,cons,position) values(?,?,?,?,?,?)')
  const ia = db.prepare("insert into question_answer(question_id,seq,option_id,comment,by,at) values(?,?,?,?,'ceo',?)")
  const idc = db.prepare("insert into decision(id,key,project_id,title,status,created_at,updated_at,created_by,context,chosen_option_id,question_id,decided_at) values(?,?,?,?,?,?,?,'ceo',?,?,?,?)")
  const ii = db.prepare("insert into issue(id,key,project_id,title,status,created_at,updated_at,created_by,sequence,body,state_id,priority,assignee,sort_key,archived_at) values(?,?,?,?,?,?,?,'ceo',?,?,?,?,?,?,?)")
  const ic = db.prepare('insert into comment(id,record_type,record_id,author,text,at,visibility) values(?,?,?,?,?,?,?)')
  const RARE = 'qzxrarekw'
  const meta = { words: { common: words[0], mid: words[Math.min(200, words.length - 1)], low: words[Math.min(3000, words.length - 1)] }, rare: RARE, open: [], issues: [], questions: [], docs: [] }
  const ISS = ['backlog', 'todo', 'doing', 'review', 'done', 'done', 'done', 'canceled', 'blocked']
  const PRI = ['none', 'none', 'low', 'medium', 'medium', 'high', 'urgent']
  const asker = ['agent-a', 'agent-b', 'agent-c', 'agent-d']
  let seq = 0
  const counts = { questions: 0, openQuestions: 0, decisions: 0, issues: 0, comments: 0, options: 0 }
  const commentTargets = []
  const t0 = performance.now()
  const BATCH = 5000
  // açık sorular: cevaplama ölçümü her birini bir kez kullanır (yinelenen 409 yok); en az 3% açık, en az 200 tane
  const openRate = Math.max(0.03, Math.min(0.5, 200 / N))
  for (let n0 = 0; n0 < N; n0 += BATCH) {
    db.transaction(() => {
      for (let k = n0; k < Math.min(N, n0 + BATCH); k++) {
        const p = pidx()
        const pr = projects[p]
        const ms = T0 + Math.floor((k / N) * SPAN)
        const u = rnd()
        const status = u < openRate ? 'open' : u < 0.88 ? 'answered' : u < 0.93 ? 'withdrawn' : 'converted'
        const id = ulid(ms)
        const key = `${pr.code}-S${++cnt[p].q}`
        const body = k % 80000 === 7 || k === 3 ? txt(40, 60) + ' ' + RARE : txt(40, 80)
        iq.run(id, key, pr.id, txt(5, 10), status, iso(ms), iso(ms + 60000), body, asker[k % 4])
        counts.questions++
        const nopt = 2 + Math.floor(rnd() * 3)
        const oids = []
        for (let o = 0; o < nopt; o++) {
          const oid = ulid(ms)
          oids.push(oid)
          io.run(oid, id, txt(2, 4), txt(4, 8), txt(4, 8), o)
          counts.options++
        }
        if (status === 'answered' || status === 'converted') {
          ia.run(id, ++seq, oids[0], rnd() < 0.5 ? txt(5, 12) : null, iso(ms + 3600000))
          if (status === 'converted' || rnd() < 0.33) {
            const did = ulid(ms + 7200000)
            idc.run(did, `${pr.code}-D${++cnt[p].d}`, pr.id, txt(5, 9), 'accepted', iso(ms + 7200000), iso(ms + 7200000), txt(20, 40), oids[0], id, iso(ms + 7200000))
            counts.decisions++
            commentTargets.push(['decision', did, ms])
          }
        }
        commentTargets.push(['question', id, ms])
        if (status === 'open') {
          counts.openQuestions++
          if (!projects[p].archived) meta.open.push([id, oids[0]])
        }
        if (status === 'answered' && !projects[p].archived && meta.questions.length < 2000 && rnd() < 0.05) meta.questions.push(id)
      }
    })()
  }
  for (let n0 = 0; n0 < scale.issues; n0 += BATCH) {
    db.transaction(() => {
      for (let k = n0; k < Math.min(scale.issues, n0 + BATCH); k++) {
        const p = pidx()
        const pr = projects[p]
        const ms = T0 + Math.floor((k / scale.issues) * SPAN)
        const ik = ++cnt[p].i
        const ist = ISS[Math.floor(rnd() * ISS.length)]
        const iid = ulid(ms)
        ii.run(iid, `${pr.code}-${ik + 1}`, pr.id, txt(4, 9), ist, iso(ms), iso(ms + 1000), ik + 1, k % 80000 === 11 || k === 5 ? txt(30, 60) + ' ' + RARE : txt(30, 70), stateOf[p][ist], PRI[Math.floor(rnd() * PRI.length)], rnd() < 0.4 ? 'ceo' : null, String(ik).padStart(8, '0'), rnd() < 0.02 ? iso(ms + 5000) : null)
        counts.issues++
        commentTargets.push(['issue', iid, ms])
        if (!pr.archived && meta.issues.length < 4000 && rnd() < 0.02) meta.issues.push(iid)
      }
    })()
  }
  // markdown belgeler ve [[bağ]]'ları (CB-11): her belgede iş anahtarı, belge anahtarı, kendi projesinde başlık ve çözülemeyen bağ
  // (çözülemeyen bağ başlık geçişini zorlar: en kötü durum). Projeye Zipf dağılımıyla.
  const idoc = db.prepare("insert into document(id,key,project_id,title,status,visibility,created_at,updated_at,version,archived_at,created_by,kind,book,parent_id,format,current_version,sync_state) values(?,?,?,?,'published','internal',?,?,1,null,'ceo','belge','',null,'markdown',1,'none')")
  const idv = db.prepare("insert into document_version(document_id,n,format,body,body_hash,search_text,summary,author,source,created_at) values(?,1,'markdown',?,?,?,'tohum','ceo','ui',?)")
  const idl = db.prepare('insert into document_link(document_id,target,label) values(?,?,?)')
  const nDocs = Math.max(60, Math.floor(scale.issues / 50))
  const docsOf = projects.map(() => [])
  db.transaction(() => {
    for (let k = 0; k < nDocs; k++) {
      const p = pidx()
      const pr = projects[p]
      const ms = T0 + Math.floor((k / nDocs) * SPAN)
      const did = ulid(ms)
      const key = `${pr.code}-DOK${++cnt[p].d2}`
      const title = `Belge ${key} ${txt(2, 4)}`
      const issueKey = (q) => `${projects[q].code}-${2 + Math.floor(rnd() * Math.max(1, cnt[q].i))}`
      const q2 = pidx()
      const targets = [issueKey(p), issueKey(q2), issueKey(p), docsOf[p].length ? docsOf[p][Math.floor(rnd() * docsOf[p].length)].key : key, docsOf[p].length ? docsOf[p][Math.floor(rnd() * docsOf[p].length)].title : title, 'çözülemeyen bağ ' + k]
      const md = `# ${title}\n\n` + targets.map((t) => `${txt(3, 8)} [[${t}]]`).join('\n\n') + '\n'
      idoc.run(did, key, pr.id, title, iso(ms), iso(ms + 1000))
      idv.run(did, md, 'h' + did, md, iso(ms))
      for (const t of new Set(targets)) idl.run(did, t.normalize('NFC').toLocaleLowerCase('tr'), t)
      docsOf[p].push({ id: did, key, title })
      counts.docs = (counts.docs ?? 0) + 1
      if (!pr.archived && meta.docs.length < 500) meta.docs.push(did)
    }
  })()
  const byType = { issue: [], question: [], decision: [] }
  for (const c of commentTargets) byType[c[0]].push(c)
  db.transaction(() => {
    for (let i = 0; i < scale.comments; i++) {
      const u = rnd()
      const ty = u < 0.4 ? 'issue' : u < 0.8 ? 'question' : 'decision'
      const arr = byType[ty].length ? byType[ty] : byType.question
      const c = arr[Math.floor(rnd() * arr.length)]
      ic.run(ulid(c[2] + 90000000), c[0], c[1], rnd() < 0.5 ? 'ceo' : 'agent-a', txt(8, 30), iso(c[2] + 90000000), 'internal')
      counts.comments++
    }
  })()
  const upd = db.prepare('insert into project_counter(project_id,kind,next) values(?,?,?) on conflict(project_id,kind) do update set next=excluded.next')
  upd.run('*', 'answer', seq + 10)
  db.transaction(() => {
    projects.forEach((p, i) => {
      upd.run(p.id, 'question', cnt[i].q + 10)
      upd.run(p.id, 'decision', cnt[i].d + 10)
      upd.run(p.id, 'issue', cnt[i].i + 10)
    })
  })()
  // arşivli projeler (REQ-1 biçimi: status + archived_at birlikte)
  const arch = projects.filter((p) => p.archived)
  for (const p of arch) db.prepare("update project set status='archived', archived_at=updated_at where id=?").run(p.id)
  // ---- denetim satırları (spec 0020 CB-4): GEÇERLİ zincir. Uygulamanın projeler için yazdığı satırların ucuna `sealAuditRecord` ile eklenir.
  // Ayrı belirlenimli üreteç: yukarıdaki tohum akışı (rnd) değişmez.
  const auditMeta = { rows: 0, actor: null, rareAction: 'qzxrareaudit', word: words[0] }
  if (scale.audit) {
    const { sealAuditRecord, GENESIS_HASH } = await import(pathToFileURL(join(REPO, 'packages/domain/dist/index.js')).href)
    let as = 987654
    const ar = () => {
      as = (Math.imul(as, 1664525) + 1013904223) >>> 0
      return as / 4294967296
    }
    const apick = () => {
      const x = ar() * acc
      let lo = 0
      let hi = cum.length - 1
      while (lo < hi) {
        const m = (lo + hi) >> 1
        if (cum[m] < x) lo = m + 1
        else hi = m
      }
      return words[lo]
    }
    const actors = [['ceo', 'ceo'], ['agent', 'software-architect'], ['agent', 'polyglot-engineer'], ['agent', 'qa-engineer'], ['agent', 'appsec'], ['agent', 'business-analyst'], ['agent', 'spec-critic'], ['agent', 'devops-sre'], ['agent', 'python-engineer'], ['agent', 'rn-engineer'], ['system', 'job:audit-anchor'], ['system', 'job:cleanup']]
    const acts = ['createIssue', 'updateIssue', 'createQuestion', 'answerQuestion', 'createComment', 'updateDocument', 'createDocument', 'moveIssue', 'setVisibility', 'createExpectation', 'completeExpectation', 'createSavedView', 'updateNotifyPrefs', 'readRecords', 'archiveProject', 'createSpec', 'signSpec', 'recordGate', 'createDecision', 'acceptDecision']
    const tail = db.prepare('SELECT seq, hash, at FROM audit_event ORDER BY seq DESC LIMIT 1').get()
    let prev = tail?.hash ?? GENESIS_HASH
    let at0 = tail ? Date.parse(tail.at) + 1000 : T0
    const ins = db.prepare('insert into audit_event(id,at,actor_kind,actor_id,token_id,via,action,record_type,record_id,result,reason,before,after,summary,payload_json,request_id,prev_hash,hash,hash_v) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)')
    const zipf = (n) => Math.min(n - 1, Math.floor(n * Math.pow(ar(), 2.2))) // baskın aktör/eylem
    const N2 = scale.audit
    const rareEvery = Math.max(2000, Math.floor(N2 / 25)) // az sayıda indekssiz-nadir eylem satırı
    const perActor = new Map()
    for (let n0 = 0; n0 < N2; n0 += BATCH) {
      db.transaction(() => {
        for (let k = n0; k < Math.min(N2, n0 + BATCH); k++) {
          const ms = at0 + k * 50
          const [kind, actor] = actors[zipf(actors.length)]
          const rare = k % rareEvery === 7
          const action = rare ? auditMeta.rareAction : acts[zipf(acts.length)]
          const rtype = ['issue', 'question', 'document', 'decision'][Math.floor(ar() * 4)]
          const rid = ulid(ms)
          const denied = ar() < 0.02
          const rec = { id: rid, at: iso(ms), actorKind: kind, actorId: actor, tokenId: null, via: kind === 'system' ? 'job' : 'rest', action, recordType: rtype, recordId: ulid(ms - 1000), result: denied ? 'denied' : 'ok', reason: denied ? 'forbidden' : null, before: null, after: null, summary: `${action}: ${apick()} ${apick()} ${apick()}`, payloadJson: null, requestId: null }
          const sl = sealAuditRecord(rec, prev)
          ins.run(sl.id, sl.at, sl.actorKind, sl.actorId, sl.tokenId, sl.via, sl.action, sl.recordType, sl.recordId, sl.result, sl.reason, sl.before, sl.after, sl.summary, sl.payloadJson, sl.requestId, sl.prevHash, sl.hash)
          prev = sl.hash
          perActor.set(actor, (perActor.get(actor) ?? 0) + 1)
        }
      })()
    }
    auditMeta.rows = N2
    // ölçüm aktörü: ikinci en kalabalık (baskın değil, ama sayfa dolduracak kadar çok)
    auditMeta.actor = [...perActor.entries()].filter(([a]) => a !== 'ceo').sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'ceo'
  }
  // CB-7 tek harf: tohumda en çok SÖZCÜĞE ÖNEK olan harf (sözcük sayısı; bu sözlükte ağırlıklı değil, tekil kelime). Mühendis seçer, tohum notuna yazar.
  const letterCount = new Map()
  for (const w of new Set(words)) letterCount.set(w[0], (letterCount.get(w[0]) ?? 0) + 1)
  const [oneLetter, oneLetterWords] = [...letterCount.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]
  db.pragma('wal_checkpoint(TRUNCATE)')
  const c = (q) => db.prepare(q).get().c
  const rows = { question: c('select count(*) c from question'), issue: c('select count(*) c from issue'), decision: c('select count(*) c from decision'), archivedProjects: c("select count(*) c from project where status='archived' and archived_at is not null"), searchDocs: c('select count(*) c from search_doc') }
  const distinctWords = new Set(words).size
  db.close()
  log(`tohum ${((performance.now() - t0) / 1000).toFixed(0)} sn`)
  return { counts, rows, distinctWords, meta: { ...meta, projects, audit: auditMeta, oneLetter, oneLetterWords } }
}
