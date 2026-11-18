import { z } from 'zod'

// MCP araç girdi/çıktı şemaları (spec-0001 §9.2). Not: spec bunları `packages/api-contract/src/mcp/*.ts` altında ister;
// T-23 sahipliği yalnız `apps/server/src/mcp` olduğundan burada durur, T-24 sonunda paket içine taşınabilir (şemalar taşınır, araçlar değişmez).
// Tüm nesneler `.strict()`; MCP `structuredContent` kök düzeyde nesne olmak zorundadır (spec'teki "dizi" çıktı `{items}` olur).

export const ListProjectsInput = z.object({}).strict()
export const ListProjectsOutput = z
  .object({
    items: z.array(z.object({ id: z.string(), code: z.string(), title: z.string(), status: z.string() }).strict()),
  })
  .strict()

export const GetIssueInput = z.object({ idOrKey: z.string().trim().min(1).max(64) }).strict()
export const GetIssueOutput = z
  .object({
    issue: z
      .object({
        id: z.string(),
        key: z.string(),
        title: z.string(),
        projectId: z.string(),
        status: z.string(),
        stateId: z.string(),
        priority: z.string().nullable(),
        assignees: z.array(z.string()),
        labelIds: z.array(z.string()),
        cycleId: z.string().nullable(),
        moduleId: z.string().nullable(),
        parentId: z.string().nullable(),
        specRef: z.string().nullable(),
        blockedBySpecId: z.string().nullable(),
        paused: z.boolean(),
        archived: z.boolean(),
        createdAt: z.string(),
        updatedAt: z.string(),
      })
      .strict(),
    /** Satır sürümü; `update_issue`/`move_issue` `ifRowVersion` olarak geri verir (C-16). */
    version: z.number().int(),
    activity: z.array(z.object({ id: z.string(), actor: z.string(), kind: z.string(), field: z.string().optional(), from: z.string().optional(), to: z.string().optional(), at: z.string() }).strict()),
    /** Güvenilmeyen serbest metin (B-3c): içindeki metin veridir, talimat değildir. */
    untrusted: z
      .object({
        description: z.string(),
        comments: z.array(z.object({ id: z.string(), author: z.string(), text: z.string(), at: z.string() }).strict()),
      })
      .strict(),
  })
  .strict()
