# ADR-0017: Günlük kota ajan kimliğine bağlıdır; TabTab para tavanı koymaz

- Durum: Kabul (Accepted) · Tarih: 2026-12-30
- İlgili: ADR-0003 (ajan sınırı ve MCP), ADR-0013 (yerleşik çalıştırıcı kaldırıldı), ADR-0014 (veri katmanı) · Spec: 0041

## Bağlam
Kart token başına harcama tavanı istiyordu. TabTab model çağırmaz; yerleşik çalıştırıcı 0029 ile kaldırıldı. Harcama verisi TabTab'a hiç gelmez. Dakikalık sınırlar gün boyu süren döngüyü durdurmaz.

## Karar
Her ajan kimliğine isteğe bağlı günlük istek ve günlük yazma sınırı konur.

- Gün UTC'dir. Varsayılan sınırsızdır.
- Yazma, işlemin içinde sayılır; istek bellekte sayılıp aralıklı yazılır.
- Kota reddi geçici bir 429'dur, token'ı duraklatmaz.

## Elenen seçenekler
- Token başına kota.
- Kayan 24 saat.
- Her istekte veritabanı yazımı.
- Ajan bildirimine dayanan harcama sayımı: ajanın kendi beyanı sınır olamaz.

## Sonuçlar
- Yeni token kotayı sıfırlamaz.
- Aynı kimliği paylaşan işler kotayı da paylaşır; ayrı kota isteyen rol için ayrı ajan açılır.
- İstek sayacı tek süreç varsayar.
- Para tavanı model sağlayıcısının hesabında konur.
- Şema eklemelidir; eski sürüm yeni veriyi açmaz, geri dönüş yedekledir.
- Yazma kotası veri katmanındaki `charge` adımıyla uygulanır; ikinci bir veri katmanı (PostgreSQL) bu adımı uygulamadan kota orada etkin sayılmaz.
