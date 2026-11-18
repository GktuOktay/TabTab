# İsterler kapsama denetimi (2026-11-18)

Dal: `feat/backend-b0` (kod başka ajan tarafından düzenleniyor; denetim yalnız okuma). Girdi: `docs/musteri-isterleri.md` v0.11 (selfhost-stack kopyası ile **aynı**), `docs/PROTOTIP.md`, `docs/specs/spec-0001..0005`.
Yöntem: kod ve migration okundu, rota/MCP/tablo listeleri çıkarıldı, e2e ve test adları tarandı. **Testler bu denetimde çalıştırılmadı**; "test var" kanıtı dosya varlığına dayanır. Grafik biraz eski olabilir.

Kısaltmalar: `S/` = `apps/server/src/`, `W/` = `apps/web/src/`, `T/` = `apps/server/test/`, `E/` = `e2e/tests/`, `C/` = `packages/api-contract/src/`.
Durum: **Tamam** = sunucu + web http bağı + test; **Kısmi** = eksik parça yazılı; **Yok**.

## 1. Özet

Toplam 144 madde (F-0a..F-0j: 10, F-1..F-122: 122, N-1..N-9: 12).

| Durum | Adet |
|---|---|
| Tamam | 60 |
| Kısmi | 50 |
| Yok | 34 |

**Genel hüküm: BookStack ve Plane'in yerini almaya hazır DEĞİL.** Çekirdek (sorular, onay/imza, kararlar, işler, spec, bildirim kutuları, denetim, MCP, güncelleme, güvenlik) sunucuda ve http modunda çalışıyor. Ama (a) Plane'den içe aktarım hiç yok, (b) amaç/ister/risk/teslim/rapor/faz/iş paketi sunucuda yok (http modunda boş ekran ya da "yakında"), (c) belge editörü http'de düz textarea; diyagram tuvali salt okunur; sohbet kartları yok, (d) Penpot hiç yok, (e) müşteri planı/ekran turu/dışa aktarma yok.

Ana tema: **ön yüzün zengin hâli yalnız mock modunda** (`DATA_SOURCE=mock`); `W/app/routes.tsx` `b2()` ile Ajanlar, Raporlar, İsterler, Teslimler, Riskler için http'de `PlaceholderPage` gösteriyor; `W/data/b2.ts` faz, iş paketi, amaç, ister, teslim, risk, rapor için http'de boş dizi, hızlı istek `null`.

## 2. Madde tablosu

### 3.0 Ortak liste standardı

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-0a | Kısmi | Sunucu imleç sayfalama `S/core/paging.ts`; web `fetchAll` limit=200 ile hepsini çekip istemcide sayfalıyor (`W/repo/http-modules.ts:47`, `DataTable`). Sohbette eski mesajı yükleme yok. Pano 5k ölçümü 434 ms (`e2e/reports/pano-5k.md`) ama doğrusal büyür. |
| F-0b | Tamam | `W/ui/FilterBar.tsx`, `W/ui/filter.ts`, kapsam `?p=`; sunucuda `?project`, `f.*` (`C/issues.ts`, `C/specs.ts`). |
| F-0c | Tamam | `W/ui/SortMenu.tsx`, `sort.ts` (`?s=updated:desc`), sunucu `sortOf`. `sort.test.tsx`. |
| F-0d | Tamam | FilterBar arama. |
| F-0e | Kısmi | Kayıtlı görünüm yalnız tarayıcı localStorage (`W/ui/FilterBar.tsx`, `features/issues/hooks.ts`); sunucuda kayıt yok, cihazlar arası yok. |
| F-0f | Kısmi | Toplu işlem yalnız işlerde (`POST /issues::bulk`); sorular/belgeler/bildirimlerde yok. |
| F-0g | Kısmi | Gruplama yalnız İşler görünümünde. |
| F-0h | Tamam | `Skeleton`, `EmptyState`, `RouteErrorBoundary`. |
| F-0i | Tamam | `?p=`, `?s=` URL'de (`W/mocks/scope.ts`, `ui/sort.ts`). |
| F-0j | Kısmi | Kısayollar var (`app/useHotkeys.ts`, ⌘K, `C`); CSV/markdown dışa aktarma yok (yalnız demo veri). |

### 3.1 Proje ve doküman

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-1 | Tamam | `POST /projects`, `S/work/projects.ts`; modüller global (PROTOTIP v2). Bölüm kayıt türlerinden Amaç/İsterler/Raporlar/Teslimler/Riskler sunucuda yok (F-122, F-78, F-114). Bu yüzden proje açılışı **tam** değil; yine de çekirdek Tamam. |
| F-2 | Tamam | `S/docs/*`, `W/features/b3/DocsHttpPage.tsx`, `T/b3/documents.test.ts`, `E/zz-b3-docs-files-search.spec.ts`. |
| F-3 | Tamam | `POST /documents::sync`, `cli docs-sync`, `T/b3/sync.test.ts`. Anahtar proje+repo yolu. |
| F-4 | Tamam | Sync çakışmada CEO düzeltmesini ezmeyip öneri açar (`proposal`), web Öneriler sekmesi. |
| F-5 | Tamam | `document_version`, `GET /documents/:id/diff`, web Sürümler + Sürüm farkı. |
| F-6 | Tamam | Silme rotası yok; arşiv/durum. Arşiv görünümü web'de doğrulanmadı. |
| F-7 | Kısmi | Mermaid çizimi yalnız mock (`W/mocks/mermaid.ts`, `chat/ArchitecturePage.tsx`); http belge/diyagram sayfasında çizim yok; dot yok. |
| F-8 | Kısmi | İşler yerleşik (Tamam). **Plane içe aktarımı yok** (F-93). **Penpot hiç yok**: kodda `penpot` geçmiyor (ne model, ne gömme, ne bağlantı). |
| F-9 | Tamam | `S/search/*` FTS5, `GET /search`, müşteri görünümüne saygılı; `T/b3/search.test.ts`, e2e. |
| F-10 | Kısmi | `cli import-bookstack`, `S/import/bookstack.ts`, `T/b3/bookstack.test.ts`. Sayfa/yorum/S-n/B-n var; spec, ADR, görsel/ek, etiket, diyagram PNG, sürüm geçmişi, imza durumu yok. Gerçek dump ile deneme kanıtı yok (bkz. §5). |

### 3.2 Sorular

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-11 | Tamam | `question` tablosu (S-n, öneri, seçenek artı/eksi, durum open/answered/withdrawn/converted). |
| F-12 | Tamam | `POST /questions/:id/answer`, `E/mcp-question.spec.ts`. |
| F-13 | Tamam | `::to-decision`, karar bağlı. |
| F-14 | Tamam | MCP `get_answers_since`, `ack_answers` (`T/mcp/answers-cursor.test.ts`). |
| F-15 | Tamam | `/questions` tüm projeler, kapsam süzgeci. |

### 3.3 Beklenenler

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-16 | Tamam | `expectation`, `S/misc/*`, `E/approvals-expectations.spec.ts`. |
| F-17 | Tamam | `::complete` + not; MCP `list_expectations`. |

### 3.4 Onay ve imza

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-18 | Tamam | Sürüme bağlı imza, `S/specs/*`, `T/records/signing.test.ts`, `E/sign.spec.ts`. |
| F-19 | Tamam | WebAuthn `S/auth/*`, `S/auth/sign.ts`; ajan reddi `T/records/agent-forbidden.test.ts`. |
| F-20 | Tamam | `GET /specs/:id/signatures`, `S/specs/verify.ts`, ADR-0009. |
| F-21 | Tamam | `approval` + `/decide`, git eylemi onayı (`E/git-approval.spec.ts`). |

### 3.5 Bildirim ve görünüm

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-22 | Tamam | `/counters`, SSE `counter`; rozetler yapısal veriden. |
| F-23 | Kısmi | `W/features/dashboard/WaitingPage.tsx` bekleyenler Tamam; proje kartında faz ilerlemesi (faz http'de boş) ve "son ajan raporları" (rapor yok) eksik. |
| F-24 | Tamam | En yeni üstte varsayılan, sayfalı. |
| F-25 | Kısmi | Yorum var (`comment`: issue/question/decision/spec; `document_comment`), ad+rozet. İş parçacığı (yanıt zinciri) yok; sohbet ayrı. |
| F-26 | Yok | Dış push/e-posta yok; yalnız tarayıcı bildirimi. |
| F-27 | Kısmi | Dar ekran CSS'i var (375 px hedefi); mobil e2e ve telefonda passkey denemesi yok. |
| F-28 | Tamam | Tema ayarı `W/app/preferences.ts`, `SettingsPage`. |

### 3.6 Ajan erişimi

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-29 | Kısmi | REST + MCP (45 araç, `S/mcp/tools/*`). Eksik MCP: proje açma, belge/beklenen/rapor/diyagram oluşturma (belge/diyagram yalnız `propose_*_change`), rapor türü yok. |
| F-30 | Tamam | `agent_token` kapsamlı; `T/mcp/token-revoke.test.ts`, `agent-forbidden.test.ts`, web ConnectTab/AgentsTab. |
| F-31 | Kısmi | `POST /projects` idempotent (`Idempotency-Key`) ama MCP aracı yok; `masa-proje.py init` karşılığı (bölüm/etiket/lane/ilk iş tohumu) yok. |
| F-32 | Tamam | `audit_event` hash zinciri, ajan yazamaz, `/audit`. |

### 3.7 Sohbet

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-33 | Kısmi | Proje kanalı + ajan DM (`chat_channel.kind IN ('project','dm')`); **genel kanal yok**. Sohbet içi arama web'de yok (genel arama var). |
| F-34 | Tamam | MCP `read_messages`, `post_message`, `ack_messages`, SSE (`T/mcp/chat-tools.test.ts`, `E/realtime-chat.spec.ts`). |
| F-35 | Kısmi | Sunucuda `question.message_id`; http `HttpChatPage` düz metin, mesajdan soru/beklenen/onay üretme ve satır içi kart yok (kartlar `ChatCards.tsx` yalnız mock). |
| F-36 | Kısmi | Sunucu anahtar bağlarını çözer (K-42); bağlantı önizlemesi, Penpot/Plane bağı yok. |
| F-37 | Tamam | Yazar + rol, çok ajan. |
| F-38 | Kısmi | `Composer` dosya adını metne ekler; `POST /files` deposu var ama sohbete yükleme bağlı değil. |
| F-39 | Tamam | `chat/unread`, `CountBadge`. |

### 3.8 Müşteri / teknik görünüm

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-40 | Yok | Müşteri planı / teknik plan ayrı belge türü yok; Plan müşteri sekmesi mock faz+teslim verisine bağlı (`W/features/work/PlanPage.tsx`), http'de faz boş. |
| F-41 | Tamam | `PUT /me/customer-view`, `hiddenInCustomerView`, `E/customer-view.spec.ts`, `T/records/misc.test.ts`. |
| F-42 | Tamam | `PATCH /:type/:id/visibility`, varsayılan `internal`. |
| F-43 | Yok | PDF/statik dışa aktarma yok. |

### 3.9 ADR

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-44 | Tamam | `decision` + `decision_option`, `criteria`, `rationale` (`C/questions.ts:41-45`); `W/features/questions/DecisionDetailPage.tsx`. |
| F-45 | Kısmi | `GET /records/:type/:id/chain`, spec bağı; sohbete bağ ve "neden" tek tık web'de zincir gösterimi doğrulanmadı. |
| F-46 | Tamam | `::supersede`. |

### 3.10 Diyagram

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-47 | Kısmi | mermaid yalnız mock; dot ve PlantUML yok (kodda `plantuml`/`graphviz` yok). |
| F-48 | Kısmi | http `ArchitectureHttpPage` xyflow **salt okunur** (`nodesDraggable={false}`); çizim, şekil, not, frame, mini harita yok. Mock `ArchitecturePage` daha zengin. |
| F-49 | Kısmi | Sunucu yapısal JSON + MCP `read_diagram`/`propose_diagram_change` Tamam; elle düzenleme ve mermaid↔canvas dönüşümü yok. |
| F-50 | Yok | Belgeye canvas frame gömme yok. |
| F-51 | Kısmi | Şemada anlatım adımları (spec-0003 S-2) var; web http'de anlatım modu yok. |
| F-52 | Kısmi | `diagram_pin` + `POST /diagrams/:id/pins` (gerçek soru); web http'de iğne oluşturma/cevaplama arayüzü yok. |
| F-53 | Yok | CEO'nun düğümü işaretleyip ajana yapısal istek göndermesi yok. |
| F-54 | Kısmi | Öneri kabul/ret sekmesi var (`proposals`); yeşil/kırmızı katman tuvalde yok. |
| F-55 | Kısmi | Sürümler + yapısal fark listesi; görsel fark yok. |
| F-56 | Yok | Şablon yok. |
| F-57 | Kısmi | Düğümde durum rozeti var; Plane/Penpot/spec/ADR bağı düğüme tam bağlı değil. |
| F-58 | Yok | SVG/PNG/PDF dışa aktarma yok. |
| F-59 | Yok | draw.io/Excalidraw içe aktarma yok. |

### 3.11 İki yönlü etkileşim

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-60 | Kısmi | Yalnız diyagram iğnesi (sunucu). Doküman paragrafı/tablo satırı iğnesi, CEO'dan ajana nesne bağlamlı mesaj yok. |
| F-61 | Yok | Soru türleri yalnız tek seçim + serbest metin (`OptionInput`, max 6); çok seçim, evet/hayır, sıralama, sayı/tarih, diyagramda göster, yan yana yok. |
| F-62 | Yok | Soru turu yok. (`question_clarification` = spec-0005 netleştirme döngüsü, farklı şey.) |
| F-63 | Yok | "Cevabınla şunu değiştirdim + fark" akışı yok. |
| F-64 | Kısmi | Ajan hesapları ve SSE var; "ne üzerinde çalışıyor, ne bekliyor" canlı durumu sunucuda yok, `AgentsPage` http'de yer tutucu. |
| F-65 | Yok | Sesli not yok. |

### 3.12 Doküman deneyimi

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-66 | Kısmi | http `DocsHttpPage`: düz markdown textarea. TipTap blok editör (`W/features/specs/DocEditor.tsx`) yalnız mock. |
| F-67 | Kısmi | Bloklar yalnız mock editörde (`extensions.ts`); KaTeX, Plane/Penpot gömme yok. |
| F-68 | Yok | `[[...]]` bağı, geri bağlantı, içindekiler yok (geri bağlantı kodda hiç geçmiyor). |
| F-69 | Yok | Doküman şablonları (spec, ADR, plan, rapor…) yok. |
| F-70 | Kısmi | `document_comment` + öneri akışı var; paragraf düzeyi/track changes yok. |
| F-71 | Yok | Sohbetten doküman/karar üretme yok. |

### 3.13 Planlama ve takip

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-72 | Kısmi | Proje özeti sayaçları var; faz/aşama/son teslim http'de boş (`useB2Records`). |
| F-73 | Kısmi | `PlanPage` gantt cycle+modül verisinden (http'de çalışır); müşteri teslimleri yok. |
| F-74 | Yok | Karar zaman çizelgesi yok. |
| F-75 | Kısmi | `agent_schedule` + cron altyapısı (`E/realtime-chat`, `T/schedules`); haftalık rapor içeriği/üretimi ve rapor kaydı yok. |
| F-76 | Yok | Teslim kaydı ve kanıt yok (`/deliveries` boş uç). |

### 3.14 Müşteri deneyimi

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-77 | Yok | Müşteri dilinde proje özeti yok. |
| F-78 | Yok | `/requirements` boş yer tutucu (`S/misc/service.ts:234`), tablo yok; `RequirementsPage` http'de "yakında". |
| F-79 | Yok | Değişiklik talebi yok. |
| F-80 | Yok | Kabul listesi yok. |
| F-81 | Yok | Ekran turu/Penpot yok. |
| F-82 | Yok | Sözlük yok. |

### 3.15 Arama, bilgi, bellek

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-83 | Tamam | Tek arama FTS5, tür/proje süzgeci. |
| F-84 | Tamam | MCP `get_context`, `search_records` (`T/mcp/get-context.test.ts`). |
| F-85 | Yok | Anlamsal arama yok. |

### 3.16 Kullanım kolaylığı

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-86 | Tamam | `W/ui/CommandPalette.tsx`, `app/CommandHost.tsx`. |
| F-87 | Kısmi | `NotificationCenter` gelen kutusu, ertele var (istemci yerel); bahsedilme türü yok. |
| F-88 | Tamam | `W/app/browserNotify.ts` (+ test). |
| F-89 | Yok | Odak modu yok. |

### 3.17 Görev yönetimi

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-90 | Kısmi | Tek atanan (`assignee`); bağımlılık/alt iş/spec bağı Tamam; diyagram düğümü, karar, **teslim kanıtı** yok; ek dosya bağlı değil. |
| F-91 | Tamam | `blocked_by_spec_id`, imzada `Yapılacak`a geçiş (`T/api/lifecycle.test.ts`, `T/work/issues.test.ts`). |
| F-92 | Tamam | Liste, pano, tablo, takvim, zaman çizelgesi (`W/features/issues/views2.tsx`), cycle (burndown) ve modül sayfaları, `T/work/*`, `http-screens.test.tsx`. |
| F-93 | Yok | **Plane içe aktarıcı yok.** |

### 3.18 Tek resim

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-94 | Kısmi | Beklenenler/sayaçlar canlı; proje durumu faz'sız, risk ve ajan etkinliği yok. |
| F-95 | Kısmi | Proje→cycle/modül→iş var; faz→iş paketi katmanı sunucuda yok. |
| F-96 | Kısmi | Sunucu `chain` ucu Tamam; ister/ADR köküne bağ (ister yok) ve web'de tıklanır zincir eksik. |
| F-97 | Kısmi | Müşteri planı yok (F-40). |
| F-98 | Tamam | Spec'ler okunur/imzalanır (`SpecDetailPage`, `SignModal`). |

### 3.19 Soru → spec

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-99 | Kısmi | `decisions::create-spec` ve `create_spec_from_decision` var; cevap→spec maddesi bağı (hangi cevap hangi maddeyi doğurdu) yok. |
| F-100 | Tamam | Şık + yorum birlikte, öneri işaretli (`C/questions.ts`, `QuestionForm.tsx`, `E/mcp-clarification.spec.ts`). "Hiçbiri, şöyle olsun" şıkkı için ayrı doğrulama yapılmadı (serbest metin yolu var). |
| F-101 | Tamam | Spec durumları, kapı bulguları (`spec_gate`, `spec_finding`, `E/gate-independence.spec.ts`). |

### 3.20 Ajan masası

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-102 | Kısmi | Ajan hesapları, token, duraklat (`/agents`); lane, harcama, takıldı yok; sayfa http'de yer tutucu. |
| F-103 | Yok | Otomatik iş alımı ve kilit yok (MCP `move_issue` var, "claim" yok). |
| F-104 | Yok | Aşama görünümü yalnız mock. |
| F-105 | Kısmi | Spec `lane` alanı + kapılar (`PATCH /specs/:id/lane`); lane kural düzenleyicisi/`routing.md` karşılığı yok. |
| F-106 | Yok | Karne yok. |
| F-107 | Tamam | `agents::pause/resume`, issue `paused`. |
| F-108 | Tamam | `agent_schedule`, `/schedules`, `T/schedules`. |
| F-109 | Yok | Hızlı yakalama: `useQuickRequest` http'de `null`. |
| F-110 | Kısmi | Proje açılışında durum/etiket tohumu var; lane kuralları, ilk işler, bölüm şablonu yok. |

### 3.21 Karar ve güvenlik

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-111 | Kısmi | Git eylemleri onaya bağlı; politika koda sabit, CEO'nun yönettiği politika ekranı (push/deploy/silme/yayın/dış mesaj/para) yok. |
| F-112 | Tamam | Hash zinciri + çapa + doğrulama (`S/audit/*`, `T/audit/*`). |
| F-113 | Yok | Gizli değer kasası yok. |
| F-114 | Yok | Risk kaydı yok (`/risks` boş uç, tablo yok). |

### 3.22 Git

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-115 | Kısmi | `git_connection` (proje başına repo, `is_product` ayrımı), commit/dal/PR, `[KOD-12]` bağı, webhook/poll, eylemler (`S/git/*`, `T/git/*`, `W/features/git/GitTab.tsx`). **CI sonucu hiç yok** (`ci_status` kolonu/alanı sunucuda yok). Ürün/proje ayrımı model olarak var (`is_product`, TABTAB_GIT_ROOT); güncelleme kanalı ayrı (Tamam). |
| F-116 | Kısmi | Repo→Masa (`docs-sync`, `documents::sync`) var; CEO düzeltmesinin repoya PR olarak dönmesi yok. |
| F-117 | Yok | Sürüm notu üretimi yok. |

### 3.23 Bildirimler

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-118 | Tamam | `notification.kind` soru/onay/bildirim (+beklenen), ayrı sayaçlar ve liste; `T/notifications`, `E/approvals-expectations.spec.ts`. |
| F-119 | Kısmi | Tarayıcı bildirimi var; kanal başına aç/kapa ve sessiz saat yalnız tarayıcıda (`mocks/prefs.ts`, `data/b2.ts` yerel), sunucu tarafı yok; ses doğrulanmadı. |
| F-120 | Kısmi | Bildirimden açma var; doğrudan onayla/şık seç + yorum bildirim içinden yok. |
| F-121 | Tamam | `urgent` alanı, öne çıkarma. |

### 3.24 Amaç

| # | Durum | Kanıt / eksik |
|---|---|---|
| F-122 | Yok | `/goals` boş uç, tablo yok; `GoalPage` mock verisi (`useB2Records('goals')` http'de boş). İster→hedef bağı yok. |

### 4. İşlevsel olmayan

| # | Durum | Kanıt / eksik |
|---|---|---|
| N-1 | Tamam | `deploy/compose.yaml`, `deploy/stack`, Caddy; yerel ağ, dışa açık değil (`deploy/README.md`, `host/KURULUM.md`). |
| N-1b | Tamam | `S/update/*` (yedek, migration, geri dönüş), `.github/workflows/release.yml`, `T/update/*`, `E` güncelleme/geri alma. Merkez kaynak kararı (GHCR) CEO'da açık soru 3. |
| N-1c | Tamam | Telemetri kodu yok; güncelleme yalnız indirir. |
| N-1d | Tamam | cosign kimlik doğrulama, sabit politika (`S/update/policy.ts`). |
| N-2 | Tamam | ADR-0003, spec-0004 sınırı, `host/verify-boundary.sh`, `T/mcp/no-db.test.ts`. |
| N-3 | Tamam | Katı CSP, Trusted Types (`W/trustedTypes.ts`, `E/01-screens-csp.spec.ts`). |
| N-4 | Tamam | `S/content/sanitize.ts`, `S/files/detect.ts` (+ testler). |
| N-5 | Tamam | Yedek, `restore`, `T/jobs/backup.test.ts`, `restore.test.ts`, CI geri yükleme adımı. |
| N-6 | Tamam | Arayüz Türkçe. |
| N-7 | Tamam | 5k kayıtta Pano 434 ms (`e2e/reports/pano-5k.md`). Not: istemci tüm kayıtları çekiyor, büyüdükçe bozulur. |
| N-8 | Tamam | Yığın kararı ADR-0001 (Node/React; .NET zorunlu değil). |
| N-9 | Kısmi | Klavye kullanımı var; kontrast/erişilebilirlik otomatik testi (axe) yok. |

## 3. Özel odak alanları (kısa hüküm)

| Konu | Hüküm |
|---|---|
| CEO–ajan sohbeti | Sunucu + MCP Tamam; web http düz; kart, genel kanal, dosya, bağlantı önizlemesi yok. |
| Soru: şık + öneri + ek yorum | Tamam. Zengin soru türleri, soru turu yok. |
| Onaylar, beklenenler | Tamam (e2e var). |
| Bildirim ayrımı | Tamam (soru/onay/bildirim ayrı sayaç). Dış push yok. |
| Dashboard | Kısmi: bekleyenler tamam, proje durumu/risk/rapor boş. |
| Spec imzası | Tamam. |
| Müşteri görünümü vs teknik plan | Görünüm anahtarı Tamam; ayrı müşteri planı Yok. |
| ADR "neden" | Tamam (ölçüt + gerekçe + supersede + zincir ucu). |
| Diyagram (canvas+wiki, iki yönlü) | Sunucu verisi/öneri/iğne Tamam; web canvas salt okunur, iki yönlü etkileşim Yok/Kısmi. CEO önceliği olduğu için en büyük açık. |
| Belgeler | Kısmi: sürüm/fark/öneri/arama Tamam; blok editör, geri bağlantı, şablon yok. |
| İşler (liste/pano/tablo/takvim/zaman çizelgesi, cycle, modül) | Tamam. |
| Proje filtresi, tarih sıralama, sayfalama | Tamam (kapsam + SortMenu + DataTable); kayıtlı görünüm yerel. |
| Git (ürün ≠ proje) | Kısmi: ayrım var, CI ve PR'a geri dönüş yok. |
| Tek merkezden dağıtım, yerel veri | Tamam. |
| Plane / Penpot | Plane içe aktarım Yok, Penpot Yok. |
| MCP | Kısmi: 45 araç; proje/belge/beklenen oluşturma araçları eksik. |
| Çoklu proje, logo, bilgi kartları | Tamam (`POST /projects/:id/logo`, `ProjectInfo.tsx`, `ProjectsPage`); faz ilerlemesi http'de boş. |
| Yardım/rehber | Yok (uygulama içi yardım ekranı yok). |

## 4. Öncelikli boşluk listesi (iş paketleri)

Büyüklük: S ≤ 1 gün, M ≤ 3 gün, L > 3 gün. Önce BookStack/Plane'in kapatılması için **engelleyiciler** (P0).

### P0: kapatmadan önce şart

| WP | İş | Büyüklük | Alan | Kapsadığı |
|---|---|---|---|---|
| WP-1 | **Plane içe aktarıcı** (`import-plane` CLI, dump + `--fetch`, idempotent, `import_map`); bkz. §5.2 | L | `S/import/plane.ts`, `S/cli/b3.ts`, `T/b3/plane.test.ts` | F-93, F-8 |
| WP-2 | **BookStack içe aktarıcı genişletme:** kitap türüne göre spec/karar(ADR)/beklenen eşleme, görsel/ek, etiket, `<!-- masa: -->` meta, sayfa revizyonları, dry-run raporu; gerçek dump ile deneme | M | `S/import/bookstack.ts`, `T/b3/bookstack.test.ts` | F-10, kabul 5 |
| WP-3 | **Faz + iş paketi + amaç + ister + risk + teslim + rapor** sunucu kayıtları (tablo, API, MCP, müşteri görünürlüğü) ve web http bağı; `useB2Records` ve `b2()` yer tutucuları kalkar | L | `S/work/*`, `S/misc/*`, yeni migration, `C/`, `W/data/b2.ts`, `W/app/routes.tsx`, `W/features/dashboard/*`, `questions/RequirementsPage`, `work/DeliveriesPage` | F-77..F-82, F-94..F-97, F-114, F-122, F-72, F-76 |
| WP-4 | **Ajanlar sayfası http'ye:** ajan durumu, aldığı iş, bekleme, takıldı; MCP `claim_issue` + kilit | M | `S/agents/*`, `S/work/issues.ts`, `S/mcp/tools/work.ts`, `W/features/work/AgentsPage.tsx` | F-64, F-102, F-103 |
| WP-5 | **Belge editörü http'ye:** TipTap blok editör + markdown modu, mermaid/dot çizimi, `[[bağ]]`, geri bağlantı, şablonlar | L | `W/features/b3/DocsHttpPage.tsx`, `W/features/specs/DocEditor.tsx`, `S/docs/*` | F-7, F-66..F-69, F-47 |
| WP-6 | **Diyagram tuvali düzenlenebilir ve iki yönlü:** çizim/bağlama/not, iğne ve cevap arayüzü, CEO→ajan işaret/istek, öneri katmanı (yeşil/kırmızı), anlatım modu | L | `W/features/b3/ArchitectureHttpPage.tsx`, `S/docs/*` (pin/proposal), MCP | F-48..F-54, F-60 |

### P1: gündelik kullanım

| WP | İş | Büyüklük | Alan | Kapsadığı |
|---|---|---|---|---|
| WP-7 | Sohbet kartları: mesajdan soru/beklenen/onay üretme, satır içi cevap, bağlantı önizleme, dosya yükleme, genel kanal, eski mesaj yükleme | M | `W/features/chat/*`, `S/chat/*` | F-33, F-35, F-36, F-38 |
| WP-8 | Müşteri planı / teknik plan ayrı belge türü + müşteri özeti, dışa aktarma (PDF/statik) | M | `S/docs/*`, `W/features/work/PlanPage.tsx` | F-40, F-43, F-77, F-97 |
| WP-9 | Penpot bağlantısı: doküman/iş/diyagram/sohbet bağlantı türü, önizleme, ekran turu | M | `S/misc` (record_link), `W/ui` | F-8, F-36, F-67, F-81 |
| WP-10 | Hızlı yakalama + proje şablonu (`init` tek çağrı + MCP `create_project`/`create_document`/`create_expectation`) | M | `S/work/projects.ts`, `S/mcp/tools/*`, `W/data/b2.ts` | F-29, F-31, F-109, F-110 |
| WP-11 | Git: CI sonucu görevde, repoya PR geri dönüşü, sürüm notu | M | `S/git/*`, `W/features/git/*` | F-115..F-117 |
| WP-12 | Soru zenginleştirme: çok seçim, evet/hayır, sıralama, sayı/tarih, diyagramda göster; soru turu; "cevabınla değiştirdim" | M | `C/questions.ts`, `S/questions/*`, `W/features/questions/*` | F-61..F-63, F-99 |
| WP-13 | Bildirim: sunucu tarafı tercih (kanal aç/kapa, sessiz saat), bildirimden eylem, bahsedilme türü | S | `S/notifications/*`, `W/features/dashboard/*` | F-119, F-120, F-87 |
| WP-14 | Onay politikaları ekranı (CEO yönetir, ajan değiştiremez) | M | `S/approvals/*`, `W/features/dashboard/SettingsPage.tsx` | F-111 |

### P2: sonra

| WP | İş | Büyüklük | Alan | Kapsadığı |
|---|---|---|---|---|
| WP-15 | Kayıtlı görünümler sunucuda, toplu işlem/gruplama/CSV dışa aktarma diğer listelere | M | `W/ui/*`, `S/misc` | F-0e..F-0g, F-0j |
| WP-16 | Yardım/rehber sayfası (özellikle Plane/BookStack'ten geçiş rehberi) | S | `W/features/dashboard/` | yardım isteği |
| WP-17 | Dış bildirim (ntfy/e-posta), erişilebilirlik testi (axe), mobil e2e | M | `S/notifications`, `E/` | F-26, F-27, N-9 |
| WP-18 | Sunucu tarafı süzme/sayfalama (istemci tüm kayıtları çekmesin) | M | `W/repo/http-modules.ts`, `W/data/records.ts` | F-0a, N-7 |
| WP-19 | Gizli değer kasası, ajan karnesi, karar zaman çizelgesi, sürüm notu, odak modu, sözlük, anlamsal arama, sesli not, draw.io içe aktarma, diyagram şablonları ve dışa aktarma | L | çeşitli | F-113, F-106, F-74, F-89, F-82, F-85, F-65, F-59, F-56, F-58 |

## 5. Veri aktarım planı

Aktarım ancak **hedef kayıt türleri yerindeyse** anlamlıdır; bu yüzden sıra: WP-3 (hedef tablolar) → WP-1/WP-2 (içe aktarıcılar) → deneme → kapatma.

### 5.1 BookStack → TabTab

Mevcut: `node dist/cli.js import-bookstack <dump.json> [--fetch]` (`S/import/bookstack.ts`, `S/cli/b3.ts`). Raf→proje, kitap→belge grubu, sayfa→belge, `S-n`→soru (durum+cevap), `B-n`→beklenen, yorum→yorum; idempotent; CEO düzeltmesi ezilmez; yalnız CLI (HTTP yolu yok).

| BookStack içeriği | Durum |
|---|---|
| Raflar (SR.IMS, InstaAnalytic, TwitterAnalytic, selfhost-stack, diğer) → proje | Var (`--project-map`); proje kodu/rengi/logo (raf kapağı) eşlenmiyor. |
| Kitaplar (Çalışma Düzeni, Analiz, İsterler, İş Planı, Spec'ler, Tasarım, Sorular, Kararlar, ADR, Raporlar) | Belge grubu olarak; Sorular/Beklenenler ayrı kayıt. **Spec'ler → spec kaydı, Kararlar/ADR → decision kaydı, İsterler → requirement, Raporlar → report eşlemesi yok.** |
| Sayfalar (markdown/html) | Var. HTML'den markdown dönüşümü var; mermaid/dot bloklarının korunması doğrulanmadı. |
| Yorumlar | Var (`import_ref` ile tekrar eklenmez). Spec `İMZALIYORUM` yorumları **imza sayılmamalı**; aktarım bunları düz yorum bırakmalı (doğrulanmadı), geçmiş imzalar yeniden atılacak. |
| `<!-- masa: durum;faz;tur -->` meta | Okunmuyor. |
| Etiketler | Aktarılmıyor. |
| Görseller, ekler, kapaklar, dot→PNG diyagramlar | Aktarılmıyor (`POST /files` deposu var). |
| Sayfa revizyonları | Aktarılmıyor (yalnız son hâl). |
| Eski (`eskidi`) sayfalar | Durum eşlemesi doğrulanmadı. |

Kabul (isterler §6 madde 5): açık sorular açık, cevaplananlar cevaplı gelir. `T/b3/bookstack.test.ts` bunu sentetik dump ile kanıtlıyor; **gerçek BookStack verisi ile deneme yapılmadı** ve BookStack API/DB erişimi bu denetimde kullanılmadı.

### 5.2 Plane → TabTab (importer YOK)

Plane MCP/API'si hedefe bağlanabilir (bu oturumda araç mevcut; veri sayımı yapılmadı). Aktarılması gerekenler ve TabTab karşılığı:

| Plane | TabTab hedefi | Not |
|---|---|---|
| Workspace üyeleri | `assignee` (`ceo` ya da ajan kimliği) | Eşleme tablosu gerekir; tek atanan sınırı: çoklu atanan kaybolur (alan genişletilmeli ya da ilk atanan + etiket). |
| Projeler (identifier) | `project` (kod 2..5 harf A-Z) | Plane tanımlayıcısı (SRI, TWA…) korunmalı; `project_key_alias` var. |
| Durumlar + grup (backlog/unstarted/started/completed/cancelled) | `issue_state` + `status` | Plane durumları proje başına özel; TabTab sabit Türkçe 7 durum: eşleme kuralı gerekir. |
| Etiketler | `label` | Var. |
| İşler (sıra no, ad, açıklama HTML, öncelik, başlangıç/bitiş, tahmin, oluşturma/güncelleme zamanı) | `issue` (`key`, `body`, `priority`, `start_date`, `due`, `estimate`) | Anahtar numarası korunmalı (`SRI-51`), sayaç büyük değerin üstüne çekilmeli; HTML→markdown; zaman damgaları korunmalı (denetimde `via=cli`). |
| Alt işler (parent) | `parent_id` | Var. |
| İlişkiler (blocks, blocked_by, relates, duplicate) | `issue_relation` | Var. |
| Yorumlar | `comment` | Yazar eşlemesi; Plane kullanıcısı → `ceo` ya da ajan. |
| Cycle'lar | `cycle` + `issue.cycle_id` | Var. |
| Modüller | `module` + `issue_module` (çoklu) | Var. |
| Faaliyet (activity) | `issue_activity` | Salt özet; birebir gerekmez. |
| Ekler | `file` deposu | Aktarım yok; tür doğrulama geçerli. |
| Sayfalar (Plane pages), intake, görünümler, epikler, sürümler | — | Kapsam kararı gerekir (pages → belge; epik → üst iş). |
| Bağlantılar (links) | `project_link`/`record_link` | Kısmen. |

Gereken iş: WP-1. Önerilen tasarım BookStack ile aynı: `import-plane <dump.json>` (+ `--fetch`, Plane API), `import_map` ile idempotent, raf=proje eşlemesi için `--project-map`, kuru çalıştırma raporu, durum eşleme tablosu CEO onayıyla.

### 5.3 Geçiş sırası ve kapatma ölçütleri

1. WP-3 sonrası hedef türler hazır olur; WP-2 ve WP-1 yazılır.
2. Yedek al; BookStack ve Plane **salt okunur** kalsın (isterler §7 açık soru 2 önerisi).
3. Gerçek dump ile kuru çalıştırma → rapor (proje/belge/soru/iş sayıları, uyarılar) → CEO okuması.
4. Gerçek çalıştırma; ikinci çalıştırma sıfır yazma olmalı (idempotent kanıtı).
5. Doğrulama: açık soru sayısı, açık beklenen sayısı, iş sayıları, durum dağılımı, cycle/modül üyelikleri, yorum sayıları BookStack/Plane ile **eşit**; örnek sayfaların görsel kontrolü.
6. Kapatma kapısı: P0 iş paketleri tamam + gerçek dump aktarım raporu onaylı + bir hafta paralel kullanım.
