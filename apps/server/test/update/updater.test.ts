import { describe, expect, it } from 'vitest'
import { runUpdate } from '../../src/update/updater.js'
import { FakePorts, FAKE_SIGNED, NEW, OLD, REPO, type Behavior } from './fakes.js'

const run = (b: Behavior = {}, over: Partial<Parameters<typeof runUpdate>[1]> = {}) => {
  const p = new FakePorts(b)
  return runUpdate(p, { repo: REPO, image: NEW, version: '2.0.0', healthAttempts: 3, healthIntervalMs: 0, ...over }).then((r) => ({ r, p }))
}
const names = (r: { run: { steps: Array<{ name: string; ok: boolean }> } }) => r.run.steps.map((s) => `${s.name}:${s.ok ? 'ok' : 'FAIL'}`)

describe('B4 güncelleyici düzenleyicisi (sahte kayıt defteri/cosign/çalışma zamanı)', () => {
  it('mutlu yol: doğrula → bakım → yedek → çek → migration → başlat → sağlık → bakım kapanır, anlık görüntü silinir, kayıt succeeded', async () => {
    const { r, p } = await run()
    expect(r.status).toBe('succeeded')
    expect(names(r)).toEqual(['resolve:ok', 'verify:ok', 'maintenance_on:ok', 'backup:ok', 'pull:ok', 'migrate:ok', 'start:ok', 'health:ok', 'finalize:ok'])
    expect(p.calls).toEqual([`verify ${NEW}`, 'maintenance true', 'backup', `pull ${NEW}`, `migrate ${NEW}`, `start ${NEW}`, 'health 2.0.0', 'maintenance false', 'drop /backups/pre-update-20261118T100000.db', 'record succeeded'])
    expect(p.running).toEqual({ image: NEW, version: '2.0.0' })
    expect(p.dbVersion).toBe('v2')
    expect(r.run).toMatchObject({ fromVersion: '1.0.0', toVersion: '2.0.0', imageDigest: `sha256:${'2'.repeat(64)}`, backupFile: '/backups/daily-20261118.db.age' })
  })

  it('SAHTE İMZALI imaj (başka kimlik/fork) reddedilir: bakım, yedek, çekme, migration, başlatma HİÇ çalışmaz; çalışan yığın dokunulmaz', async () => {
    const { r, p } = await run({}, { image: FAKE_SIGNED })
    expect(r).toMatchObject({ status: 'refused', reason: 'imza doğrulanamadı' })
    expect(p.calls).toEqual([`verify ${FAKE_SIGNED}`, 'record refused'])
    expect(p.running.image).toBe(OLD)
    expect(p.maintenance).toBe(false)
    expect(p.dbVersion).toBe('v1')
  })

  it('imzasız (kayıt defterinde imzası olmayan) digest ve etiketli imaj reddedilir; etiket politikaya bile ulaşmaz', async () => {
    const unsigned = await run({}, { image: `ghcr.io/${REPO}/tabtab@sha256:${'9'.repeat(64)}` })
    expect(unsigned.r.status).toBe('refused')
    expect(unsigned.p.calls.some((c) => c.startsWith('pull') || c.startsWith('migrate') || c.startsWith('start'))).toBe(false)
    const tagged = await run({}, { image: `ghcr.io/${REPO}/tabtab:v2.0.0` })
    expect(tagged.r.status).toBe('refused')
    expect(tagged.p.calls).toEqual(['record refused']) // verify bile çağrılmadı
    const otherRepo = await run({}, { image: `ghcr.io/evil/x/tabtab@sha256:${'2'.repeat(64)}` })
    expect(otherRepo.r.status).toBe('refused')
    const badVersion = await run({}, { version: '2.0' })
    expect(badVersion.r.status).toBe('refused')
  })

  it('kasıtlı başarısız migration: otomatik geri dönüş — veritabanı anlık görüntüden döner, eski imaj başlar, bakım kapanır; kayıt rolled_back', async () => {
    const { r, p } = await run({ failAt: 'migrate' })
    expect(r).toMatchObject({ status: 'rolled_back', reason: 'migration başarısız' })
    expect(p.dbVersion).toBe('v1') // kısmi migration de geri alındı: veri kaybı yok
    expect(p.running).toEqual({ image: OLD, version: '1.0.0' })
    expect(p.maintenance).toBe(false)
    expect(p.calls).toContain(`restore ${OLD} /backups/pre-update-20261118T100000.db`)
    expect(p.calls.some((c) => c === `start ${NEW}`)).toBe(false) // yeni imaj hiç başlatılmadı
    expect(names(r).slice(-2)).toEqual(['migrate:FAIL', 'rollback:ok'])
  })

  it('yeni imaj sağlıksız: geri dönüş (DB geri yüklenir, eski imaj, bakım kapalı)', async () => {
    const { r, p } = await run({ healthyAfter: Infinity })
    expect(r).toMatchObject({ status: 'rolled_back', reason: 'sağlık denetimi geçmedi' })
    expect(p.calls.filter((c) => c.startsWith('health'))).toHaveLength(3)
    expect(p.dbVersion).toBe('v1')
    expect(p.running.image).toBe(OLD)
    expect(p.maintenance).toBe(false)
  })

  it('sağlık geç yeşillenirse (2. denemede) kurulum sürer', async () => {
    const { r } = await run({ healthyAfter: 1 })
    expect(r.status).toBe('succeeded')
  })

  it('yeni imaj başlamazsa geri dönüş', async () => {
    const { r, p } = await run({ failAt: 'start' })
    expect(r).toMatchObject({ status: 'rolled_back', reason: 'yeni imaj başlamadı' })
    expect(p.running.image).toBe(OLD)
    expect(p.dbVersion).toBe('v1')
  })

  it('yedek ya da çekme başarısızsa veritabanına dokunulmaz: bakım kapanır, failed, geri yükleme yok', async () => {
    for (const failAt of ['backup', 'pull'] as const) {
      const { r, p } = await run({ failAt })
      expect(r.status, failAt).toBe('failed')
      expect(p.maintenance).toBe(false)
      expect(p.calls.some((c) => c.startsWith('migrate') || c.startsWith('restore'))).toBe(false)
      expect(p.dbVersion).toBe('v1')
    }
  })

  it('geri dönüş de başarısızsa: failed, bakım AÇIK kalır, anlık görüntü silinmez (elle müdahale)', async () => {
    const { r, p } = await run({ failAt: 'restore', healthyAfter: Infinity })
    expect(r.status).toBe('failed')
    expect(r.reason).toMatch(/^rollback_failed/)
    expect(p.maintenance).toBe(true)
    expect(p.calls.some((c) => c.startsWith('drop'))).toBe(false)
  })
})
