// Taşıma paketi tablo kaydı (spec-0008 §3). Hangi tablonun hangi satırlarının pakete gireceği, sahibinin (proje) nasıl bulunacağı ve
// içe aktarmada kimlik/anahtar yeniden eşlemesinin hangi sütunlara uygulanacağı burada bildirilir. Paket SQL'e değil bu kayda bağlıdır.
//
// DIŞARIDA KALANLAR (asla pakete girmez): `ceo_user` (parola özeti), `session`, `agent`, `agent_token`, `agent_usage_day` (sayaçlar; günlük sınırlar `agent` satırındadır), `agent_cursor`, `agent_schedule`,
// `webauthn_credential` (yalnız imzaların açık anahtarı imzayla gider), `webauthn_challenge`, `enroll_code`, `password_reset_code`,
// `git_connection` (webhook gizli anahtarı), `notification`, `notify_*`, `idempotency_key`, `job_run`, `runner_session` ve öteki eski tablolar (spec-0029), `update_run`,
// `system_flag`, `setup_state`, `approval_policy`, `agent_work_setting`, `issue_claim`, `capture`, `event_log`, `import_map`,
// `proposal`, `search_*`, `audit_anchor`, `penpot_meta`, `git_*` önbellekleri, bekleyen onaylar, haftalık özet raporları.

import { inList } from '../db/dialect.js'

/** `@p`: proje kimlikleri JSON dizisi; `@all`: 1 ise projesiz (örnek geneli) kayıtlar da. */
const P = inList('@p')
const projSel = (table: string): string => `SELECT id FROM ${table} WHERE project_id IN ${P}`
const proj = (table: string): string => `(${projSel(table)})`

/** Kimliği tek `id` olan, projeye bağlı kök kayıt tabloları: yorum, bağ ve denetim alt kümesi bunlara göre süzülür. */
export const ROOT_TABLES = ['issue', 'question', 'decision', 'spec', 'approval', 'expectation', 'requirement', 'risk', 'delivery', 'report', 'document', 'diagram', 'phase', 'work_package', 'goal', 'cycle', 'module'] as const
const ROOT_IDS = `(SELECT id FROM project WHERE id IN ${P} UNION ${ROOT_TABLES.map(projSel).join(' UNION ')})`

export interface TableSpec {
  table: string
  /** `t` takma adlı, `@p`/`@all` parametreli SELECT (tüm sütunlar). */
  select: string
  /** Kimlik üreten sütunlar (yeni projede yeniden üretilir). Varsayılan `['id']`; boş: kimliksiz (bileşik anahtar). */
  idCols?: readonly string[]
  /** Sahip proje: `self` (proje satırı), `col` (doğrudan project_id), `parent` (ebeveyn satırın sahibi), `poly` (kayıt kimliği bir kök kayıt). */
  owner: { self: true } | { col: string; nullable?: boolean } | { parent: { col: string; table: string } } | { poly: string }
  /** Ebeveyn bağları (atlama yayılımı): bu sütunlardan biri atlanmış bir satırı gösteriyorsa satır da atlanır. */
  parents?: ReadonlyArray<{ col: string; table: string }>
  /** Değişebilir kök kayıt: birleştirmede `updated_at` karşılaştırılır. Aksi halde var olan satıra dokunulmaz (yalnız eksik eklenir). */
  mutable?: boolean
  /** Sürümlü gövde: aynı anahtarda farklı `body_hash` bir çakışmadır (yerel korunur). */
  versionOf?: string
  /** Paketten düşülen (boşlanan) sütunlar. */
  blank?: readonly string[]
  /** Yeni projede (yeni kimlik/kod) aktarılmaz. */
  skipInNew?: boolean
  /** Yeniden eşlemede metin içi kimlik/anahtar taraması yapılan JSON sütunları. */
  softJson?: readonly string[]
  /** Metni asla yeniden yazılmayan tablo (gövde özeti/imza korunur). */
  frozen?: boolean
  /** Kimlik sütunu yoksa ve birincil anahtar otomatik artansa: satırı tanıyan doğal anahtar. */
  naturalKey?: readonly string[]
  /** Otomatik artan sütun: eklemede atlanır, satırlar bu sütuna göre sıralı eklenir. */
  autoSeq?: string
  /** Ortak `*`/answer sayacı: eklemede yeniden verilir (`question_answer.seq`, `question_clarification.seq`). */
  renumber?: string
  /** Yalnız tüm örnek dışa aktarımında (`all`) gider. */
  allOnly?: boolean
}

const direct = (table: string, extra: Partial<TableSpec> = {}): TableSpec => ({ table, select: `SELECT t.* FROM ${table} t WHERE t.project_id IN ${P}`, owner: { col: 'project_id' }, mutable: true, ...extra })
const child = (table: string, parentTable: string, col: string, extra: Partial<TableSpec> = {}): TableSpec => ({
  table,
  select: `SELECT t.* FROM ${table} t WHERE t.${col} IN ${proj(parentTable)}`,
  owner: { parent: { col, table: parentTable } },
  parents: [{ col, table: parentTable }],
  ...extra,
})

const SOFT_JSON = ['mentions', 'links', 'attachments', 'tags', 'aliases_json', 'links_json', 'spec_json', 'recommended_json', 'value_json', 'changes_json', 'node_ids', 'diagram_nodes', 'data_json', 'scopes', 'projects'] as const

/** Eklenme sırası: ebeveyn önce. İmzalı spec, `issue` eklenmeden önce yerinde olmalı (F-1 tetikleyicisi); `record_link` en sonda. */
export const REGISTRY: readonly TableSpec[] = [
  { table: 'project', select: `SELECT t.* FROM project t WHERE t.id IN ${P}`, owner: { self: true }, mutable: true },
  direct('phase'),
  direct('work_package'),
  direct('goal'),
  direct('delivery'),
  direct('requirement'),
  direct('risk'),
  direct('issue_state', { idCols: ['id'], mutable: false }),
  direct('label', { mutable: false }),
  direct('cycle'),
  direct('module'),
  direct('project_counter', { idCols: [], mutable: false, select: `SELECT t.* FROM project_counter t WHERE t.project_id IN ${P}` }),
  direct('project_key_alias', { idCols: [], mutable: false, skipInNew: true, select: `SELECT t.* FROM project_key_alias t WHERE t.project_id IN ${P}` }),
  direct('project_link', { mutable: false }),
  direct('question_round', { idCols: ['round_id'], mutable: false }),
  {
    table: 'glossary_term',
    select: `SELECT t.* FROM glossary_term t WHERE t.project_id IN ${P} OR (@all = 1 AND t.project_id IS NULL)`,
    owner: { col: 'project_id', nullable: true },
    mutable: true,
  },
  direct('plan_item'),
  child('plan_item_link', 'plan_item', 'item_id', { idCols: [] }),
  direct('penpot_link', { mutable: false }),
  // sorular ve kararlar
  direct('question', { softJson: ['spec_json', 'recommended_json'] }),
  child('question_option', 'question', 'question_id'),
  direct('decision'),
  child('decision_option', 'decision', 'decision_id'),
  { ...child('question_answer', 'question', 'question_id', { idCols: [], renumber: 'seq' }) },
  child('question_change', 'question', 'question_id', { softJson: ['changes_json'] }),
  child('question_typed_answer', 'question', 'question_id', { idCols: [], softJson: ['value_json'] }),
  child('question_draft', 'question', 'question_id', { idCols: [], softJson: ['value_json'] }),
  // spec, imza
  direct('spec'),
  child('spec_version', 'spec', 'spec_id', { idCols: [], frozen: true, versionOf: 'spec_id' }),
  child('spec_gate', 'spec', 'spec_id', { idCols: [] }),
  child('spec_finding', 'spec', 'spec_id'),
  child('gate_result', 'spec', 'spec_id', { frozen: true }),
  {
    table: 'signature',
    select: `SELECT t.*, c.public_key AS _cred_public_key, c.transports AS _cred_transports, c.aaguid AS _cred_aaguid, c.label AS _cred_label, c.created_at AS _cred_created_at FROM signature t LEFT JOIN webauthn_credential c ON c.id = t.credential_id WHERE t.spec_id IN ${proj('spec')}`,
    owner: { parent: { col: 'spec_id', table: 'spec' } },
    parents: [{ col: 'spec_id', table: 'spec' }],
    frozen: true,
  },
  // işler
  direct('issue', { select: `SELECT t.* FROM issue t WHERE t.project_id IN ${P}` }),
  { table: 'issue_label', select: `SELECT t.* FROM issue_label t WHERE t.issue_id IN ${proj('issue')}`, idCols: [], owner: { parent: { col: 'issue_id', table: 'issue' } }, parents: [{ col: 'issue_id', table: 'issue' }] },
  { table: 'issue_module', select: `SELECT t.* FROM issue_module t WHERE t.issue_id IN ${proj('issue')}`, idCols: [], owner: { parent: { col: 'issue_id', table: 'issue' } }, parents: [{ col: 'issue_id', table: 'issue' }] },
  {
    table: 'issue_relation',
    select: `SELECT t.* FROM issue_relation t WHERE t.from_id IN ${proj('issue')} AND t.to_id IN ${proj('issue')}`,
    owner: { parent: { col: 'from_id', table: 'issue' } },
    parents: [{ col: 'from_id', table: 'issue' }, { col: 'to_id', table: 'issue' }],
  },
  child('issue_activity', 'issue', 'issue_id'),
  { table: 'delivery_issue', select: `SELECT t.* FROM delivery_issue t WHERE t.delivery_id IN ${proj('delivery')} AND t.issue_id IN ${proj('issue')}`, idCols: [], owner: { parent: { col: 'delivery_id', table: 'delivery' } }, parents: [{ col: 'delivery_id', table: 'delivery' }, { col: 'issue_id', table: 'issue' }] },
  // onaylar (yalnız karara bağlanmış), beklentiler, raporlar
  direct('approval', { select: `SELECT t.* FROM approval t WHERE t.project_id IN ${P} AND t.status <> 'pending'`, blank: ['assertion_json'] }),
  direct('expectation'),
  direct('report', { select: `SELECT t.* FROM report t WHERE t.project_id IN ${P} AND COALESCE(t.kind, '') <> 'haftalik_ozet'` }),
  // belgeler ve diyagramlar
  direct('document'),
  child('document_version', 'document', 'document_id', { idCols: [], frozen: true, versionOf: 'document_id' }),
  child('document_link', 'document', 'document_id', { idCols: [] }),
  child('document_comment', 'document', 'document_id'),
  direct('diagram'),
  child('diagram_version', 'diagram', 'diagram_id', { idCols: [], frozen: true, versionOf: 'diagram_id' }),
  child('diagram_pin', 'diagram', 'diagram_id'),
  { table: 'diagram_pin_message', select: `SELECT t.* FROM diagram_pin_message t WHERE t.pin_id IN (SELECT id FROM diagram_pin WHERE diagram_id IN ${proj('diagram')})`, owner: { parent: { col: 'pin_id', table: 'diagram_pin' } }, parents: [{ col: 'pin_id', table: 'diagram_pin' }] },
  child('diagram_mark', 'diagram', 'diagram_id', { softJson: ['node_ids'] }),
  // yorumlar (çok biçimli: kayıt kimliği bir kök kayıt)
  { table: 'comment', select: `SELECT t.* FROM comment t WHERE t.record_id IN ${ROOT_IDS}`, owner: { poly: 'record_id' } },
  { table: 'question_clarification', select: `SELECT t.* FROM question_clarification t WHERE t.question_id IN ${proj('question')}`, idCols: [], renumber: 'seq', naturalKey: ['question_id', 'comment_id'], owner: { parent: { col: 'question_id', table: 'question' } }, parents: [{ col: 'question_id', table: 'question' }] },
  // sohbet (proje ve kayıt kanalları; DM/genel hariç)
  {
    table: 'chat_channel',
    select: `SELECT t.* FROM chat_channel t WHERE t.kind IN ('project', 'record') AND t.project_id IN ${P}`,
    owner: { col: 'project_id' },
  },
  {
    table: 'chat_message',
    select: `SELECT t.* FROM chat_message t WHERE t.channel_id IN (SELECT id FROM chat_channel WHERE kind IN ('project', 'record') AND project_id IN ${P})`,
    owner: { parent: { col: 'channel_id', table: 'chat_channel' } },
    parents: [{ col: 'channel_id', table: 'chat_channel' }],
    autoSeq: 'seq',
    softJson: ['mentions', 'links', 'attachments'],
  },
  { table: 'chat_message_source', select: `SELECT t.* FROM chat_message_source t WHERE t.message_id IN (SELECT id FROM chat_message WHERE channel_id IN (SELECT id FROM chat_channel WHERE kind IN ('project', 'record') AND project_id IN ${P}))`, owner: { parent: { col: 'message_id', table: 'chat_message' } }, parents: [{ col: 'message_id', table: 'chat_message' }] },
  // dosyalar (satırlar; baytlar `files/<sha256>`)
  { table: 'file', select: `SELECT t.* FROM file t WHERE t.project_id IN ${P} OR (@all = 1 AND t.project_id IS NULL)`, owner: { col: 'project_id', nullable: true } },
  // bağlar ve kayıtlı görünümler
  { table: 'record_link', select: `SELECT t.* FROM record_link t WHERE t.from_id IN ${ROOT_IDS} AND t.to_id IN ${ROOT_IDS}`, owner: { poly: 'from_id' } },
  { table: 'saved_view', select: 'SELECT t.* FROM saved_view t WHERE @all = 1', owner: { col: 'project_id', nullable: true }, allOnly: true },
]

export const TABLE_BY_NAME = new Map(REGISTRY.map((t) => [t.table, t]))
export const idColsOf = (t: TableSpec): readonly string[] => t.idCols ?? ['id']

/** Metin içi kimlik/anahtar taraması yapılan JSON sütunları (tablo bazında bildirilenler + genel liste). */
export const softJsonOf = (t: TableSpec): ReadonlySet<string> => new Set([...(t.softJson ?? [])])
export { SOFT_JSON }

/** Denetim alt kümesi: dışa aktarılan kök kayıtlara ve projeye ait olaylar (salt okunur köken kaydı). */
export const AUDIT_SELECT = `SELECT a.seq, a.id, a.at, a.actor_kind, a.actor_id, a.via, a.action, a.record_type, a.record_id, a.result, a.reason, a.summary, a.hash FROM audit_event a WHERE a.record_id IN ${ROOT_IDS} AND a.result = 'ok' ORDER BY a.seq`
