Status: İmzalandı — CEO ön onayı, 2026-11-18 (sohbette "hepsini imzaladığımı varsay"), sürüm R1
Lane: 3

# spec-0004 · Backend B4 (git bağlantısı + dağıtım/güncelleme)

- Tarih: 2026-11-18 · Yazar: business-analyst · İmzacı: CEO
- Bağlam: [backend-mimarisi.md](../mimari/backend-mimarisi.md) (§11 B4 satırı, §13 riskler: cosign kimliği, migration genişlet-daralt), [spec-0001](spec-0001-backend-b0-b1.md) (onay/WebAuthn, §14 yedek, §20.12 tedarik zinciri), [ADR-0005](../mimari/ADR-0005-dagitim-ve-guncelleme.md), [musteri-isterleri.md](../musteri-isterleri.md) §3.22 (F-115: yönetilen proje repoları; Masa'nın kendi güncelleme kanalı karışmaz).
- Numara notu: bu depoda `spec-0004` boştur; paralel bir depoda aynı numara başka belgeye verilmiş olabilir, birleştirmede yeniden numaralanır.
- Migration aralığı: **0300–0399** (paralel fazlar 0100+/0200+ kullanır). Bu spec yalnız `0300_git_updates.sql` ekler (yalnız yeni tablolar).

## 1. Amaç

1. Her yönetilen projeye **salt okunur** git bağlantısı: commit, dal, PR; commit/PR başlığındaki `[KOD-12]` aynı projenin işine bağlanır.
2. **push / merge / tag / deploy** eylemlerini ajan yalnız **ister**; yürütme yalnız CEO'nun **WebAuthn** ile onayladığı `approval` sonrası, sunucuda, bir kez olur.
3. **Güncelleyici** (`./stack tabtab update`): imza doğrula (gömülü sabit politika) → bakım → yedek → çek → migration → başlat → sağlık; başarısızsa otomatik geri dönüş, veri kaybı yok.
4. `./stack` yedek/geri yükleme komutları; geri yükleme CI'da koşar.
5. Ön yüz: Proje > **Git** sekmesi, Ayarlar > **Güncelleme**. MCP: `list_commits`, `request_git_action`.

Kapsam dışı: forge API'sine (GitHub vb.) ağ çağrısı, CI sonucunun çekilmesi (F-115 CI kısmı), repo `docs/` ↔ Masa eşitlemesi (F-116), gerçek `deploy` kancası (§4.5), güncelleme için arayüzden başlatma düğmesi, otomatik "yeni sürüm var" denetimi (sunucu kayıt defterine hiç bağlanmaz; N-1c).

## 2. Kararlar

| # | Karar | Gerekçe |
|---|---|---|
| D-1 | Git okuma **yerel klon yoklaması** (5 dk, `poll`) ya da **webhook** (`webhook`); sunucu `fetch/pull` yapmaz, ağa çıkmaz | Sunucu konteyneri dışa kapalı kalır; klonu güncel tutmak host tarafındadır |
| D-2 | Klon yolu `TABTAB_GIT_ROOT` altında olmalı (symlink çözülür), `.git` içermeli; **bir klon yalnız bir projeye** bağlanır | Yol kaçışı yok; ürün deposu ile proje depoları karışmaz (isterler §3.22) |
| D-3 | Ürün (TabTab) deposu `isProduct` ile açıkça işaretlenir; güncelleyici hiçbir zaman git bağlantısını okumaz (test: modül bağımsızlığı) | Masa güncelleme kanalı proje repolarından ayrı (N-1b) |
| D-4 | Ajanın eylem isteği **`git_action` + zarf `approval` tek işlemde** doğar; onay metni (`action`, `impact`, `evidence`) sunucuda parametrelerden üretilir ve WebAuthn challenge'ına bağlıdır (`tabtab-approve-v1`) | CEO ne imzaladığını görür; ajan metni ile parametre ayrışamaz |
| D-5 | Eylem türleri: `push` → onay türü `push`; `merge`, `tag` → `push` (yayın etkili zarf); `deploy` → `deploy`. `approval.type` CHECK'i değişmez (genişlet-daralt) | Mevcut tabloya dokunmadan |
| D-6 | Güncelleyici host'ta **node ile** çalışır (`apps/server/dist/updater-cli.js`); doğrulama politikası kodda **sabit**, yalnız depo adı CEO'nun `release.env`'inden gelir | Mimari §13: kimlik yanlış yazılırsa doğrulama anlamsızlaşır; konteyner Docker soketi görmez |
| D-7 | Otomatik geri dönüş için **düz, 0600, `integrity_check`'li** `VACUUM INTO` anlık görüntüsü (yedek hacminde) + ayrıca şifreli yedek; anlık görüntü başarıdan sonra silinir | `age` açık anahtarla şifreler, çözmek CEO anahtarı ister; otomatik geri dönüş anahtarsız çalışmalı |

## 3. Veri (migration `0300_git_updates`)

`git_connection` (proje başına tek; `webhook_secret` yalnız `webhook` kipinde), `git_commit` (`UNIQUE(project_id, sha)`), `git_commit_issue`, `git_branch`, `git_pull_request`, `git_action` (`approval_id UNIQUE`; durum: `requested → running → succeeded|failed`, ya da `rejected`), `system_flag` (bakım bayrağı), `update_run`. Hepsi yeni tablo; korunan tablolara dokunulmaz; linter geçer.

## 4. Git

### 4.1 Uçlar (OpenAPI `git`, `system` etiketleri)

| Uç | Kim | Not |
|---|---|---|
| `GET/PUT/DELETE /projects/{id}/git` | okuma: CEO+ajan(`read`); PUT/DELETE: yalnız CEO | PUT'ta `webhook` kipinde gizli anahtar **yalnız bu yanıtta** döner |
| `POST /projects/{id}/git/sync` | CEO | Elle eşitleme; denetim `syncGit` |
| `GET .../git/commits?branch&issue&limit`, `.../branches`, `.../pulls`, `.../actions` | CEO+ajan(`read`) | Müşteri görünümünde 404 |
| `POST .../git/actions` | ajan(`write:approvals`) ya da CEO; `Idempotency-Key` zorunlu (ajan) | **Yürütmez**; `201 {actionId, approvalId, approvalKey}` |
| `POST .../git/webhook` | kimliksiz; **izinli kaynak (`TABTAB_BEARER_SOURCES`) + HMAC-SHA256** | `x-github-event: pull_request|push`; zamanlama-güvenli karşılaştırma; ham gövde yalnız bu rotada |
| `GET /system/update` | yalnız CEO | §5.3 |

### 4.2 Bağ kuralı

Mesajdaki `[A-Z][A-Z0-9]{1,9}-\d+` köşeli anahtarlar **aynı projenin** işlerine bağlanır; başka projenin anahtarı sessizce yok sayılır. Eşitleme idempotenttir (kopya yok).

### 4.3 Eylem parametreleri

`push {branch}`, `merge {from, into}`, `tag {tag, ref?}`, `deploy {target: staging|production, ref}`. Her ref adı: `^[A-Za-z0-9._/-]{1,100}$`, `-` ile başlayamaz, `..` ve `/` başı/sonu yasak (argüman enjeksiyonu ve yol kaçışı 422). Komutlar dizi argümanlı `execFile` (kabuk yok), `--` ayırıcılı.

### 4.4 Yürütme kapıları (tek giriş: `GitService.runApproved`)

1. Onay satırı `approved`, `decided_by = ceo` ve **assertion kayıtlı** (WebAuthn doğrulaması karar anında yapılmıştır).
2. Onay türü eylemle uyumlu (`deploy`↔`deploy`, diğerleri `push`).
3. `requested → running` geçişi tam bir satır değiştirir (çift yürütme yok; ikinci karar `409 approval_stale`).
4. Bağlantı hâlâ var. Aksi halde eylem `failed` ve yürütücü çağrılmaz.

Ret: `rejected`, yürütücü çağrılmaz. Yürütücü hatası: `failed` + acil bildirim; onay kararı kalıcıdır. Sonuç `executeGitAction` olarak denetlenir (sistem principal'ı).

### 4.5 Yürütücü

`GitCliExecutor`: `push` (`origin`), `merge` (`--no-ff`, çatışmada `merge --abort`), `tag` (açıklamalı). **`deploy` bu sürümde yapılandırılmamıştır** ve `deploy_not_configured` ile açıkça `failed` olur (proje başına dağıtım kancası sonraki iş). `TABTAB_GIT_EXECUTOR=fake` yalnız geliştirme/test: hiçbir şey yürütmez, `git-fake-executor.log` dosyasına yazar; **üretimde yapılandırma hatası**.

## 5. Güncelleme ve yedek

### 5.1 Doğrulama politikası (sabit)

`cosign verify <imaj@sha256:…> --certificate-identity-regexp '^https://github\.com/<repo>/\.github/workflows/release\.yml@refs/tags/v<semver>$' --certificate-oidc-issuer https://token.actions.githubusercontent.com`. Başvuru **digest ile sabit** ve `ghcr.io/<repo küçük harf>/tabtab` olmalı; etiket ve başka kayıt defteri reddedilir. `./stack verify` ile aynı kural (testte karşılaştırılır).

### 5.2 Akış (`runUpdate`)

çöz → **doğrula (reddedilirse hiçbir şey çalışmaz: bakım, yedek, çekme, migration, başlatma yok)** → bakım (yazma `503 maintenance`, `Retry-After: 30`; REST ve MCP yazma araçları) → yedek (şifreli + düz anlık görüntü) → `docker pull` → **yeni imajla** `migrate` (tek seferlik konteyner) → `release.env` yeni digest + `up --wait` → sağlık (`/readyz` + `/version` hedef sürümle eşit; 30×2 sn) → bakım kapanır, anlık görüntü silinir, kayıt yazılır.

Migration adımından sonraki her hata: yığın durdurulur, anlık görüntü **eski imajla** geri yüklenir (`restoreBackup`: bütünlük, zincir, çapa doğrulaması; `--accept-loss` çünkü bakımda kullanıcı yazması yoktur, yalnız başarısız denemenin kayıtları gidebilir), `release.env` eski digest'e döner, eski imaj başlar, bakım kapanır. Yedek/çekme hatası: veritabanına dokunulmaz, yalnız bakım kapanır. Geri dönüş de başarısızsa: durum `failed`, bakım **açık** kalır, anlık görüntü **silinmez**, çıkış kodu 3 (elle `./stack restore`). Çıkış kodları: 0 kuruldu, 1 reddedildi, 2 geri dönüldü, 3 elle müdahale.

### 5.3 Durum ve kayıt

Host güncelleyicisi sonucu `cli.js update-record` ile (stdin JSON, zod `strict`) yazar: `update_run` + denetim (`recordUpdate`, çapalı) + CEO bildirimi (başarısızlıkta acil `audit_alarm`). `GET /system/update`: sürüm, commit, son migration, bakım kipi, politika, son 10 çalışma. Güncelleme arayüzden **başlatılamaz** (host komutu).

### 5.4 Yedek ve geri yükleme komutları

`./stack tabtab backup` (mevcut) ve `./stack tabtab restore <daily-….db.age> --identity <age-anahtarı> [--accept-loss]`: yalnız `/backups` içindeki dosya adı (yol yok), anahtar tek seferlik konteynere salt okur bağlanır, uygulama durdurulur → geri yükleme → başlatılır. Geri yükleme **CI'da** her çalışmada koşar (`restore.test.ts`, `rollback-db.test.ts`; ayrıca açık adlı CI adımı).

## 6. MCP (§8'e ek)

| Araç | Kapsam | Not |
|---|---|---|
| `list_commits` | `read` | Konu/yazar/dal serbest metni `untrusted` altında; özet satırına girmez |
| `request_git_action` | `write:approvals` | `idempotencyKey` zorunlu; yürütmez, onay açar; sonuç `get_approval` ile izlenir |

Yürütme, onay, karar araçları **yoktur** (tools/list testi). Eylem adları (`connectGit`, `syncGit`, `requestGitAction`, `viewUpdates`) yetki matrisindedir; ajan CEO eylemlerinde `403 agent_not_allowed` + denetim.

## 7. Ön yüz

- **Proje > Git** (`?t=git`): bağlantı kartı (kip, son eşitleme/hata, "Şimdi eşitle"), bağlanma formu (webhook anahtarı yalnız bir kez), commit listesi (iş anahtarı bağlantıları), dallar, PR'lar, git eylemleri ve onay durumları. Yürütme/onay düğmesi **yok**; onay yalnız Onaylar ekranında passkey ile.
- **Ayarlar > Güncelleme** (`?t=guncelleme`): kurulu sürüm, şema, bakım kipi, sabit politika, son çalışmalar.
- `mock` veri kaynağında iki sekme "yalnız sunucu modunda" der.

## 8. Kabul ölçütleri (taze çıktıyla)

| # | Ölçüt | Test |
|---|---|---|
| B4-1 | Bozuk/sahte imzalı imaj kurulmaz; reddedilirse docker'a (pull/run/up/backup) hiç dokunulmaz | `update/updater.test.ts`, `update/host-fakes.test.ts` (sahte cosign gömülü politikayı değerlendirir), `policy.test.ts` |
| B4-2 | Cosign politikası sabit ve `./stack verify` ile aynı | `policy.test.ts`, `host-fakes.test.ts` (stack argümanları birebir) |
| B4-3 | Kasıtlı başarısız migration: otomatik geri dönüş, veri ve denetim zinciri aynı; sağlıksız yeni imajda da | `update/rollback-db.test.ts` (gerçek SQLite) |
| B4-4 | Geri yükleme CI'da denenir | `jobs/restore.test.ts`, `rollback-db.test.ts`, `ci.yml` adımı |
| B4-5 | Ajan push/deploy'u yürütemez: yalnız ister; CEO karar vermeden yürütücü çalışmaz; passkey'siz onay yok; ikinci karar yürütmez; ret yürütmez | `git/git-actions.test.ts`, e2e `git-approval.spec.ts` |
| B4-6 | Commit → iş bağı (yalnız aynı proje), idempotent eşitleme, yol koruması, webhook HMAC + kaynak | `git/git-read.test.ts` |
| B4-7 | Bakımda yazma 503, okuma çalışır | `git-actions.test.ts`, `update/status.test.ts` |
| B4-8 | MCP araçları, `untrusted`, yürütme aracı yok | `git-actions.test.ts`, `mcp/tools-list.snapshot.test.ts` |
| B4-9 | Ön yüz sekmeleri | `web/src/features/git/gitTabs.test.tsx` |

## 9. Riskler ve açık noktalar

| Risk | Etki | Azaltma / durum |
|---|---|---|
| Güncelleyici host'ta node ve derlenmiş `dist` ister | Kurulum yükü | `./stack update` yoksa açık hata verir; `deploy/host/KURULUM.md`'ye eklendi |
| Gerçek `docker`/`cosign` ile uçtan uca deneme yapılmadı (yalnız sahte ikililer) | Orta | Adım sırası ve argümanlar sahte `docker` günlüğünde doğrulandı; ilk gerçek güncelleme CEO gözetiminde, yedek alınmış olarak |
| `deploy` yürütücüsü yok | Düşük (kapalı hata) | Açıkça `deploy_not_configured`; kanca tasarımı sonraki iş |
| Webhook gizli anahtarı DB'de düz (HMAC için gerekli) | Düşük (DB zaten güven sınırı) | Yalnız `webhook` kipinde; kip değişince silinir |
| Yedek hacmindeki düz geri dönüş anlık görüntüsü | Orta | 0600, yalnız konteyner UID'si, başarıda silinir; başarısız geri dönüşte bilerek kalır |
| Caddy yapılandırması webhook için ayrı kaynak kuralı eklemedi | Düşük | Uç, uygulamada izinli kaynak + HMAC ister; dış erişim zaten kapalı |
| MCP SDK istemcisi `listTools` sonrası hata gövdesini çıktı şemasına karşı doğrular | Düşük (B1'den miras) | Testlerde ayrı istemci; ayrı iş olarak ele alınır |
| Eşzamanlı güncelleme çalıştırma | Düşük | Tek CEO; bakım bayrağı ikinci çalıştırmayı görünür kılar (kilit B5) |
