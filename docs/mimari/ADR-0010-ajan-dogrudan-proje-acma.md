# ADR-0010: Ajanın MCP ile doğrudan proje açması

- Durum: Kabul edildi (Accepted) · Tarih: 2026-12-05
- Değiştirir: ADR-0003 (kısmen: ajan proje açma)
- İlgili: ADR-0002, ADR-0004, ADR-0008 · Tasarım: [ajan-dogrudan-proje-acma-2026-12-05.md](../architecture/tasarim/ajan-dogrudan-proje-acma-2026-12-05.md)

## Bağlam
CEO kararı 2026-12-05: ajan proje açabilmeli (kota 3 proje/24 saat, kill switch varsayılanı `auto`). Bugün `create_project` yalnız zarf onayı açar (WP-10/F-29). ADR-0003 proje açmayı CEO eylemi sayar.

## Karar (öneri)
- Yeni kapsam `write:projects`. Hiçbir varsayılan listeye girmez (Claude'u bağla sunucu ve web varsayılanı dışlar); CEO token oluştururken açıkça seçer. Yalnız `projects: '*'` token'a verilebilir (422 aksi halde).
- Yeni eylem `agentCreateProject: A('write:projects')`, yeni MCP aracı `create_project_direct`. `createProject` ve `initProject` CEO eylemi kalır.
- Açılış tek işlemde: proje + iskelet + iki plan taslağı + `agentCreateProject` denetim satırı (çapalı). Görünürlük `internal`. Depo bağlama yok.
- Dolu kod (arşivli ve alias dahil) 409; tekrar yalnız aynı idempotency anahtarıyla.
- Geri alma yalnız CEO: arşiv. Silme yok.
- Kill switch: `approval_policy` kind `agent_project_create` (yalnız genel kapsam), `auto` açık, `session`/`webauthn` kapalı. Ek kilit: token iptali.
- Kota: ajan kimliği başına 24 saatte 3 proje (CEO kararı: 3 proje).
- Kapsamı olmayan token'lar için `create_project` istek yolu aynen kalır.

## Alternatifler
`write:approvals` kapsamını kullanmak (her mevcut token sessizce yetki kazanır), istek zarfını `auto` onaylamak, token listesini açılışta genişletmek, ortam değişkeni kill switch. Gerekçeler tasarım belgesinde.

## Sonuçlar
- Her doğrudan açış denetimde iki satır (`agentCreateProject` çapalı + `createProject`), redler `denied`.
- Kod kalıcı tüketilir; kota bu yüzden zorunlu.
- `write:projects` enum'dan geri alınamaz; geri çıkış token iptali + kill switch.
