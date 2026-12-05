# spec-0011 kanıt: mevcut durum (file:line)

Kaynak: `specs/active/0011-ajan-dogrudan-proje-acma.md` §2 (BA, 2026-12-05). Tablo spec'ten aynen taşındı.

| Konu | Kanıt |
|---|---|
| İstek yolu | `mcp/tools/capture.ts:16-46` → `CaptureService.request` `capture/service.ts:147`; onayda `onDecided` `:174-222`, bildirim `:213` |
| Matris | `createProject: C()` `authz.ts:151`, `updateProject: C()` `:154`, `initProject: C()` `:225`, `requestProject: A('write:approvals')` `:226` |
| Varsayılan kapsam | sunucu `setup/claude-connect.ts:78` (`ALL_SCOPES` − `gate:*`); web `features/setup/AgentPanel.lib.ts:5`; seçim listesi `features/dashboard/agentsLib.ts:5-15` |
| Grant normalizasyonu | `agents/service.ts:83-95` (`normalizeGrant`); agency-gate izin listesi `:31,38-41` |
| Kod kuralı | domain `rules/projects.ts:9`; contract `ProjectCode` `api-contract/src/projects.ts:17` (istek girdisi bunu kullanır `api-contract/src/capture.ts:47`); MCP sapması `mcp/tools/capture.ts:13` |
| DB benzersizlik | `project_code_uq` `migrations/0003_core_resources.sql:28`; `project_key_alias_old_code_uq` `:35` (BA doğruladı, A-2) |
| Politika | kinds `domain/rules/policies.ts:9`, floor `:20-31`, varsayılan `:34-45`; contract enum `api-contract/src/policies.ts:7`; DB CHECK `migrations/1200_approval_policy.sql:6` (A-3); servis `approvals/policy.ts:27-30,82-110` |
| MCP koşucu | yetki `registry.ts:112`, idempotency `:116-128` (anahtar `agent:<agentId>`), 429 red denetimi yazmaz `:142` |
| Web politika etiketi | `features/policies/PoliciesTab.tsx:9-20` (`KIND_LABEL: Record<PolicyKindT,…>`), kip etiketleri `:22-27` (A-4) |

## Gate turu 1 doğrulamaları (folds ajanı, 2026-12-05)

| Konu | Kanıt |
|---|---|
| `normalizeGrant` çağrı yerleri (verme yolları) | `agents/service.ts:137` (challenge `bind`), `:244` (`createToken`); `claude-connect` `createToken` üzerinden. Ayrı token güncelleme / döndürme yolu yok (`rotated` yalnız iptal nedeni: `agents/service.ts:35,366`; `setup/claude-connect.ts:113-117`) |
| Migration kurcalama denetimi | `db/migrate.ts:90-93`: uygulanmış satır pakette yoksa ya da tag/hash farklıysa `tampered`; eski sürüm `3500` satırını tanımaz |
| Alias kodları dolu sayılır | `work/repo.ts:97-98` (`allCodes`: `project.code` + `project_key_alias.old_code`) |

## Geri alma

Varsayılan yol: güncelleme öncesi `VACUUM INTO` yedeğini geri yükle (ADR-0005); sonradan yazılan veri kaybolur.

Veri koruyan el yolu (yalnız uygulama durmuşken, CEO; iki satır silme):
1. `DELETE FROM approval_policy WHERE kind = 'agent_project_create';` (eski kod bilinmeyen kind'ı okuyamaz)
2. `DELETE FROM schema_migration WHERE tag LIKE '3500_%';` (`tampered` düşer; genişletilmiş CHECK eski kodla uyumlu kalır)

Sonra eski sürümü aç. Ajanın açtığı projeler kalır. `write:projects` taşıyan token'lar eski kodda `corrupt_grant` ile kapalıdır; yine de geri almadan önce iptal edilmelidir. Bu yol test edilmemiştir; yedek yolu varsayılandır.
