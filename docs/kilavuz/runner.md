# Runner kurulumu

Runner, siz yokken ajan işlerini kendiliğinden sürdüren isteğe bağlı bileşendir. Bir soruyu cevapladığınızda, bir onay verdiğinizde ya da bir iş atandığında uyanır ve aynı konuşmadan devam eder. Beklerken Claude kullanmaz, token harcamaz.

GUI (Claude masaüstü uygulaması) ile çalışıyorsanız runner şart değildir. Kurmadan da TabTab'ı kullanabilirsiniz.

## Ne gerekir?

- TabTab Docker yığını çalışıyor olmalı.
- Bir Claude hesabı (Pro/Max aboneliği) ya da bir Anthropic API anahtarı.
- Kurulum sihirbazındaki **Claude'u bağla** adımı yapılmış olmalı. O adımın verdiği komut runner'ın TabTab anahtarını da yazar.

## 1. Runner'ın TabTab anahtarı

**Claude'u bağla** komutunu çalıştırdıysanız bu adım tamamdır. Komut çıktısında "runner anahtarı da yazıldı" yazar.

Yazmadıysa elle verin:

```bash
docker exec -i tabtab-single-runner-1 /usr/local/bin/runner-entrypoint set-token < ~/.config/tabtab/claude-code.token
```

## 2. Runner'ın Claude girişi (bir kez)

Terminalde çalıştırın:

```bash
docker exec -it tabtab-single-runner-1 claude login
```

1. Tema sorusunda Enter'a basın ("Auto" yeterli).
2. Giriş yöntemi olarak **Claude hesabı (abonelik)** seçin.
3. Çıkan bağlantıyı tarayıcıda açın, hesabınızla onaylayın.
4. Tarayıcı bir kod gösterirse terminale yapıştırıp Enter'a basın.
5. "Login successful" görünce `Ctrl+C` ile çıkabilirsiniz.

Giriş runner'ın kalıcı diskinde saklanır. Runner ya da Docker yeniden başlasa da tekrar gerekmez.

**API anahtarıyla:** Giriş yerine TabTab klasöründeki `.env` dosyasına `ANTHROPIC_API_KEY=...` satırını ekleyip yığını yeniden başlatın.

## 3. Runner'ı açın

Runner varsayılan olarak **kapalıdır**. Sol menüdeki **Ajanlar** sayfasında, **Runner** kartından:

- **Aç** anahtarını açın.
- Hangi projelerde çalışacağını seçin.
- Günlük token sınırını belirleyin (varsayılan 2 milyon).
- İsterseniz sessiz saat ekleyin.

## Çalıştığını nasıl anlarım?

- Ajanlar sayfasında runner'ın çalıştırmaları, harcadığı token ve önbellek isabet oranı görünür.
- Terminalden son kayıtlara bakabilirsiniz:

```bash
docker logs --tail 20 tabtab-single-runner-1
```

## Sorunlar

| Kayıtta görünen | Ne yapmalı |
|---|---|
| `token yok (/state/agent.token)` | 1. adımı yapın. |
| `Claude Code oturumu yok` | 2. adımı yapın. |
| Hiç çalıştırma yok | Ajanlar sayfasında runner açık mı ve proje listesinde mi, bakın. |
| `runner_cap` bildirimi | Günlük token sınırı doldu; ertesi gün sürer ya da sınırı artırın. |
