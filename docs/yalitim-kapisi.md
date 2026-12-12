# Yalıtım kapısı

Kapı (`scripts/isolation-gate.mjs`), repoda izlenen her dosyayı üç kuralla tarar:

- `path`: yasak dizinler (`specs/`, `docs/kanit/`, `.agency/`, `demo/` ve benzerleri).
- `file`: yasak dosya türleri (`.env`, `*.db`, `*.sqlite*`, `*.dump`, `*.sql.gz`, migrations dışında `*.sql`, `.isolation-names*`).
- `name`: gizli ad listesindeki bir ad, yol bölümünde ya da dosya satırında geçerse.

Kapı hiçbir çıktıya ad, ad biçimi ya da satır içeriği yazmaz. Çıktı biçimi: `yol:satır kural=name liste#N`; adı yolda geçen bölüm `[#N]` olur. Yol (`path`, `file`) ve yol bölümü ad ihlallerinde satır numarası yazılmaz; ihlaller stderr'e gider. Çıkış kodları: 0 temiz, 1 ihlal, 2 yapılandırma hatası, 3 `--strict` ve liste yok.

## Liste kaynağı

Öncelik sırası: `TABTAB_ISOLATION_NAMES` ortam değişkeni, sonra `TABTAB_ISOLATION_NAMES_FILE` ile gösterilen dosya, sonra `<kök>/.isolation-names.local`. Boş ya da yalnız boşluktan oluşan değer "liste yok" sayılır.

Biçim: satır başına bir ad; harf, rakam, boşluk, `.`, `-`, `_`; 4-64 karakter; `#` yorum. 4-7 karakterli ad kelime sınırıyla eşleşir; sonuna ` *` eklenirse alt dize olarak eşleşir; 8 ve üstü her zaman alt dizedir.

## CEO adımları

1. GitHub, Settings, Secrets, Actions: `TABTAB_ISOLATION_NAMES` secret'ını oluştur (satır başına bir ad; kendi işletim sistemi kullanıcı adını da ekle).
2. Yerelde aynı içerikle `.isolation-names.local` oluştur (`chmod 600`). Dosya gitignore'dadır; git worktree'lerde `TABTAB_ISOLATION_NAMES_FILE` ile göster.
3. Branch protection: `isolation-gate` kontrolünü `main`, `test` ve `dev` için zorunlu yap. Settings, Actions: "Require approval for all outside collaborators".
4. Birleşmeden önce gerçek listeyle bir kez `node scripts/isolation-gate.mjs --strict` koş.

## CI

`.github/workflows/isolation.yml` her push ve PR'da (`main`, `test`, `dev`) kapıyı `--strict` ile koşar. Fork PR'da secret verilmez, liste olmadığından kapı kırmızıdır; bu tasarım gereğidir.

## Dış katkı yolu

Dış katkıcı PR'ında kapı kırmızı kalır. Bakımcı değişikliği inceler, kapıyı listeyle yerelde koşar, temizse dalı ana repoya iter; kontrol orada koşar.

## Yerel kullanım

`npm run isolation:check` listesiz uyarı verir ve genel kuralları koşar; `npm run verify:quick` bunu içerir. Listeyle tam kontrol: `node scripts/isolation-gate.mjs --strict`.

İsteğe bağlı pre-push örneği (repo kurmaz, klon başına elle eklenir ve atlanabilir; asıl güvence CI'dır):

```sh
#!/bin/sh
node scripts/isolation-gate.mjs --strict
```

## Kalan risk

Commit ve PR metni taranmaz. İkili ya da 5 MB üstü dosya içeriği, satıra bölünmüş ad ve `/` ya da `:` ile bölünmüş ad yakalanmaz.
