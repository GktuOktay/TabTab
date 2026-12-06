# spec-0012 · spec-critic tur 1 katlama tablosu

| Bulgu | Önem | Katlandı | Spec yeri |
|---|---|---|---|
| F1 | HIGH | `McpToolRow` api-contract'ta tanımlı; domain `buildPermissionGuide` yapısal tipi alır; web `MCP_TOOL_CATALOG`'u geçirir; yeni paket bağımlılığı yok | Summary Çözüm, §4 Tasarım, §5, §8 P1/P2 |
| F2 | - | Üretici: `apps/server` `gen:mcp-tools` = `tsc -b && node scripts/gen-mcp-tools.mjs`, `dist/mcp/tools/index.js` içe alır, `mcp-tools.generated.ts` yazar, sıra derle→üret→api-contract yeniden derle; desen `openapi.mjs` + `openapi.test.ts:124-127` | §4 Üretici, AC-5, AC-10, §8 P2 |
| F3 | - | `SCOPES` + `SCOPE_KEYS: Record<Scope,true>`; web açıklama haritası `satisfies Record<Scope,string>`; REQ-7 tam olarak neyin kırıldığını sayar; AC-3/AC-4 bağımsız eşleme ve pinli 11'li literal | REQ-7, AC-3, AC-4, §4 |
| F4 | - | Kapsam sayısı 11 (8 + 3 kapı) | REQ-3, §3 |
| F5 | - | Kapı aracı kapsam biçimi: `gate:a|gate:b|gate:c` (`authzAnyGate`), `gate:*` (`authzCtx`); `McpToolRow.scope: string`; AC-5 kapı eylemi için ikisi de yoksa kırılır | REQ-4, §4, §5, AC-5 |
| F6 | - | AC-5 beklenen kapsamı kendi satır içi mantığıyla `ACTIONS`'tan hesaplar | AC-5 |
| F7 | - | AC-9 `e2e/tests/yetki-kilavuzu.spec.ts`, `verify:full`/`npm run e2e` içinde; AC-10 üreticiyi iki kez çalıştırıp bayt karşılaştırır | AC-9, AC-10, §8 P4 |
| F8 | - | A-2 korundu; `customer_view` oturum bayrağıdır, **sunucuda** oturum satırında (`sessions.ts:19,60`), "yalnız istemci" değildir; meta veri aynı | §6 |

# spec-0012 · QA raporu katlama tablosu

| Bulgu | Önem | Değişiklik |
|---|---|---|
| QA-F1 | LOW | `write:comments` açıklaması sendMessage, addDocComment, answerDiagramPin, handleDiagramRequest'i sayar; birim testi eklendi |
| QA-F2 | LOW | `write:specs` addGate; `write:questions` gereksinim oluşturma/güncelleme eklendi; test |
| QA-F3 | LOW | İngilizce başlıklar: kabul edilen artık risk (A-4) |
| QA-F4 | LOW | Eski `pass_gate` örneği: not düşüldü, doğru araç `record_gate_result`; kod değişmedi |
| QA-F5 | LOW | `write:issues` (beklenti, ilişki, PR/CI, claim) ve `write:docs` (pin, sözlük, Penpot) kısaca tamamlandı; test |
