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
