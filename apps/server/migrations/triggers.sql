-- Tetikleyiciler (spec-0001 §6.3). Her migration işleminde DROP TRIGGER IF EXISTS + yeniden CREATE (§14.1).
-- Yeni tetikleyici bu dosyaya eklenir; sarmalayıcı sayıyı ve adları `sqlite_master` ile karşılaştırır.

-- TR-1
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_event
BEGIN
  SELECT RAISE(ABORT, 'audit_append_only');
END;

-- TR-2
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_event
BEGIN
  SELECT RAISE(ABORT, 'audit_append_only');
END;

-- TR-3: hash'i uygulama hesaplar, tetikleyici yalnız bağı doğrular.
CREATE TRIGGER audit_chain_link BEFORE INSERT ON audit_event
WHEN NEW.prev_hash IS NOT COALESCE(
  (SELECT hash FROM audit_event ORDER BY seq DESC LIMIT 1),
  '0000000000000000000000000000000000000000000000000000000000000000')
BEGIN
  SELECT RAISE(ABORT, 'audit_chain_break');
END;

-- TR-4: spec sürümü değişmez.
CREATE TRIGGER spec_version_immutable_update BEFORE UPDATE ON spec_version
BEGIN
  SELECT RAISE(ABORT, 'spec_version_immutable');
END;

CREATE TRIGGER spec_version_immutable_delete BEFORE DELETE ON spec_version
BEGIN
  SELECT RAISE(ABORT, 'spec_version_immutable');
END;

-- TR-5: salt eklemeli tablolar ve tek kez yazılan cevap.
CREATE TRIGGER gate_result_append_only_update BEFORE UPDATE ON gate_result
BEGIN
  SELECT RAISE(ABORT, 'gate_result_append_only');
END;

CREATE TRIGGER gate_result_append_only_delete BEFORE DELETE ON gate_result
BEGIN
  SELECT RAISE(ABORT, 'gate_result_append_only');
END;

CREATE TRIGGER issue_activity_append_only_update BEFORE UPDATE ON issue_activity
BEGIN
  SELECT RAISE(ABORT, 'issue_activity_append_only');
END;

CREATE TRIGGER issue_activity_append_only_delete BEFORE DELETE ON issue_activity
BEGIN
  SELECT RAISE(ABORT, 'issue_activity_append_only');
END;

CREATE TRIGGER question_answer_once_update BEFORE UPDATE ON question_answer
BEGIN
  SELECT RAISE(ABORT, 'question_answer_once');
END;

CREATE TRIGGER question_answer_once_delete BEFORE DELETE ON question_answer
BEGIN
  SELECT RAISE(ABORT, 'question_answer_once');
END;

-- TR-6 (F-1 yedek): imzasız spec'e (spec_ref ya da implements bağı) bağlı iş başlangıç durumuna alınamaz.
-- "İmzalı" = iptal edilmemiş imza, version_n = spec.current_version ve body_hash güncel spec_version ile eşit.
-- spec-0046: reddedilmiş spec, imza satırı olsa da imzalı sayılmaz. Spec'in projesinin imza kaynağı `git` ise ve spec reddedilmemişse imza aranmaz.
CREATE TRIGGER f1_issue_start_guard_insert BEFORE INSERT ON issue
WHEN NEW.status IN ('todo','doing','review','done') AND (
  (NEW.spec_ref IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM spec s
      JOIN spec_version sv ON sv.spec_id = s.id AND sv.n = s.current_version
      JOIN signature sg ON sg.spec_id = s.id AND sg.version_n = s.current_version AND sg.body_hash = sv.body_hash AND sg.revoked_at IS NULL
    WHERE s.id = NEW.spec_ref AND s.status <> 'rejected') AND NOT EXISTS (
    SELECT 1 FROM spec s JOIN project p ON p.id = s.project_id
    WHERE s.id = NEW.spec_ref AND p.spec_signature_source = 'git' AND s.status <> 'rejected'))
  OR EXISTS (
    SELECT 1 FROM record_link rl
    WHERE rl.kind = 'implements' AND rl.to_type = 'issue' AND rl.to_id = NEW.id AND NOT EXISTS (
      SELECT 1 FROM spec s
        JOIN spec_version sv ON sv.spec_id = s.id AND sv.n = s.current_version
        JOIN signature sg ON sg.spec_id = s.id AND sg.version_n = s.current_version AND sg.body_hash = sv.body_hash AND sg.revoked_at IS NULL
      WHERE s.id = rl.from_id AND s.status <> 'rejected') AND NOT EXISTS (
      SELECT 1 FROM spec s JOIN project p ON p.id = s.project_id
      WHERE s.id = rl.from_id AND p.spec_signature_source = 'git' AND s.status <> 'rejected'))
)
BEGIN
  SELECT RAISE(ABORT, 'spec_unsigned');
END;

CREATE TRIGGER f1_issue_start_guard_update BEFORE UPDATE OF status ON issue
WHEN NEW.status IN ('todo','doing','review','done') AND (
  (NEW.spec_ref IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM spec s
      JOIN spec_version sv ON sv.spec_id = s.id AND sv.n = s.current_version
      JOIN signature sg ON sg.spec_id = s.id AND sg.version_n = s.current_version AND sg.body_hash = sv.body_hash AND sg.revoked_at IS NULL
    WHERE s.id = NEW.spec_ref AND s.status <> 'rejected') AND NOT EXISTS (
    SELECT 1 FROM spec s JOIN project p ON p.id = s.project_id
    WHERE s.id = NEW.spec_ref AND p.spec_signature_source = 'git' AND s.status <> 'rejected'))
  OR EXISTS (
    SELECT 1 FROM record_link rl
    WHERE rl.kind = 'implements' AND rl.to_type = 'issue' AND rl.to_id = NEW.id AND NOT EXISTS (
      SELECT 1 FROM spec s
        JOIN spec_version sv ON sv.spec_id = s.id AND sv.n = s.current_version
        JOIN signature sg ON sg.spec_id = s.id AND sg.version_n = s.current_version AND sg.body_hash = sv.body_hash AND sg.revoked_at IS NULL
      WHERE s.id = rl.from_id AND s.status <> 'rejected') AND NOT EXISTS (
      SELECT 1 FROM spec s JOIN project p ON p.id = s.project_id
      WHERE s.id = rl.from_id AND p.spec_signature_source = 'git' AND s.status <> 'rejected'))
)
BEGIN
  SELECT RAISE(ABORT, 'spec_unsigned');
END;

-- TR-7: imza yalnız güncel sürüm ve güncel gövde özeti için atılır.
CREATE TRIGGER signature_current_only BEFORE INSERT ON signature
WHEN NEW.version_n IS NOT (SELECT current_version FROM spec WHERE id = NEW.spec_id)
  OR NEW.body_hash IS NOT (SELECT sv.body_hash FROM spec s JOIN spec_version sv ON sv.spec_id = s.id AND sv.n = s.current_version WHERE s.id = NEW.spec_id)
BEGIN
  SELECT RAISE(ABORT, 'version_conflict');
END;

-- TR-8: durum kısa adı ile durum kaydının slug'ı uyuşmalı.
CREATE TRIGGER issue_status_state_sync BEFORE UPDATE OF state_id ON issue
WHEN NEW.status IS NOT (SELECT slug FROM issue_state WHERE id = NEW.state_id)
BEGIN
  SELECT RAISE(ABORT, 'state_mismatch');
END;

-- TR-B3-1: belge ve diyagram sürümü değişmez (spec-0003 §4).
CREATE TRIGGER document_version_immutable_update BEFORE UPDATE ON document_version
BEGIN
  SELECT RAISE(ABORT, 'document_version_immutable');
END;

CREATE TRIGGER document_version_immutable_delete BEFORE DELETE ON document_version
BEGIN
  SELECT RAISE(ABORT, 'document_version_immutable');
END;

CREATE TRIGGER diagram_version_immutable_update BEFORE UPDATE ON diagram_version
BEGIN
  SELECT RAISE(ABORT, 'diagram_version_immutable');
END;

CREATE TRIGGER diagram_version_immutable_delete BEFORE DELETE ON diagram_version
BEGIN
  SELECT RAISE(ABORT, 'diagram_version_immutable');
END;

-- TR-B3-2: FTS5 bakımı (spec-0003 §4). Görünürlük ve kapsam indekste tutulmaz; sorgu anında kaynak tablodan süzülür.
CREATE TRIGGER search_issue_ai AFTER INSERT ON issue
BEGIN
  DELETE FROM search_fts WHERE rowid = (SELECT id FROM search_doc WHERE type = 'issue' AND record_id = NEW.id);
  INSERT OR IGNORE INTO search_doc (type, record_id) VALUES ('issue', NEW.id);
  INSERT INTO search_fts (rowid, title, body) SELECT id, replace(replace(NEW.title, 'ı', 'i'), 'İ', 'I'), replace(replace(NEW.body, 'ı', 'i'), 'İ', 'I') FROM search_doc WHERE type = 'issue' AND record_id = NEW.id;
END;

CREATE TRIGGER search_issue_au AFTER UPDATE OF title, body ON issue
BEGIN
  DELETE FROM search_fts WHERE rowid = (SELECT id FROM search_doc WHERE type = 'issue' AND record_id = NEW.id);
  INSERT OR IGNORE INTO search_doc (type, record_id) VALUES ('issue', NEW.id);
  INSERT INTO search_fts (rowid, title, body) SELECT id, replace(replace(NEW.title, 'ı', 'i'), 'İ', 'I'), replace(replace(NEW.body, 'ı', 'i'), 'İ', 'I') FROM search_doc WHERE type = 'issue' AND record_id = NEW.id;
END;

CREATE TRIGGER search_question_ai AFTER INSERT ON question
BEGIN
  DELETE FROM search_fts WHERE rowid = (SELECT id FROM search_doc WHERE type = 'question' AND record_id = NEW.id);
  INSERT OR IGNORE INTO search_doc (type, record_id) VALUES ('question', NEW.id);
  INSERT INTO search_fts (rowid, title, body) SELECT id, replace(replace(NEW.title, 'ı', 'i'), 'İ', 'I'), replace(replace(NEW.body, 'ı', 'i'), 'İ', 'I') FROM search_doc WHERE type = 'question' AND record_id = NEW.id;
END;

CREATE TRIGGER search_question_au AFTER UPDATE OF title, body ON question
BEGIN
  DELETE FROM search_fts WHERE rowid = (SELECT id FROM search_doc WHERE type = 'question' AND record_id = NEW.id);
  INSERT OR IGNORE INTO search_doc (type, record_id) VALUES ('question', NEW.id);
  INSERT INTO search_fts (rowid, title, body) SELECT id, replace(replace(NEW.title, 'ı', 'i'), 'İ', 'I'), replace(replace(NEW.body, 'ı', 'i'), 'İ', 'I') FROM search_doc WHERE type = 'question' AND record_id = NEW.id;
END;

CREATE TRIGGER search_decision_ai AFTER INSERT ON decision
BEGIN
  DELETE FROM search_fts WHERE rowid = (SELECT id FROM search_doc WHERE type = 'decision' AND record_id = NEW.id);
  INSERT OR IGNORE INTO search_doc (type, record_id) VALUES ('decision', NEW.id);
  INSERT INTO search_fts (rowid, title, body) SELECT id, replace(replace(NEW.title, 'ı', 'i'), 'İ', 'I'), replace(replace(NEW.context, 'ı', 'i'), 'İ', 'I') FROM search_doc WHERE type = 'decision' AND record_id = NEW.id;
END;

CREATE TRIGGER search_decision_au AFTER UPDATE OF title, context ON decision
BEGIN
  DELETE FROM search_fts WHERE rowid = (SELECT id FROM search_doc WHERE type = 'decision' AND record_id = NEW.id);
  INSERT OR IGNORE INTO search_doc (type, record_id) VALUES ('decision', NEW.id);
  INSERT INTO search_fts (rowid, title, body) SELECT id, replace(replace(NEW.title, 'ı', 'i'), 'İ', 'I'), replace(replace(NEW.context, 'ı', 'i'), 'İ', 'I') FROM search_doc WHERE type = 'decision' AND record_id = NEW.id;
END;

CREATE TRIGGER search_spec_vi AFTER INSERT ON spec_version
BEGIN
  DELETE FROM search_fts WHERE rowid = (SELECT id FROM search_doc WHERE type = 'spec' AND record_id = NEW.spec_id);
  INSERT OR IGNORE INTO search_doc (type, record_id) VALUES ('spec', NEW.spec_id);
  INSERT INTO search_fts (rowid, title, body) SELECT id, replace(replace((SELECT title FROM spec WHERE id = NEW.spec_id), 'ı', 'i'), 'İ', 'I'), replace(replace(NEW.body, 'ı', 'i'), 'İ', 'I') FROM search_doc WHERE type = 'spec' AND record_id = NEW.spec_id;
END;

CREATE TRIGGER search_document_vi AFTER INSERT ON document_version
BEGIN
  DELETE FROM search_fts WHERE rowid = (SELECT id FROM search_doc WHERE type = 'document' AND record_id = NEW.document_id);
  INSERT OR IGNORE INTO search_doc (type, record_id) VALUES ('document', NEW.document_id);
  INSERT INTO search_fts (rowid, title, body) SELECT id, replace(replace((SELECT title FROM document WHERE id = NEW.document_id), 'ı', 'i'), 'İ', 'I'), replace(replace(NEW.search_text, 'ı', 'i'), 'İ', 'I') FROM search_doc WHERE type = 'document' AND record_id = NEW.document_id;
END;

CREATE TRIGGER search_document_tu AFTER UPDATE OF title ON document
BEGIN
  DELETE FROM search_fts WHERE rowid = (SELECT id FROM search_doc WHERE type = 'document' AND record_id = NEW.id);
  INSERT OR IGNORE INTO search_doc (type, record_id) VALUES ('document', NEW.id);
  INSERT INTO search_fts (rowid, title, body) SELECT id, replace(replace(NEW.title, 'ı', 'i'), 'İ', 'I'), replace(replace(COALESCE((SELECT search_text FROM document_version WHERE document_id = NEW.id AND n = NEW.current_version), ''), 'ı', 'i'), 'İ', 'I') FROM search_doc WHERE type = 'document' AND record_id = NEW.id;
END;

CREATE TRIGGER search_diagram_vi AFTER INSERT ON diagram_version
BEGIN
  DELETE FROM search_fts WHERE rowid = (SELECT id FROM search_doc WHERE type = 'diagram' AND record_id = NEW.diagram_id);
  INSERT OR IGNORE INTO search_doc (type, record_id) VALUES ('diagram', NEW.diagram_id);
  INSERT INTO search_fts (rowid, title, body) SELECT id, replace(replace((SELECT title FROM diagram WHERE id = NEW.diagram_id), 'ı', 'i'), 'İ', 'I'), replace(replace(NEW.search_text, 'ı', 'i'), 'İ', 'I') FROM search_doc WHERE type = 'diagram' AND record_id = NEW.diagram_id;
END;

CREATE TRIGGER search_diagram_tu AFTER UPDATE OF title ON diagram
BEGIN
  DELETE FROM search_fts WHERE rowid = (SELECT id FROM search_doc WHERE type = 'diagram' AND record_id = NEW.id);
  INSERT OR IGNORE INTO search_doc (type, record_id) VALUES ('diagram', NEW.id);
  INSERT INTO search_fts (rowid, title, body) SELECT id, replace(replace(NEW.title, 'ı', 'i'), 'İ', 'I'), replace(replace(COALESCE((SELECT search_text FROM diagram_version WHERE diagram_id = NEW.id AND n = NEW.current_version), ''), 'ı', 'i'), 'İ', 'I') FROM search_doc WHERE type = 'diagram' AND record_id = NEW.id;
END;

-- TR-S-1: sohbet mesajı ve diyagram iğnesi FTS dizininde (0900). Sohbet mesajı değişmez: yalnız INSERT.
CREATE TRIGGER search_chat_ai AFTER INSERT ON chat_message
BEGIN
  DELETE FROM search_fts WHERE rowid = (SELECT id FROM search_doc WHERE type = 'chat' AND record_id = NEW.id);
  INSERT OR IGNORE INTO search_doc (type, record_id) VALUES ('chat', NEW.id);
  INSERT INTO search_fts (rowid, title, body) SELECT id, '', replace(replace(NEW.body, 'ı', 'i'), 'İ', 'I') FROM search_doc WHERE type = 'chat' AND record_id = NEW.id;
END;

CREATE TRIGGER search_pin_ai AFTER INSERT ON diagram_pin
BEGIN
  DELETE FROM search_fts WHERE rowid = (SELECT id FROM search_doc WHERE type = 'pin' AND record_id = NEW.id);
  INSERT OR IGNORE INTO search_doc (type, record_id) VALUES ('pin', NEW.id);
  INSERT INTO search_fts (rowid, title, body) SELECT d.id, replace(replace(q.title, 'ı', 'i'), 'İ', 'I'), replace(replace(q.body, 'ı', 'i'), 'İ', 'I') FROM search_doc d, question q WHERE d.type = 'pin' AND d.record_id = NEW.id AND q.id = NEW.question_id;
END;

CREATE TRIGGER search_pin_qu AFTER UPDATE OF title, body ON question
BEGIN
  DELETE FROM search_fts WHERE rowid IN (SELECT id FROM search_doc WHERE type = 'pin' AND record_id IN (SELECT id FROM diagram_pin WHERE question_id = NEW.id));
  INSERT INTO search_fts (rowid, title, body) SELECT d.id, replace(replace(NEW.title, 'ı', 'i'), 'İ', 'I'), replace(replace(NEW.body, 'ı', 'i'), 'İ', 'I') FROM search_doc d JOIN diagram_pin p ON p.id = d.record_id WHERE d.type = 'pin' AND p.question_id = NEW.id;
END;
