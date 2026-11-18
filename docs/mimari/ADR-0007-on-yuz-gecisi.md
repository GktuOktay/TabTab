# ADR-0007: Ön yüzün mock store'dan API'ye geçişi

- Durum: Önerildi (taslak) · Tarih: 2026-11-18 · Bağlam belgesi: [backend-mimarisi.md](backend-mimarisi.md)

## Bağlam
Ekranlar zustand store eylemlerini çağırıyor; kural testleri store üzerinde. Geçiş ekranları ve testleri bozmamalı.

## Karar (öneri)
1. Kurallar `packages/domain`'e çıkar; store onu kullanır; testler aynı kalır.
2. `Repo` arayüzü: `MockRepo` (mevcut state) ve `HttpRepo` (fetch, ETag/If-Match, problem+json → mevcut başarısızlık dönüşleri).
3. Store eylem imzaları korunur, dönüşler Promise olur; `as?` HTTP'de yok sayılır.
4. Sunucu durumu TanStack Query'de; zustand yalnız oturum durumu.
5. SSE olayları sorgu önbelleğini günceller.
6. Kural testleri hem `domain`'de hem API contract testinde koşar; bileşen testleri `MockRepo` ile; `HttpRepo` MSW ile.
7. `VITE_REPO=http|mock` bayrağıyla modül modül geçiş.

## Alternatifler
Store'u tamamen kaldırıp ekranları react-query'ye yeniden yazmak (geniş değişiklik, test kaybı); store içinde fetch (önbellek ve yeniden doğrulama elle).
