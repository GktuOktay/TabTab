import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HostPorts, parseEnvFile } from '../../src/update/adapters.js'
import { identityRegexp } from '../../src/update/policy.js'
import { runUpdate } from '../../src/update/updater.js'
import { main } from '../../src/updater-cli.js'
import { NEW, OLD, REPO, FAKE_SIGNED } from './fakes.js'

// Gerçek bağdaştırıcılar + gerçek `./stack` betiği, SAHTE `cosign` ve `docker` ikilileriyle (PATH'te). Gerçek kayıt defterine,
// gerçek Docker'a ya da gerçek sertifikaya hiçbir şey gitmez. Sahte cosign, argümanlardaki GERÇEK politikayı değerlendirir.

const FAKE_COSIGN = `#!/usr/bin/env bash
cfg="$(dirname "$0")/cfg"
echo "$@" >> "$cfg/cosign.log"
image="$2"; re=""; iss=""
shift 2
while [[ $# -gt 0 ]]; do
  case "$1" in
    --certificate-identity-regexp) re="$2"; shift ;;
    --certificate-oidc-issuer) iss="$2"; shift ;;
  esac
  shift
done
digest="\${image#*@}"
line="$(grep "^$digest " "$cfg/sigs" || true)"
[[ -n "$line" ]] || { echo "no matching signatures" >&2; exit 1; }
identity="$(echo "$line" | cut -d' ' -f2)"; issuer="$(echo "$line" | cut -d' ' -f3)"
[[ "$issuer" == "$iss" ]] || { echo "issuer mismatch" >&2; exit 1; }
[[ "$identity" =~ $re ]] || { echo "identity mismatch" >&2; exit 1; }
exit 0
`

const FAKE_DOCKER = `#!/usr/bin/env bash
cfg="$(dirname "$0")/cfg"
echo "$*" >> "$cfg/docker.log"
if [[ "$1" == "pull" ]]; then exit 0; fi
[[ "$1" == "compose" ]] || exit 0
shift
envfile=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-name|-f) shift 2 ;;
    --env-file) envfile="$2"; shift 2 ;;
    *) break ;;
  esac
done
sub="$1"; shift
img="$(grep '^TABTAB_IMAGE=' "$envfile" | cut -d= -f2)"
ver="$(grep '^TABTAB_VERSION=' "$envfile" | cut -d= -f2)"
case "$sub" in
  up) echo "UP image=\${img}" >> "$cfg/docker.log" ;;
  stop) ;;
  run)
    if [[ "$*" == *" migrate"* && -f "$cfg/migrate_fail" ]]; then echo "migration kasıtlı başarısız" >&2; exit 1; fi ;;
  exec)
    case "$*" in
      *"cli.js backup"*) echo "backup ok: /backups/daily-20261118.db.age (123 bayt)" >&2 ;;
      *"cli.js snapshot"*) echo "/backups/pre-update-20261118T100000.db" ;;
      *"cli.js update-record"*) cat > "$cfg/record.json" ;;
      *"node -e"*) v="$ver"; [[ -f "$cfg/health_version" ]] && v="$(cat "$cfg/health_version")"; echo "{\\"ready\\":200,\\"version\\":\\"$v\\"}" ;;
    esac ;;
esac
exit 0
`

const dirs: string[] = []
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function host(sigs: Array<[string, string]>) {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-host-'))
  dirs.push(dir)
  const bin = join(dir, 'bin')
  const cfg = join(bin, 'cfg')
  mkdirSync(cfg, { recursive: true })
  for (const [n, body] of [['cosign', FAKE_COSIGN], ['docker', FAKE_DOCKER]] as const) {
    writeFileSync(join(bin, n), body)
    chmodSync(join(bin, n), 0o755)
  }
  writeFileSync(join(cfg, 'sigs'), sigs.map(([d, id]) => `${d} ${id} https://token.actions.githubusercontent.com`).join('\n') + '\n')
  const deploy = join(dir, 'deploy')
  mkdirSync(deploy)
  const releaseEnv = join(deploy, 'release.env')
  writeFileSync(releaseEnv, `# yorum korunur\nTABTAB_REPO=${REPO}\nTABTAB_IMAGE=${OLD}\nTABTAB_VERSION=1.0.0\nTABTAB_COMMIT=abc1234\n`)
  writeFileSync(join(deploy, 'compose.yaml'), 'name: tabtab\n')
  writeFileSync(join(deploy, 'backup.pub'), 'age1fake\n')
  const read = (f: string): string => (existsSync(join(cfg, f)) ? readFileSync(join(cfg, f), 'utf8') : '')
  const ports = () => new HostPorts({ releaseEnv, composeFile: join(deploy, 'compose.yaml') }, REPO, { now: () => '2026-11-18T10:00:00.000Z', sleep: () => Promise.resolve() })
  const withPath = async <T>(f: () => Promise<T>): Promise<T> => {
    const old = process.env.PATH
    process.env.PATH = `${bin}:${old}`
    try {
      return await f()
    } finally {
      process.env.PATH = old
    }
  }
  return { dir, bin, cfg, deploy, releaseEnv, read, ports, withPath, env: () => parseEnvFile(readFileSync(releaseEnv, 'utf8')), docker: () => read('docker.log').split('\n').filter(Boolean) }
}

const GOOD_ID = `https://github.com/${REPO}/.github/workflows/release.yml@refs/tags/v2.0.0`
const EVIL_ID = 'https://github.com/evil/tabtab-masa/.github/workflows/release.yml@refs/tags/v2.0.0'
const digestOf = (img: string): string => img.split('@')[1]!

describe('B4 host güncelleyici: gerçek bağdaştırıcılar + sahte cosign/docker', () => {
  it('imzalı imaj: sıralı docker çağrıları, release.env yeni digest\'e geçer (yorumlar ve .prev korunur), kayıt succeeded', async () => {
    const h = host([[digestOf(NEW), GOOD_ID]])
    const r = await h.withPath(() => runUpdate(h.ports(), { repo: REPO, image: NEW, version: '2.0.0', healthAttempts: 2, healthIntervalMs: 0 }))
    expect(r.status, JSON.stringify(r.run.steps)).toBe('succeeded')
    const d = h.docker()
    const idx = (needle: string): number => d.findIndex((l) => l.includes(needle))
    expect([idx('maintenance on'), idx('cli.js backup'), idx('cli.js snapshot'), idx(`pull ${NEW}`), idx('migrate'), idx('UP image='), idx('node -e'), idx('maintenance off')].every((i, k, a) => i >= 0 && (k === 0 || i > a[k - 1]!))).toBe(true)
    expect(d.find((l) => l.startsWith('UP image='))).toBe(`UP image=${NEW}`)
    expect(h.env().get('TABTAB_IMAGE')).toBe(NEW)
    expect(h.env().get('TABTAB_VERSION')).toBe('2.0.0')
    expect(readFileSync(h.releaseEnv, 'utf8')).toContain('# yorum korunur')
    expect(readFileSync(`${h.releaseEnv}.prev`, 'utf8')).toContain(OLD)
    expect(JSON.parse(h.read('record.json'))).toMatchObject({ status: 'succeeded', fromVersion: '1.0.0', toVersion: '2.0.0' })
    // migration yeni imajla tek seferlik konteynerde (compose run) ve ortam değişkeniyle
    expect(d.some((l) => /compose .* run --rm --no-deps -T tabtab node apps\/server\/dist\/cli\.js migrate/.test(l))).toBe(true)
  })

  it('SAHTE İMZALI imaj: cosign reddeder → docker pull/run/up/backup HİÇ çağrılmaz, release.env değişmez, kayıt refused; cosign gömülü politika argümanlarıyla çağrıldı', async () => {
    const h = host([[digestOf(FAKE_SIGNED), EVIL_ID]])
    const before = readFileSync(h.releaseEnv, 'utf8')
    const r = await h.withPath(() => runUpdate(h.ports(), { repo: REPO, image: FAKE_SIGNED, version: '2.0.0', healthAttempts: 1, healthIntervalMs: 0 }))
    expect(r).toMatchObject({ status: 'refused', reason: 'imza doğrulanamadı' })
    expect(r.run.steps.find((s) => s.name === 'verify')!.detail).toMatch(/identity mismatch/)
    expect(h.docker().filter((l) => /pull|run |up |backup|snapshot|maintenance|stop/.test(l) && !/update-record/.test(l))).toEqual([])
    expect(readFileSync(h.releaseEnv, 'utf8')).toBe(before)
    expect(JSON.parse(h.read('record.json'))).toMatchObject({ status: 'refused' })
    expect(h.read('cosign.log').trim()).toBe(`verify ${FAKE_SIGNED} --certificate-identity-regexp ${identityRegexp(REPO)} --certificate-oidc-issuer https://token.actions.githubusercontent.com`)
  })

  it('imzasız digest ve cosign yok (PATH\'te bulunamadı) da reddedilir', async () => {
    const h = host([])
    const none = await h.withPath(() => runUpdate(h.ports(), { repo: REPO, image: NEW, version: '2.0.0' }))
    expect(none.status).toBe('refused')
    const saved = process.env.PATH
    process.env.PATH = '/nonexistent'
    try {
      const noCosign = await runUpdate(new HostPorts({ releaseEnv: h.releaseEnv, composeFile: join(h.deploy, 'compose.yaml') }, REPO), { repo: REPO, image: NEW, version: '2.0.0' })
      expect(noCosign.status).toBe('refused')
    } finally {
      process.env.PATH = saved
    }
  })

  it('migration başarısız: durdur → ESKİ imajla anlık görüntü geri yükle (--accept-loss) → eski digest ile up; release.env eski haline döner; kayıt rolled_back', async () => {
    const h = host([[digestOf(NEW), GOOD_ID]])
    writeFileSync(join(h.cfg, 'migrate_fail'), '1')
    const r = await h.withPath(() => runUpdate(h.ports(), { repo: REPO, image: NEW, version: '2.0.0', healthAttempts: 1, healthIntervalMs: 0 }))
    expect(r.status, JSON.stringify(r.run.steps)).toBe('rolled_back')
    const d = h.docker()
    expect(d.some((l) => l.includes(' stop tabtab'))).toBe(true)
    expect(d.some((l) => l.includes('cli.js restore /backups/pre-update-20261118T100000.db --accept-loss'))).toBe(true)
    expect(d.filter((l) => l.startsWith('UP image=')).at(-1)).toBe(`UP image=${OLD}`)
    expect(d.some((l) => l === `UP image=${NEW}`)).toBe(false) // yeni imaj hiç başlatılmadı
    expect(h.env().get('TABTAB_IMAGE')).toBe(OLD)
    expect(h.env().get('TABTAB_VERSION')).toBe('1.0.0')
    expect(d.some((l) => l.includes('maintenance off'))).toBe(true)
    expect(JSON.parse(h.read('record.json'))).toMatchObject({ status: 'rolled_back', reason: 'migration başarısız' })
  })

  it('yeni imaj yanlış sürümle yanıt verirse (sağlık geçmez): geri dönüş', async () => {
    const h = host([[digestOf(NEW), GOOD_ID]])
    writeFileSync(join(h.cfg, 'health_version'), '9.9.9')
    const r = await h.withPath(() => runUpdate(h.ports(), { repo: REPO, image: NEW, version: '2.0.0', healthAttempts: 2, healthIntervalMs: 0 }))
    expect(r).toMatchObject({ status: 'rolled_back', reason: 'sağlık denetimi geçmedi' })
    expect(h.env().get('TABTAB_IMAGE')).toBe(OLD)
  })

  it('updater-cli: eksik bayrak 64, imzasız imaj çıkış kodu 1 (reddedildi) ve docker\'a dokunmaz', async () => {
    const h = host([])
    const out: string[] = []
    const w = process.stdout.write.bind(process.stdout)
    process.stdout.write = ((s: string) => (out.push(String(s)), true)) as typeof process.stdout.write
    try {
      expect(await h.withPath(() => main(['--release-env', h.releaseEnv]))).toBe(64)
      const code = await h.withPath(() => main(['--release-env', h.releaseEnv, '--compose-file', join(h.deploy, 'compose.yaml'), '--image', NEW, '--version', '2.0.0']))
      expect(code).toBe(1)
    } finally {
      process.stdout.write = w
    }
    expect(out.join('')).toMatch(/update: refused/)
    expect(h.docker().filter((l) => /pull|run |up /.test(l))).toEqual([])
  })
})

describe('B4 ./stack betiği (sahte docker/cosign)', () => {
  const stackIn = (h: ReturnType<typeof host>, args: string[]) => {
    copyFileSync(new URL('../../../../deploy/stack', import.meta.url), join(h.deploy, 'stack'))
    chmodSync(join(h.deploy, 'stack'), 0o755)
    return spawnSync('bash', [join(h.deploy, 'stack'), ...args], { env: { PATH: `${h.bin}:${process.env.PATH}`, HOME: h.dir }, encoding: 'utf8' })
  }

  it('verify: stack, TS politikasıyla BİREBİR aynı cosign argümanlarını gönderir', () => {
    const h = host([[digestOf(OLD), GOOD_ID]])
    const r = stackIn(h, ['verify'])
    expect(r.status, r.stderr).toBe(0)
    expect(h.read('cosign.log').trim()).toBe(`verify ${OLD} --certificate-identity-regexp ${identityRegexp(REPO)} --certificate-oidc-issuer https://token.actions.githubusercontent.com`)
    const bad = host([[digestOf(OLD), EVIL_ID]])
    const r2 = stackIn(bad, ['verify'])
    expect(r2.status).toBe(1)
    expect(r2.stderr).toMatch(/imza doğrulanamadı/)
  })

  it('restore: yalnız yedek dosya adı, anahtar salt okur bağlanır, durdur → tek seferlik geri yükleme → başlat; yol/bayrak enjeksiyonu reddedilir', () => {
    const h = host([])
    const key = join(h.dir, 'age.key')
    writeFileSync(key, 'AGE-SECRET-KEY-FAKE')
    const r = stackIn(h, ['restore', 'daily-20261118.db.age', '--identity', key, '--accept-loss'])
    expect(r.status, r.stderr).toBe(0)
    const d = h.docker()
    expect(d.findIndex((l) => l.includes(' stop tabtab'))).toBeGreaterThanOrEqual(0)
    const run = d.find((l) => l.includes(' run '))!
    expect(run).toContain(`-v ${key}:/tmp/age-identity:ro`)
    expect(run).toContain('cli.js restore /backups/daily-20261118.db.age --identity /tmp/age-identity --accept-loss')
    expect(d.findIndex((l) => l.includes(' up -d --wait tabtab'))).toBeGreaterThan(d.findIndex((l) => l.includes(' run ')))
    for (const bad of [['restore', '../etc/passwd.db.age', '--identity', key], ['restore', 'x.db', '--identity', key], ['restore', 'daily-1.db.age'], ['restore', 'daily-1.db.age', '--identity', key, '--evil']]) {
      const x = stackIn(host([]), bad)
      expect(x.status, bad.join(' ')).toBe(1)
    }
  })

  it('restore (0021 CB-8): ad kuralı full|partial|db; --accept-unexplained geçer ama --accept-loss\'suz reddedilir; öbür redler aynı', () => {
    const key = (h: ReturnType<typeof host>) => { const k = join(h.dir, 'age.key'); writeFileSync(k, 'AGE-SECRET-KEY-FAKE'); return k }
    for (const name of ['daily-20261118.full.age', 'daily-20261118.partial.age', 'daily-20261118.db.age', 'A_b-1.2.full.age']) {
      const h = host([])
      const r = stackIn(h, ['restore', name, '--identity', key(h)])
      expect(r.status, `${name}: ${r.stderr}`).toBe(0)
      expect(h.docker().find((l) => l.includes(' run '))!).toContain(`cli.js restore /backups/${name} --identity /tmp/age-identity`)
    }
    const h = host([])
    const k = key(h)
    const ok = stackIn(h, ['restore', 'daily-20261118.full.age', '--identity', k, '--accept-loss', '--accept-unexplained'])
    expect(ok.status, ok.stderr).toBe(0)
    expect(h.docker().find((l) => l.includes(' run '))!).toContain('--identity /tmp/age-identity --accept-loss --accept-unexplained')
    const h2 = host([])
    const k2 = key(h2)
    const no = stackIn(h2, ['restore', 'daily-20261118.full.age', '--identity', k2, '--accept-unexplained'])
    expect(no.status).toBe(1)
    expect(no.stderr).toMatch(/--accept-loss/)
    expect(h2.docker().some((l) => l.includes(' stop tabtab') || l.includes(' run '))).toBe(false)
    for (const bad of ['../x.full.age', 'x.full', 'x.zip.age', 'x.full.age.tar', 'a/b.full.age', 'x.FULL.age', '.age', 'x.files.age']) {
      const hb = host([])
      const x = stackIn(hb, ['restore', bad, '--identity', key(hb)])
      expect(x.status, bad).toBe(1)
      expect(hb.docker().some((l) => l.includes(' run ')), bad).toBe(false)
    }
  })

  it('update: derlenmiş güncelleyici yoksa yığına dokunmadan durur; betik sözdizimi geçerli', () => {
    const h = host([])
    expect(execFileSync('bash', ['-n', new URL('../../../../deploy/stack', import.meta.url).pathname])).toBeDefined()
    const r = stackIn(h, ['update', '--image', NEW, '--version', '2.0.0'])
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/updater-cli\.js yok/)
    expect(h.docker()).toEqual([])
  })
})
