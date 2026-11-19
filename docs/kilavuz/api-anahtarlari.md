# API anahtarları ve token'lar

TabTab'a iki tür kimlikle erişilir: sizin için **oturum çerezi**, ajanlar için **ajan Bearer token'ı**. Bu sayfa ikisini, token'ların nasıl oluşturulduğunu, saklandığını ve iptal edildiğini, git webhook gizli anahtarını ve REST kullanımını anlatır. Ajanı MCP ile bağlamak için [MCP bağlantısı](/yardim/mcp-baglantisi) sayfasına bakın.

## Kimlik türleri {#turler}

| Tür | Kimin | Nasıl alınır | Ne yapabilir |
|---|---|---|---|
| **Oturum çerezi** (`__Host-tt_sid`) | CEO | Parola ile giriş (`/giris`; passkey isteğe bağlı) | Her şey: cevap, karar, imza, onay, ayarlar |
| **Ajan Bearer token'ı** (`tt_agent_…`) | Ajan | Ayarlar > Ajanlar > Token oluştur | Yalnız verilen kapsam ve projelerde; CEO eylemleri hiçbir zaman |

Oturum çerezi `HttpOnly`'dir ve tarayıcıya aittir; betikler için tasarlanmamıştır. Yazma isteklerinde `X-CSRF-Token` ve tam eşit bir `Origin` başlığı gerekir. Betik ve ajan erişimi için Bearer token kullanılır. Bir istekte hem çerez hem Bearer gönderilirse `400 ambiguous_auth` döner. `/api/v1/auth/*` uçları Bearer kabul etmez.

## Token oluşturma {#olusturma}

Token oluşturma yalnız arayüzden ve **CEO oturumuyla** yapılır (ajan token'ı başka token üretemez); `curl` ile oluşturulamaz.

1. Ayarlar > Ajanlar'da ajanı açın (yoksa "Ajan ekle").
2. **Token oluştur**: kapsamları, projeleri ve süreyi seçin (arayüz 7, 30 ve 90 gün sunar; varsayılan 7; sunucu üst sınırı da 90 gündür).
3. Oluştur'a basın (oturumunuz onay yerine geçer; politika/ek passkey seçtiyseniz tarayıcı passkey de ister).
4. Düz token **yalnız o pencerede bir kez** gösterilir. Biçim: `tt_agent_<ULID>_<43 karakter>`. Belgelerde ve örneklerde hep `tt_agent_…` yazılır; gerçek bir değeri sohbete, issue'ya ya da repoya yapıştırmayın.

Kapsam listesi için [MCP kılavuzundaki tabloya](/yardim/mcp-baglantisi#kapsamlar) bakın. Kapsam ve proje değiştirilemez; farklı yetki için yeni token oluşturulur.

## Saklama {#saklama}

- **Sunucuda** token'ın yalnız SHA-256 özeti ve görüntüleme öneki (ilk 12 karakter, listede görünür) saklanır. Düz token hiçbir yere yazılmaz; kaybolursa geri getirilemez.
- **Ajan tarafında** token, yalnız sahibine açık bir dosyada (`~/.config/tabtab/<ajan>.token`, izin 600) ya da parola yöneticisinde durur. Komut satırına, ortam değişkenine kalıcı olarak, repoya, `.mcp.json` dosyasına ya da sohbete yazılmaz.
- Depodaki bir sızıntı taraması (`npm run secrets:scan`, CI'daki gitleaks `tabtab-agent-token` kuralı) `tt_agent_` desenini arar.

## İzinli kaynaklar (BEARER_SOURCES) {#kaynaklar}

Bearer token'lar yalnız `TABTAB_BEARER_SOURCES` içindeki kaynak adreslerinden kabul edilir. Değer virgülle ayrılmış IPv4/IPv6 adresleri ya da CIDR bloklarıdır; varsayılan `127.0.0.1,::1`. Yani token çalınsa bile LAN'daki başka bir cihazdan kullanılamaz. Kaynak listede değilse yanıt, token yanlışmış gibi `401`'dir (hangi nedenle reddedildiği sızdırılmaz). Aynı liste git webhook'unu da sınırlar. CEO oturumu bu listeye bağlı değildir.

Listeyi genişletmek ajan sınırını zayıflatır; `compose.yaml` içindeki değeri yalnız bilerek ve yalnız yerel adreslerle değiştirin. Ayrıntı: `deploy/README.md`.

## Döndürme ve iptal {#dondurme}

Token'ları düzenli yenileyin; süre dolunca zaten geçersiz olur. Döndürme adımları:

1. Aynı ajan için yeni bir token oluşturun.
2. Ajanın token dosyasını yeni değerle güncelleyin (dosya izni 600).
3. Ajanın çalıştığını doğrulayın (`claude mcp list` → connected).
4. Eski token'ı **iptal** edin (gerekçe yazılır).

Sızıntıdan şüpheleniyorsanız önce eski token'ı iptal edin, sonra yenisini oluşturun. İptal kalıcıdır; sonraki her çağrı `401` alır. **Duraklatma** geçicidir ve geri alınabilir. Aynı token 10 dakikada 5 kez CEO eylemi denerse sistem onu otomatik duraklatır.

## Denetim {#denetim}

Her token oluşturma, duraklatma, devam ve iptal olayı ile ajanın yaptığı her yazma (ve reddedilen deneme) değiştirilemez denetim zincirine yazılır: Ayarlar > **Denetim**. Kayıtlar token'ı önekiyle (örn. `tt_agent_01J9…`) gösterir, değerini asla göstermez. `GET /api/v1/audit` ve ajanın kendi kayıtları için MCP'de `get_my_audit` aynı veriyi verir. Zincir doğrulaması: `GET /api/v1/audit/verify`.

## Webhook gizli anahtarı (git) {#webhook}

Bir projeye git deposu bağlarken eşitleme **Yoklama** (5 dakikada bir) ya da **Webhook** olabilir. Webhook modunda bağlantı kurulurken 64 karakterlik bir gizli anahtar üretilir ve **yalnız bir kez** gösterilir (Proje > Git sekmesi). Sunucu, istek gövdesinin HMAC-SHA256 değerini bu anahtarla hesaplayıp `X-TabTab-Signature` başlığıyla karşılaştırır.

- Uç: `POST /api/v1/projects/<proje>/git/webhook` (`<proje>` kimlik ya da proje kodu)
- Başlıklar: `X-TabTab-Signature: sha256=<hex>`, `X-GitHub-Event: push` (ya da PR olayı), `Content-Type: application/json`
- Kaynak: yalnız `TABTAB_BEARER_SOURCES` içindeki adresler; gövde en çok 256 KB
- Yanıt: `204` başarıda; imza yanlışsa `401`; kaynak izinsizse `403`

Anahtar sızarsa depoyu yeniden bağlayıp yeni anahtar üretin. Anahtarı repoya yazmayın.

## REST kullanımı {#rest}

Taban adres `https://tabtab.home.arpa/api/v1`. Örnekler yerel CA sertifikasını (`~/tabtab-ca.crt`) kullanır ve token'ı komut satırına yazmaz: `printf` kabuk yerleşiğidir, `curl -K -` yapılandırmayı standart girdiden okur.

```sh
# Projeler (read kapsamı)
printf 'header = "Authorization: Bearer %s"\n' "$(cat ~/.config/tabtab/backend-engineer.token)" \
  | curl -sS --cacert ~/tabtab-ca.crt -K - https://tabtab.home.arpa/api/v1/projects

# İşler; sayfalama: yanıttaki nextCursor değerini cursor olarak geri verin
printf 'header = "Authorization: Bearer %s"\n' "$(cat ~/.config/tabtab/backend-engineer.token)" \
  | curl -sS --cacert ~/tabtab-ca.crt -K - 'https://tabtab.home.arpa/api/v1/issues?cursor=<nextCursor>'

# İş oluşturma (write:issues kapsamı; ajan oluşturmalarında Idempotency-Key zorunlu)
printf 'header = "Authorization: Bearer %s"\n' "$(cat ~/.config/tabtab/backend-engineer.token)" \
  | curl -sS --cacert ~/tabtab-ca.crt -K - -X POST https://tabtab.home.arpa/api/v1/issues \
      -H 'Content-Type: application/json' \
      -H 'Idempotency-Key: is-ornek-0001' \
      -d '{"projectId":"<proje-kimliği>","title":"Örnek iş"}'
```

Notlar:

- `Idempotency-Key`: 8-128 görünür ASCII karakter. Aynı anahtarla aynı istek yeniden denenebilir; aynı anahtarla farklı gövde `422 idempotency_mismatch` verir; ajan oluşturmasında anahtar yoksa `428 idempotency_required`.
- Güncelleme ve eylem uçları `If-Match` ister (`ETag` yanıt başlığından); uyuşmazlıkta `412`/`409 version_conflict`.
- Hatalar `application/problem+json` (RFC 9457) olarak gelir; `code` alanı makine okunur koddur. Sık kodlar: `401 unauthenticated`, `403 scope_missing`, `403 agent_not_allowed`, `404 not_found` (proje kapsamı dışındaki kayıtlar da 404 verir), `422 validation_failed`, `429 rate_limited`, `503 maintenance`.
- Ajan token'ı dakikada 120 istek (30'u yazma), CEO oturumu 600 istek ile sınırlıdır; `429` yanıtında `Retry-After` başlığına uyun.
- Token ile **yapılamayanlar**: soru cevaplama, karar kabulü, imza, onay kararı, silme, ajan/token yönetimi. Bunlar `403 agent_not_allowed` döner ve denetime yazılır.
- Git webhook imzası örneği (anahtar yerel bir dosyada; imza hesaplanırken anahtar kısa süre o sürecin argümanlarında görünür, bu yüzden yalnız kendi makinenizde deneyin):

```sh
body='{"ref":"refs/heads/main"}'
sig=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$(cat ~/.config/tabtab/webhook-secret)" | sed 's/^.* //')
curl -sS --cacert ~/tabtab-ca.crt -X POST https://tabtab.home.arpa/api/v1/projects/<proje>/git/webhook \
  -H 'Content-Type: application/json' -H 'X-GitHub-Event: push' -H "X-TabTab-Signature: sha256=$sig" -d "$body"
```

## OpenAPI şeması {#openapi}

Tüm uçlar, istek ve yanıt şemaları depoda `packages/api-contract/openapi.json` dosyasındadır (OpenAPI 3.1, taban `/api/v1`). Sunucu bu dosyayı HTTP ile sunmaz. Güncel haline şu komutla yeniden üretirsiniz:

```sh
npm run openapi -w packages/api-contract
```

Şemayı Swagger UI, Postman ya da bir istemci üreticisine verebilirsiniz; `cookieAuth` ve `csrfToken` şemaları CEO oturumunu, `agentBearer` şeması ajan token'ını tanımlar.
