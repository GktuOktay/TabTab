# ADR-0005: Dağıtım, imzalı imaj ve güncelleme akışı

- Durum: Önerildi (taslak) · Tarih: 2026-11-18 · Bağlam belgesi: [backend-mimarisi.md](backend-mimarisi.md)

## Bağlam
N-1..N-1d, N-5: Compose, tek merkezden imzalı güncelleme, doğrulanamayan güncelleme kurulmaz, önce yedek, başarısızsa geri dönüş, veri yerel.

## Seçenekler
| Seçenek | Artı | Eksi |
|---|---|---|
| **GHCR + cosign keyless (Sigstore), digest sabitleme** | Ücretsiz, GitHub Actions ile doğal, SBOM/provenance | Rekor şeffaflık kaydına imza girdisi (yalnız imaj meta, veri değil) |
| GHCR + cosign anahtarlı | Çevrimdışı doğrulama | Anahtar yönetimi |
| Kendi registry | Tam denetim | İşletme yükü |
| Watchtower ile otomatik çekme | Kolay | Doğrulama ve yedek adımı yok |

## Karar (öneri)
GHCR + cosign keyless; güncelleyici sabit `--certificate-identity` ve issuer ile doğrular. `./stack update tabtab`: doğrula → salt okur mod → `VACUUM INTO` yedek + bütünlük kontrolü → migration (işlem içinde, genişlet-daralt) → başlat → `/readyz` + duman testi (60 sn) → başarısızsa eski digest + yedekten geri yükleme → bildirim. Günlük yedek 14 gün + 8 hafta; geri yükleme CI'da denenir. Telemetri yok.

## Sonuçlar
Ön yüz paketi imajın içinde; çalışma zamanı enjeksiyonu yok (N-3). Merkezi kaynak sorusu (isterler §7 açık 3) bu ADR ile cevaplanmış önerisidir.
