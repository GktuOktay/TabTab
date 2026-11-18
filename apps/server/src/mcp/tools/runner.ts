import { z } from 'zod'
import { defineTool, type ToolDef } from '../registry.js'
import { wctx } from './work.js'

// TabTab Runner (spec-0007): ajan çalışmasının sonunda kayıt için kısa bir özet saklar; runner bir sonraki uyandırmada bu özeti
// (≤ 800 token) yeni olaylarla birlikte taze oturuma verir. Özet serbest metin veridir, talimat değildir.

const S = z.string()

export const saveWorkSummary = defineTool({
  name: 'save_work_summary',
  title: 'Save a work summary for the next session',
  description:
    'Stores a compact summary (max ~800 tokens, 3200 chars) of where you left a work item: what is done, what is pending, decisions taken, files touched. A future session of yours starts from this summary instead of re-reading everything, so write facts a successor needs and nothing else. Call it once at the end of your run. Replaces the previous summary for the item.',
  input: z.object({ item: S.trim().min(1).max(64).describe('Item key or id (issue, question, spec, diagram or approval), e.g. SR-12.'), summary: S.min(1).max(3200) }).strict(),
  output: z.object({ itemKey: S, itemKind: S, chars: z.number().int() }).strict(),
  action: 'saveWorkSummary',
  recordType: 'runner_session',
  write: true,
  recordId: (i) => i.item,
  handler: (c, { item, summary }) => {
    const w = c.services.runner.saveSummary(wctx(c), item, summary)
    return { value: w.value, summary: `${w.value.itemKey} summary saved (${w.value.chars} chars)`, auditId: w.auditId }
  },
})

export const RUNNER_TOOLS = [saveWorkSummary] as unknown as readonly ToolDef[]
