import type { IssueStatus, Visibility, SignatureSource } from '@tabtab/domain'

// Satır tipleri (migration 0003, snake_case). Eşleme `mappers.ts`'dedir.

export interface ProjectRow {
  id: string
  code: string
  title: string
  description: string
  status: 'active' | 'paused' | 'done' | 'archived'
  start_date: string
  target_date: string
  active_phase_id: string | null
  visibility: Visibility
  customer_name: string
  color: string
  repo: string
  tags: string
  created_at: string
  updated_at: string
  version: number
  archived_at: string | null
  /** Açan etiket (`ceo`, ajan kimliği, `system:<iş>`); `SELECT p.*` ile gelir. */
  created_by?: string
  /** B3: logo dosyasının sha256'sı (`file` satırı kapsam denetimi yapar). */
  logo_sha?: string | null
  /** spec-0046: imza kaynağı; proje yanıtına eklenmez. */
  spec_signature_source?: SignatureSource
}

export interface LinkRow {
  id: string
  project_id: string
  label: string
  url: string
}

export interface PhaseRow {
  id: string
  key: string
  project_id: string
  title: string
  status: 'planned' | 'active' | 'done'
  visibility: Visibility
  created_at: string
  updated_at: string
  version: number
  start: string
  end: string
  progress: number
  customer_summary: string
}

export interface StateRow {
  id: string
  project_id: string
  slug: IssueStatus
  name: string
  color: string
  position: number
  wip_limit: number | null
}

export interface LabelRow {
  id: string
  project_id: string
  name: string
  color: string
}

export interface WindowRow {
  id: string
  key: string
  project_id: string
  phase_id: string | null
  title: string
  status: string
  visibility: Visibility
  created_at: string
  updated_at: string
  version: number
  start: string
  end: string
  description: string
  /** Yalnız modül. */
  lead?: string | null
}

export interface IssueRow {
  id: string
  key: string
  project_id: string
  phase_id: string | null
  title: string
  status: IssueStatus
  visibility: Visibility
  created_at: string
  updated_at: string
  version: number
  archived_at: string | null
  created_by: string
  sequence: number
  body: string
  state_id: string
  priority: 'urgent' | 'high' | 'medium' | 'low' | 'none'
  assignee: string | null
  cycle_id: string | null
  parent_id: string | null
  spec_ref: string | null
  start_date: string | null
  due: string | null
  estimate: number
  paused: number
  blocked_by_spec_id: string | null
  blocked_prev_status: IssueStatus | null
  sort_key: string
  task_json: string | null
}

export interface ActivityRow {
  id: string
  issue_id: string
  at: string
  actor: string
  kind: 'created' | 'updated' | 'comment' | 'relation' | 'archived'
  field: string | null
  from: string | null
  to: string | null
  text: string | null
  visibility: Visibility
}

export interface CommentRow {
  id: string
  record_type: string
  record_id: string
  author: string
  text: string
  at: string
  visibility: Visibility
}

export interface SpecInfo {
  id: string
  key: string
  project_id: string
  status: string
  visibility: Visibility
  /** İptal edilmemiş, güncel sürüm ve güncel gövde özetiyle imza var mı (K-2: sunucuda "imzalı"). */
  signed: boolean
  /** Spec'in projesinin imza kaynağı. */
  signature_source: SignatureSource
}

/** Etkinlik akışı için denetim satırı (yalnız gösterilen sütunlar). */
export interface AuditFeedRow {
  id: string
  at: string
  actor_kind: 'ceo' | 'agent' | 'system'
  actor_id: string
  via: 'rest' | 'mcp' | 'job' | 'cli'
  action: string
  before: string | null
  after: string | null
  summary: string
  actor_name: string | null
}
