import type { ToolDef } from '../registry.js'
import { CHAT_TOOLS } from './chat.js'
import { CONTEXT_TOOLS } from './context.js'
import { GIT_TOOLS } from './git.js'
import { RECORD_TOOLS } from './records.js'
import { SPEC_TOOLS } from './specs.js'
import { WORK_TOOLS } from './work.js'

/** B1 araç kümesi (spec-0001 §9.2 + §20.14). CEO eylemleri (soru cevabı, karar kabulü, imza, onay kararı, silme) bilerek yok. */
export const TOOLS: readonly ToolDef[] = [...WORK_TOOLS, ...RECORD_TOOLS, ...SPEC_TOOLS, ...CONTEXT_TOOLS, ...CHAT_TOOLS, ...GIT_TOOLS]
