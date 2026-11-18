import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { HostPorts, parseEnvFile } from './update/adapters.js'
import { REPO_RE } from './update/policy.js'
import { runUpdate } from './update/updater.js'

// Host güncelleyicisi: `./stack tabtab update --image <ghcr.io/…/tabtab@sha256:…> --version <x.y.z>`.
// Doğrulama politikası (`update/policy.ts`) sabittir; bu komutta onu gevşeten bir bayrak YOKTUR. Depo adı yalnız release.env'den gelir.
// Çıkış kodu: 0 kuruldu, 1 reddedildi (imza/politika), 2 geri dönüldü, 3 geri dönüş de başarısız (elle müdahale).

const USAGE = 'kullanım: updater-cli --image <ghcr.io/sahip/repo/tabtab@sha256:…> --version <x.y.z> [--release-env <dosya>] [--compose-file <dosya>]\n'

export async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { image: { type: 'string' }, version: { type: 'string' }, 'release-env': { type: 'string' }, 'compose-file': { type: 'string' } }, strict: true })
  if (!values.image || !values.version) {
    process.stderr.write(USAGE)
    return 64
  }
  const here = dirname(fileURLToPath(import.meta.url))
  const deployDir = resolve(here, '../../../deploy')
  const releaseEnv = values['release-env'] ?? join(deployDir, 'release.env')
  const composeFile = values['compose-file'] ?? join(deployDir, 'compose.yaml')
  if (!existsSync(releaseEnv)) {
    process.stderr.write(`release.env yok: ${releaseEnv}\n`)
    return 78
  }
  const repo = parseEnvFile(readFileSync(releaseEnv, 'utf8')).get('TABTAB_REPO') ?? ''
  if (!REPO_RE.test(repo)) {
    process.stderr.write('release.env: TABTAB_REPO eksik ya da geçersiz\n')
    return 78
  }
  const ports = new HostPorts({ releaseEnv, composeFile }, repo)
  const r = await runUpdate(ports, { repo, image: values.image, version: values.version })
  for (const s of r.run.steps) process.stdout.write(`${s.ok ? 'ok  ' : 'FAIL'} ${s.name}${s.detail ? `: ${s.detail}` : ''}\n`)
  process.stdout.write(`update: ${r.status}${r.reason ? ` (${r.reason})` : ''}\n`)
  return r.status === 'succeeded' ? 0 : r.status === 'refused' ? 1 : r.status === 'rolled_back' ? 2 : 3
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
      process.exit(3)
    },
  )
}
