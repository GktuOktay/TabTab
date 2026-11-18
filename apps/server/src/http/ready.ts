// Hazırlık kontrolleri (spec-0001 §13). Kontroller sonraki görevlerde eklenir (DB, migration, zincir, çapa).

export interface CheckResult {
  ok: boolean
  detail?: string
  /** Yalnız loopback'ten gelen istekte yanıta eklenir (ör. `auditTail`). */
  localData?: Record<string, unknown>
}

export interface ReadyCheck {
  name: string
  run(): Promise<CheckResult>
}

export const READY_BUDGET_MS = 500

export interface ReadyReport {
  ok: boolean
  checks: Record<string, { ok: boolean; detail?: string }>
  local: Record<string, unknown>
}

export async function runReadyChecks(checks: readonly ReadyCheck[], budgetMs = READY_BUDGET_MS): Promise<ReadyReport> {
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), budgetMs)
  })
  const settled = await Promise.all(
    checks.map(async (c): Promise<[string, CheckResult]> => {
      const r = await Promise.race([
        c.run().catch((): CheckResult => ({ ok: false, detail: 'error' })),
        deadline.then((): CheckResult => ({ ok: false, detail: 'timeout' })),
      ])
      return [c.name, r]
    }),
  )
  clearTimeout(timer)
  const report: ReadyReport = { ok: true, checks: {}, local: {} }
  for (const [name, r] of settled) {
    report.checks[name] = r.detail === undefined ? { ok: r.ok } : { ok: r.ok, detail: r.detail }
    if (!r.ok) report.ok = false
    if (r.localData) Object.assign(report.local, r.localData)
  }
  return report
}
