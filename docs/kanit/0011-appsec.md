# spec-0011 AppSec raporları

Spec: `specs/active/0011-ajan-dogrudan-proje-acma.md`. Katlamalar: `docs/kanit/0011-folds.md`. Kaynak: appsec biriminin raporları, ana oturum aktardı.

## Özet

| Tur | Girdi | Sonuç | CRITICAL | HIGH | MEDIUM | LOW | INFO |
|---|---|---|---|---|---|---|---|
| İmza öncesi tur 1 | spec, taban 95490e9 | bulgular katlandı | 0 | 0 | 2 | 4 | 1 |
| Kod tur 1 | baş 76c6f84, aralık 95490e9..76c6f84 (`apps`, `packages`) | PASS | 0 | 0 | 0 | 0 | 2 |
| Kod tur 2 | fark 2f1d07b..5e0461f (`apps`) | PASS, yeni bulgu yok | 0 | 0 | 0 | 0 | 0 |

## İmza öncesi tur 1 (spec, taban 95490e9)

| id | bulgu |
|---|---|
| AS-1 | Ajan başlığı CLAUDE.md kitine giriyor (tek satır ve kaçış gerekir) |
| AS-2 | Bekleyen istek onayı, CEO deposunu ajan projesine bağlıyor |
| AS-3 | Kota 429 reddi denetlenmiyor |
| AS-4 | 365 günlük TTL |
| AS-5 | Çökme sonrası idempotency `in_flight` kalıyor |
| AS-6 | İşgal edilmiş kod yeniden adlandırmayla serbest kalmıyor |
| AS-7 | Eşzamanlılık kabul ölçütleri zayıf |

Hepsi spec metnine katlandı; tablo `docs/kanit/0011-folds.md` içinde.

## Kod tur 1 (baş 76c6f84, aralık 95490e9..76c6f84, `apps` ve `packages`)

Sonuç: PASS. CRITICAL 0, HIGH 0, MEDIUM 0, LOW 0, INFO 2.

AS-1..AS-4 kodda kapandığı doğrulandı:

| id | kanıt (`dosya:satır`) |
|---|---|
| AS-1 | `capture.ts:16`, `:59`, `:61` tek satır kuralı; `agentkit/service.ts:52`, `:98` kaçış |
| AS-2 | `capture/service.ts:257` `code_taken`; `capture/service.ts:126` başlangıçta 409 |
| AS-3 | `registry.ts` kota `denied` satırı; `capture/service.ts:184` `noteQuotaExceeded` |
| AS-4 | `agents/service.ts:100` `normalizeGrant` `'*'` ve en çok 90 gün; çağıranlar `agents/service.ts:147`, `claude-connect.ts:80` |

Diğer doğrulamalar:
- Hiçbir varsayılan `write:projects` içermiyor: `claude-connect.ts:78`, `AgentPanel.lib.ts:5`, `AgentsTab` `['read']`.
- Kill switch, kota ve kod denetimi `BEGIN IMMEDIATE` içinde: `capture/service.ts:169`, `:171`; `core/tx.ts:106`.
- Migration 3500 güvenli.
- Web yalnız `errors[].path` alanını kullanıyor: `http-client.ts:249`.
- Testler `direct`, `write-projects-grant`, `migrate`: 42/42.

Bulgular (INFO, kabul edilen artık risk):
- AS-C-1 INFO: Tek satır kuralı yalnız U+0000-001F ve U+007F'yi kapsıyor. U+2028/2029, U+0085 ve bidi U+202A-202E, U+2066-2069 geçiyor (markdown kaçışlı). Kabul; isteğe bağlı sonraki spec.
- AS-C-2 INFO: `onDecided` kod denetimi yazma işleminin dışında (`capture/service.ts:257`). Başlangıç denetimi (`:126`) ve `project_code_uq` ile kapsanıyor. Kabul.

Taranmadı: bağımlılık denetimi (paket dosyası değişmedi), geçmişte gizli anahtar taraması, DAST.

## Kod tur 2 (fark 2f1d07b..5e0461f, `apps`)

Sonuç: PASS, yeni bulgu yok.
- Sihirbaz `AgentPanel.tsx:63-66` hatayı `tokenFieldError` (`agentsLib.ts:46-51`) ile sabit metin anahtarlarına çeviriyor; `r.reason` hiç gösterilmiyor.
- Yedek metin `connectErrorText` sabit dizgiler (`AgentPanel.lib.ts:21-26`).
- Ajans kapısı yolu değişmedi.
- `PoliciesTab.tsx:138` sr-only, yalnız görüntü.
