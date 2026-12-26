# ADR-0008: Parola girişi ve süper admin (passkey isteğe bağlı)

- Durum: Kabul edildi · Tarih: 2026-11-19 · Karar: CEO (sohbet, 2026-11-19)
- Değiştirir: [ADR-0002](ADR-0002-kimlik-ve-webauthn-imza.md) (giriş = passkey, imza = WebAuthn assertion kararı) ve spec-0001 Q-3 (passkey zorunlu, en az iki kimlik bilgisi). ADR-0003 (ajan sınırı) ve ADR-0004 (denetim zinciri) DEĞİŞMEZ.
- İlk kurulum kodu ve parola kurtarma [ADR-0012](ADR-0012-kurtarma-anahtari.md) ile kısmen değişti.

## Karar
"Bu yerel çalışan bir web projesi; macOS şart değil. Parola girişi. İlk girişte oluşturulan kullanıcı süper admin. İmzalar bununla atılır; giriş yapılmışsa imzalayabilir."

- Giriş: kullanıcı adı + parola. Tek kullanıcılı sistemde `ceo_user` kaydı süper adminin kaydıdır; ayrı rol tablosu yok.
- Parola özeti: Node yerleşik `crypto.scrypt` (N=2^15, r=8, p=1, kullanıcıya özgü 16 bayt tuz, 64 bayt çıktı), `timingSafeEqual`. Yeni bağımlılık yok. Politika: en az 12 karakter, kullanıcı adını içermez, yaygın/tek tip/ardışık değil (zxcvbn yok).
- İlk admin: yalnız admin yokken VE (istek loopback'ten VEYA sunucu günlüğünde açılışta basılan tek ömürlük kurulum koduyla). İkinci çağrı 409. Kurulum sihirbazının 1. adımı "Süper admin oluştur"dur; kayıt kodu şartı kalktı.
- Kilit: art arda 5 hatadan sonra 30 sn, her hatada iki katı, en çok 15 dk (429 + Retry-After); IP başına dakika/saat sınırı ayrıca. 1 saat sessizlik sayacı sıfırlar. Tek tip 401 (kullanıcı adı oracle'ı yok).
- Oturum: ağ kipinde çerez aynıdır (`__Host-tt_sid`, HttpOnly, Secure, SameSite=Strict; CSRF + Origin değişmedi). Yerel kipte (loopback `http`) ad `tt_sid_<port>` olur, `Secure` ve `Domain` yoktur; `<port>` `TABTAB_ORIGIN` portudur (belirtilmemişse 80). Sunucu yalnız kendi kipinin adını okur. Boşta süre `TABTAB_SESSION_IDLE_HOURS` (varsayılan 12 sa), mutlak 7 gün. Çıkış menüde. Parola değiştirme mevcut parolayı ister ve diğer oturumları düşürür. Ayrıntı: spec 0010.
- Kurtarma: host CLI `./stack tabtab reset-password` tek kullanımlık kod yazar (10 dk, yalnız özet saklanır); `/kurtarma` ekranında yeni parola; tüm oturumlar düşer. `recover` (passkey kurtarma kodu) anlamı korunur.
- İmza ve onay: oturumlu süper admin imzalar/onay verir; WebAuthn seremonisi yok. İmza kaydı `method: session | passkey | demo`. `session` imzası gövde özetine ve sürüme bağlıdır; imza anındaki oturum özeti + (spec, sürüm, özet, zaman) üzerinden sha256 saklanır; `signatureValid` = özet güncel gövdeyle eşit + saklanan kanıt yeniden hesapla tutuyor + süper admin kaydı var. Gövde 1 karakter değişirse imza geçersiz olur (`signature_current_only` tetikleyicisi + özet eşitliği). Arayüz tam metni ve "İmzala" düğmesini gösteren pencereyi açar.
- Onay politikaları: kipler `session` (varsayılan) | `webauthn` (isteğe bağlı ek sıkılık) | `auto`. Alt sınırlar (`POLICY_FLOOR`) `webauthn` yerine `session`. Passkey hiçbir yerde varsayılan ya da zorunlu değil; yalnız CEO bir politikayı `webauthn` yaparsa o eylem için assertion şart olur.
- Passkey: Ayarlar > Güvenlik'ten (parola yeniden doğrulamasıyla) eklenen ek giriş yöntemi; mevcut WebAuthn kodu çalışır; sonuncusu da silinebilir.
- Platform: Docker çalıştıran her makine (Linux, macOS, Windows WSL). Yerel mod `TABTAB_LOCAL=1 ./stack up` (http://localhost:3000, TLS/Caddy yok). Colima, ayrı macOS kullanıcısı, `pf`, çapa dizinleri "macOS'ta isteğe bağlı sertleştirme"dir. Ortam kontrolünde `http://localhost` uyarıdır, hata değil; rp.id uyuşmazlığı yalnız passkey'leri etkilediğinden uyarıdır.

## Gerekçe
Tek kullanıcılı, yerel çalışan bir web uygulaması için passkey zorunluluğu (güvenli bağlam, rp.id, cihaz kaybı kurtarma) maliyeti güvenlik kazancından büyük; ana tehdit (ajanın imzalaması) zaten yetki matrisiyle ve token ayrımıyla engelleniyor. Parola + oturum her platformda çalışır.

## Riskler ve etkiler
- Tarayıcı oturumunu okuyabilen bir süreç (aynı OS kullanıcısı, zararlı eklenti, XSS) imzalayabilir. Passkey bunu kısmen önlerdi. ADR-0002'nin "oturum çalınınca imza da çalınır" riski bilinçli kabul edildi.
- Ajan token'ları imzalayamaz/onaylayamaz/yanıtlayamaz: yetki matrisi (`agent_not_allowed`), token oluşturma da yalnız CEO oturumuyla. Ajan CEO oturum çerezine sahip olmamalıdır: aynı OS kullanıcısında ajan çalıştırmayın.
- Kaba kuvvet: scrypt + kilit + hız sınırı. Hesap kilidi, saldırganın CEO'yu 15 dakikaya kadar kilitleyebilmesi (DoS) anlamına gelir; host CLI ile sıfırlanır.
- LAN ele geçirme: ilk admin yalnız loopback ya da günlük kodu ile.

## Hafifletmeler
Ayrı ajan token'ları/kullanıcıları; loopback bağlama (`127.0.0.1:3000`); yapılandırılabilir oturum süresi (varsayılan 12 sa); parola değiştirmede yeniden doğrulama ve oturum düşürme; denetimde `createSuperAdmin`, `login`, `loginLocked`, `changePassword`, `passwordReset`, `signSpec.method`; isteğe bağlı politika `webauthn` ve passkey; macOS'ta Colima + ayrı kullanıcı sertleştirmesi.

## Veri
Migration `2700_password_auth`: `ceo_user` sütunları (username, password_hash, kilit alanları), `password_reset_code`, `signature.proof_kind` (korunan tabloda yalnız varsayılanlı sütun; API yöntemi `session` buradan türetilir; sentinel `credential_id='session'` iptalli satır), `setup_state` adımı `passkey` → `admin`.
