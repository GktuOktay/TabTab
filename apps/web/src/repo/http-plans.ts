import { CustomerSummary, PlanItem, PlanSet } from '@tabtab/api-contract'
import type { HttpClient } from './http-client'
import { succeed, type PlansRepo } from './types'

// WP-8 HttpRepo modülü: müşteri planı / teknik plan belgeleri, kalemler, müşteri özeti. Yanıtlar sözleşme şemasıyla doğrulanır.

const enc = encodeURIComponent

export function makePlans(c: HttpClient): PlansRepo {
  return {
    async set(id) {
      const r = await c.request('GET', `/projects/${enc(id)}/plans`, { schema: PlanSet })
      return r.ok ? succeed(r.data) : r
    },
    async ensure(id) {
      const r = await c.request('POST', `/projects/${enc(id)}/plans:ensure`, { schema: PlanSet })
      return r.ok ? succeed(r.data) : r
    },
    async summary(id) {
      const r = await c.request('GET', `/projects/${enc(id)}/plans/customer-summary`, { schema: CustomerSummary })
      return r.ok ? succeed(r.data) : r
    },
    async createItem(id, input) {
      const r = await c.request('POST', `/projects/${enc(id)}/plans/items`, { body: input, schema: PlanItem })
      return r.ok ? succeed(r.data) : r
    },
    async patchItem(id, patch) {
      const r = await c.request('PATCH', `/plans/items/${enc(id)}`, { body: patch, schema: PlanItem })
      return r.ok ? succeed(r.data) : r
    },
    async deleteItem(id) {
      const r = await c.request('DELETE', `/plans/items/${enc(id)}`)
      return r.ok ? succeed(null) : r
    },
    exportUrl: (id, download) => c.urlFor(`/projects/${enc(id)}/plans/customer-export?format=html${download ? '&download=1' : ''}`),
  }
}
