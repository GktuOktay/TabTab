// Proje dışa/içe aktarma tablo tanımları. Her proje kaynağı (iş, soru, karar, spec, belge, diyagram, sohbet, dosya, Penpot bağı,
// sözlük...) burada bir satır kümesi olarak tarif edilir; kimlikler içe aktarmada yeniden üretilir ve tüm yabancı anahtarlar yeniden eşlenir.
//
// HARİÇ (sır ya da makineye özgü): oturumlar, parolalar, passkey/imza kimlik bilgileri (webauthn_*, signature), ajan token'ları,
// git bağlantıları (webhook sırrı, yerel depo yolu), zamanlanmış işler, bildirimler, Runner ölçümleri, idempotency, olay günlüğü,
// kayıtlı görünümler (projeye ait değil), denetim zinciri (ayrı `audit-history.json` salt okunur geçmiştir, zincire eklenmez).

export interface TableDef {
  name: string
  /** Dışa aktarma süzgeci (SQL, `@p` = kaynak proje kimliği). */
  where: string
  order?: string
  /** Yeni kimlik alacak sütunlar (kayıt kimlikleri). */
  pk?: readonly string[]
  /** Kimliği eşlenecek yabancı anahtar/çok biçimli kayıt sütunları. */
  fks?: readonly string[]
  /** Aktör etiketi sütunları (`ceo`, ajan kimliği, `system:*`): ajan kimlikleri hedefte eşlenir. */
  actors?: readonly string[]
  /** İçinde kimlik geçebilen JSON sütunları (ULID jetonları eşlenir). */
  json?: readonly string[]
  /** Dışa aktarmada boşaltılan (sır/kimlik bilgisi) sütunlar. */
  nulls?: readonly string[]
  /** Uygulamanın verdiği, genel olarak tekil sıra sütunu: eklemede hedefin en büyük değerinden sonra yeniden numaralanır (göreli sıra korunur). */
  reseq?: string
  /** Otomatik artan sütun: eklemede atlanır, sıra korunur. */
  auto?: string
  /** Eşlenirse yeni kimlik, eşlenemezse olduğu gibi kalan sütunlar (serbest metin hedef olabilen alanlar). */
  soft?: readonly string[]
  /** Eşlenemeyen bu sütun değeri satırı düşürür (öteki eşlenemeyenler NULL olur). */
  dropIfUnmapped?: readonly string[]
}

const PROJ = 'project_id = @p'
const sub = (t: string): string => `(SELECT id FROM ${t} WHERE project_id = @p)`

/** Projeye ait kayıt kimlikleri (yorum, bağ, öneri gibi çok biçimli tabloların süzgeci). */
export const RECORD_IDS = ['issue', 'question', 'decision', 'spec', 'document', 'diagram', 'approval', 'requirement', 'goal', 'delivery', 'risk', 'report', 'expectation', 'work_package', 'phase', 'cycle', 'module']
  .map((t) => `SELECT id FROM ${t} WHERE project_id = @p`)
  .join(' UNION ')

export const TABLES: readonly TableDef[] = [
  { name: 'project', where: 'id = @p', pk: ['id'], fks: ['active_phase_id'], actors: ['created_by'] },
  { name: 'phase', where: PROJ, pk: ['id'], fks: ['project_id'], actors: ['created_by'] },
  { name: 'issue_state', where: PROJ, pk: ['id'], fks: ['project_id'] },
  { name: 'label', where: PROJ, pk: ['id'], fks: ['project_id'] },
  { name: 'cycle', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id'], actors: ['created_by'] },
  { name: 'module', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id'], actors: ['created_by', 'lead'] },
  { name: 'question_round', where: PROJ, pk: ['round_id'], fks: ['project_id'], actors: ['created_by'] },
  { name: 'question', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id', 'round_id'], actors: ['created_by', 'asked_by'] },
  { name: 'decision', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id', 'chosen_option_id', 'superseded_by', 'question_id'], actors: ['created_by'] },
  { name: 'decision_option', where: `decision_id IN ${sub('decision')}`, pk: ['id'], fks: ['decision_id'] },
  { name: 'question_option', where: `question_id IN ${sub('question')}`, pk: ['id'], fks: ['question_id', 'diagram_id'] },
  { name: 'comment', where: `record_id IN (${RECORD_IDS})`, pk: ['id'], fks: ['record_id'], actors: ['author'] },
  { name: 'question_answer', where: `question_id IN ${sub('question')}`, fks: ['question_id', 'option_id'], actors: ['by'], reseq: 'seq', order: 'seq' },
  { name: 'question_typed_answer', where: `question_id IN ${sub('question')}`, fks: ['question_id'] },
  { name: 'question_draft', where: `question_id IN ${sub('question')}`, fks: ['question_id'] },
  { name: 'question_change', where: `question_id IN ${sub('question')}`, pk: ['id'], fks: ['question_id'], actors: ['by'] },
  { name: 'question_clarification', where: `question_id IN ${sub('question')}`, fks: ['question_id', 'comment_id'], auto: 'seq', order: 'seq' },
  { name: 'spec', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id', 'decision_id'], actors: ['created_by', 'author'] },
  { name: 'spec_version', where: `spec_id IN ${sub('spec')}`, fks: ['spec_id'], actors: ['author'], nulls: ['author_token_id'], order: 'spec_id, n' },
  { name: 'spec_gate', where: `spec_id IN ${sub('spec')}`, fks: ['spec_id'] },
  { name: 'gate_result', where: `spec_id IN ${sub('spec')}`, pk: ['id'], fks: ['spec_id'], actors: ['by'], nulls: ['token_id'] },
  { name: 'spec_finding', where: `spec_id IN ${sub('spec')}`, pk: ['id'], fks: ['spec_id'], actors: ['closed_by'] },
  { name: 'issue', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id', 'state_id', 'cycle_id', 'parent_id', 'spec_ref', 'blocked_by_spec_id'], actors: ['created_by', 'assignee'] },
  { name: 'issue_label', where: `issue_id IN ${sub('issue')}`, fks: ['issue_id', 'label_id'] },
  { name: 'issue_module', where: `issue_id IN ${sub('issue')}`, fks: ['issue_id', 'module_id'] },
  { name: 'issue_relation', where: `from_id IN ${sub('issue')} AND to_id IN ${sub('issue')}`, pk: ['id'], fks: ['from_id', 'to_id'] },
  { name: 'issue_activity', where: `issue_id IN ${sub('issue')}`, pk: ['id'], fks: ['issue_id'], actors: ['actor'], order: 'at, id' },
  { name: 'approval', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id', 'spec_id'], actors: ['created_by', 'requested_by', 'decided_by'], nulls: ['assertion_json'] },
  { name: 'expectation', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id', 'issue_id'], actors: ['created_by'] },
  { name: 'goal', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id'], actors: ['created_by'] },
  { name: 'delivery', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id'], actors: ['created_by'] },
  { name: 'delivery_issue', where: `delivery_id IN ${sub('delivery')}`, fks: ['delivery_id', 'issue_id'] },
  { name: 'requirement', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id', 'goal_id', 'delivery_id'], actors: ['created_by', 'requested_by'] },
  { name: 'risk', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id'], actors: ['created_by', 'owner_id'] },
  { name: 'report', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id'], actors: ['created_by', 'author_id'], json: ['attachments'] },
  { name: 'work_package', where: PROJ, pk: ['id'], fks: ['project_id', 'phase_id'], actors: ['created_by'] },
  { name: 'document', where: PROJ, pk: ['id'], fks: ['project_id', 'parent_id'], actors: ['created_by'] },
  { name: 'document_version', where: `document_id IN ${sub('document')}`, fks: ['document_id'], actors: ['author'], order: 'document_id, n' },
  { name: 'document_comment', where: `document_id IN ${sub('document')}`, pk: ['id'], fks: ['document_id'], actors: ['author'] },
  { name: 'document_link', where: `document_id IN ${sub('document')}`, fks: ['document_id'], soft: ['target'] },
  { name: 'diagram', where: PROJ, pk: ['id'], fks: ['project_id'], actors: ['created_by'] },
  { name: 'diagram_version', where: `diagram_id IN ${sub('diagram')}`, fks: ['diagram_id'], actors: ['author'], order: 'diagram_id, n' },
  { name: 'diagram_pin', where: `diagram_id IN ${sub('diagram')}`, pk: ['id'], fks: ['diagram_id', 'question_id'], actors: ['by'] },
  { name: 'diagram_pin_message', where: `pin_id IN (SELECT id FROM diagram_pin WHERE diagram_id IN ${sub('diagram')})`, pk: ['id'], fks: ['pin_id'], actors: ['by'] },
  { name: 'diagram_mark', where: `diagram_id IN ${sub('diagram')}`, pk: ['id'], fks: ['diagram_id', 'issue_id'], actors: ['by'] },
  { name: 'proposal', where: `record_id IN (${RECORD_IDS})`, pk: ['id'], fks: ['record_id'], actors: ['by'] },
  { name: 'record_link', where: `from_id IN (${RECORD_IDS}) AND to_id IN (${RECORD_IDS})`, pk: ['id'], fks: ['from_id', 'to_id'], actors: ['created_by'] },
  { name: 'file', where: PROJ, pk: ['id'], fks: ['project_id'], actors: ['created_by'] },
  { name: 'chat_channel', where: `project_id = @p AND kind IN ('project', 'record')`, pk: ['id'], fks: ['project_id', 'record_id'] },
  { name: 'chat_message', where: `channel_id IN (SELECT id FROM chat_channel WHERE project_id = @p AND kind IN ('project', 'record'))`, pk: ['id'], fks: ['channel_id'], actors: ['author'], json: ['links', 'attachments', 'mentions'], auto: 'seq', order: 'seq' },
  { name: 'chat_message_source', where: `message_id IN (SELECT id FROM chat_message WHERE channel_id IN (SELECT id FROM chat_channel WHERE project_id = @p AND kind IN ('project', 'record')))`, pk: ['id'], fks: ['message_id', 'record_id'], actors: ['created_by'] },
  { name: 'glossary_term', where: PROJ, pk: ['id'], fks: ['project_id'], actors: ['created_by'] },
  { name: 'penpot_link', where: PROJ, pk: ['id'], fks: ['project_id', 'record_id'], actors: ['created_by'] },
  { name: 'plan_item', where: PROJ, pk: ['id'], fks: ['project_id'], actors: ['created_by'] },
  { name: 'plan_item_link', where: `item_id IN ${sub('plan_item')}`, fks: ['item_id', 'target_id'], dropIfUnmapped: ['target_id'] },
  { name: 'project_link', where: PROJ, pk: ['id'], fks: ['project_id'] },
  { name: 'project_counter', where: PROJ, fks: ['project_id'] },
]

export const TABLE_NAMES: ReadonlySet<string> = new Set(TABLES.map((t) => t.name))

/** Hiçbir koşulda içe aktarılmayan sütunlar (arşiv bunları taşısa bile reddedilir). */
export const FORBIDDEN_COLUMNS: ReadonlySet<string> = new Set(['password_hash', 'token_hash', 'webhook_secret', 'csrf_token_hash', 'id_hash', 'public_key', 'sig', 'authenticator_data'])
