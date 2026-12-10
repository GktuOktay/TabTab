# 0014 · Giriş takip işleri (batch quick spec, G-3..G-5, G-7, G-8)

- Status: Approved
- İmza: CEO, 2026-12-08, sohbet; A-8 (başlangıç/kurtarma başlıkları) ve A-9 (/_kit) kabul
- Lane: 1 (batch, 5 iş)
- Sensitive area: yok (kimlik doğrulama mantığı değişmez; bkz. Lane notu)
- Unlocks: yok (enforcement dosyası, settings patch, bağımlılık yok)
- Kaynak: `specs/active/0013-giris-gorsel-yenileme.md` §10 (G-3, G-4, G-5, G-7); `docs/kanit/0013-qa.md:54` (LOW). G-6 bu spec'te yok (ayrı iş, CEO 2026-12-08 madde 4).
- Kopya kaynağı: `docs/copy/0014-copy.md` (`doc.title.*` ve G-7 metinleri; kullanıcıya görünen metin oradan alınır).
- Dal: `feat/0014-giris-takip` (feat/0013-giris-gorsel üstünde).

## Lane notu (Lane 1 uygunluğu)

Yeni veri modeli, dış çağrı, bağımlılık ve auth mantığı yok (`repo.auth.*` imza ve dönüşleri aynı). G-3 mevcut çizimi hata sayfasına koyar; G-7 yalnız `busy` yönetimini ve hata gösterimini değiştirir (oturum, parola, passkey, origin, `from`, `refresh()` aynı). Bu yüzden Lane 1. 0013 AC-8b korunur; QA diff ile `repo.auth`/`useSession`/`Navigate` satırlarını doğrular (AC-8).

## İşler

### G-3 · NotFoundPage marka çizimi
- Sorun: `NotFoundPage` yalnız varsayılan `Inbox` ikonlu `EmptyState` gösterir (`apps/web/src/app/routes.tsx:46-61`; varsayılan `apps/web/src/ui/EmptyState.tsx:13`).
- Değişiklik: `AuthArt` çizimi (`features/auth/AuthArt.tsx`, satır 2) `Inbox` yerine gelir; başlık, açıklama ve bağlantı (routes.tsx:49-57) aynı. Çizim `aria-hidden` sarmalayıcıda (örnek `AuthLayout.tsx:22`); küçük varyant (`.auth-art` 96 px, `auth.css:19-20`) ve `auth.css` bu sayfada da yüklenir. Yeni animasyon yok; `data-motion` kuralları geçerli.
- Dosyalar: `apps/web/src/app/routes.tsx`, `apps/web/src/features/auth/AuthArt.tsx` (gerekirse), `apps/web/src/features/auth/auth.css` (gerekirse), yeni `apps/web/src/app/NotFoundPage.test.tsx`.
- AC-1: `NotFoundPage` render edilince `.auth-art-svg` var ve `aria-hidden="true"` sarmalayıcı içinde; başlık `Sayfa bulunamadı`, `Proje` ile `Proje bulunamadı`; "Sizi bekleyenlere dön" bağlantısı `href="/"`. Kanıt: vitest.
- AC-2: çıktıda `Inbox` ikonu yok (`lucide-inbox` sınıfı yok). Kanıt: vitest.

### G-4 · Sayfa başına document.title
- Sorun: `document.title` ataması yok; `apps/web/index.html:6` sabit `TabTab`.
- Değişiklik: kanca `useDocumentTitle(title?: string)`; başlık `"<Sayfa> · TabTab"`, yoksa `TabTab`. `AppShell` (`AppShell.tsx:22`, `<Outlet />` satır 50) yol adından çözer: `nav.ts` `NAV_GROUPS` etiketleri (örn. `/isler` = `İşler`, `nav.ts:24`) ve ek harita: `/` → Pano, `/baslangic` → Başlangıç, `/kurtarma` → Kurtarma, Projeler, Onaylar, Bildirimler, Ayarlar, Yardım, Ara, Riskler, İsterler, Teslimler. Ayrıntı sayfaları (`isler/:id`, `kararlar/:id`) bölüm başlığını alır. Eşleşmeyen yol `Sayfa bulunamadı`. `LoginPage` ve auth sayfaları `AuthLayout` `title` prop'unu kullanır (`Giriş · TabTab`). Metinler `docs/copy/0014-copy.md` `doc.title.*` anahtarlarıdır (menü etiketleriyle aynı; yeni kopya yok); `/baslangic` ve `/kurtarma` için A-8.
- Dosyalar: yeni `apps/web/src/app/useDocumentTitle.ts`, `apps/web/src/app/AppShell.tsx`, `apps/web/src/features/auth/AuthLayout.tsx`, `apps/web/src/app/nav.ts` (gerekirse), test `apps/web/src/app/useDocumentTitle.test.tsx`.
- AC-3: `/` = `Pano · TabTab`; `/isler` = `İşler · TabTab`; `/ayarlar` = `Ayarlar · TabTab`; bilinmeyen yol = `Sayfa bulunamadı · TabTab`; `/giris` = `Giriş · TabTab`. Kanıt: vitest (MemoryRouter).
- AC-4: rota değişince başlık güncellenir (`/isler` → `/plan` = `Plan · TabTab`). Kanıt: vitest.

### G-5 · theme-color meta aktif temayı izler
- Sorun: `apps/web/index.html:8` sabit `#0C66E4`; koyu temada tarayıcı çubuğu açık mavi kalır.
- Değişiklik: `applyPreferences` (`preferences.ts:85-90`) `<meta name="theme-color">` değerini de yazar: açık `#0C66E4` (`--brand`, `tokens.css:6`), koyu `#1D2125` (`--bg`, `tokens.css:50`). `theme === 'system'` iken `matchMedia('(prefers-color-scheme: dark)')` ile çözülür; `matchMedia` yoksa korumalı (`preferences.ts:71`). Sistem tercihi değişince `initPreferences` (`preferences.ts:146`) dinleyicisi günceller; `light`/`dark` seçiliyse dokunmaz. `index.html` ilk değeri aynı kalır.
- Dosyalar: `apps/web/src/app/preferences.ts`, test `apps/web/src/app/preferences.test.ts` (varsa genişlet, yoksa yeni).
- AC-5a: `applyPreferences('dark', m)` sonrası meta `#1D2125`; `'light'` sonrası `#0C66E4`. Kanıt: vitest.
- AC-5b: `'system'` + `matchMedia` koyu eşleşirse `#1D2125`, açık eşleşirse `#0C66E4`; `matchMedia` tanımsızsa istisna yok. Kanıt: vitest.

### G-7 · LoginPage busy dayanıklılığı ve duyuru
- Sorun: `LoginPage.tsx:32-36` ve `43-47`: `setBusy(false)` `await` sonrasında; `login`/`loginWithPasskey` fırlatırsa `busy` kalmaz, düğmeler kalıcı devre dışı. `aria-busy` (`Button.tsx:25`) duyuru garantisi vermez (appsec S-05, ux UX-2; 0013 REQ-15).
- Değişiklik: (i) `submit` ve `passkey` gövdeleri `try { ... } catch { fail({code:'error', reason:'Giriş isteği tamamlanamadı. Yeniden deneyin.'}) } finally { setBusy(false) }`; başarı yolu (`setPassword('')`, `refresh()`) ve `fail(r)` aynı; hata `role="alert"` ile gösterilir (`LoginPage.tsx:56`). (ii) Formda `.sr-only` (`styles/base.css:6`) `<p role="status" aria-live="polite">` her zaman DOM'da; `busy` iken `Giriş isteği gönderiliyor`, değilken boş. Görünür düğme metni `Bekleniyor...` aynı (`LoginPage.tsx:58`; `LoginControls.test.tsx:89,106` korunur).
- Dosyalar: `apps/web/src/features/auth/LoginPage.tsx`, test `apps/web/src/features/auth/LoginControls.test.tsx` (genişlet).
- AC-6: `repo.auth.login` reddederse `busy` kalkar: `Giriş yap` etkin, `aria-busy` yok, `role="alert"` görünür; `loginWithPasskey` için aynı. Kanıt: vitest (mock reject).
- AC-7: `busy` iken `role="status"` metni `Giriş isteği gönderiliyor`, bitince boş; bölge `.sr-only`. Kanıt: vitest.
- AC-8: `git diff feat/0013-giris-gorsel...HEAD -- LoginPage.tsx`: `repo.auth.*` argümanları, `useSession`, `Navigate`, `refresh()`, `fail`, origin/passkey satırları değişmemiş (yalnız try/catch/finally ve status bölgesi eklenmiş). Kanıt: QA diff.

### G-8 · Koyu tema yüklenen/devre dışı birincil düğme kontrastı
- Sorun: QA koyu temada busy düğmesini açık mavi zemin üzerinde neredeyse beyaz metinle düşük kontrast kaydetti (`docs/kanit/0013-qa.md:54`, LOW). Yüklenen düğme `disabled` alır (`Button.tsx:24`); `.btn[disabled]` alfalı belirteçleri (`ui.css:41`; `tokens.css:104`, koyu `--text-disabled:#BFDBF847`, `tokens.css:52`) opak çift hesaplamaz. Çift kod okumasıyla tam doğrulanmadı: mühendis önce hesaplanmış stili ölçer.
- Değişiklik (belirteç düzeyi): yükleniyor birincil düğme (`.btn.btn-primary[aria-busy="true"]`, `ui.css`) gri yerine `--brand` zemin + `--text-inverse` metin kullanır (koyu: `#579DFF` üstünde `#1D2125`; açık: `#0C66E4` üstünde `#FFFFFF`); `cursor: progress` (`ui.css:43`) kalır. Yalnız `disabled` birincil düğme: opak, >= 3:1 bir çift (WCAG 1.4.3 devre dışı kontrolleri muaf; hedef okunurluk). Yeni belirteç gerekirse `tokens.css` açık ve koyu bloklarına (`tokens.css:3,30,49`) birlikte eklenir; opak `#RRGGBB` çiftleri.
- Dosyalar: `apps/web/src/ui/ui.css`, `apps/web/src/styles/tokens.css`, test `apps/web/src/features/auth/auth-contrast.test.ts` (genişlet), `e2e/tests/giris-gorsel.spec.ts`.
- AC-9: `auth-contrast.test.ts`: açık ve koyu temada busy birincil çift (`--text-inverse` / `--brand`) >= 4.5:1. Kanıt: vitest.
- AC-10: e2e koyu tema, parola girişi bekletilmiş (route gecikmesi), `Bekleniyor...` düğmesinin `getComputedStyle` renk/zemin çifti (opak hâle çevrilerek) >= 4.5:1; açık tema aynı. Kanıt: playwright.

## Work packets

| Paket | İş | Dosyalar | AC | Birim / model |
|---|---|---|---|---|
| P1 | G-3 | `routes.tsx`, `auth.css`, `NotFoundPage.test.tsx` | 1, 2 | `react-engineer` / sonnet |
| P2 | G-4 | `useDocumentTitle.ts`, `AppShell.tsx`, `AuthLayout.tsx`, `nav.ts` | 3, 4 | `react-engineer` / sonnet |
| P3 | G-5 | `preferences.ts`, `preferences.test.ts` | 5a, 5b | `react-engineer` / sonnet |
| P4 | G-7 | `LoginPage.tsx`, `LoginControls.test.tsx` | 6, 7, 8 | `react-engineer` / sonnet |
| P5 | G-8 | `ui.css`, `tokens.css`, `auth-contrast.test.ts`, `giris-gorsel.spec.ts` | 9, 10 | `react-engineer` / sonnet |

Dosya çakışması yok (P2 ve P4 ayrı dosyalar; P1 ve P5 ayrı CSS). Hepsi küçük (<= 4 dosya): tek mühendis sırayla da yapabilir. Sıra: P3, P2, P1, P4, P5. Her paket `harness/bin/check --fast`; PR başında tam check bir kez; sonra `qa-engineer` tek inceleme (QA + audit).

## Assumptions

- A-1: Koyu `theme-color` = `#1D2125` (`--bg`); marka mavisi (`#579DFF`) istenirse tek değer değişir. Düşük risk.
- A-2: Ayrıntı sayfasının başlığı bölüm adıdır (`İşler · TabTab`), kayıt başlığı değil; kayıt başlığı ayrı iş. `/projeler/<olmayan>` `Projeler · TabTab` kalabilir.
- A-3: G-7 hata metni `Giriş isteği tamamlanamadı. Yeniden deneyin.` ve durum metni `Giriş isteği gönderiliyor` `messages.ts` ile eşleşir; `ux-writer` anahtar kontrolü imza öncesi yapar. Yakalanan hata ayrıntısı kullanıcıya gösterilmez (sızıntı yok).
- A-4: G-8 yükleniyor görünümü düz `disabled`'dan ayrılır (marka zemini korunur); görsel seçim, Type 2.
- A-5: `repo.auth.login` ağ hatasında reddedebilir; mühendis `http-client.ts` davranışını doğrular. AC-6 mock ile geçerli kalır.
- A-6: Hareket: yeni davranış yok; G-3 çizimi mevcut `data-motion` kurallarına uyar.
- A-7: Geri alma: tek PR; veri, şema, sunucu değişikliği yok. Dağıtım: mevcut web build (`feature -> dev -> test -> main`).
- A-8: `doc.title.baslangic` (TR Başlangıç / EN Setup) ve `doc.title.kurtarma` (TR Kurtarma / EN Recovery) anahtarları `docs/copy/0014-copy.md` deck'inde henüz yok (copy doc satır 77 öneri); `ux-writer` imza öncesi ekler.
- A-9: `/_kit` (copy doc satır 77) bu spec'te yok; eşleşmeyen yol kuralıyla `Sayfa bulunamadı · TabTab` alır.

## Açık sorular

Yok.
