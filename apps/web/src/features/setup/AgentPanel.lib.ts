import type { Scope } from '@tabtab/domain'
import { SCOPES } from '../dashboard/agentsLib'

/** Claude için varsayılan kapsamlar: okuma + tüm yazmalar (kapı kapsamları değil: onlar inceleme ajanlarına aittir). */
export const DEFAULT_CLAUDE_SCOPES: Scope[] = SCOPES.filter((s) => !s.value.startsWith('gate:')).map((s) => s.value)
export const CLAUDE_AGENT_ID = 'claude-code'
