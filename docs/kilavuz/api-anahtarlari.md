# API anahtarları ve token'lar

**Token**, Claude'un TabTab'a girmek için kullandığı anahtardır. Sen parolanla girersin. Ajanlar token ile girer.

:::flow
:user-round: Sen: parola
:key-round: Ajan: token
:shield-check: TabTab kontrol eder
:::

> ⚠️ Token bir parola gibidir. Sohbete, e-postaya, ekran görüntüsüne ya da repoya koyma.

## :key-round: Token oluştur {#olusturma}

Normalde bunu [Claude'u bağla](/yardim/mcp-baglantisi#baglan) düğmesi senin yerine yapar. Elle yapmak istersen:

1. Ayarlar > **Ajanlar**'ı aç.
2. Ajanı seç. Yoksa "Ajan ekle" de.
3. **Token oluştur**'a bas.
4. Süreyi seç. Kısa olan daha güvenlidir.
5. Token'ı hemen kopyala. **Yalnız bir kez** gösterilir.

> 💡 Token'ı kaybedersen geri getirilemez. Yenisini oluşturursun.

## :lock: Nerede saklanır {#saklama}

- Sende: yalnız senin okuyabileceğin bir dosyada ya da parola yöneticinde.
- TabTab'ta: yalnız özeti. Düz hali hiçbir yerde yoktur.

## :refresh-cw: Yenile (düzenli yap) {#dondurme}

1. Aynı ajan için yeni bir token oluştur.
2. Ajanın token dosyasını yeni değerle değiştir.
3. `claude mcp list` yaz. **connected** görmelisin.
4. Eski token'ı **iptal et**.

## :trash-2: Sızdı mı? {#sizdi}

1. Hemen eski token'ı **iptal et**. İptal kalıcıdır.
2. Yenisini oluştur.

> 💡 **Duraklat** geçicidir, geri açılır. **İptal** kalıcıdır.

> ⚠️ Yedekten geri yükledikten sonra token'lar duraklamış olabilir (yeni bilgisayarda ve çapa toplayıcı hiç çalışmadıysa hep böyledir). Ayarlar > **Ajanlar**'da tanıdıklarını **Devam** ile aç, tanımadığını iptal et.

## :eye: Kim ne yaptı? {#denetim}

Ayarlar > **Denetim**'de her token olayı ve ajanın her yazması kayıtlıdır. Token'ın kendisi görünmez, yalnız başı görünür.

:::details Teknik ayrıntı
### Kimlik türleri {#turler}

| Tür | Kimin | Nasıl alınır | Ne yapabilir |
|---|---|---|---|
| **Oturum çerezi** (ağ kipi: `__Host-tt_sid`; yerel kip: `tt_sid_<port>`) | CEO | Parola ile giriş (`/giris`) | Her şey |
| **Ajan Bearer token'ı** (`tt_agent_…`) | Ajan | Ayarlar > Ajanlar > Token oluştur | Yalnız verilen kapsam ve projelerde. CEO eylemleri hiçbir zaman |

Oturum çerezi `HttpOnly`'dir. Yazma isteklerinde `X-CSRF-Token` ve eşit bir `Origin` ister. Bir istekte hem çerez hem Bearer varsa `400 ambiguous_auth` döner. Token biçimi: `tt_agent_<ULID>_<43 karakter>`.

### Yerel kipte oturum çerezi

Çerez, ağ kipi (https veya yerel olmayan adres) için `__Host-tt_sid` adıyla, `Secure` olarak verilir. Yerel kip, adresin `localhost`, `127.0.0.1` veya `[::1]` olduğu `http` kurulumudur. Orada çerez `tt_sid_<port>` adını taşır ve `Secure` değildir; bazı tarayıcılar (WebKit/Safari) `http` üzerinde `Secure` çerezi saklamaz. `<port>`, `TABTAB_ORIGIN` adresindeki porttur (yoksa 80). Port eki, aynı makinedeki iki TabTab kurulumunun aynı `localhost` çerez kabında birbirini çıkış yaptırmasını önler. Sunucu yalnız kendi kipinin adını okur; öteki kipin çerezi yok sayılır.

Yerel kip güven varsayımı yalnız süreçleri değil, bu makinede herhangi bir loopback portunda sunulan her web uygulamasını (ve onun XSS'ini) kapsar; bu uygulamalardan biri istek başlıklarını yansıtıyorsa oturum çalınabilir. Chromium/Firefox'ta bugün de böyle; WebKit için yeni. Paylaşımlı makinede ağ kipi (https) önerilir.

Kip değişince açık oturumlar geçerli kalır (boşta 12 sa); kip değiştiren kullanıcıya tüm oturumları kapatması önerilir.

Giriş döngüsü: yerel kipte aynı makinedeki başka bir uygulama aynı adlı çerezin üzerine yazabilir; giriş yapınca hemen yine giriş ekranı gelir. Bu yalnız hizmeti engeller, oturum çalmaz. Çözüm: tarayıcıda `localhost` (veya kullandığın adres) için site verisini temizle, sonra yeniden giriş yap. Ağ kipinde `__Host-` öneki bunu engeller.

Kapsam tablosu: [MCP bağlantısı](/yardim/mcp-baglantisi#kapsamlar). Kapsam ve proje sonradan değişmez. Farklı yetki için yeni token oluşturulur.

### İzinli kaynaklar {#kaynaklar}

Bearer token yalnız `TABTAB_BEARER_SOURCES` içindeki adreslerden kabul edilir (varsayılan `127.0.0.1,::1`). Kaynak listede değilse yanıt `401`'dir. Listeyi genişletmek ajan sınırını zayıflatır. Ayrıntı: `deploy/README.md`.

### Saklama ayrıntısı {#saklama-ayrinti}

Sunucuda token'ın SHA-256 özeti ve ilk 12 karakteri saklanır. Ajan tarafında dosya yolu `~/.config/tabtab/<ajan>.token`, izin 600. Sızıntı taraması: `npm run secrets:scan` ve CI'daki gitleaks `tabtab-agent-token` kuralı.

### Otomatik duraklatma {#otomatik}

Aynı token 10 dakikada 5 kez bir CEO eylemini denerse sistem onu duraklatır.

### Webhook gizli anahtarı (git) {#webhook}

Git eşitlemesi Webhook modundaysa bağlantı kurulurken 64 karakterlik bir gizli anahtar üretilir. Yalnız bir kez gösterilir (Proje > Git sekmesi). Sunucu gövdenin HMAC-SHA256 değerini `X-TabTab-Signature` ile karşılaştırır.

- Uç: `POST /api/v1/projects/<proje>/git/webhook`
- Başlıklar: `X-TabTab-Signature: sha256=<hex>`, `X-GitHub-Event: push`, `Content-Type: application/json`
- Gövde en çok 256 KB. Yanıt: `204`, imza yanlışsa `401`, kaynak izinsizse `403`.

Anahtar sızarsa depoyu yeniden bağla.

### REST kullanımı {#rest}

Taban adres `/api/v1`. Örnekler token'ı komut satırına yazmaz: `printf` kabuk yerleşiğidir, `curl -K -` yapılandırmayı standart girdiden okur.

```sh
printf 'header = "Authorization: Bearer %s"\n' "$(cat ~/.config/tabtab/backend-engineer.token)" \
  | curl -sS --cacert ~/tabtab-ca.crt -K - https://tabtab.home.arpa/api/v1/projects

printf 'header = "Authorization: Bearer %s"\n' "$(cat ~/.config/tabtab/backend-engineer.token)" \
  | curl -sS --cacert ~/tabtab-ca.crt -K - -X POST https://tabtab.home.arpa/api/v1/issues \
      -H 'Content-Type: application/json' \
      -H 'Idempotency-Key: is-ornek-0001' \
      -d '{"projectId":"<proje-kimliği>","title":"Örnek iş"}'
```

- `Idempotency-Key`: 8-128 görünür ASCII karakter. Aynı anahtarla farklı gövde `422 idempotency_mismatch`, anahtarsız ajan oluşturması `428 idempotency_required` verir.
- Güncelleme uçları `If-Match` ister (`ETag` başlığından).
- Hatalar `application/problem+json` olarak gelir. Sık kodlar: `401`, `403 scope_missing`, `403 agent_not_allowed`, `404`, `422`, `429`, `503`.
- Ajan token'ı dakikada 120 istek (30'u yazma), CEO oturumu 600 istekle sınırlıdır.
- Token ile **yapılamayanlar**: soru cevaplama, karar kabulü, imza, onay kararı, silme, ajan ve token yönetimi.

Git webhook imzası örneği:

```sh
body='{"ref":"refs/heads/main"}'
sig=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$(cat ~/.config/tabtab/webhook-secret)" | sed 's/^.* //')
curl -sS --cacert ~/tabtab-ca.crt -X POST https://tabtab.home.arpa/api/v1/projects/<proje>/git/webhook \
  -H 'Content-Type: application/json' -H 'X-GitHub-Event: push' -H "X-TabTab-Signature: sha256=$sig" -d "$body"
```

### OpenAPI şeması {#openapi}

Şema depoda `packages/api-contract/openapi.json` dosyasındadır (OpenAPI 3.1). Yeniden üretmek için:

```sh
npm run openapi -w packages/api-contract
```
:::
