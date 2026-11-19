# Teknik borç envanteri (2026-11-19)

Branch: `develop`. Salt okunur tarama; kod değiştirilmedi. Lint çıktısı ve ham sayımlar çalışma dizininde tutuldu, bu rapor yalnız özeti verir.

Kapsam: `apps/*`, `packages/*`, `e2e/`. `node_modules`, `dist`, `test-results`, `reports` ve `.claude/worktrees` hariç.

Etki sınıfları: **yavaşlatır** (geliştirme hızı), **güvenilirliği bozar** (test sonuçlarına güven), **kozmetik**. Efor: S (<1 saat), M (yarım-1 gün), L (birden fazla gün).

## Özet

| Alan | Bulgu | Etki | Efor |
|---|---|---|---|
| Lint | 0 hata, 31 uyarı (hepsi `react-refresh/only-export-components`, 14 dosya) | kozmetik | S |
| Test zaman aşımı yamaları | vitest `testTimeout` 30 sn, `asyncUtilTimeout` 20 sn, e2e `test.setTimeout` 13 yerde (120-240 sn) | güvenilirliği bozar | M |
| E2E bekleme hack'leri | `waitForBudget` 22 çağrı / 8 spec; "Yeniden dene" döngüsünde 20 sn sabit bekleme | güvenilirliği bozar, yavaşlatır | L |
| Yinelenen yardımcılar | `isUlid` 6 repo dosyasında aynı gövde; test helper'ları 5-7 dosyada kopya | yavaşlatır | S-M |
| Ölü CSS | `.side-wait` zinciri, `dash-health*`, `dash-pcard`, `dash-stack`, `sp-lockbar`, `dz`, `lv1-4` | kozmetik | S |
| Mock/HTTP çiftliliği | 44 dosya `DATA_SOURCE` dallanması, 6 `*Http*` sayfa, 11 `*http*` test dosyası | yavaşlatır | L |
| Büyük dosya | `apps/web/src/mocks/store.ts` 1877 satır (tek >800 dosya); 700-800 arası 4 dosya | yavaşlatır | M |
| Migration'a duyarlı testler | sabit migration etiketi/adı 2 testte | güvenilirliği bozar (yeni migration'da) | S |
| TODO/FIXME | 0 gerçek işaret (tek eşleşme sahte: `'XXX'` string, `mocks/store.ts:1666`) | - | - |
| Atlanan/fixme test | `e2e/tests/mcp-connect.spec.ts:44` (README yok, test fixme) | güvenilirliği bozar | S |

## 1. Lint uyarıları

`npm run lint` çıktısı: **0 error, 31 warning**, kural: `react-refresh/only-export-components` (tümü).

| Dosya | Uyarı |
|---|---|
| `apps/web/src/features/issues/pickers.tsx` | 6 |
| `apps/web/src/features/issues/cards.tsx` | 4 |
| `apps/web/src/ui/TimeField.tsx` | 3 |
| `apps/web/src/features/search/marked.tsx`, `features/search/SearchPage.tsx`, `features/issues/charts.tsx`, `features/issues/IssueEditor.tsx`, `features/chat/HttpChatParts.tsx`, `features/b3/TopoParts.tsx`, `app/AppBreadcrumb.tsx` | 2'şer |
| `features/issues/views2.tsx`, `features/issues/panels.tsx`, `features/dashboard/DashboardPanels.tsx`, `data/DataProvider.tsx` | 1'er |

- Etki: kozmetik. Bileşen dışı export'lar Fast Refresh'i bozar (dosya tam yeniden yüklenir).
- Efor: S dosya başına.
- Plan (geliştirmeyi yavaşlatmadan): dosyaya dokunulduğunda bileşen dışı export'u (sabit, yardımcı, tip değil) ayrı bir `.ts` dosyasına taşı. Tek seferde yapılacaksa `pickers.tsx` ve `cards.tsx` ile başla (10 uyarı).

## 2. Test zaman aşımı yamaları

Yük altında testlerin kırılmasını önlemek için zaman aşımları büyütülmüş. Bunlar gerçek yavaşlığı gizliyor.

| Konum | Ayar | Not |
|---|---|---|
| `apps/web/vite.config.ts:24` | `testTimeout: 30_000` | Yorumda "tam paralel koşuda" gerekçesi var |
| `apps/web/src/test/setup.ts:26` | `asyncUtilTimeout: 20_000` | `findBy`/`waitFor` için; varsayılan 1 sn |
| `apps/web/src/features/b3/canvas-http.test.tsx`, `features/work/plans-http.test.tsx`, `features/work/agents-http.test.tsx`, `features/search/search.test.tsx`, `features/work/runner-card.test.tsx` | `vi.setConfig({ testTimeout: 30_000 })` | Dosya bazında ikinci kez büyütme |
| `apps/web/src/app/routes.test.tsx:70,78,89` | `findByRole(..., { timeout: 4000 })` | Sabit değer, global ayarla çelişiyor |
| `apps/web/src/features/specs/specs.test.tsx:45` | `waitFor(..., { timeout: 3000 })` | Aynı |
| `apps/server/vitest.config.ts` | `testTimeout`/`hookTimeout: 30_000` | |
| `e2e/playwright.config.ts:11-12` | `timeout: 150_000`, `expect.timeout: 10_000` | Global |
| e2e `test.setTimeout` / `configure({timeout})` | 13 yerde: `zz-wp10-quick-capture` (2), `planning-records` (2), `zz-a11y` (1), `zz-second-passkey` (2), `api-budget` (1), `00-setup-wizard` (2), `perf/pano-5k` (1), `01-screens-csp` (1), `zz-wp8-plans` (`configure`, 1) | 120-240 sn |
| e2e `toBeVisible/toBeAttached({ timeout: 30_000 })` | `zz-wp8-plans`, `customer-view`, `zz-second-passkey` ağırlıklı | Her assert için büyük bekleme |

- Etki: güvenilirliği bozar. Zaman aşımı büyütmek hatayı saklar; gerçek yavaş ekranlar (http modunda çok sayıda API çağrısı) görünmez kalır.
- Efor: M.
- Plan: önce ölç. Hangi ekran/test yavaş olduğunu raporla (`api-budget` zaten sayfa başına istek sayar). Geliştirmeyi yavaşlatmadan: bir test dosyasına dokunduğunda sabit süreyi kaldır, yerine ekrana özgü hazır sinyali (heading, rol) beklet.

## 3. E2E bekleme ve yeniden deneme hack'leri

- `e2e/support/fixtures.ts:18-27` `waitForBudget(need)`: CEO API kovası (600 istek/dk) dolunca 1 sn aralıkla bekler. 22 çağrı, 8 spec dosyası:
  - `zz-b3-docs-files-search` 4
  - `zz-search-global` 3, `zz-topology` 3, `zz-wp12-question-types` 3, `zz-wp6-diagram-canvas` 3
  - `zz-wp5-doc-editor` 2, `zz-wp8-plans` 2, `zz-wp9-penpot` 2
  - Etki: yavaşlatır (testler kova dolunca bekler) ve güvenilirliği bozar (`need` sayıları elle tahmin, `api-budget` yorumunda "sayfa başına ~15" gibi tahminler).
  - Efor: L (kova sayısını sunucudan okumak veya test başına ayrı CEO oturumu kullanmak gerekir).
  - Plan: ilk adım, `waitForBudget` çağrısı olan dosyaya dokunulduğunda `need` değerini kaldırıp gerçek istek sayısını ölçmek. Yeni spec'lerde kullanma.
- `e2e/tests/01-screens-csp.spec.ts:40-44` ve `e2e/tests/zz-a11y.spec.ts:14-18`: "Yeniden dene" görünürse `waitForTimeout(20_000)`, en fazla 3 kez. Sayfa başına 60 sn'ye kadar bekleme. Etki: yavaşlatır, güvenilirliği bozar (sabit süre). Efor: S. Plan: `waitForResponse` veya `expect.poll` ile değiştir (`customer-view.spec.ts:37` bunu zaten yapıyor).
- `e2e/tests/customer-view.spec.ts:33`: `retry-after` başlığı kadar `waitForTimeout`. Kabul edilebilir, ama `expect.poll` ile birleştirilebilir. Efor S.
- `e2e/tests/api-budget.spec.ts:36`: `waitForTimeout(500)`. Etki: kozmetik. Efor S.
- `e2e/support/ceo-api.ts:52`: 10 sn sabit bekleme (rate-limit). Etki: yavaşlatır. Efor S. Plan: `Retry-After` başlığını kullan.
- `e2e/support/stack.ts:45,106` (200/300 ms yoklama) ve `e2e/tests/perf/pano-5k.spec.ts:74` (2 sn): sabit yoklama; `expect.poll` ile değiştirilebilir.
- `e2e/tests/realtime-chat.spec.ts:25,59` (`toBeVisible({ timeout: 2000 })` / `2500`) ve `chat-cards.spec.ts:25` (4000): bu sürelerin yükte kırılma riski yüksek. Efor S.
- `e2e/playwright.config.ts:9` `retries: process.env.CI ? 1 : 0`: yerelde flaky test yeniden denenmez; flaky'ler görünmez kalır.
- Birim testleri: `apps/runner/test/runner.test.ts:130` (300 ms), `apps/server/test/events/sse.test.ts:60,194,201` (10 ms döngü), `apps/server/test/setup/setup.test.ts:197`. Yerel, düşük risk. Efor S.

## 4. Mock / HTTP çiftliliği

Uygulama `VITE_DATA_SOURCE` ile mock ya da http çalışır (`apps/web/src/repo/index.ts:7`). Bu yüzden her veri akışı iki kez yazılmış.

- `DATA_SOURCE` dallanması: 44 dosyada import, 47 karşılaştırma. Her yeni ekran iki yolda da düşünülmek zorunda.
- Ayrı sayfa çiftleri: `features/b3/ArchitectureHttpPage.tsx`, `features/b3/DocsHttpPage.tsx`, `features/chat/HttpChatPage.tsx` + `HttpChatParts.tsx` (`ChatPage.tsx` ile yan yana), `features/work/AgentsHttpPage.tsx`, `features/work/CustomerPlanHttp.tsx`.
- Test çiftleri: `repo/http.test.ts`, `http-b3.test.ts`, `http-modules.test.ts`, `http-planning.test.ts`; `features/*-http.test.tsx` (6 dosya); `data/http-mode.test.tsx`, `data/http-screens.test.tsx`. Ayrıca 34 test dosyası "mock" ile aynı kurulumu kullanıyor.
- Yardımcı kopyası: `const enc = encodeURIComponent` 6 `repo/http-*.ts` dosyasında.
- Etki: yavaşlatır. Etki alanı büyük, her değişiklik iki yerde.
- Efor: L.
- Plan (geliştirmeyi yavaşlatmadan): yeni özellikte ortak bir "veri sözleşmesi" testi yaz (aynı fixture hem mock hem http tarafında koşsun). Eski çiftleri ekran ekran birleştir; `enc` gibi yardımcıları tek modüle taşı.

## 5. Yinelenen yardımcılar

| Yardımcı | Konum (adet) | Not |
|---|---|---|
| `isUlid` + `ULID_PATTERN` | `apps/server/src/{planning,docs,work,questions,misc,specs}/repo.ts` (6) | Aynı gövde: `ULID_PATTERN.test(s)`. Tek modüle taşınmalı. |
| `enc = encodeURIComponent` | `apps/web/src/repo/http-*.ts` (6) | Trivial, ama drift riski yok; birleştirme isteğe bağlı. |
| `renderAt(path)` | `apps/web/src/app/routes.test.tsx`, `AppShell.test.tsx`, `features/views/savedViews.test.tsx`, `features/questions/clarification.test.tsx`, `questions.test.tsx` (5) | Aynı render kurulumu. `apps/web/src/test/fixtures.ts`'e taşınabilir. |
| `wrap` | `mocks/scope.test.tsx`, `features/dashboard/{tabTriage,security,dashboard,audit}.test.tsx` (5) | Provider sarmalayıcı, ortak fixture'a taşınabilir. |
| `make*` kurucuları | `apps/server/test/app.test.ts`, `jobs/backup.test.ts`, `notifications/service.test.ts` + 4 web http testi (7) | `apps/server/test/helpers.ts` var; kullanımı tutarsız. |
| `idem`/`IdemKey` | `apps/server/test/{plans,planning,views,notifications}/*.test.ts`, `mcp/env.ts`, `e2e/support/mcp.ts` (7) | Idempotency anahtarı üretimi. Ortak kurucu. |
| `sha` | `apps/server/test/b3/{sync,files}.test.ts` (2) | Küçük |
| `esc`, `norm` | 5 ve 4 dosya | Gövdeleri karşılaştırılmadı; farklı işlev olabilir (HTML kaçış vs URL normalizasyonu). Doğrulamadan birleştirme. |

- Etki: yavaşlatır (kopyalar kayar, düzeltme tek yerde yapılmaz).
- Efor: S (`isUlid`, `renderAt`), M (diğerleri).
- Plan: `isUlid`'i `packages/domain`'e taşı (saf TS, bağımlılık kuralı uyumlu). Test yardımcılarını mevcut `apps/web/src/test/fixtures.ts` ve `apps/server/test/helpers.ts`'e taşı; dokunulan test dosyasında kullan.

## 6. Ölü kod ve kullanılmayan CSS

Yöntem: `apps/web/src/**/*.css` içindeki sınıf seçicileri; TS/TSX kaynağında literal veya şablon öneki olarak aranarak doğrulandı. Ham aday listesi 80 idi; dinamik üretilen (`tn-${type}`, `ov-${ov}`, `ae-${kind}`, `s-${status}`), kütüphane (`react-flow__*`, `ProseMirror-*`) ve `dv-*` (CSSOM ile yazılan) sınıflar elendi.

Doğrulanmış kullanılmayan sınıflar:

| Dosya | Sınıflar | Not |
|---|---|---|
| `apps/web/src/app/app.css:23,33,40` | `.side-wait`, `.side-wait .nav-head .cnt`, `.app.collapsed .side-wait`, `.nav-head` | Zincir tamamen ölü. `.side-bottom .nav .cnt` ile birlikte sadeleştir. |
| `apps/web/src/features/dashboard/dashboard.css` | `dash-health`, `dash-health-h`, `dash-health-m`, `dash-pcard`, `dash-stack` | 5 sınıf |
| `apps/web/src/features/specs/specs.css` | `sp-lockbar` | `is-editor-empty` ve `ProseMirror-selectednode` TipTap tarafından eklenebilir; silmeden önce kontrol et |
| `apps/web/src/ui/ui.css` | `dz` | |
| `apps/web/src/features/help/help.css` | `lv1`-`lv4` | Dinamik kullanım görülmedi; yine de silmeden önce tek bir arama daha yap |

Doğrulamada yanlış çıkan örnek: `.b3-diagram` **ölü değil**. `apps/web/src/features/b3/MarkdownView.tsx:31` bu sınıfı kullanıyor, `b3.css:40-41` stil veriyor.

- Etki: kozmetik (bundle biraz şişer, okuyanı yanıltır).
- Efor: S.
- Plan: bu CSS dosyalarından birine dokunulunca ölü blokları sil. Ayrı bir küçük batch olarak yapılacaksa `app.css` ve `dashboard.css` ile başla.

## 7. Büyük dosyalar

Eşik: >800 satır.

- `apps/web/src/mocks/store.ts`: **1877 satır** (tek dosya >800). Mock veri deposu; mock modunda tüm ekranları besliyor. Etki: yavaşlatır (merge çakışmaları, değişiklik yükü). Efor: M. Plan: alan bazında (`projects`, `issues`, `docs`, `chat`) bölme; yeni alan eklenirken o alanı çıkar.

700-800 satır arası (izlenmeli): `apps/server/src/import/bookstack.ts` (792), `apps/web/src/repo/types.ts` (774), `packages/domain/src/types.ts` (746), `apps/server/src/docs/service.ts` (707). Bunlar eşiğin hemen altında; yeni özellik eklenirken bölünmeli.

## 8. Migration'a duyarlı testler

`apps/server/migrations/` 29 SQL dosyası; `meta/_journal.json` 195 satır.

- `apps/server/test/b3/migration.test.ts:20`: etiketler sabit yazılmış (`'0200_documents_diagrams'`, `'0201_files_search'`). `:100` `idx >= 900` filtresi de sabit. Yeni b3 migration'ı eklendiğinde ya da numaralama değiştiğinde test sessizce bozulur.
- `apps/server/test/setup/setup.test.ts:219`: `migrations/1100_setup_state.sql` dosya adıyla okunuyor. Yeniden adlandırma testi kırar.
- Dinamik olarak doğru yazılmış olanlar: `apps/server/test/jobs/restore.test.ts:160` (`loadMigrationBundle().entries.length`), `apps/server/test/update/rollback-db.test.ts` (`s.before.applied`).
- Etki: güvenilirliği bozar (ama yalnızca migration değişince).
- Efor: S.
- Plan: sabit etiketleri journal'dan (`loadMigrationBundle`) okut. Yeni migration eklenen her PR'da bu iki dosyaya bakılsın.

## 9. Atlanan ve fixme testler

- `e2e/tests/mcp-connect.spec.ts:44`: `test.fixme(!existsSync(readme), 'deploy/colima/README.md yok')`. Dosya yoksa test hiç koşmuyor; sessiz kapsam kaybı. Efor: S. Plan: README'yi ekle ya da testi kaldır.
- `apps/server/test/jobs/backup.test.ts:89`: `it.skipIf(!hasAge)`. Makinede `age` yoksa atlanır. Bilinçli; CI'da `age` kurulu mu kontrol et.

## 10. TODO / FIXME

Kaynak kodda `TODO`, `FIXME`, `HACK` yok. Tek eşleşme `apps/web/src/mocks/store.ts:1666` içindeki `'XXX'` string'i (sahte). Borç işaretleri yorumlarda değil, yukarıdaki zaman aşımı ve hack'lerde.

## Top 5 hızlı kazanım (önerilen sıra)

1. **`e2e/tests/mcp-connect.spec.ts:44` fixme**: README'yi ekle ya da testi sil. Efor S, kapsam kaybını kapatır.
2. **Migration etiketlerini journal'dan oku** (`b3/migration.test.ts:20,100`, `setup/setup.test.ts:219`). Efor S, yeni migration'da sessiz kırılmayı önler.
3. **Ölü CSS'i sil**: `.side-wait` zinciri (`app.css`), `dash-health*`/`dash-pcard`/`dash-stack` (`dashboard.css`), `sp-lockbar`, `dz`, `lv1-4`. Efor S, `.b3-diagram` silinmemeli.
4. **`isUlid` ve `ULID_PATTERN`'i tek modüle taşı** (6 `repo.ts` dosyası, hedef `packages/domain`). Efor S, drift riskini kaldırır.
5. **Sabit 20 sn bekleyen e2e'yi düzelt**: `01-screens-csp.spec.ts:42` ve `zz-a11y.spec.ts:16` "Yeniden dene" döngüsünü `expect.poll` / yanıt beklemesi ile değiştir. Efor S, en yavaş iki e2e dosyasından sabit bekleme atar.

## Geliştirmeyi yavaşlatmadan uygulama kuralı

- Her madde, ilgili dosyaya bir özellik değişikliği için dokunulduğunda yapılır (opportunistic). Ayrı iş olarak yalnız 1-5 numaralı kazanımlar, tek küçük PR'da, diğer akışlar sürerken yapılır.
- Zaman aşımı yamalarını kaldırmadan önce `api-budget` benzeri bir ölçüm raporu al; aksi halde yavaş ekranlar yeniden kırılır.
- Mock/HTTP birleştirmesi (4) ve `waitForBudget` yeniden tasarımı (3) uzun vadeli iş; ayrı epik olarak planlanmalı, şimdi yapılmamalı.
