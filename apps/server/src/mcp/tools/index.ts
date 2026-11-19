import type { ToolDef } from '../registry.js'
import { CHAT_TOOLS } from './chat.js'
import { CONTEXT_TOOLS } from './context.js'
import { GIT_TOOLS } from './git.js'
import { DOC_TOOLS } from './docs.js'
import { PENPOT_TOOLS } from './penpot.js'
import { GLOSSARY_TOOLS } from './glossary.js'
import { PLANNING_TOOLS } from './planning.js'
import { POLICY_TOOLS } from './policies.js'
import { RECORD_TOOLS } from './records.js'
import { SPEC_TOOLS } from './specs.js'
import { WORK_TOOLS } from './work.js'
import { AGENTWORK_TOOLS } from './agentwork.js'
import { RUNNER_TOOLS } from './runner.js'
import { CAPTURE_TOOLS } from './capture.js'
import { AGENTKIT_TOOLS } from './agentkit.js'

/** B1 araç kümesi (spec-0001 §9.2 + §20.14) + B3 belge/diyagram/arama araçları (spec-0003 S-9). CEO eylemleri (soru cevabı, karar kabulü, imza, onay kararı, silme) bilerek yok. */
export const TOOLS: readonly ToolDef[] = [...WORK_TOOLS, ...RECORD_TOOLS, ...SPEC_TOOLS, ...CONTEXT_TOOLS, ...CHAT_TOOLS, ...GIT_TOOLS, ...DOC_TOOLS, ...PLANNING_TOOLS, ...AGENTWORK_TOOLS, ...PENPOT_TOOLS, ...RUNNER_TOOLS, ...POLICY_TOOLS, ...CAPTURE_TOOLS, ...GLOSSARY_TOOLS, ...AGENTKIT_TOOLS]
