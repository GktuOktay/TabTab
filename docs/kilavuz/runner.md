# Runner kurulumu

**Runner**, sen yokken ajanları çalıştıran küçük bir yardımcıdır. Bir soruyu cevaplayınca ya da bir onay verince ajanı uyandırır. Beklerken hiçbir şey harcamaz.

:::flow
:mouse-pointer-click: Sen cevap verirsin
:zap: Runner ajanı uyandırır
:play: Ajan devam eder
:::

> 💡 Runner isteğe bağlıdır. Kurmadan da TabTab'ı kullanırsın. Varsayılan olarak **kapalıdır**.

## :list-checks: Ne gerekir? {#gerekenler}

- :play: TabTab çalışıyor olmalı (`http://localhost:7300`).
- :user-round: Bir Claude hesabı (Pro ya da Max) ya da bir Anthropic API anahtarı.
- :plug: [Claude'u bağla](/yardim/mcp-baglantisi#baglan) adımı yapılmış olmalı.

## :key-round: 1. Runner'a TabTab anahtarı ver {#anahtar}

**Claude'u bağla** komutunu çalıştırdıysan bu adım **bitti**. Komut runner'ın anahtarını da yazar.

Yazmadıysa elle ver:

```bash
docker exec -i tabtab-single-runner-1 /usr/local/bin/runner-entrypoint set-token < ~/.config/tabtab/claude-code.token
```

## :lock: 2. Runner'ı Claude'a giriş yaptır (bir kez) {#giris}

1. Terminalde bunu çalıştır:

```bash
docker exec -it tabtab-single-runner-1 claude login
```

2. Tema sorusunda Enter'a bas.
3. Giriş yöntemi olarak **Claude hesabı (abonelik)** seç.
4. Çıkan bağlantıyı tarayıcıda aç ve hesabınla onayla.
5. Tarayıcı bir kod gösterirse terminale yapıştır ve Enter'a bas.
6. "Login successful" yazınca `Ctrl+C` ile çık.

> 💡 Giriş kalıcıdır. Yeniden başlatsan da tekrar gerekmez.

**API anahtarıyla:** giriş yerine TabTab klasöründeki `.env` dosyasına `ANTHROPIC_API_KEY=...` satırını yaz. Sonra `docker compose up -d` çalıştır.

## :power: 3. Runner'ı aç {#ac}

1. Sol menüden **Ajanlar** sayfasını aç.
2. **Runner** kartındaki **Aç** anahtarını aç.
3. Hangi projelerde çalışacağını seç.
4. İstersen günlük sınır ya da sessiz saat belirle.

## :circle-check: Çalışıyor mu? {#kontrol}

Ajanlar sayfasında Runner'ın çalıştırmaları görünür. Terminalden son kayıtlara bakmak için:

```bash
docker logs --tail 20 tabtab-single-runner-1
```

## :wrench: Sorun giderme {#sorunlar}

| Kayıtta ne yazıyor | Ne yap |
|---|---|
| `token yok (/state/agent.token)` | 1. adımı yap. |
| `Claude Code oturumu yok` | 2. adımı yap. |
| Hiç çalıştırma yok | Ajanlar sayfasında Runner açık mı ve projen listede mi? |
| `runner_cap` bildirimi | Günlük sınır doldu. Yarın devam eder ya da sınırı artır. |

:::details Teknik ayrıntı
Runner konteyneri `tabtab-single-runner-1` adını taşır. Token ortam değişkenine konmaz. Hacimde 0600 izinli bir dosyada durur (`/state/agent.token`). Günlük token sınırı varsayılan 2 milyondur. Runner uzun kural listesi yerine ajana yalnız "önce `get_agent_guide` çağır" der. Ajanlar sayfasında harcanan token ve önbellek isabet oranı da görünür.
:::
