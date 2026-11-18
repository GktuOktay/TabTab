import { agentRest, CeoApi } from './ceo-api.js'

let n = 0
/** Her test kendi proje kodunu alır (A-Z, 2-4 harf): testler birbirinin kaydını görmez. */
export const projectCode = (prefix: string): string => `${prefix}${String.fromCharCode(65 + (n++ % 26))}`

export const BODY_V1 = '## Amaç\n\nİmza akışı.\n\n## Kabul ölçütleri\n\n1. Birinci madde\n2. İkinci madde'
export const BODY_V2 = '## Amaç\n\nİmza akışı.\n\n## Kabul ölçütleri\n\n1. Birinci madde\n2. İkinci madde değişti\n3. Üçüncü madde eklendi'

/** Kapıları geçer (ajan token'ı, REST Bearer). `lane 2`: spec-critic + appsec. */
export async function passGates(origin: string, specId: string, n: number, tokens: Array<{ gate: string; token: string }>) {
  for (const t of tokens) {
    const r = await agentRest(origin, t.token, 'PUT', `/specs/${specId}/versions/${n}/gates/${t.gate}`, { status: 'passed' })
    if (r.status !== 200) throw new Error(`kapı ${t.gate} ${r.status}: ${JSON.stringify(r.json)}`)
  }
}

export async function gateAgents(api: CeoApi, suffix: string) {
  const critic = await api.agent(`critic-${suffix}`, ['read', 'gate:spec-critic'])
  const appsec = await api.agent(`appsec-${suffix}`, ['read', 'gate:appsec'])
  return { critic, appsec, tokens: [{ gate: 'spec-critic', token: critic.token }, { gate: 'appsec', token: appsec.token }] }
}
