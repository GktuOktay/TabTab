Copy deck: specs/active/0012-yetki-kilavuzu.md §3 (+ §4 note, A-4) | Locales: TR (EN "-": apps/web has no EN locale) | Date: 2026-12-06

Convention found: apps/web has no i18n library and no t() calls for these screens. Settings copy is inline TR (`SettingsPage.tsx`, `agentsLib.ts` scope labels) or a local const map. Keys below use `area.screen.element`; the engineer maps them to a local TR const object. Tests assert keys. No EN UI exists today. Action and tool identifiers (`ACTIONS` keys, MCP tool names, `title`, scope strings like `gate:a|gate:b`) are shown as-is, never translated (REQ-9, A-4).

| Key | TR | EN | Max | Placeholders | Plural | A11y label | Note |
|---|---|---|---|---|---|---|---|
| permissions.tab.label | Yetkiler | - | 20 | - | - | - | Ayarlar sekmesi `?t=yetkiler`, `TABS` tek satır. Müşteri görünümünde de görünür (A-2). Breadcrumb etiketi de bu metin (`AppBreadcrumb.lib.ts` ayarlar haritası). |
| permissions.page.title | Yetkiler | - | 40 | - | - | - | Sayfa başlığı. |
| permissions.page.intro | Kimin hangi eylemi yapabildiğini gösterir. Bu sayfa yalnız okunur; burada hiçbir ayar değişmez. | - | 120 | - | - | - | Başlığın altında. Giriş alanı, düğme ya da arama yok (REQ-5, A-3). |
| permissions.section.human.title | İnsan | - | 20 | - | - | - | Bölüm başlığı (REQ-1). |
| permissions.section.human.intro | CEO oturumu ve müşteri görünümü. Bu üründe başka insan rolü yoktur. | - | 120 | - | - | - | A-1. |
| permissions.section.agent.title | Ajan | - | 20 | - | - | - | Bölüm başlığı. |
| permissions.section.agent.intro | Ajan token'ı yalnız yetki alanının verdiği eylemleri yapabilir. | - | 160 | - | - | - | Proje sınırı ayrı notta (aşağıda). |
| permissions.section.mcp.title | MCP araçları | - | 30 | - | - | - | Spec §3 adı. REQ-1 "MCP" diyor; açık soru 1. |
| permissions.section.mcp.intro | Her araç tek bir eyleme bağlıdır. Yetki alanı, aracı çağırmak için token'da gereken kapsamdır. | - | 160 | - | - | - | Yetki alanı terimi (glossary). |
| permissions.col.action | Eylem | - | 20 | - | - | - | İnsan ve MCP tablolarında ortak başlık. |
| permissions.human.col.ceo | CEO oturumu | - | 20 | - | - | - | Spec sütun adı. |
| permissions.human.col.customer | Müşteri görünümü | - | 20 | - | - | - | Spec sütun adı. |
| permissions.human.col.passkey | Ek passkey | - | 20 | - | - | - | Spec sütunu "WebAuthn". Görünen metin REQ-2 dili "ek passkey". BA karar verir (açık soru 4). |
| permissions.col.scope | Yetki alanı | - | 20 | - | - | - | Ajan ve MCP tablolarında ortak başlık. |
| permissions.agent.col.actions | Eylemler | - | 20 | - | - | - | Kapsamın verdiği eylem kimlikleri, aynen. |
| permissions.mcp.col.tool | Araç | - | 20 | - | - | - | Araç adı teknik kimlik. |
| permissions.mcp.col.write | Yazma | - | 20 | - | - | - | Spec sütunu "yazma". Hücre: Evet / Hayır. |
| permissions.mcp.col.description | Açıklama | - | 20 | - | - | - | Hücre içeriği araç `title` (veri, çevrilmez). Kod içi İngilizce `description` gösterilmez (A-4). |
| permissions.agent.notAllowed.title | Ajanın yapamadığı eylemler | - | 40 | - | - | - | Ajan tablosunun altındaki liste (`agent: false`). |
| permissions.agent.notAllowed.note | Bu eylemlerin hepsi yalnız CEO oturumunda yapılır. | - | 100 | - | - | - | Liste notu. |
| permissions.agent.projects.note | Proje listesi: token tüm projelere ya da seçili projelere erişir. Bu sınır yetki alanından bağımsız çalışır. | - | 160 | - | - | - | Spec: "kapsamdan bağımsız bir sınır olarak notlanır". Her ajan bölümünde bir kez. |
| permissions.passkey.note | Ek passkey: oturum yeter. Onay politikası passkey kipindeyse doğrulama zorunlu olur. | - | 120 | - | - | - | Ek passkey notu. Kaynak `authz.ts` webauthn yorumu (C+W). Spec: "politika kipine bağlı" notu. |
| permissions.cell.allowed | Yapabilir | - | 20 | - | - | "{action}: CEO oturumu yapabilir" (permissions.cell.ceo.allowed.sr) | CEO sütunu izinli hücre. |
| permissions.cell.denied | Yapamaz | - | 20 | - | - | "{action}: CEO oturumu yapamaz" (permissions.cell.ceo.denied.sr) | Bugün karşılığı yok (CEO her eylemi yapar); hücre sözlüğü için ayrıldı. Kaldırılabilir. |
| permissions.cell.customer.read | Okuma | - | 20 | - | - | "{action}: müşteri görünümünde yalnız okuma" (permissions.cell.customer.read.sr) | `mutating: false` eylemler. |
| permissions.cell.customer.none | Yok | - | 20 | - | - | "{action}: müşteri görünümünde yok" (permissions.cell.customer.none.sr) | `mutating: true` eylemler (spec: "yok"). |
| permissions.cell.passkey.yes | Gerekir | - | 20 | - | - | "{action}: ek passkey politikaya göre istenir" (permissions.cell.passkey.yes.sr) | `webauthn: true`. Gerçek zorunluluk politikaya bağlı (passkey.note). |
| permissions.cell.passkey.no | - | - | 5 | - | - | "{action}: ek passkey gerekmez" (permissions.cell.passkey.no.sr) | Görsel boş işaret; SR metni okunur. |
| permissions.cell.write.yes | Evet | - | 10 | - | - | "{tool} aracı yazar" (permissions.cell.write.yes.sr) | MCP yazma sütunu. |
| permissions.cell.write.no | Hayır | - | 10 | - | - | "{tool} aracı yalnız okur" (permissions.cell.write.no.sr) | MCP yazma sütunu. |
| permissions.scope.read.label | Okuma | - | 40 | - | - | - | Aynı metin `agentsLib.ts` ile. Açık soru 2: etiket writes'ı gizleyebilir. |
| permissions.scope.read.description | Kayıtları okur. Çalıştırıcı başlangıç ve iş özeti kayıtlarını da bu yetki alanıyla yazar. | - | 160 | - | - | - | `read` altında `recordRunnerStart`, `recordRunnerRun`, `saveWorkSummary` (audited false). Salt okuma değil. |
| permissions.scope.write-issues.label | İş yazma | - | 40 | - | - | - | Aynı metin `agentsLib.ts` ile. |
| permissions.scope.write-issues.description | İş, görev, modül, etiket, döngü, risk ve teslim kayıtlarını oluşturur ve günceller. İş üstlenir. | - | 160 | - | - | - | `write:issues` eylemleri (createIssue, claimIssue, createRisk, createDelivery vb.). |
| permissions.scope.write-questions.label | Soru yazma | - | 40 | - | - | - | Aynı metin `agentsLib.ts` ile. |
| permissions.scope.write-questions.description | Soru açar, geri çeker ve yorumla yanıtlar. Cevaplama CEO'dadır. | - | 160 | - | - | - | `replyToQuestion`, `createQuestion`, `withdrawQuestion`. `answerQuestion` CEO'da. |
| permissions.scope.write-specs.label | Spec yazma | - | 40 | - | - | - | Aynı metin `agentsLib.ts` ile. |
| permissions.scope.write-specs.description | Karardan spec oluşturur, gönderir ve revize eder. İmzalama CEO'dadır. | - | 160 | - | - | - | `createSpecFromDecision`, `submitSpec`, `reviseSpec`. `signSpec` CEO, passkey'li. |
| permissions.scope.write-comments.label | Yorum yazma | - | 40 | - | - | - | Aynı metin `agentsLib.ts` ile. |
| permissions.scope.write-comments.description | Soru ve iş kayıtlarına yorum ekler. | - | 120 | - | - | - | `addComment`, `addIssueComment`. |
| permissions.scope.write-docs.label | Belge/diyagram yazma | - | 40 | - | - | - | Aynı metin `agentsLib.ts` ile. |
| permissions.scope.write-docs.description | Belge, diyagram ve rapor oluşturur, ekler, değişiklik önerir ve dosya yükler. | - | 160 | - | - | - | `createDoc`, `createDiagram`, `createReport`, `proposeDocChange`, `uploadFile` vb. |
| permissions.scope.write-approvals.label | Onay isteme | - | 40 | - | - | - | Aynı metin `agentsLib.ts` ile. |
| permissions.scope.write-approvals.description | Onay ister. Onayı CEO verir. | - | 120 | - | - | - | `requestApproval`. `decideApproval` CEO'da. |
| agents.token.scope.projects.label | Proje açma | - | 20 | - | - | - | Mevcut 0011 anahtarı, yeniden kullanılır (aynı anlam). `write:projects`. |
| agents.token.scope.projects.help | Ajan onay beklemeden proje açar. Yalnız tüm projeler erişimiyle verilebilir. | - | 100 | - | - | - | Mevcut 0011 anahtarı, açıklama olarak yeniden kullanılır (aynı anlam). |
| permissions.scope.gate.label | Kapı: {gate} | - | 40 | {gate}: spec-critic, appsec, architecture-board | - | - | - | 3 gate satırı için tek anahtar. `gate:<kapı>` kimliği aynen. |
| permissions.scope.gate.description | {gate} kapısını geçirir ve bu kapının bulgularını kapatır. | - | 140 | {gate} | - | - | `passGate`, `closeFinding` (scope `gate`). 3 satırda aynı metin, {gate} değişir. |
| permissions.mcp.scope.anyGate.note | Bu kapılardan biri yeterli. | - | 80 | - | - | - | `authzAnyGate` araçları (ör. `close_finding`); yetki alanı `gate:a|gate:b|gate:c`. |
| permissions.mcp.scope.inputGate.note | Kapı, araç girdisindeki kapıya göre seçilir. | - | 80 | - | - | - | `authzCtx` araçları (ör. `pass_gate`); yetki alanı `gate:*`. |

Length check: every TR value is within Max (counted roughly; not run through a counter). No EN values. Plural: no count keys in this deck; TR has no plural inflection after a number anyway. Placeholders only {action}, {tool}, {gate}.
Writing check: humanize-check.js not run (no Bash); main session runs it on this file. Texts are plain; no superlatives, no emoji, no em dashes.
Error and empty states: none (static data, spec §3). No error keys.

Glossary additions: "Yetki alanı" = token scope (`Scope`) on this page (spec header). "Ek passkey" = the WebAuthn step-up as CEO-facing text; "WebAuthn" stays the technical name in code. "Okuma" / "Yazma" / "Kapı: {gate}" reuse the agentsLib labels.

Open questions (Karar, CEO/BA 2026-12-06):
1. Karar: bölüm başlığı "MCP araçları".
2. Karar: `read` etiketi "Okuma" kalır; açıklama çalıştırıcı başlangıç/çalışma kayıtlarını (recordRunnerStart, recordRunnerRun) ve iş özeti yazımını (saveWorkSummary) açıkça söyler.
3. Karar: her yerde "kapsam"; "yetki alanı" kullanılmaz (bu destedeki "yetki alanı" metinleri "kapsam" okunur).
4. Karar: WebAuthn sütunu "Ek passkey".
5. Karar: SettingsPage açıklamasına "yetkiler" eklenir.
6. Karar: eylem açıklamalarını QA sonradan `ACTIONS` ile doğrular.
