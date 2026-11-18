# T-1 notları

## OpenAPI üretici: zod 4 desteği (KC-8, V-7)

Aday: `@asteasolutions/zod-to-openapi`. npm kayıt verisiyle (2026-11-18) doğrulandı; kurulmadı, çalıştırılmadı.

- Güncel sürüm 9.1.0 (son değişiklik 2026-07-19), MIT, tek bağımlılık `openapi3-ts ^4.6.0`.
- `peerDependencies: { "zod": "^4.0.0" }`. 8.0.0'dan beri zod 4 peer; zod 3 desteği 7.x'te kalır. Yani zod 4 destekli.
- zod 4 güncel: 4.6.7. `z.toJSONSchema` zod 4'te yerleşik (MCP araç şemaları için ayrı `zod-to-json-schema` gerekmez, KC-5).
- MCP SDK `@modelcontextprotocol/sdk` 1.32.2 peer `zod ^3.25 || ^4.0`; zod 4 aralığında.
- OpenAPI 3.1: kütüphane `OpenApiGeneratorV31` sunar (spec §5 `openapi.ts` 3.1 üretir).
- Karar: kütüphane kullanılır (B1'de `packages/api-contract` kurulumu). Kurulumda tam sürüm sabit (9.1.0). Elle birleştirici gerekmez.
- Açık: B1'de ilk şema üretimiyle (ULID, discriminated union, `.openapi()` genişletmesi) duman testi yazılmalı; bu not paket meta verisine dayanır, çalışma doğrulaması değildir.

## Diğer

- `better-sqlite3` 13.2.0 `engines.node >=22`; Node 24 ikilisi bağımlılık eklendiğinde (T-4/T-6) doğrulanacak. T-1'de henüz bağımlılık yok; CI'da `npm rebuild better-sqlite3` hazır.
- Yerel Node 26.13.1; repo `engines` `>=24 <25` (uyarı verir, engelleme yok). CI `.nvmrc` ile Node 24.
- Bağımlılıklar tam sürüme sabitlendi (`^` yok); `@types/node` 24.19.2'ye indirildi (Node 24 ile eşleşir).
- Çalışma alanı paketleri `dist` üzerinden tüketilir (`exports` -> `dist`); web henüz bu paketleri import etmiyor. İlk import eden görev (T-2) web `tsconfig.app.json`'a proje referansı ve Vite alias'ı eklemeli.
- Actions şu an etiketle (`@v4`); §20.12 SHA sabitleme ister, ağ gerektiği için işaretlendi.
- `eslint.base.js` sınırlar: domain yalnız göreli import + `@noble/hashes`; api-contract yalnız `zod`; server -> web/React yasak; web -> server/fastify/better-sqlite3/Node yasak.
- Web test dosyaları (src/test, *.test.*) Node import edebilir.
