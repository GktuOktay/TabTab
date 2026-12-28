# ADR-0013: Runner ve ajan kitinin kaldırılması

- Durum: Kabul edildi (Accepted) · Tarih: 2026-12-26
- İlgili: ADR-0003 (ajan sınırı ve MCP), ADR-0012 (kurtarma anahtarı) · Spec: 0029

## Bağlam
TabTab bir kayıt ve CEO karar masasıdır, ama içinde ajan çalıştıran runner ve depolara şablon dağıtan ajan kiti vardı. Canlıda runner boştaydı, tabloları boştu. Dışarıda çalışan ajanlar MCP ile bağlanır; onları TabTab'ın başlatması gerekmez.

## Seçenekler

**Runner tabloları**
- A. Hepsini `DROP` ile silmek: eski imaj yeni şemada başlamaz, dönüş veri kaybettirir.
- B. Yalnız `runner_session`'ı yeniden adlandırmak: aynı bedel.
- C. Hepsini bırakmak, migration yazmamak (seçilen).

**Güncellemede eski konteyner ve hacimler**
- A. Güncelleme komutu aynı kalır: eski konteyner sahipsiz çalışır.
- B. Hacimler otomatik silinir: Claude girişi ve gönderilmemiş kod gidebilir.
- C. `--remove-orphans`, hacimler elle silinir (seçilen).

## Karar
- **TabTab ajan çalıştırmaz.** Runner (kod, konteyner, Dockerfile hedefi, giriş betiği, launchd örneği, uçlar, ekranlar, rehber) ve ajan kiti (`get_agent_guide`, `templates/agent`) kaldırılır. Zamanlanmış işleri çalıştıran `apps/server/src/jobs/runner.ts` bununla ilgili değildir ve kalır.
- **Veritabanı değişmez.** Runner tabloları kalır; iş özeti `runner_session` tablosunda durur.
- **`save_work_summary` kalır ve artık `write:issues` ister** (kırıcı değişiklik). İsteğe bağlı `idempotencyKey` alır.
- **`get_work_summary` eklendi** (CEO kararı K-1: evet). Yalnız çağıran ajan kimliğinin, izinli projedeki özetini döndürür; kapsam `read`.
- **`172.30.0.4` Bearer kaynak listesinden çıktı.** Kök `compose.yaml` yalnız `127.0.0.1`, `::1` ve `172.30.0.1` adreslerini kabul eder.
- **Güncelleme** `--remove-orphans` ile yapılır. TabTab eski runner hacimlerini silmez; eski token'ın iptali önerilir (`docs/kilavuz/kurulum.md`).

## Reddedilen seçenekler
Yukarıdaki A ve B seçenekleri (her iki başlıkta).

## Sonuçlar
- ADR-0012'nin, Docker'da aynı bilgisayarı tanımak için B seçeneğini (Bearer listesini kullanmak) runner adresiyle eleyen gerekçesi artık geçmez. ADR-0012'nin kararı değişmez.
- `write:issues` kapsamı olmayan token `save_work_summary` çağırınca `403 scope_missing` alır.
- Bu karar tek başına yalnız eski imaja dönülerek geri alınır. Aynı sürümdeki `3700_recovery_key.sql` yüzünden 1.2.x'ten gelen kullanıcı yedekle döner.

**Kalan risk (kabul edildi)**
- Dört boş tablo ve eski adlı bir tablo 0030'a kadar kalır.
- Kaldırılmayan eski runner konteyneri, iptal edilmemiş token'la yayın portundan (`host.docker.internal`) hâlâ bağlanabilir.

## 0030'a devir (PostgreSQL geçişi)
Runner tabloları `apps/server/src/db/schema.ts` içinde yoktur; yalnız migration'larda ve ham SQL'dedir, 0030 onları ayrıca ele alır.
- `runner_session` → `work_summary`: `agent_id`, `item_kind`, `item_id`, `item_key`, `summary`, `summary_at`, `updated_at`; PK (`agent_id`, `item_kind`, `item_id`), `agent_id` → `agent` FK. Yalnız `summary IS NOT NULL` satırları, aktarım paketiyle değil veritabanından kopyalanır. `session_id`, `last_used_at`, `transcript_tokens` taşınmaz.
- `runner_setting`, `runner_run`, `runner_baseline`, `runner_active` PostgreSQL'de oluşturulmaz.
- `question.origin_session_key` artık okunmaz; 0030 kaldırabilir.
- Eski yedek ve yalnız imajla dönüş sözü PostgreSQL geçişine kadar geçerlidir.
