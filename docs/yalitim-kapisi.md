# Yalıtım kapısı

Kapı (`scripts/isolation-gate.mjs`), repoda izlenen her dosyayı tarar. Repo yalnız kaynak koddur; bağlı projeler yerelde yaşar.

- `path`: yasak dizinler (`specs/`, `docs/kanit/`, `.agency/`, `demo/` ve benzerleri).
- `file`: yasak dosya türleri (`.env`, `*.db`, `*.sqlite*`, `*.dump`, `*.sql.gz`, migrations dışında `*.sql`, `.isolation-names*`).
- `name`: yerel, isteğe bağlı ad listesindeki bir ad yol bölümünde ya da dosya satırında geçerse.

Kapı hiçbir çıktıya ad, ad biçimi ya da satır içeriği yazmaz. Çıktı biçimi: `yol:satır kural=name liste#N`; adı yolda geçen bölüm `[#N]` olur. Yol (`path`, `file`) ve yol bölümü ad ihlallerinde satır numarası yazılmaz; ihlaller stderr'e gider. Çıkış kodları: 0 temiz, 1 ihlal, 2 yapılandırma hatası, 3 `--strict` ve liste yok.

## CI

`.github/workflows/isolation.yml` her push ve PR'da (`main`, `test`, `dev`) kapıyı sabit kurallarla (`path`, `file`) koşar. CI'da ad listesi ve secret yoktur; fork PR dahil herkes aynı sonucu görür.

## Yerel ad listesi (isteğe bağlı)

`name` kuralı yalnız yerelde koşar. Öncelik sırası: `TABTAB_ISOLATION_NAMES` ortam değişkeni, sonra `TABTAB_ISOLATION_NAMES_FILE` ile gösterilen dosya, sonra `<repo kökü>/.isolation-names.local` (gitignore'dadır; git worktree'lerde `TABTAB_ISOLATION_NAMES_FILE` ile göster). Boş değer "liste yok" sayılır; listesiz koşuda uyarı verilir ve sabit kurallar koşar. Listeyi zorunlu kılmak için `--strict` kullan: liste yoksa çıkış 3.

Biçim: satır başına bir ad; harf, rakam, boşluk, `.`, `-`, `_`; 4-64 karakter; `#` yorum. 4-7 karakterli ad kelime sınırıyla eşleşir; sonuna ` *` eklenirse alt dize olarak eşleşir; 8 ve üstü her zaman alt dizedir.

## CEO adımı

Branch protection'da `isolation-gate` kontrolünü `main`, `test` ve `dev` için zorunlu yap. Settings, Actions: "Require approval for all outside collaborators" (dış katkıcıların iş akışları onayla koşsun).

## Yerel kullanım

`npm run isolation:check` sabit kuralları koşar (liste varsa onu da); `npm run verify:quick` bunu içerir. Listeyle tam kontrol: `node scripts/isolation-gate.mjs --strict`.

İsteğe bağlı pre-push örneği (repo kurmaz, klon başına elle eklenir ve atlanabilir; asıl güvence CI'dır):

```sh
#!/bin/sh
node scripts/isolation-gate.mjs --strict
```

## Kalan risk

Elle yazılmış gerçek bir proje adı örnek veride, testte ya da belgede CI'da yakalanmaz; yalnız yerel liste yakalar. Commit ve PR metni taranmaz. İkili ya da 5 MB üstü dosya içeriği, satıra bölünmüş ad ve `/` ya da `:` ile bölünmüş ad yakalanmaz.
