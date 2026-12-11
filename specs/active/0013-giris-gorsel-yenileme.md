Status: Approved
- İmza: CEO, 2026-12-08, sohbet; A-2, A-3, A-7..A-9 ve G-1/G-2 eklemesi kabul edildi
Lane: 2. Sensitive area: none (parola göster/gizle appsec PASS)
Unlocks: none

# spec-0013 · Giriş ekranı görsel yenileme: çizim (illustration), giriş ve mikro animasyonlar, parola göster/gizle, düğme yükleme göstergesi

- Tarih: 2026-12-08 · İstek: CEO (§1). Sanat yönü: `docs/kanit/0013-art-direction.md`. Kapı bulguları: `docs/kanit/0013-folds.md`.

## 0. Sınıf notu (BA)

Yeni ekran/akış yok, ama **görünür yeniden tasarım** var: Lane 1 sağlanmaz. Veri modeli, dış çağrı, bağımlılık, auth mantığı yok. Öneri: **Lane 2**. Kapılar: `spec-critic` + `appsec` (G-1 parolayı isteğe bağlı düz metin gösterir; §6), `architecture-board` gerekmez (A-1). `ux-writer`: yalnız yeni ad için (A-7, U1, haiku). >8 dosya: `delivery-manager` planı gerekir (§8).
## Summary

**Sorun.** CEO: "login sayfası çok basic". Bugün giriş ekranı gri zemin üstünde tek beyaz kart (`auth.css`, 10 satır). Çizim yok, animasyon yok; parola alanında göster/gizle yok; gönder düğmesinde yalnız metin `Bekleniyor...`.

**Hedef.** Marka çizimi (inline SVG), açılış + mikro animasyonlar, açık/koyu tema, mobil, hareket tercihine saygı, **G-1** parola göster/gizle, **G-2** düğmede dönen gösterge. **Giriş mantığı değişmez.**

**Bulgu (koddan).**
- `LoginPage.tsx` (`/giris`); `AuthLayout.tsx` + `auth.css`; `AuthLayout` üç dosyada kullanılır: `LoginPage`, `CodeFlowPage`, `AuthGate`. `/baslangic` kapsam dışı. **Çizim ve giriş animasyonu yalnız `LoginPage`te** (`art`/`enter` varsayılanı `false`); `CodeFlowPage.tsx` ve `AuthGate.tsx` **değişmez** (kart görünümünü `auth.css`ten alır).
- Tema: yalnız `var(--...)`; yeni renk yok. Hareket: `data-motion` her zaman `full|reduced|off` yazılır (`preferences.ts:79-89`; depo boşsa OS reduce → `reduced`). `reduced` literal sonsuz döngüleri **durdurmaz** (`tokens.css:69,72`); `off` her şeyi durdurur, `.spin` dahil (`:71`, statik yay); OS reduce `.spin` dışını .01 ms/1 tura indirir (`:76`), `.spin` 1.6 s olur (`ui.css:45`). Bu yüzden `reduced` için açık `animation:none` kuralı şart (REQ-7).
- G-1: `PasswordInput` bugün `SecurityTab.tsx:36` içinde yerel (aria-pressed, adlar `Parolayı göster/gizle`). **Ad çakışması**: `LoginPage.test.tsx:16` `getByLabelText(/^Parola/)` ve e2e `admin.ts:14,28` `getByLabel(/^Parola(?! \(tekrar\))/)` `aria-label`'ı da eşler. `Input` ikonu `<input>`'tan **önce** çizer (`Form.tsx:89`): sekme sırası düğme→parola olur. `LoginPage.tsx:55` parola girdisinde `spellCheck` yok. Çözüm REQ-14, §4.
- G-2: `Button` `loading` prop'u var (`Button.tsx:11`: `.spin`, disabled, `aria-busy`). `.btn` yüksekliği 36 px (`ui.css:15`).
- Mevcut testler/e2e (AC-8a listesi) etiketlere (`Kullanıcı adı`, `Parola`, `Giriş yap`) bağlı: **aynen kalır**.

**Çözüm (§4).** Saf CSS + inline SVG (`AuthArt`); bağımlılık yok. Masaüstü (>=880 px) sol çizim paneli + sağ kart; mobil ince şerit. Animasyonlar yalnız `transform`/`opacity`/`stroke-dashoffset`. `PasswordInput` ortak `ui/`ye çıkar; girişte sabit ad `Karakterleri göster` + `aria-pressed`, düğme paroladan **sonra**; parola gönderimde/sayfa gizlenince yeniden gizlenir.

**Etki.** `features/auth/` (`AuthArt.tsx` yeni, `AuthLayout.tsx`, `auth.css`, `LoginPage.tsx`), `ui/` (`PasswordInput.tsx` yeni, `Form.tsx`, `ui.css`, `index.ts`), `dashboard/SecurityTab.tsx` (içe aktarma; sekme sırası girdi → düğme, A-9), testler, `e2e/tests/` (2 yeni). Veri/API/migration/bağımlılık/env yok.

**Kapsam dışı.** G-3..G-7 (§10, ayrı Lane 1 spec). Çizim yalnız `/giris` (A-2).

## 1. CEO'nun kendi cümleleri (kayıt)

> login sayfası çok basic, tasarımsal iyileştirmeler ekleyelim; animasyonlar, çizimler (illustrations) de olsun; sisteme genel olarak iyileştirmeler de yapabilirsin.

**Yorumum.** Hedef `/giris`; "çizim" = marka vektör sanatı; "animasyon" = açılış + etkileşim, hareket tercihine saygılı; giriş davranışı değişmez. "Genel iyileştirmeler": §10.

**CEO kararları (2026-12-08).** (1) Sanat yönü onaylı, A-3 çözüldü. (2) A-2 kabul: çizim yalnız `/giris`. (3) G-1 ve G-2 kapsama alındı. (4) G-3..G-5 ve `.btn` dokunma boyutu ayrı Lane 1 spec'e (gerçek değer 36 px, §10 G-6).

## 2. Gereksinimler (EARS)

- **REQ-1** `/giris` açıldığında ekran, >=880 px'te iki bölge gösterir: marka çizimi paneli ve form kartı. <880 px'te panel, formun üstünde ince şerit olur.
- **REQ-2** Çizim, `docs/kanit/0013-art-direction.md` (§7 işaretleme, §3 renk, §4 animasyon) ile birebir uyumlu tek inline SVG bileşenidir (`AuthArt`); ikili görsel dosya yoktur.
- **REQ-3** Çizim dekoratiftir: `.auth-art` `aria-hidden="true"`, odaklanılabilir öğe ve görünür metin içermez.
- **REQ-4** Çizim, panel ve kart renkleri `var(--token)`; sabit renk yok. Açık ve koyu temada okunaklı.
- **REQ-5** Açılışta (`.auth-enter` kökü `.auth-shell`) kart ve çizim öğeleri kademeli girer (sonlu animasyonlar gecikme dahil <= 800 ms); bitince tamamen görünür (opacity 1, transform yok).
- **REQ-6** Mikro animasyonlar: (a) düğme hover/press geçişi, (b) girdi odak geçişi: `.auth-card` içinde girdi sarmalayıcısının `:focus-within` `box-shadow` halkası `--dur-fast` ile, (c) `.auth-error` kısa girişi (`auth-error-in`), (d) çizimde yavaş sonsuz düşük genlikli döngü (>=1 öğe). Hiçbiri etkileşimi geciktirmez.
- **REQ-7** OS "hareketi azalt" açıkken (ve `data-motion` `full` değilse) ya da `data-motion` `reduced`/`off` iken çizimde sonsuz döngü ve giriş animasyonu çalışmaz; çizim ve kart son durumda statik görünür. `data-motion="full"` OS tercihini aşar (`tokens.css:73-77`). Kural `auth.css`'te açık yazılır (seçiciler §4). `Button` `.spin` bu kuralın dışındadır; mevcut davranış korunur (`off`: statik yay, OS reduce: 1.6 s, `reduced`/`full`: döner).
- **REQ-8** Animasyonlar yalnız `transform`, `opacity`, `stroke-dashoffset`/`stroke-dasharray` canlandırır; yerleşim özelliği canlandırılmaz. `transition-property`/`transition` bildiriminde `all` kullanılmaz; yalnız açık özellik listesi.
- **REQ-9** Giriş mantığı değişmez: `repo.auth.login`, `loginWithPasskey`, `useSession`, `useAuthStatus`, yönlendirmeler, hata/origin uyarısı, etiketler, `autoFocus`, düğme metinleri aynen kalır. İzinli: işaretleme sarmalayıcıları/sınıf, `<AuthLayout art enter>`, `PasswordInput` (REQ-14), düğmeye `loading` (REQ-15).
- **REQ-10** Mobil (375 px): yatay kaydırma yok; `Giriş yap` düğmesi ilk ekranda (375x667) kaydırmadan görünür; çizim şeridi <= 120 px.
- **REQ-11** `CodeFlowPage` ve `AuthGate` yeni kart görünümünü (`auth.css`) alır; `art`/`enter` geçmezler (varsayılan `false`): çizim paneli ve açılış animasyonu yoktur; `CodeFlowPage.tsx` ve `AuthGate.tsx` değiştirilmez. Yalnız `LoginPage` ikisini `true` geçer.
- **REQ-12** Yeni ağ isteği yok: `/giris` açılışında image/font isteği oluşmaz; `package.json`/kilit dosyası değişmez.
- **REQ-13** Sekme sırası: kullanıcı adı → parola → **parola göster/gizle** → `Giriş yap` → [Passkey] → `Parolamı unuttum` → `Kurulum`. Odak halkası görünür: girdilerde sarmalayıcı `:focus-within` `box-shadow`, düğme/bağlantıda `:focus-visible` outline.
- **REQ-14 (G-1)** Giriş ekranı parola alanının yanında göster/gizle düğmesi sunar. (a) Varsayılan gizli (`type=password`), her sayfa açılışında; durum saklanmaz. (b) Düğme `type="button"` (formu göndermez), `aria-pressed` taşır; adı **iki durumda da sabit** `Karakterleri göster` (APG: durumu `aria-pressed` taşır); ad `parola`, `Giriş yap` veya `Kullanıcı adı` alt dizgesini içermez (sorgular tek eşleşme versin). (c) Etiket `Parola`, `autoComplete="current-password"`, `required`, değer ve odak korunur; kullanıcı adı `autoComplete="username"` (mevcut). (d) Düğme DOM'da parola girdisinden **sonra** gelir. (e) Parola yeniden gizlenir: form `submit`te, `pagehide`te ve belge `hidden` olduğunda (`visibilitychange`). (f) `PasswordInput` girdisi her zaman `spellCheck={false} autoCapitalize="off" autoCorrect="off"` taşır. (g) Tarayıcının yerel göster/gizle düğmesi gizlenir (`::-ms-reveal`, `::-ms-clear`: `display:none`) ki çift düğme olmasın. (h) `SecurityTab` adları ve davranışı (`Parolayı göster/gizle`, ad değişir) aynen kalır; (e)(f)(g) güvenlik katkıları ortak bileşende ona da uygulanır, DOM/sekme sırası girdi → düğme olur (A-9).
- **REQ-15 (G-2)** `busy` iken (parola girişi ya da passkey akışı; A-8) `Giriş yap` düğmesi `Button` `loading` durumunu gösterir: dönen gösterge, devre dışı, `aria-busy="true"`, metin `Bekleniyor...` (mevcut); passkey düğmesi mevcut gibi devre dışı. `busy` kalkınca (başarı, hata dönüşü, passkey bitişi) gösterge ve `aria-busy` kalkar, ad `Giriş yap`'a döner. İstisna fırlatırsa `busy` kalkmaz: mevcut, değişmez (§10 G-7).

## 3. Ekran durumları

| Durum | Davranış | AC |
|---|---|---|
| Boşta | iki bölge/şerit + kart; giriş animasyonu, sonra döngü; parola gizli | AC-1,4,7 |
| Dolu/odak | sarmalayıcıda halka + geçiş; `:focus-visible` | AC-5,9 |
| Parola gösteriliyor | `type=text`, `aria-pressed=true`, ad sabit; submit/pagehide/hidden ile gizlenir | AC-7 |
| Bekleniyor (`busy`) | gösterge + `Bekleniyor...` + devre dışı + `aria-busy` (login, passkey) | AC-14 |
| Hata (yanlış parola) | `role="alert"` kısa giriş; metin sunucudan aynen | AC-5,8 |
| Origin hatası / Yetkisiz / Başarı | `OriginNotice`, `Navigate` aynen | AC-8 |
| Passkey var | ek düğme + ipucu; 375 px'te erişilebilir | AC-3,14 |
| `AuthGate` (yükleniyor/hata), `CodeFlowPage` | yeni kart, çizimsiz, animasyonsuz | AC-8,10 |

Yeni erişilebilir metin yalnız `Karakterleri göster` (A-7); çizimde yazı yok.

## 4. Teknik karar (alternatifler)

| Seçenek | Karar |
|---|---|
| **A. Inline SVG (React) + saf CSS animasyon**: bağımlılık yok, token renkleri, ağ isteği yok | **Seçildi** |
| B. framer-motion / Lottie: yeni bağımlılık, `data-motion` ayrıca bağlanmalı | Reddedildi |
| C. PNG/WebP çizim: ikili dosya yasak, temaya uymaz | Reddedildi |
| D. Harici CDN/servis: dış çağrı, çevrimdışı çalışmaz | Reddedildi |
| Yerleşim: iki sütun + şerit / tek kart + desen | **İki sütun + şerit** (`art-direction` §2) |
| G-1 yeri: (i) `PasswordInput`'u `ui/`ye çıkar, `Input`'a isteğe bağlı `iconEnd` ekle, adlar `showLabel`/`hideLabel` prop'ları / (ii) girişte ayrı kopya | **(i)**: kopya yok; `iconEnd` ekleme-yalnız. Varsayılanlar `Parolayı göster`/`Parolayı gizle` (SecurityTab aynen); `LoginPage` ikisine de `Karakterleri göster` geçer (sabit ad) |

**Sınıf sözleşmesi.** `.auth-page` > `.auth-shell` (`enter` ise `.auth-enter` taşır) > [`.auth-art` (yalnız `art` ise; `aria-hidden` panel `div`, içinde `svg.auth-art-svg`), `.auth-card`], `.auth-error`. `AuthLayout` `art?`/`enter?: boolean`, **ikisi de varsayılan `false`**; yalnız `LoginPage` ikisini `true` geçer. Giriş keyframe'leri `.auth-enter .auth-card` ve `.auth-enter .art-*`; döngüler `.auth-art *` üzerinde. `animation:none` seçicileri: `.auth-art *`, `.auth-enter .auth-card`, `.auth-error` (OS reduce + `full` değil; `reduced`; `off`); `.spin` bunların dışında. Başlangıç `opacity:0` yalnız animasyon çalışırken (`from`-only keyframe + `both`).

**Çizim/animasyon.** Yerleşim, renkler, animasyonlar (E1-E4, L1-L3, M1-M3), SVG işaretleme: `art-direction` §2-§4, §7 (P2 oradan uygular). **SVG güvenlik kuralı:** renk/hareket yalnız `className` ile; `AuthArt`te `style` özniteliği, `<style>`, `<script>`, `<foreignObject>`, `<use>`, `on*=` işleyici ve `dangerouslySetInnerHTML` yok; gecikmeler sınıf tabanlı (ör. `.art-d1..d3`), satır içi stil değil.

**G-1 DOM sırası.** `PasswordInput` düğmeyi `iconEnd` ile `<input>`'tan sonra çizer (REQ-13). `SecurityTab`'ta düğme bugün DOM'da girdiden önce, görsel konumu CSS `order:2`; yeni DOM sırası görsel konumla aynı, sekme sırası girdi → düğme (kabul, A-9); `SecurityTab` testi değişmeden geçer.

## 5. Veri ve API sözleşmesi

Endpoint, veri modeli, migration, env: **yok**. Yeni isteğe bağlı prop'lar: `AuthLayout` `art`, `enter` (varsayılan `false`); `Input` `iconEnd`; `PasswordInput` `showLabel`/`hideLabel` (varsayılan `Parolayı göster`/`Parolayı gizle`).

## 6. Tehdit modeli

Yeni güven sınırı/girdi/dış çağrı yok. Riskler: (1) **gerileme**: giriş akışı/erişilebilirlik bozulur; önlem AC-8, AC-9. (2) **G-1 parola ifşası** (omuz üstü, ekran paylaşımı/kayıt): varsayılan gizli, durum saklanmaz, yalnız kullanıcı eylemiyle açılır, gönderimde ve sayfa gizlenince (sekme, bfcache) yeniden gizlenir (REQ-14e), `value` yalnız React kontrollü girdi, `spellCheck`/`autoCapitalize`/`autoCorrect` kapalı (REQ-14f), çift yerel göster düğmesi gizli (REQ-14g), `autoComplete` korunur (AC-7 e2e), başarılı girişte `setPassword('')` (mevcut). (3) **SVG enjeksiyon yüzeyi**: dış girdi yok; satır içi stil/betik yasağı AC-2'de test edilir. (4) Sonsuz animasyon (pil/vestibüler): yalnız `transform`/`opacity` + tercihte kapatma (AC-6). **Kabul edilen kalan risk:** `login` istisna fırlatırsa `busy` kalkmaz (mevcut, §10 G-7). `Sensitive area: none`.

## 7. Kabul ölçütleri ↔ test eşlemesi (15)

| AC | Ölçüt | Test |
|---|---|---|
| AC-1 | 1280x800: `.auth-art` ve `.auth-card` yan yana (art.right <= card.left), `h1` `Giriş`, tek `h1`; `.auth-art` `aria-hidden="true"`, içinde `a,button,input,[tabindex]` yok. **879 px**: şerit düzeni (art.bottom <= card.top); **880 px**: yan yana. **Chromium ve WebKit** | e2e `giris-gorsel.spec.ts` + `webkit/giris-gorsel.spec.ts` |
| AC-2 | `AuthArt.tsx`/`auth.css` metninde özellik değerlerinde (seçicilerde değil) `#[0-9a-f]{3,8}`, `rgba?\(`, `hsla?\(` yok; çıktı SVG'de `<image>`, `<text>`, `href=`, `url(http` yok; **`AuthArt` kaynağında ve render çıktısında `style=`, `<style`, `<script`, `<foreignObject`, `<use`, ` on\w+=`, `dangerouslySetInnerHTML` yok** (renk/hareket yalnız sınıfla); `AuthArt` <= 12 KB; SVG, art-direction §7 sınıf adlarını içerir | unit `AuthArt.test.tsx` |
| AC-3 | 375x667: `scrollWidth <= innerWidth`; `.auth-art` yüksekliği <= 120 px; `Giriş yap` alt kenarı <= viewport (kaydırmasız; toggle dahil); passkey açıkken (durum taklidi) düğme+ipucu erişilebilir, taşmaz. **Chromium ve WebKit** | e2e (+webkit) |
| AC-4 | Varsayılan hareket (OS no-preference, depo `full`): `.auth-enter .auth-card` üzerinde >=1 çalışan animasyon (`getAnimations()`); **sonlu** giriş animasyonlarının (`.auth-card`, `.auth-art *`) gecikme+süre toplamı <= 800 ms (sonsuz döngüler bu toplama girmez); bitince `.auth-card` ve `.auth-art svg` `opacity`=1, `transform` none/identity; `.auth-art *` içinde >=1 sonsuz animasyon (`iterations===Infinity`) | e2e |
| AC-5 | Varsayılan hareket: (a) `.btn.primary` üzerine gelince `document.getAnimations()` içinde `CSSTransition` (background/box-shadow) belirir ve hover rengi dinlenme renginden farklı; (b) girdi odağında sarmalayıcı `:focus-within` computed `box-shadow` odaksızdan farklı; (c) yanlış parola (API taklidi 401): `role="alert"` görünür, üzerinde `auth-error-in` `CSSAnimation`ı oynar, metin sunucu metniyle aynı. (a) OS reduce altında beklenmez (`ui.css:45`) | e2e |
| AC-6 | Hareket matrisi; her vaka yeni bağlam: `addInitScript` ile `localStorage['tabtab-hareket']` + `page.emulateMedia({reducedMotion})`: **(a)** depo boş + OS `reduce` (uygulama `reduced` yazar); **(b)** depo `reduced` + OS no-preference; **(c)** depo `off`; **(d)** depo `full` + OS `reduce`. (a)(b)(c): `.auth-page` altında `.spin` dışında çalışan sonsuz animasyon yok ve `.auth-art *`, `.auth-card`, `.auth-error` üzerinde çalışan animasyon yok; çizim ve kart opacity 1. (d): giriş ve sonsuz animasyonlar çalışır. (a) **WebKit'te de** | e2e (+webkit, yalnız (a)) |
| AC-7 | **G-1.** Unit: parola girdisi başta `type=password`, `autocomplete=current-password`, `required`, `spellcheck=false`, `autocapitalize=off`, `autocorrect=off`; kullanıcı adı `autocomplete=username`. Toggle `role=button`, `type=button`, ad **`Karakterleri göster`**, `aria-pressed=false`; tıklayınca girdi `type=text`, `aria-pressed=true`, **ad aynı**, değer ve odak korunur, `repo.auth.login` çağrılmaz; ikinci tıklama geri gizler; gösterilirken form `submit`, `pagehide`, `visibilitychange` (hidden) her biri `type=password`'a döndürür; `getByLabelText(/^Parola/)` **tam 1** öğe; toggle adı `/parola\|giriş yap\|kullanıcı adı/i` ile eşleşmez; toggle DOM'da girdiden sonra; `ui.css` metninde `::-ms-reveal` kuralı var. `SecurityTab` toggle adları `Parolayı göster/gizle` (ad değişir) ve `SecurityTab` testi değişmeden geçer. E2E: gerçek tarayıcıda göster/gizle; sayfa yenilenince gizli | unit `PasswordInput.test.tsx` + `LoginControls.test.tsx` (yeni; mevcut `LoginPage.test.tsx` dokunulmaz), e2e |
| AC-8 | Auth mantığı değişmedi: (a) `LoginPage.test.tsx`, `AuthGate.test.tsx`, `CodeFlowPage.test.tsx`, `originNotice.test.tsx`, `SecurityTab` testi, `00-setup-wizard.spec.ts`, `webkit/session-cookie.spec.ts` **değiştirilmeden** geçer; (b) `LoginPage.tsx` farkı yalnız: `<AuthLayout ... art enter>`, `Input type=password` → `PasswordInput` (aynı `label`/`value`/`onChange`/`autoComplete`/`required` + ad prop'ları), `Button`'a `loading={busy}`; `repo.auth`, `useSession`, `useAuthStatus`, `Navigate`, `submit`, `passkey`, `fail`, `autoFocus`, metin satırları değişmez; (c) `git diff --name-only` yalnız §8 dosyaları (`docs/kanit/`, `docs/copy/`, bu spec hariç); `CodeFlowPage.tsx` ve `AuthGate.tsx` farkı **boş** | mevcut testler + QA diff (`qa-engineer`) |
| AC-9 | Sekme sırası REQ-13: kullanıcı adı → parola → göster/gizle → `Giriş yap` (→ passkey) → `Parolamı unuttum` → `Kurulum`; kullanıcı adı/parola girdisi: sarmalayıcı `.input:focus-within` `box-shadow` odaksızdan farklı; düğme/bağlantı: `:focus-visible`te outline genişliği > 0 | e2e (klavye Tab) |
| AC-10 | `AuthLayout` varsayılanı (prop yok): `.auth-art` ve `.auth-enter` yok; yalnız `art`: `.auth-art` var, `.auth-enter` yok; `art enter`: ikisi var. `CodeFlowPage.tsx`/`AuthGate.tsx` farkı boş (AC-8c): ikisi çizimsiz, animasyonsuz | unit `AuthLayout.test.tsx` + QA diff |
| AC-11 | `/giris` yüklemesinde `image` isteği 0; `font` istekleri yalnız uygulama genelindeki `@fontsource/inter` dosyaları (`inter-latin*`); `package.json` ve `package-lock.json` farkı boş (CEO 2026-12-08: d2c2715 font yüklemesi kapsam dışı) | e2e + QA diff |
| AC-12 | Açık/koyu: (a) e2e: `emulateMedia({colorScheme:'dark'})` ve koyu OS'te `data-theme="light"`: panel arka planı iki temada farklı. (b) Unit `auth-contrast.test.ts`: `tokens.css` açık/koyu bloklarındaki opak token çiftleri, WCAG göreli parlaklık formülüyle: etiket/girdi metni, `auth-links` ve toggle simgesi rengi, her biri `--surface` üstünde, iki temada metin >= 4.5:1, simge >= 3:1 (alfalı değerler dışı). Çizim dekoratif, ölçüt dışı; "güzel" yargısı A-6 (kapı dışı) | e2e + unit |
| AC-13 | `auth.css` `@keyframes` blokları yalnız `transform`, `opacity`, `stroke-dashoffset`, `stroke-dasharray` içerir; `transition`/`transition-property` bildiriminde `all` ve yerleşim özelliği yok. Ayrıştırıcı: testte elle yazılmış parantez sayan düzenli-ifade ayrıştırıcı (yeni bağımlılık yok) | unit `auth-css.test.ts` |
| AC-14 | **G-2.** Unit (bekleyen `repo.auth.login`): gönderim sürerken düğme `aria-busy="true"`, `disabled`, içinde `.spin` (`aria-hidden`), ad `Bekleniyor...`; hata dönünce `aria-busy` yok, `.spin` yok, ad `Giriş yap`, etkin. Passkey (bekleyen `loginWithPasskey`, destek taklidi): gönder düğmesi gösterge+`Bekleniyor...`, passkey düğmesi `disabled`; bitince eski hal. E2E (gecikmeli 401): gösterge görünür, `emulateMedia reduce` altında da; bitince `getByRole('button',{name:'Giriş yap'})` tek eşleşme | unit `LoginControls.test.tsx`, e2e |
| AC-15 | apps/web: `npx tsc -b`, `npm run lint` (0 hata), `npx vitest run`, `npm run build` geçer; kökte `npx playwright test --config e2e/playwright.config.ts` (chromium+webkit) geçer (CEO 2026-12-08: `harness/bin/check` bu repoda yok) | check |

## 8. Atomik iş paketleri

| WP | İçerik | Dosyalar | Bağımlı | Birim | Model |
|---|---|---|---|---|---|
| P1 | Sanat yönü + SVG + animasyon. **Bitti, CEO onaylı** (düzeltmeler: `0013-folds.md`) | `docs/kanit/0013-art-direction.md` | - | `product-designer` | - |
| U1 | Sabit toggle adı `Karakterleri göster` kontrolü; kısıt: AC-7 regex'ine takılmaz, anlaşılır | `docs/kanit/0013-copy.md` | - | `ux-writer` | haiku |
| P2a | `AuthArt.tsx`, `AuthLayout` `art`/`enter` (varsayılan `false`), `auth.css` (+ hareket kuralları, gecikme sınıfları), `LoginPage.tsx` (yalnız `art enter` geçirme); unit AC-2,10,12b,13. **`AuthGate.tsx` ve `CodeFlowPage.tsx` dokunulmaz** | `features/auth/AuthArt.tsx` (+test), `AuthLayout.tsx` (+test), `auth.css`, `auth-css.test.ts`, `auth-contrast.test.ts`, `LoginPage.tsx` | P1 | `react-engineer` | sonnet |
| P2b | G-1/G-2: `ui/PasswordInput.tsx` (SecurityTab'dan çıkar; sıfırlama, spellCheck, `::-ms-reveal`), `Form.tsx` `iconEnd`, `ui.css`, `ui/index.ts`, `SecurityTab` içe aktarma, `LoginPage.tsx` (`PasswordInput`, `loading`); unit AC-7,14 | `ui/PasswordInput.tsx` (+test), `ui/Form.tsx`, `ui/ui.css`, `ui/index.ts`, `dashboard/SecurityTab.tsx`, `auth/LoginPage.tsx`, `auth/LoginControls.test.tsx` | P2a, U1 | `react-engineer` | sonnet |
| P3 | e2e AC-1,3,4,5,6,7,9,11,12a,14 (her vaka yeni `browser.newContext()`, `storageState` yok; AC-6 kurulumu §7) | `e2e/tests/giris-gorsel.spec.ts`, `e2e/tests/webkit/giris-gorsel.spec.ts` | P2b | `react-engineer` | sonnet |
| P4 | Gözle bakma (masaüstü + 375 px, açık/koyu, hareket kapalı/açık; görüntüler repoya girmez), QA + denetim; AC-8b/c, AC-10, AC-11 diff | rapor `docs/kanit/0013-qa.md` | P2b, P3 | `qa-engineer` | sonnet |

Toplam ~19 dosya; `LoginPage.tsx` P2a ve P2b'de ortak: P2a → P2b → P3 → P4 **sıralı**. >8 dosya: `delivery-manager` planı imzadan sonra, ana oturum Type 2 olarak karara bağlar.

## 9. Varsayımlar ve riskler

- **A-1** Yeni bağımlılık yok. Animasyon kütüphanesi istenirse ayrı karar.
- **A-2** Çizim yalnız `/giris` (CEO kabul). `CodeFlowPage`/`AuthGate` çizimsiz, animasyonsuz, dosyaları değişmez.
- **A-3** **Çözüldü**: sanat yönü CEO onaylı (`0013-art-direction.md`).
- **A-4** Çizimde yazı yok.
- **A-5** `data-motion` mevcut `applyPreferences` ile yazılır; depo boşsa OS tercihi (`preferences.ts:70-89`).
- **A-6** "Güzel" öznel; AC'ler ölçülebilir kısmı kapsar. Öznel bakış: P4 ekran görüntüleri, CEO (kapı değil).
- **A-7** (BA, Type 2) Toggle adı sabit `Karakterleri göster` (durumu `aria-pressed` taşır; ad değişirse "gizle, basılı" çelişkisi doğar). `Parola...` adı `/^Parola/` sorgularını kırar.
- **A-8** (BA) Passkey akışı da `busy` kullanır; gönder düğmesi gösterge alır (REQ-15, AC-14).
- **A-9** (Type 2, kabul) `SecurityTab` sekme sırası değişir (girdi → düğme; görsel konum aynı); yeniden gizleme/`spellCheck`/`::-ms-reveal` ona da uygulanır.
- **Risk** WebKit `stroke-dashoffset` farkları: AC-1,3,6; gerekirse yalnız `transform`/`opacity`. `AuthLayout`/`Input` ortak kullanım: AC-8, AC-10. Parola yöneticisi `type=text` davranışı: AC-7 e2e.
- **Geri alma:** tek PR geri alınır. **Dağıtım:** normal teslim yolu (feature → dev → test → main); web paketi.

## 10. Follow-up (ayrı Lane 1 hızlı spec; bu spec'te yapılmaz)

`templates/spec-hizli.md` batch (5 iş: G-3..G-7).

| # | İş | Kanıt |
|---|---|---|
| G-3 | `NotFoundPage`'e marka çizimi | `routes.tsx:46` yalnız `Inbox` ikonlu `EmptyState` |
| G-4 | Sayfa başına `document.title` | kodda `document.title` yok, `index.html` sabit `TabTab` |
| G-5 | `theme-color` meta'sının koyu temaya uyması | `index.html:8` sabit `#0C66E4` |
| G-6 | `.btn` dokunma boyutu mobilde >=44 px (art-direction Q2) | `.btn` 36 px (`ui.css:15`; `tokens.css:94` 32 px ezilir), `.btn-lg` 44 px (`ui.css:17`), `a.btn` min 44 px (`ui.css:231`) |
| G-7 | `LoginPage`: (i) `login`/`passkey` istisna fırlatırsa `busy` kalkmaz, `try/finally` ekle; (ii) `busy` durumu ekran okuyucuya duyurulmaz, canlı bölge (`role="status"`) ekle (appsec S-05, ux UX-2) | `LoginPage.tsx:32-36,43-47`: `setBusy(false)` `try/finally` dışında, `await` fırlatırsa çalışmaz; `aria-busy` duyuru garantisi vermez |

## 11. Açık sorular

Yok. A-7/A-8/A-9 Type 2.
