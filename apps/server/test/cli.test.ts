import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.js'
import { openDatabase } from '../src/db/connection.js'

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url))
const dirs: string[] = []
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function run(args: string[], env: Record<string, string>) {
  return spawnSync(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' })
}

describe('yapılandırma (T-7/T-8/T-8b)', () => {
  it('üretimde çapa, yedek dizinleri varsayılan; geliştirmede kapalı; açık değer baskın', () => {
    const prod = loadConfig({ NODE_ENV: 'production' })
    expect(prod).toMatchObject({ anchorSpoolDir: '/anchor-spool', anchorsDir: '/anchors', backupDir: '/backups', dbFile: '/data/tabtab.db', ageBin: 'age', jobsEnabled: true })
    const dev = loadConfig({ NODE_ENV: 'development' })
    expect(dev.anchorSpoolDir).toBeUndefined()
    expect(dev.backupDir).toBeUndefined()
    expect(loadConfig({ NODE_ENV: 'test' }).jobsEnabled).toBe(false)
    expect(loadConfig({ NODE_ENV: 'production', TABTAB_JOBS: 'off', TABTAB_DATA_DIR: '/x/', TABTAB_BACKUP_DIR: '/b' })).toMatchObject({ jobsEnabled: false, dbFile: '/x/tabtab.db', backupDir: '/b' })
  })
})

describe('cli.js', () => {
  it('migrate: şemayı kurar; yeniden çalıştırınca uygulanacak bir şey yok', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-cli-'))
    dirs.push(dir)
    const env = { NODE_ENV: 'test', TABTAB_DB_FILE: join(dir, 'x.db') }
    const a = run(['migrate'], env)
    expect(a.status).toBe(0)
    expect(a.stderr).toMatch(/applied=2/)
    expect(run(['migrate'], env).stderr).toMatch(/applied=0/)
    const db = openDatabase(join(dir, 'x.db'), { readonly: true })
    expect(db.prepare("SELECT count(*) c FROM sqlite_master WHERE type='trigger'").get()).toEqual({ c: 3 })
    db.close()
  })

  it('bilinmeyen komut ve eksik restore argümanı 2; geçersiz yapılandırma 78', () => {
    expect(run(['nope'], { NODE_ENV: 'test' }).status).toBe(2)
    expect(run(['restore'], { NODE_ENV: 'test' }).status).toBe(2)
    expect(run(['migrate'], { NODE_ENV: 'bozuk' }).status).toBe(78)
  })

  it('backup: age yoksa açık hata, çıkış 1, düz dosya kalmaz', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-cli-'))
    dirs.push(dir)
    const env = { NODE_ENV: 'test', TABTAB_DB_FILE: join(dir, 'x.db'), TABTAB_BACKUP_DIR: join(dir, 'b'), TABTAB_AGE_BIN: 'tabtab-age-does-not-exist', TABTAB_BACKUP_RECIPIENTS: join(dir, 'pub') }
    expect(run(['migrate'], env).status).toBe(0)
    const r = run(['backup'], env)
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/age kurulu değil/)
    const left = spawnSync('ls', ['-A', join(dir, 'b')], { encoding: 'utf8' }).stdout.trim()
    expect(left).toBe('')
  })
})
