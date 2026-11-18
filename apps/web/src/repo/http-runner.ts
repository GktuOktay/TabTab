import { BaselineEntry, RunnerMetrics, RunnerSettings } from '@tabtab/api-contract'
import type { HttpClient } from './http-client'
import { succeed, type RunnerRepo } from './types'

// spec-0007 HttpRepo modülü: Runner ayarları (kill switch dahil), metrikler, elle temel ölçüm. Yanıtlar sözleşme şemasıyla doğrulanır.

export function makeRunner(c: HttpClient): RunnerRepo {
  return {
    async settings() {
      const r = await c.request('GET', '/runner/settings', { schema: RunnerSettings })
      return r.ok ? succeed(r.data) : r
    },
    async updateSettings(patch) {
      const r = await c.request('PATCH', '/runner/settings', { body: patch, schema: RunnerSettings })
      return r.ok ? succeed(r.data) : r
    },
    async metrics(days) {
      const r = await c.request('GET', `/runner/metrics?days=${days}`, { schema: RunnerMetrics })
      return r.ok ? succeed(r.data) : r
    },
    async addBaseline(input) {
      const r = await c.request('POST', '/runner/baseline', { body: input, schema: BaselineEntry })
      return r.ok ? succeed(r.data) : r
    },
  }
}
