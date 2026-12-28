import fastifyCookie from '@fastify/cookie'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { isLoopbackHost, type Config } from '../config.js'
import { declareAuthority } from '../db/async.js'
import type { Services } from '../services.js'
import { issue as issueSessionCookie } from './session-cookie.js'

// YALNIZ YEREL GELİŞTİRME: `TABTAB_DEV_LOGIN=1` ile passkey'siz CEO oturumu (önizleme için). Üç kilit: config.ts bu bayrağı
// development dışında ve loopback dışı adreste reddeder; burada aynı koşullar yeniden denetlenir; istek de loopback'ten gelmeli.
// Bayrak verilmediğinde (üretim imajı dahil) yol hiç kurulmaz (app.ts).

const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

export class DevLoginError extends Error {}

export function assertDevLoginAllowed(config: Pick<Config, 'env' | 'host'>): void {
  if (config.env !== 'development') throw new DevLoginError('dev-login yalnız NODE_ENV=development ile açılır')
  if (!isLoopbackHost(config.host)) throw new DevLoginError('dev-login yalnız loopback adreste açılır')
}

export async function devLoginPlugin(app: FastifyInstance, deps: { config: Config; services: Services }): Promise<void> {
  assertDevLoginAllowed(deps.config)
  await app.register(fastifyCookie)
  const issue = async (ip: string, ua: string | undefined, reply: FastifyReply): Promise<{ csrfToken: string } | null> => {
    if (!LOOPBACK_IPS.has(ip)) {
      void reply.code(404).send()
      return null
    }
    declareAuthority({ kind: 'public', caller: ip })
    await deps.services.setup.markRequiredDoneForDevLogin()
    const created = await deps.services.sessions.create({ ip, userAgent: ua })
    issueSessionCookie(reply, deps.config, created.id)
    reply.header('cache-control', 'no-store')
    return { csrfToken: created.csrfToken }
  }
  app.post('/dev/login', async (request, reply) => {
    const r = await issue(request.ip, request.headers['user-agent'], reply)
    return r ? reply.send(r) : reply
  })
  // Tarayıcıdan tek adımda: adres çubuğuna yaz, oturum açılır ve ana sayfaya dönülür.
  app.get('/dev/login', async (request, reply) => {
    const r = await issue(request.ip, request.headers['user-agent'], reply)
    return r ? reply.redirect('/') : reply
  })
}
