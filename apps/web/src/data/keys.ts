/** TanStack Query anahtarları (tek yerde; mutasyonlar bunlarla geçersiz kılar). */
export const keys = {
  me: ['me'] as const,
  projects: ['projects'] as const,
  list: (type: string) => ['list', type] as const,
  detail: (type: string, id: string) => ['detail', type, id] as const,
  issueMeta: ['issueMeta'] as const,
  counters: ['counters'] as const,
  specVersion: (id: string, n: number) => ['specVersion', id, n] as const,
  agents: ['agents'] as const,
  auditVerify: ['auditVerify'] as const,
}
