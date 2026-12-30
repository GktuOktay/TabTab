# ADR-0016: Spec imza kaynağı proje ayarıdır

- Durum: Kabul (Accepted) · Tarih: 2026-12-30
- İlgili: ADR-0009 (imza kapıları), ADR-0008 (passkey isteğe bağlı, değişmez) · Spec: 0046
- Değiştirir: ADR-0009 ve backend-mimarisi §5.2'deki "iş başlatma yalnız gerçek signature satırına bakar" kuralı, yalnız git projelerinde.

## Bağlam
Git'te imzalanan spec TabTab'da ikinci kez imza istiyor. TabTab git imzasını kriptografik olarak doğrulamaz.

## Karar
`project.spec_signature_source` = `tabtab` (varsayılan) | `git`.

- Yalnız CEO oturumu değiştirir; `spec_sign` politikası `webauthn` ise passkey ister; denetim çapalanır.
- `git` projesinde TabTab imza almaz ve imzasız spec'e bağlı işi durdurmaz. CEO'nun reddettiği spec iki kipte de durdurur.
- Git durumu yalnız bilgidir ve hiçbir kilidi açmaz.
- Belirleyici olan spec'in projesidir.
- Kural domain'de tek yüklemde ve SQLite veritabanı tetikleyicilerinde uygulanır. PostgreSQL karşılığı o veritabanı motorunun işiyle gelir.

**Aktarma:** yeni proje her zaman `tabtab` olur; başlamış işler aynı işlem içindeki geçici `git` değeriyle aktarılır. Birleştirmede yerel ayar geçerlidir. Yedekten dönüşte `git` yalnız iki tarafta da `git` ise kalır.

### Şekil 1: CEO imza kaynağını değiştirince ne olur?

```mermaid
flowchart LR
  A[CEO ayarı açar] --> B{Yön}
  B -->|git'e| C{Bekleyen onay var mı?}
  C -->|Evet| D[Reddedilir]
  C -->|Hayır| E[Uyarı ve onay]
  E --> F[İmza kilidi kapanır]
  B -->|tabtab'a| G[Etkilenen sayılar ve onay]
  G --> H[İmza kartları açılır, kilit döner]
```

Metin karşılığı: `git`e geçiş bekleyen onay varsa reddedilir, yoksa uyarıyla kilit kapanır. Dönüşte sayılar gösterilir, imza kartları açılır ve kilit geri gelir.

## Elenen seçenekler
- TabTab spec imzasını kaldırmak: git'i olmayan projeler kilitli kalır.
- Örnek genelinde ayar: projeler farklı.
- Onay politikasına kip eklemek: genel ayardan devralma istenmiyor.
- Git imzasını TabTab'da doğrulayıp kilidi açmak: anahtar güveni yönetimi ister, kapsam dışı.

## Sonuçlar
- `git` projesinde kilit ajans kancalarıdır, kanca yoksa kilit yoktur.
- Bu projelerde spec'ler `signed` olmaz.
- `tabtab`a dönüşte bekleyenler için onay kartı açılır; geriye dönük imza üretilmez.
- Migration'dan sonra eski sürüme dönmek yedek geri yüklemektir.

İlişkili karar: `gate:*` kapsamları yalnız `agency-gate` kimliğine verilir (spec 0040, ADR-0003'teki satır).
