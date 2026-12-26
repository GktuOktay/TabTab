# TabTab dağıtımı (Compose + Caddy)

## Tek komutla kurulum (önerilen): kök `compose.yaml`

TabTab'ın tamamı (sunucu + ön yüz, **runner**, **çapa toplayıcı**, isteğe bağlı Caddy) tek Compose yığınındadır. Başka bir bilgisayara taşımak: depoyu klonla, `docker compose up -d --build`. Kaynaktan derler; kayıt defteri, cosign, ana makine yolu, launchd, Colima gerekmez. Tüm durum adlandırılmış hacimlerdedir; yayın yalnız `127.0.0.1`.

```sh
git clone <depo> && cd TabTab
echo 'TABTAB_BACKUP_PUBKEY=age1...' > .env     # önerilir: yedek alıcı AÇIK anahtarı (age-keygen; aşağıda). Yoksa yedekler şifrelenemez, uyarı basılır
docker compose up -d --build                    # http://localhost:7300 -> /baslangic sihirbazı süper admin oluşturur
docker exec -i tabtab-single-runner-1 /usr/local/bin/runner-entrypoint set-token < token.txt       # ajan token'ı (arayüzde Ajanlar'dan üretilir); runner o ana dek bekler
docker exec -it tabtab-single-runner-1 claude login               # runner'daki Claude Code girişi (ya da .env: ANTHROPIC_API_KEY)
docker compose --profile tls up -d              # isteğe bağlı: Caddy + TLS (deploy/pki gerekir; .env: TABTAB_ORIGIN=https://tabtab.home.arpa TABTAB_RP_ID=tabtab.home.arpa)
```

| Servis | Rol | Kullanıcı / sınır |
|---|---|---|
| `init` | tek seferlik: hacim sahipliği, `backup.pub` (`TABTAB_BACKUP_PUBKEY`'den) | root, yalnız CHOWN/FOWNER/DAC_OVERRIDE, sonra çıkar |
| `tabtab` | sunucu + web, `127.0.0.1:7300` | 10001, salt okunur kök, tüm yetkiler atılı |
| `anchor` | spool -> çapa günlüğü (`deploy/container/anchor-collect.sh`) | 10002, `network_mode: none` |
| `runner` | ajanı uyandırır (Claude Code + git, `apps/runner`) | 10003, salt okunur kök, yetkisiz; Docker soketi YOK |
| `caddy` (profil `tls`) | TLS, CSP, Host doğrulama | stok imaj, digest sabit |

Hacimler: `tabtab-data`, `tabtab-backups`, `tabtab-config`, `tabtab-anchor-spool`, `tabtab-anchors`, `runner-state` (token), `runner-home` (Claude oturumu), `runner-work` (çalışma kopyaları), `caddy-*`. Proje adı `tabtab-single`: eski `deploy/compose.yaml` yığınından (proje `tabtab`) ayrıdır; ikisi aynı portları kullandığından aynı anda çalıştırılmaz. Eski kurulumdan geçiş: eskide `./stack backup`, yedeği `age` gizli anahtarıyla aç, yeni yığında `docker compose run --rm tabtab node apps/server/dist/cli.js restore ...`.

Güvenlik farkları (ana makine runner'ına göre, bilerek):
- **Çapa bağımsızlığı zayıflar:** ana makinede çapayı root yazar (tabtab ele geçirilse bile dokunamaz). Konteynerde toplayıcı ayrı kullanıcı ve ayrı imajdır, `tabtab` günlüğü salt okur görür, ama Docker'a erişen herkes hacmi değiştirebilir; yalnız-ekleme (`chflags uappnd`) bayrağı ve CEO bildirimi yoktur (uyarılar `anchors/alerts.log`). Dışarıdan kanıt için haftalık `anchors/weekly-*.txt` özetini hacimden alıp başka yere kopyalayın.
- **Runner ayrı OS kullanıcısı yerine konteynerdedir:** CEO dosyalarına erişemez (hiçbir ana makine yolu bağlı değil, Docker soketi yok), kök dosya sistemi salt okunur. Ama `tabtab-net` ağında tabtab ve (varsa) Caddy ile aynı ağdadır ve internete çıkabilir (Anthropic API, git). Ana makine runner'ında `pf` kuralları bunu daraltabiliyordu; burada yok. Ajan token kapsamı değişmez: token'ın projeleri/kapsamı sunucuda zorlanır, Bearer yalnız `TABTAB_BEARER_SOURCES` adreslerinden (runner `172.30.0.4`) kabul edilir.
- **Claude kimlik bilgisi** `runner-home` hacminde durur (ana makinede `tabtab-agent` ev dizini). Hacmi silmek oturumu kapatır; yedeklemeyin.
- Docker erişimi olan kişi hacimlerin tümünü okur: Colima/ayrı kullanıcı sertleştirmesi (aşağıdaki macOS yolu) bu sınırı korumak isteyenler içindir.

---

İmzalı sürüm yolu ve macOS sertleştirmesi aşağıdadır (değişmedi).

Bu dizin Docker yığınını tanımlar (`compose.yaml`, `compose.local.yaml`, `Caddyfile`, `stack`). Her Docker ana makinesinde çalışır (Linux, macOS, Windows WSL; ADR-0008). **Yerel mod:** `TABTAB_LOCAL=1 ./stack up` → `http://localhost:7300` (TLS/Caddy yok, yalnız 127.0.0.1). `compose.yaml` ise macOS sertleştirmeli yığındır (Colima, Caddy + ad kısıtlı CA, `/Library/TabTab` çapa dizinleri); `./stack` komutları ikisinde de aynıdır.

Host kurulumu (Colima, ad kısıtlı CA, `pf`, çapa, ajan kullanıcısı, sınır kanıtı): [`host/KURULUM.md`](host/KURULUM.md).

## Yedek alıcı anahtarı (bir kez)

Yedekler `age` ile şifrelenir (oturum/token özetleri ve passkey açık anahtarları içerir). Yalnız **açık** anahtar sunucuya gider; gizli anahtar CEO'da kalır.

```sh
age-keygen -o ~/tabtab-backup.key          # gizli anahtar: yedekle, sunucuya KOYMA
age-keygen -y ~/tabtab-backup.key > deploy/backup.pub   # açık anahtar -> konteynere /etc/tabtab/backup.pub (salt okur)
chmod 600 ~/tabtab-backup.key
```

`deploy/backup.pub` yoksa `./stack up` başlamaz (Docker dosya yerine boş dizin yaratırdı). Geri yükleme: `cli.js restore <dosya.age> --identity ~/tabtab-backup.key` (§14.2). `docker compose run` "Address already in use" ile biterse sunucu hâlâ çalışıyordur: önce durdurun.

### Yedek biçimi ve sınırları (spec 0021, ADR-0011)
- Gece yedeği `daily-YYYYMMDD.full.age`: tek şifreli arşiv (veritabanı + yüklenen dosyalar). Türler: `full` hepsi, `partial` veritabanı + sağlam dosyalar, `db` yalnız veritabanı. `age -d` + `unzip` ile TabTab'sız da açılır.
- **1.1.0 ve öncesinin yedeklerinde yüklenen dosyalar YOK** (yalnız `.db.age`). Güncellemeden sonra hemen tam yedek alın: `./stack backup`, çıktıda `.full.age`.
- Yedekler `tabtab-backups` hacminde, VERİYLE AYNI DİSKTE: disk giderse yedek de gider. Elle dışarı alın: `docker compose cp tabtab:/backups/<dosya> .` (kök yığın). Otomatik dışarı kopya ayrı bir iş.
- Gizli anahtar kaybolursa yedekler açılamaz ve yeniden şifrelenemez; sızarsa eski yedekler açıktır.
- Yedekte değil: `.env`, parolalar, TLS sertifikaları, ajanın Claude oturumu, runner token'ı, çapa günlüğü, gizli anahtar. Klasör boyutu kabaca 8 × (veritabanı + dosyalar); toplam tavanı 4 GiB (aşılırsa her gece uyarı, yalnız veritabanı).
- Linux'ta anahtar dosyası 0600 ise konteynerdeki kullanıcı (uid 10001) okuyamaz ("permission denied"): geri yüklemeden önce `sudo chown 10001 ~/tabtab-backup.key`, sonra `sudo chown "$USER" ~/tabtab-backup.key`. macOS'ta (Docker Desktop/Colima) gerekmez.
- Kayıplı geri yükleme: `--accept-loss`. "İşaret yazılmadı" ise eski veritabanı doğrulanamıyor: nedenini biliyorsanız (disk bozuldu) sunucuyu açmadan `--accept-loss --accept-unexplained`; bilmiyorsanız durun. Ayrıntı: `docs/kilavuz/kurulum.md#geri-yukleme`.

## İlk kurulum

```sh
cp release.env.example release.env      # TABTAB_REPO, TABTAB_IMAGE (digest), TABTAB_VERSION, TABTAB_COMMIT
./stack up                              # cosign verify -> compose up
# tarayıcıda http://localhost:7300 (yerel) ya da https://tabtab.home.arpa; sihirbaz /baslangic süper admin oluşturmanızı ister
./stack doctor                          # salt okunur ortam denetimi (Docker, portlar; macOS'ta Colima/CA/ajan kullanıcısı da) + sıradaki adımlar
./stack reset-password                  # parola unutuldu: eski parolayı hemen kapatır; tek kullanımlık kod (10 dk); giriş ekranında "Parolamı unuttum"; kurtarma anahtarı da geçersiz olur
./stack recover                         # isteğe bağlı passkey için kurtarma kodu
./stack backup                          # şifreli yedek -> /backups hacmi
./stack update --image <ref@sha256:…> --version <x.y.z>   # doğrula -> yedek -> migration -> sağlık; hatada otomatik geri dönüş
./stack restore <daily-….full|partial|db.age> --identity <anahtar> [--accept-loss [--accept-unexplained]]   # şifreli yedekten geri yükle
```

## Ortam değişkenleri (tabtab servisi)

`compose.yaml` değerleri aşağıdadır; sunucu hepsini `apps/server/src/config.ts` içinde zod ile doğrular, geçersizse süreç başlamaz (çıkış 78).

| Değişken | Compose değeri / varsayılan | Açıklama |
|---|---|---|
| `NODE_ENV` | `production` | `development`/`test` çapa, yedek dizinlerini kapatır |
| `HOST`, `PORT` | `0.0.0.0`, `3000` | Dinleme adresi (yalnız Compose ağında yayınlanır) |
| `TABTAB_PORT` | `7300` | Yalnız ANA MAKİNE portu (`127.0.0.1:<port>`); konteyner içi port 3000 kalır. 3000 başka projelerle (ör. Plane, başka bir frontend) çakışabildiği için varsayılan 7300; `TABTAB_PORT=7400 TABTAB_LOCAL=1 ./stack up`. Eski bir `tabtab` yığını 3000'de kaldıysa aynı komut onu yeniden oluşturur; `./stack doctor` portu başka bir işlem tutuyorsa uyarır |
| `TABTAB_ORIGIN` | `https://tabtab.home.arpa` (yerel: `http://localhost:${TABTAB_PORT}`) | WebAuthn ve CSRF `Origin` karşılaştırması; yol içermez |
| `TABTAB_SESSION_IDLE_HOURS` | `12` | Oturum boşta kalma süresi (saat, kayan); mutlak süre 7 gün |
| `TABTAB_RP_ID` | `tabtab.home.arpa` (yerel modda `localhost`) | İsteğe bağlı passkey için WebAuthn rp.id; boşsa `TABTAB_ORIGIN` ana makine adı. Dondurulmuş: değişirse tüm passkey'ler geçersiz olur |
| `TABTAB_TRUSTED_PROXY` | `172.30.0.2/32` | Yalnız Caddy'nin Compose ağı adresi; `true`/loopback/geniş blok reddedilir |

Güvenilir proxy denetimi (appsec N-3): `NODE_ENV=production` iken sunucu açılışta şunları doğrular, biri tutmazsa 78 koduyla başlamaz (geliştirmede yalnız uyarır): `TABTAB_TRUSTED_PROXY` tek ve tam bir IPv4 adresi olmalı (liste, `/24` gibi blok, `0.0.0.0`, `true` yasak); adres compose'taki Caddy adresiyle (`172.30.0.2`) eşleşmeli; sunucu herkese açık bir arayüzde dinlememeli (`HOST=0.0.0.0` yalnız tüm arayüzler özel/loopback ise geçer). `/readyz` aynı sonucu `proxy_trust` kontrolü olarak yalnız kodla bildirir (`proxy_not_exact_ip`, `proxy_mismatch`, `public_listen`); ayar değeri sızmaz. Üretimde ayrıca güvenilir proxy dışından gelen `X-Forwarded-For` taşıyan istek 400 ile reddedilir ve olay dakikada en fazla bir kez günlüğe yazılır. Caddy adresini ya da alt ağı değiştirirseniz `compose.yaml` ile `apps/server/src/config.ts` `DEFAULT_TRUSTED_PROXY` birlikte güncellenmelidir.
| `TABTAB_BEARER_SOURCES` | `127.0.0.1,::1` | Ajan token'ının (Bearer) kabul edildiği kaynak adres/CIDR listesi (B-8); CEO oturumu her adresten |
| `TABTAB_DATA_DIR` | `/data` | SQLite hacmi (VM diski) |
| `TABTAB_DB_FILE` | `<DATA_DIR>/tabtab.db` | DB dosya yolu |
| `TABTAB_ANCHOR_SPOOL_DIR` | `/anchor-spool` | Olay çapası spool'u (konteyner yalnız dosya ekler) |
| `TABTAB_ANCHORS_DIR` | `/anchors` (`:ro`) | Root'un yazdığı çapa günlüğü |
| `TABTAB_BACKUP_DIR` | `/backups` | Şifreli yedek hacmi (`tabtab-backups`) |
| `TABTAB_BACKUP_RECIPIENTS` | `/etc/tabtab/backup.pub` | `age` alıcı açık anahtarı (salt okur bağlama, `deploy/backup.pub`) |
| `TABTAB_AGE_BIN` | `age` | `age` ikilisi (imajda kurulu) |
| `TABTAB_JOBS` | `on` | Zincir doğrulama, yedek, temizlik zamanlayıcısı |
| `TABTAB_WEB_DIR` | `/app/apps/web/dist` | Derlenmiş ön yüz (imajda) |
| `TABTAB_LOG_LEVEL` | `info` | pino düzeyi |
| `TABTAB_VERSION`, `TABTAB_COMMIT` | `release.env` | `/version` yanıtı |

`release.env` (git'e girmez): `TABTAB_REPO` (`sahip/repo`), `TABTAB_IMAGE` (`...@sha256:<digest>`; etiket kabul edilmez), `TABTAB_VERSION`, `TABTAB_COMMIT`.

## CSP ve Trusted Types

`deploy/Caddyfile` CSP'si `require-trusted-types-for 'script'` içerir ve gevşetilmez (`'unsafe-eval'` yok, `trusted-types` allowlist'i yok). Ön yüz buna uyar:

- zod'un `new Function('')` eval yoklaması `z.config({ jitless: true })` ile kapatılır (`apps/web/src/zodConfig.ts`, `main.tsx`'te ilk import).
- TipTap/ProseMirror HTML dizesini `DOMParser`/`innerHTML` ile çözer (TrustedHTML ister). `apps/web/src/trustedTypes.ts` yalnız `default` ilkesini tanımlar; yalnız `createHTML` sağlar ve dizeyi dar bir etiket/öznitelik izin listesiyle süzer (script/style/olay işleyicisi/`javascript:` yok). `createScript` ve `createScriptURL` tanımsızdır: Function/eval ve script URL'leri bloklu kalır.
- Karar: DOMPurify gibi yeni bir bağımlılık eklenmedi; içerik zaten `md.ts` ile kaçırılarak üretildiği için izin listesi yeterli ve denetlenebilir. E2E: `KA-25b` testi tam CSP'yi (Trusted Types dahil) uygular.
