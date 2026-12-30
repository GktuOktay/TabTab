import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentRest, CeoApi } from './ceo-api.js'

const L = (i: number) => String.fromCharCode(65 + (i % 26))
let local = 0
/** Tek sunucu, tek veritabanı: sayaç işçi sürecine bağlı olursa işçi yeniden başlayınca (başarısız test, retry, --repeat-each) kodlar çakışır.
 *  Bu yüzden sayaç sunucu dizininde dosyada tutulur (tek işçi: eşzamanlı yazma yok). */
function nextSeq(): number {
  const dir = process.env.E2E_DIR
  if (!dir) return local++
  const f = join(dir, 'project-code-seq')
  const cur = existsSync(f) ? Number(readFileSync(f, 'utf8')) || 0 : 0
  writeFileSync(f, String(cur + 1))
  return cur
}
/** Her test kendi proje kodunu alır (2 harf önek + 2 harf sıra = 4 harf, A-Z): testler birbirinin kaydını görmez. */
export const projectCode = (prefix: string): string => {
  const i = nextSeq()
  return `${prefix}${L(Math.floor(i / 26))}${L(i)}`
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** Koşuya özgü 6 karakterli id öneki: aynı stack üzerinde tekrar koşularda (--repeat-each) sabit id çakışmasını önler. */
export const runTag = (): string => Array.from({ length: 6 }, () => CROCKFORD[Math.floor(Math.random() * 32)]).join('')

export const BODY_V1 = '## Amaç\n\nİmza akışı.\n\n## Kabul ölçütleri\n\n1. Birinci madde\n2. İkinci madde'
export const BODY_V2 = '## Amaç\n\nİmza akışı.\n\n## Kabul ölçütleri\n\n1. Birinci madde\n2. İkinci madde değişti\n3. Üçüncü madde eklendi'

/** Kapıları geçer (ajan token'ı, REST Bearer). `lane 2`: spec-critic + appsec. */
export async function passGates(origin: string, specId: string, n: number, tokens: Array<{ gate: string; token: string }>) {
  for (const t of tokens) {
    const r = await agentRest(origin, t.token, 'PUT', `/specs/${specId}/versions/${n}/gates/${t.gate}`, { status: 'passed', reportSha256: 'a'.repeat(64) })
    if (r.status !== 200) throw new Error(`kapı ${t.gate} ${r.status}: ${JSON.stringify(r.json)}`)
  }
}

export async function gateAgents(api: CeoApi) {
  const critic = await api.agent('agency-gate', ['read', 'gate:spec-critic'])
  const appsec = await api.agent('agency-gate', ['read', 'gate:appsec'])
  return { critic, appsec, tokens: [{ gate: 'spec-critic', token: critic.token }, { gate: 'appsec', token: appsec.token }] }
}
