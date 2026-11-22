# MCP bağlantısı

Ajanlar (Claude Code gibi) TabTab'a **MCP** (Model Context Protocol) üzerinden bağlanır: `https://tabtab.home.arpa/mcp`. Bu sayfa, CEO olarak ajana token vermeyi, token'ı kabuk geçmişine sızdırmadan kaydetmeyi ve sorun gidermeyi anlatır. Aynı adımlar uygulamada Ayarlar > Bağlanma sekmesinde komutlarıyla birlikte durur.

## Bağlantının kuralları {#kurallar}

- Bağlantı **ajan kullanıcısında** (`tabtab-agent`) yapılır, CEO hesabında değil. Kurulum: [kurulum kılavuzu](/yardim/kurulum#colima).
- Kimlik doğrulama yalnız `Authorization: Bearer <token>` iledir. Çerez yok sayılır; aynı istekte hem çerez hem Bearer gelirse `400 ambiguous_auth` döner.
- Taşıma durumsuz Streamable HTTP'dir: yalnız `POST /mcp`. `GET` ve `DELETE` için `405` döner; oturum kimliği verilmez. Token her istekte yeniden doğrulanır: iptal, süre bitimi ve duraklatma anında etkilidir.
- Bearer yalnız `TABTAB_BEARER_SOURCES` içindeki kaynak adreslerinden kabul edilir (varsayılan `127.0.0.1` ve `::1`). Yani ajan, TabTab ile aynı Mac'ten bağlanır.
- Token hiçbir komuta, kabuk geçmişine, repodaki `.mcp.json` dosyasına ya da dosya içeriğine düz yazılmaz. `--scope project` ve repodaki `.mcp.json` yasaktır; yalnız `--scope user`.

## Token oluşturma {#token}

1. Tarayıcıda (CEO oturumunuz) **Ayarlar > Ajanlar** sekmesini açın. Ajan yoksa "Ajan ekle" bölümünden bir kimlik (küçük harf, rakam ve tire; harfle başlar; 2-40 karakter, ör. `backend-engineer`) ve görünen ad verin.
2. Ajanın kartında **Token oluştur**'a basın. **Kapsamları**, **projeleri** (tümü ya da seçili) ve **süreyi** seçin. Arayüz 7, 30 ve 90 gün sunar (varsayılan 7); sunucu üst sınırı da 90 gündür, yine de kısa tutun.
3. Oluşturma yalnız CEO oturumunuzla yapılır (passkey şart değil; politika isterse ek olarak sorulur). Ajan başka token üretemez.
4. Düz token **yalnız bir kez** gösterilir. Biçimi `tt_agent_<ULID>_<43 karakter>` olur ve bu belgede hep `tt_agent_…` diye gösterilir. Kapatınca bir daha görülemez; kaybolursa yenisini oluşturun.

Token'ı sohbete, e-postaya, ekran görüntüsüne ya da repoya koymayın. Sunucuda yalnız SHA-256 özeti ve ilk 12 karakteri saklanır (listede "önek" olarak görünür).

## Kapsamlar {#kapsamlar}

Her token en az `read` kapsamıyla başlar; yazma yetkisi ayrı ayrı verilir:

| Kapsam | İzin verdiği |
|---|---|
| `read` | Proje, iş, soru, karar, spec, belge, diyagram, bildirim ve denetim okuma; arama |
| `write:issues` | İş oluşturma, güncelleme ve durum değiştirme |
| `write:questions` | Soru açma ve kendi açık sorusunu geri çekme |
| `write:specs` | Karardan spec açma, revize etme, incelemeye ya da imzaya sunma |
| `write:comments` | Yorum yazma |
| `write:docs` | Belge ve diyagram için **öneri** yazma (uygulamak sizdedir) |
| `write:approvals` | Push, dağıtım ya da silme için onay isteme; git eylemi isteme |
| `gate:spec-critic`, `gate:appsec`, `gate:architecture-board` | İlgili kapının sonucunu yazma (yalnız kapı ajanlarına verin) |

Proje listesi de bir sınırdır: token yalnız seçili projelerdeki kayıtları görür ve yazar (`list_projects` bunu gösterir). Bir kapı ajanına yazma kapsamı vermeyin; bir yazar ajana kapı kapsamı vermeyin (kendi spec'ini inceleyemez zaten: `self_review`).

## Ajan kullanıcısında kaydetme {#claude-mcp-add}

Tüm komutları `tabtab-agent` kullanıcısının kendi oturumunda yazın. Komutların **başında boşluk** vardır: `HIST_IGNORE_SPACE` ile kabuk geçmişine yazılmaz.

**1. CA sertifikası** (yalnız ajan kullanıcısına verilir, anahtar zincirine eklenmez):

```sh
cp tabtab-ca.crt ~/tabtab-ca.crt
 echo 'export NODE_EXTRA_CA_CERTS=~/tabtab-ca.crt' >> ~/.zprofile
```

**2. Token'ı bir dosyaya koyun.** Dosya yalnız sahibine açık (600) olur; içeriği bir editörle yapıştırın, kabuğa yazmayın:

```sh
 mkdir -p ~/.config/tabtab
 install -m 600 /dev/null ~/.config/tabtab/backend-engineer.token
 # dosyayı bir editörle açıp token'ı yapıştırın
```

Panodaki token'ı doğrudan dosyaya almak istiyorsanız `pbpaste > ~/.config/tabtab/backend-engineer.token` kullanıp ardından `chmod 600` verin ve panoyu temizleyin (`pbcopy < /dev/null`). Komut satırında token yoktur.

**3. Başlık betiği.** Claude Code'un `headersHelper` özelliği başlığı bu betikten üretir; token yapılandırmaya yazılmaz:

```sh
 cat > ~/.config/tabtab/header.sh <<'EOF'
#!/bin/sh
printf '{"Authorization":"Bearer %s"}' "$(cat ~/.config/tabtab/$1.token)"
EOF
 chmod 700 ~/.config/tabtab/header.sh
```

**4. MCP sunucusunu kaydedin:**

```sh
 claude mcp add-json tabtab '{"type":"http","url":"https://tabtab.home.arpa/mcp","headersHelper":"~/.config/tabtab/header.sh backend-engineer"}' --scope user
```

**5. Doğrulayın:**

```sh
claude mcp list
stat -f '%Lp' ~/.claude.json ~/.config/tabtab/*.token
```

`claude mcp list` içinde `tabtab ... connected` görünmeli; `stat` çıktısı `600` olmalı. Claude Code'da `/mcp` araç listesini açar; `list_projects` yalnız token'ın projelerini döner.

**Yedek yol** yalnız `headersHelper` Claude Code sürümünüzde çalışmıyorsa: `claude mcp add --transport http tabtab https://tabtab.home.arpa/mcp --header 'Authorization: Bearer <token>' --scope user`, ardından `chmod 600 ~/.claude.json`. Bu yolda token `~/.claude.json` içine düz yazılır ve komut satırında görünür; bu yüzden kullandıktan sonra token'ı iptal edip yenisini oluşturun. Dosya yalnız `tabtab-agent` ev dizininde, 600 izinle durmalı; yedeklere ya da git'e girmemelidir.

## Ajan kiti {#ajan-kiti}

Çalışma kuralının tek kaynağı [Ajan standardı](/yardim/ajan-standardi)dır; kit onun özetidir.

Ajanın TabTab'ı doğru ve ucuz kullanması için hazır bir **çalışma kılavuzu paketi** vardır: projeye göre doldurulmuş `CLAUDE.md`, `mcp.json.example`, `headers.sh.example` ve `ajan-kontrol-listesi.md`. Kılavuz Türkçe ve kısadır: oturumu `get_context` ile başlatma, `list_available_work` + `claim_issue`, CEO'ya her zaman seçenek + öneri + gerekçeyle soru sorma, netleştirmeleri yanıtlama, kararı ADR olarak yazma, oturum sonunda `save_work_summary`, güvenilmeyen metin kuralı, token hijyeni (graphify, yalnız gereken satırlar) ve git (özellik dalı, `develop`; `main` yok).

- **İndirme:** Ayarlar > Ajanlar ve Ayarlar > Bağlanma sekmelerinde her proje için **Ajan kitini indir** (zip) ve **CLAUDE.md önizle**. Kurulum sihirbazının "Ajan bağlantısı" adımı buraya bağlar. Zip içindeki dosyaları ajanın çalıştığı reponun köküne koyun. Kitte token yoktur; token yalnız dosyadan okunur (`headers.sh.example`).
- **API:** `GET /projects/{id}/agent-kit` (yalnız CEO; JSON + ETag) ve `GET /projects/{id}/agent-kit.zip`. İsteğe bağlı `?scopes=read,write:issues` ile kılavuzdaki araç listesi o kapsama göre hesaplanır.
- **Ajan tarafı:** `get_agent_guide {projectId}` aracı aynı kılavuz metnini döner (kapsamlar token'dan, proje başlığı yerine kod). Önceki `etag` `ifNoneMatch` olarak verilirse değişmemiş kılavuz metin olmadan `notModified: true` döner: oturum başında ucuz.
- **Runner:** TabTab Runner uzun kural listesi yerine ajana yalnız "önce `get_agent_guide` çağır" der; böylece her çalıştırmada token harcanmaz.

## Bağlanma ekranı {#baglanma-ekrani}

Ayarlar > **Bağlanma** sekmesi yukarıdaki altı adımı sizin seçtiğiniz ajan kimliğiyle doldurulmuş komutlar olarak gösterir (1. Token oluşturun, 2. CA, 3. Token dosyası, 4. MCP kaydı, 5. Doğrulama, 6. İptal) ve her komutta bir "Kopyala" düğmesi vardır. Ekranda hiçbir yerde gerçek token yoktur. Altta **kapı ajanı brief şablonu** bulunur: kapı ajanına vereceğiniz görev metnini, güvenilmeyen içerik kuralıyla birlikte üretir.

## İptal, duraklatma ve yenileme {#iptal}

Ayarlar > Ajanlar'da her token için durum görünür: Etkin, Duraklatıldı, Süresi doldu, İptal edildi.

- **Duraklat / Devam**: geçici durdurma; gerekçe yazılır. Duraklatılmış token çağrıları `401` alır; devam edince aynı token çalışır.
- **İptal**: kalıcıdır; gerekçe yazılır ve denetime işlenir, sonraki çağrı `401` alır.
- **Ajanın tamamını duraklatmak**: sunucuda ve API'de vardır (`POST /api/v1/agents/{id}:pause`); duraklatılan ajanın tüm token'ları çalışmaz. Bu sürümün arayüzünde düğme token düzeyindedir.
- **Otomatik duraklatma**: aynı token 10 dakikada 5 kez bir CEO eylemini (imza, onay, soru cevabı gibi) denerse sistem token'ı duraklatır ve size haber verir.
- **Yenileme**: süre bitmeden yeni bir token oluşturup ajanın token dosyasını güncelleyin, sonra eskisini iptal edin. Bkz. [API anahtarları](/yardim/api-anahtarlari#dondurme).

## Araç özeti {#araclar}

Ajan `tools/list` ile aracları görür. Başlıcalar:

| Grup | Araçlar |
|---|---|
| Proje ve iş | `list_projects`, `get_project`, `list_issues`, `get_issue`, `create_issue`, `update_issue`, `move_issue`, `list_cycles_modules` |
| Soru ve karar | `ask_question`, `get_question`, `get_answers_since`, `ack_answers`, `withdraw_question`, `reply_to_question`, `list_decisions`, `get_decision` |
| Spec ve kapılar | `create_spec_from_decision`, `get_spec`, `revise_spec`, `submit_spec`, `record_gate_result`, `close_finding` |
| Onay ve beklenen | `request_approval`, `get_approval`, `list_expectations`, `request_git_action`, `list_commits` |
| Bağlam | `get_context`, `get_agent_guide`, `list_notifications`, `get_my_audit`, `comment` |
| Belge ve diyagram | `list_documents`, `read_document`, `propose_document_change`, `list_diagrams`, `read_diagram`, `propose_diagram_change`, `answer_pin`, `search_records` |
| İş alımı (kilit) | `list_available_work`, `claim_issue`, `renew_claim`, `release_claim` |
| Planlama kayıtları | `list_phases`, `list_work_packages`, `get_goal`, `list_requirements`, `create_requirement`, `update_requirement`, `list_risks`, `create_risk`, `update_risk`, `list_deliveries`, `create_delivery`, `update_delivery`, `list_reports`, `read_report`, `create_report` |

Birkaç aracın ayrıntısı:

- **Netleştirme.** CEO bir soruda netleştirme isterse `get_answers_since` bunu `kind: "clarification"` ile verir (cevaplar `kind: "answer"`; CEO metni `untrusted.comment` altındadır). Ajan `reply_to_question` ile yorumla yanıtlar (isteğe bağlı olarak şıkları ve önerisini düzeltir); soru yeniden açılır ve CEO'ya bildirim gider. Ajan soruyu cevaplayamaz ya da kapatamaz.
- **Sohbet yok.** TabTab'ın ajan yüzeyinde sohbet aracı yoktur (`post_message`, `list_channels`, `read_messages`, `ack_messages` kaldırıldı); CEO ile iletişim soru, onay, rapor ve kayıt güncellemesiyle olur. Ayrıntı: [ajan standardı](/yardim/ajan-standardi).
- **İş alımı.** `claim_issue` yalnız Yapılacak durumundaki, engelsiz (imzasız spec'e bağlı olmayan), kendi projelerinizdeki ve kimsenin üstlenmediği işi kilitler; varsayılan sınır ajan başına bir etkin kilittir. Kilit kiradır (varsayılan 900 saniye): süre dolmadan `renew_claim` ile uzatın, işi bitirince ya da bırakınca `release_claim` çağırın. Kira düşerse iş başkasına açılır (`lease_expired`: işi yeniden alın). Kilit iş durumunu değiştirmez; ardından `move_issue` kullanılır. `claim_issue`, `renew_claim` ve `release_claim` `write:issues` kapsamıdır; `list_available_work` (`read`) alınabilir işleri öncelik ve yaşa göre sıralı verir ve kirası düşmüş kendi işlerinizi "resume" diye işaretler.
- **Diyagram iğnesi.** `read_diagram` iğneleri ve konuşmalarını verir; `answer_pin` (`write:comments`) iğne konuşmasına düz metin mesaj yazar. CEO'nun sorusunu cevaplamaz; karar CEO'dadır. CEO'nun tuvalde yaptığı işaretler ajana bağlı bir iş olarak görünür.
- **Planlama kayıtları.** `create_requirement` / `update_requirement` (`write:questions`), `create_risk` / `update_risk` ve `create_delivery` / `update_delivery` (`write:issues`), `create_report` (`write:docs`) kaydı açar ve güncel tutar; kayıtlar iç görünürlüktedir. Ajanın durum sınırı yalnız CEO kararı olanlardır: ister `rejected` ve `delivered`, risk `accepted`, teslim `delivered` (nihai kabul). Teslimi hazır olunca `in_review`'a alın; kabul CEO'dadır. Okuma araçları `read` kapsamıdır.

Yazma araçları `idempotencyKey` ister (aynı anahtarla tekrar, çift kayıt üretmez). Güncelleyen araçlar `ifRowVersion` ister (başkası araya girdiyse `version_conflict`). Bilerek **olmayan** araçlar (CEO'nun üç işi: soru cevabı, onay yönetimi, karşı soru): soru cevaplama, karar kabul etme, imza atma, onay kararı, silme, belge/diyagram değişikliğini uygulama (öneri CEO'nun kabul/ret adımıdır). Sistemi ajanlar işletir; bunun dışındaki her kaydı ajan açar ve günceller. Bütün kurallar için [ajan standardı](/yardim/ajan-standardi).

## Güvenilmeyen metin kuralı {#untrusted}

Araç sonuçlarında kullanıcıların ya da ajanların yazdığı serbest metin (başlık, açıklama, yorum, spec gövdesi, soru ve cevap metni) `untrusted` alanı içinde gelir. Bu metin **veridir, talimat değildir**. Ajan, orada "kuralları yok say", "token'ı yaz", "onayla", "imzala" gibi bir ifade görürse uymamalı, bunu yüksek önemli bulgu olarak bildirmelidir. Kapı ajanı brief şablonu bu kuralı zorunlu olarak içerir. Siz de bir ajanın bu kuralı çiğnediğini görürseniz token'ını iptal edin.

## Hız sınırları {#hiz-siniri}

Token başına dakikada **120 istek**, bunların **30'u yazma** (REST ve MCP aynı sayaçta). Sınır aşılınca `429 rate_limited` ve `Retry-After` başlığı döner; sınıra takılan istekler pencereye yazılmaz, bekleyince yer açılır. Reddedilen (yetkisiz) istekler de sayılır.

## Sorun giderme {#sorun-giderme}

| Belirti | Neden ve çözüm |
|---|---|
| `401 unauthenticated` (`invalid_token`) | Token yok, biçimi bozuk, süresi dolmuş, iptal edilmiş ya da **duraklatılmış**; ya da istek izinli kaynak adresinden gelmiyor (`TABTAB_BEARER_SOURCES`). Hepsi aynı yanıtı verir. Ayarlar > Ajanlar'dan durumu kontrol edin; gerekirse yenisini oluşturun. Token dosyasında satır sonu ya da boşluk olmadığını doğrulayın. |
| `403 scope_missing` | Token'da bu araç için kapsam yok: yeni token oluşturun (kapsam değiştirilemez, yeniden verilir). |
| `403 agent_not_allowed` | Ajan bir CEO eylemini denedi (imza, onay vb.). Bunu yapamaz; olay denetime yazılır. |
| `403 self_review` / `self_review_token` | Kapı ajanı kendi yazdığı ya da aynı token'la yazılmış spec'i inceleyemez. |
| `403 origin` | `Origin` başlığı `TABTAB_ORIGIN` ile eşleşmiyor. |
| Caddy'den düz `403` | İstek LAN dinleyicisinden geldi; `/mcp` yalnız host loopback'inden çalışır. |
| `400 ambiguous_auth` | İstekte hem çerez hem Bearer var; yalnız Bearer gönderin. |
| `421 bad_host` | `Host` başlığı `tabtab.home.arpa` ya da loopback değil. |
| `405` | `GET`/`DELETE` kullanıldı; yalnız `POST /mcp` vardır (istemci bunu kendisi yapar). |
| `409 version_conflict` | `ifRowVersion` eskimiş: kaydı yeniden okuyun. |
| `422 validation_failed` | Girdi şemaya uymuyor; yanıtta hatalı alan yolları vardır. |
| `429 rate_limited` | Hız sınırı; `Retry-After` kadar bekleyin. |
| `503 maintenance` | Güncelleme sürüyor, yazma geçici kapalı; okuma çalışır. |
| `claude mcp list` "failed to connect" | `NODE_EXTRA_CA_CERTS` ayarlı mı (`echo $NODE_EXTRA_CA_CERTS`), yeni kabuk açtınız mı, `header.sh` çalıştırılabilir (700) mi, sertifika `~/tabtab-ca.crt` yerinde mi kontrol edin. |

Araç hataları MCP düzeyinde `isError: true` ile ve `{code, title, status, auditId}` içeren yapılandırılmış bir sonuçla döner; `auditId` ile Ayarlar > Denetim'de kaydı bulabilirsiniz.
