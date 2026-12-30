/** spec-0040: token şablonları ve kapı ajanının eylem listesi. Sunucu ve web aynı sabitleri kullanır. Saf: I/O yok. */
import type { Scope } from './types.js'

export const AGENCY_GATE_AGENT_ID = 'agency-gate'

/** Kapı ajanı şablonu; aynı zamanda `agency-gate` tokenının kapsam izin listesidir (REQ-2). */
export const AGENCY_GATE_SCOPES: readonly Scope[] = ['read', 'write:comments', 'write:questions', 'write:issues', 'gate:spec-critic', 'gate:appsec', 'gate:architecture-board']

/** Çalışan ajan şablonu (REQ-3). */
export const WORKER_AGENT_SCOPES: readonly Scope[] = ['read', 'write:issues', 'write:questions', 'write:specs', 'write:comments', 'write:docs', 'write:approvals']

/**
 * Kapı ajanının yapabildiği ajan eylemleri (REQ-4). Listede olmayan eylem, sonradan eklenenler dahil, reddedilir.
 * Kapsam ayrıca aranır. Alan ve sahiplik sınırı (REQ-5) kaydı gören katmandadır.
 */
export const AGENCY_GATE_ACTIONS: ReadonlySet<string> = new Set([
  'readRecords',
  'readWorkSummary',
  'passGate',
  'closeFinding',
  'addComment',
  'addIssueComment',
  'addDocComment',
  'sendMessage',
  'answerDiagramPin',
  'createIssue',
  'updateIssue',
  'createQuestion',
  'replyToQuestion',
  'withdrawQuestion',
])
