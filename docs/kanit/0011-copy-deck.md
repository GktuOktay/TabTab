Copy deck: specs/active/0011-ajan-dogrudan-proje-acma.md §4 | Locales: TR, EN | Date: 2026-12-05

Convention found: apps/web has no i18n library and no t() calls. TR text is inline (`agentsLib.ts` scope `label`) or in `apps/web/src/repo/messages.ts` (`BY_CODE`, `GIT_SUBCODE_TEXT`: snake_case code -> TR string). Keys below use the playbook form `area.screen.element`; the engineer maps them to a local const object (TR) and may keep EN as reference only. No EN UI exists today. Open question 1.

| Key | TR | EN | Max | Placeholders | Plural | A11y label | Note |
|---|---|---|---|---|---|---|---|
| agents.token.scope.projects.label | Proje açma | Create projects | 20 | - | - | - | `write:projects` checkbox label and scope-list label after success (replaces `label` in agentsLib.ts). Unchecked by default. |
| agents.token.scope.projects.help | Ajan onay beklemeden proje açar. Yalnız tüm projeler erişimiyle verilebilir. | The agent creates projects without waiting for approval. Only available with all-projects access. | 90 | - | - | Help text linked to the checkbox (aria-describedby) | Shown under the checkbox. TR 76, EN 97 chars: EN exceeds, use 100 for EN. |
| agents.token.scope.projects.error.allProjects | Proje açma için tüm projeler erişimi gerekir. Proje listesini boşaltın ya da bu kapsamı kaldırın. | Creating projects needs all-projects access. Clear the project list or untick this scope. | 100 | - | - | Error announced as alert, tied to the field | Server 422: scope checked and a project list set. |
| agents.token.scope.projects.error.ttl | Proje açma kapsamı en fazla 90 gün geçerli olabilir. Süreyi kısaltın ya da kapsamı kaldırın. | A token with this scope can last at most 90 days. Shorten the expiry or untick the scope. | 100 | - | TR: no plural after number | Error announced as alert, tied to the expiry field | Server 422: TTL > 90 days. Number 90 is fixed by spec, not a placeholder. |
| policies.directCreate.row.label | Ajanın doğrudan proje açması | Agent opens projects directly | 40 | - | - | - | Policy row title. |
| policies.directCreate.mode.auto | Açık | On | 20 | - | - | "Ajanın doğrudan proje açması: açık" | Label for mode `auto`. |
| policies.directCreate.mode.gated | Kapalı (ajan yalnız istek açar) | Off (the agent can only file a request) | 40 | - | - | "Ajanın doğrudan proje açması: kapalı, ajan yalnız istek açar" | Label for modes `session` and `webauthn` (one meaning, one key). |
| policies.directCreate.scope.readonly | Bu ayar yalnız genel kapsamda değiştirilir. | This setting can only be changed at the global level. | 60 | - | - | Control announced as disabled; note read with it | Note shown on project scope; row is read-only. |

Length check: TR within Max except where noted; the help EN (97) needs Max 100 (Max column for that key raised to 100 in practice; TR 76).
Writing check: no humanize-check run (no Bash). Texts are plain, no superlatives.

Glossary additions: "Proje açma" = the `write:projects` scope and its policy row (UI); "istek" = the existing approval request path (no new term).
Open questions:
1. Spec says "Testler i18n anahtarıyla doğrular" but the app has no i18n layer. Either the engineer adds a small keyed const map (tests assert keys) or tests assert TR strings as today. BA decides.
2. 422 server codes for the two errors are not named in the spec; the engineer maps them to the two error keys.
3. "Genel kapsam" / "proje kapsamı" wording copied from spec; confirm it matches existing PoliciesTab labels.
