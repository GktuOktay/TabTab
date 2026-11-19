# TabTab dağıtımı (Compose + Caddy)

Bu dizin Docker yığınını tanımlar (`compose.yaml`, `compose.local.yaml`, `Caddyfile`, `stack`). Her Docker ana makinesinde çalışır (Linux, macOS, Windows WSL; ADR-0008). **Yerel mod:** `TABTAB_LOCAL=1 ./stack up` → `http://localhost:3000` (TLS/Caddy yok, yalnız 127.0.0.1). `compose.yaml` ise macOS sertleştirmeli yığındır (Colima, Caddy + ad kısıtlı CA, `/Library/TabTab` çapa dizinleri); `./stack` komutları ikisinde de aynıdır.

Host kurulumu (Colima, ad kısıtlı CA, `pf`, çapa, ajan kullanıcısı, sınır kanıtı): [`host/KURULUM.md`](host/KURULUM.md).

## Yedek alıcı anahtarı (bir kez)

Yedekler `age` ile şifrelenir (oturum/token özetleri ve passkey açık anahtarları içerir). Yalnız **açık** anahtar sunucuya gider; gizli anahtar CEO'da kalır.

```sh
age-keygen -o ~/tabtab-backup.key          # gizli anahtar: yedekle, sunucuya KOYMA
age-keygen -y ~/tabtab-backup.key > deploy/backup.pub   # açık anahtar -> konteynere /etc/tabtab/backup.pub (salt okur)
chmod 600 ~/tabtab-backup.key
```

`deploy/backup.pub` yoksa `./stack up` başlamaz (Docker dosya yerine boş dizin yaratırdı). Geri yükleme: `cli.js restore <dosya.age> --identity ~/tabtab-backup.key` (§14.2).

## İlk kurulum

```sh
cp release.env.example release.env      # TABTAB_REPO, TABTAB_IMAGE (digest), TABTAB_VERSION, TABTAB_COMMIT
./stack up                              # cosign verify -> compose up
# tarayıcıda http://localhost:3000 (yerel) ya da https://tabtab.home.arpa; sihirbaz /baslangic süper admin oluşturmanızı ister
./stack doctor                          # salt okunur ortam denetimi (Docker, portlar; macOS'ta Colima/CA/ajan kullanıcısı da) + sıradaki adımlar
./stack reset-password                  # parola unutuldu: tek kullanımlık kod (10 dk); giriş ekranında "Parolamı unuttum"
./stack recover                         # isteğe bağlı passkey için kurtarma kodu
./stack backup                          # şifreli yedek -> /backups hacmi
./stack update --image <ref@sha256:…> --version <x.y.z>   # doğrula -> yedek -> migration -> sağlık; hatada otomatik geri dönüş
./stack restore <daily-….db.age> --identity <anahtar>     # şifreli yedekten geri yükle
```

## Ortam değişkenleri (tabtab servisi)

`compose.yaml` değerleri aşağıdadır; sunucu hepsini `apps/server/src/config.ts` içinde zod ile doğrular, geçersizse süreç başlamaz (çıkış 78).

| Değişken | Compose değeri / varsayılan | Açıklama |
|---|---|---|
| `NODE_ENV` | `production` | `development`/`test` çapa, yedek dizinlerini kapatır |
| `HOST`, `PORT` | `0.0.0.0`, `3000` | Dinleme adresi (yalnız Compose ağında yayınlanır) |
| `TABTAB_ORIGIN` | `https://tabtab.home.arpa` | WebAuthn ve CSRF `Origin` karşılaştırması; yol içermez |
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
