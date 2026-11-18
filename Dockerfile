# syntax=docker/dockerfile:1.7
# TabTab imajı (spec-0001 §11.4, §20.12). Tek imza yüzeyi: sunucu + ön yüz bu imajdadır.
# Derleme bağlamı depo kökü: docker build -f Dockerfile .

ARG NODE_IMAGE=node:24-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54

# ---- Bağımlılıklar: üretim (yalnız sunucu çalışma alanı ve bağımlılıkları) ----
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/domain/package.json packages/domain/
COPY packages/api-contract/package.json packages/api-contract/
# Yaşam döngüsü betikleri kapalı (§20.12). better-sqlite3 geldiğinde (T-7) yalnız o paket için
# `npm rebuild better-sqlite3` buraya eklenir; bookworm-slim glibc ikilisi gerektirir (A-5 kurul notu).
RUN npm ci --omit=dev --ignore-scripts -w apps/server

# ---- Derleme: tüm çalışma alanları + ön yüz ----
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY apps ./apps
COPY packages ./packages
RUN npm ci --ignore-scripts && npm run build

# ---- Çalışma zamanı ----
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    TABTAB_WEB_DIR=/app/apps/web/dist \
    TABTAB_DATA_DIR=/data \
    PORT=3000
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/packages/domain/package.json ./packages/domain/package.json
COPY --from=build /app/packages/domain/dist ./packages/domain/dist
COPY --from=build /app/packages/api-contract/package.json ./packages/api-contract/package.json
COPY --from=build /app/packages/api-contract/dist ./packages/api-contract/dist
COPY --from=build /app/apps/server/package.json ./apps/server/package.json
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist

# Adlandırılmış hacim ilk bağlamada bu sahipliği miras alır; root olmayan kullanıcı yazabilir.
# Uygulama dosyaları root'a ait ve salt okunur kalır (compose: read_only).
RUN mkdir -p /data /anchor-spool && chown 10001:10001 /data
USER 10001:10001
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

CMD ["node", "apps/server/dist/main.js"]
