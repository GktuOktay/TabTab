import fastifyCookie from '@fastify/cookie'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { isLoopbackHost, type Config } from '../config.js'
import type { Services } from '../services.js'
import { ABSOLUTE_MS, COOKIE_NAME } from './sessions.js'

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
  const issue = (ip: string, ua: string | undefined, reply: FastifyReply): { csrfToken: string } | null => {
    if (!LOOPBACK_IPS.has(ip)) {
      void reply.code(404).send()
      return null
    }
    deps.services.setup.markRequiredDoneForDevLogin()
    const created = deps.services.sessions.create({ ip, userAgent: ua })
    reply.setCookie(COOKIE_NAME, created.id, { path: '/', httpOnly: true, secure: true, sameSite: 'strict', maxAge: Math.floor(ABSOLUTE_MS / 1000) })
    reply.header('cache-control', 'no-store')
    return { csrfToken: created.csrfToken }
  }
  app.post('/dev/login', async (request, reply) => {
    const r = issue(request.ip, request.headers['user-agent'], reply)
    return r ? reply.send(r) : reply
  })
  // Tarayıcıdan tek adımda: adres çubuğuna yaz, oturum açılır ve ana sayfaya dönülür.
  app.get('/dev/login', async (request, reply) => {
    const r = issue(request.ip, request.headers['user-agent'], reply)
    return r ? reply.redirect('/') : reply
  })
}
