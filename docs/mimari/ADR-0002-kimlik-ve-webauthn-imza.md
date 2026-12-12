# ADR-0002: CEO kimliği ve WebAuthn imzası

- Durum: Önerildi (taslak) · Tarih: 2026-11-18 · Bağlam belgesi: [backend-mimarisi.md](backend-mimarisi.md)

## Bağlam
İmza bugün yalnız bir store eylemi; ajan aynı makinede. ayrı bir iç projedeki ADR-0009 BookStack için WebAuthn imzasını seçti. Kabul 3: imzalı spec'te tek karakter değişince imza geçersiz görünmeli.

## Seçenekler
| Seçenek | Artı | Eksi |
|---|---|---|
| Parola + oturum, imza = oturumdaki tıklama | Basit | Oturum çalınınca imza da çalınır; ajan tarayıcıyı sürebilirse imzalar |
| Yerel özel anahtar dosyası (PEM) | Çevrimdışı | spec-0004 H-1: ajan UID'si okuyabilir |
| **WebAuthn passkey: giriş + her imza ayrı assertion** | Anahtar cihazda, dışa aktarılamaz; kullanıcı doğrulaması (biyometri) | Güvenli bağlam (TLS, alan adı) gerekir; passkey kaybı riski |

## Karar (öneri)
Giriş passkey ile (parola yok). İmza ve zarf onayları (push, deploy, silme) ayrı assertion, `userVerification: required`. Challenge = `sha256("tabtab-sign-v1" || specId || versionN || bodyHash || nonce)`; nonce tek kullanımlık, 120 sn. Saklanan imza: credentialId, authenticatorData, clientDataJSON, signature, bodyHash, versionN. Doğrulama her görüntülemede yeniden yapılabilir. İlk kimlik bilgisi yalnız host konsolundan üretilen tek kullanımlık kodla (`./stack tabtab enroll`); en az iki kimlik bilgisi zorunlu.

## Sonuçlar
- `https://tabtab.local` + yerel CA (Q-6).
- Gövde normalizasyonu (NFC, \n) `domain`'de tek fonksiyon; istemci ve sunucu aynı hash'i üretir.
- Soru cevabının WebAuthn isteyip istemediği Q-3.
