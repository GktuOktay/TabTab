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
# Yaşam döngüsü betikleri kapalı (§20.12). better-sqlite3 paketle gelen ön derlenmiş ikiliyi (prebuilds/) yükler; yüklenemezse
# kaynaktan derleme için araçlar bu geçici aşamada kurulur (çalışma imajına girmez).
RUN npm ci --omit=dev --ignore-scripts -w apps/server \
 && { node -e "new (require('better-sqlite3'))(':memory:').close()" \
      || { apt-get update && apt-get -o Acquire::Retries=5 install -y --no-install-recommends python3 make g++ \
           && rm -rf /var/lib/apt/lists/* \
           && npm rebuild better-sqlite3 -w apps/server --build-from-source; }; }

# ---- Derleme: tüm çalışma alanları + ön yüz ----
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY apps ./apps
COPY packages ./packages
# Yardım kılavuzları ön yüze derleme sırasında girer (apps/web/src/features/help/guides.ts, Vite ?raw).
COPY docs/kilavuz ./docs/kilavuz
# Üretim ön yüzü gerçek sunucuya bağlanır; bu olmadan Vite örnek (mock) veriyle derler.
ENV VITE_DATA_SOURCE=http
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
# Migration SQL ve triggers.sql (§14.1): dist/db'den ../../migrations olarak çözülür.
COPY --from=build /app/apps/server/migrations ./apps/server/migrations
COPY --from=build /app/apps/web/dist ./apps/web/dist
# Ajan kiti şablonları (agentkit/service.ts: dist/agentkit'ten ../../../../templates/agent).
COPY templates/agent ./templates/agent

# Şifreli yedek için `age` (§14.2, T-8b).
RUN apt-get update && apt-get -o Acquire::Retries=5 install -y --no-install-recommends age \
 && rm -rf /var/lib/apt/lists/*

# Adlandırılmış hacim ilk bağlamada bu sahipliği miras alır; root olmayan kullanıcı yazabilir.
# Uygulama dosyaları root'a ait ve salt okunur kalır (compose: read_only).
RUN mkdir -p /data /anchor-spool /anchors /backups && chown 10001:10001 /data /backups /anchor-spool /anchors
USER 10001:10001
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

CMD ["node", "apps/server/dist/main.js"]

# ---- Runner (spec-0007): ajan CLI'siyle birlikte. Ayrı hedef: `docker build --target runner` ----
FROM ${NODE_IMAGE} AS runner-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/runner/package.json apps/runner/
COPY packages/api-contract/package.json packages/api-contract/
RUN npm ci --omit=dev --ignore-scripts -w apps/runner

FROM ${NODE_IMAGE} AS runner
ARG CLAUDE_CODE_VERSION=2.1.329
ENV NODE_ENV=production HOME=/home/agent TABTAB_WORKDIR=/work TABTAB_RUNNER_STATE_DIR=/state TABTAB_TOKEN_FILE=/state/agent.token
# Yansı geçici hata verebilir (403/zaman aşımı): paket kurulumu birkaç kez denenir.
RUN for i in 1 2 3 4 5; do apt-get update && apt-get install -y --no-install-recommends git ca-certificates openssh-client bash && break; sleep 5; done \
 && command -v git \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g --ignore-scripts=false @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} \
 && npm cache clean --force
WORKDIR /app
COPY --from=runner-deps /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/packages/api-contract/package.json ./packages/api-contract/package.json
COPY --from=build /app/packages/api-contract/dist ./packages/api-contract/dist
COPY --from=build /app/apps/runner/package.json ./apps/runner/package.json
COPY --from=build /app/apps/runner/dist ./apps/runner/dist
COPY deploy/container/runner-entrypoint.sh /usr/local/bin/runner-entrypoint
RUN mkdir -p /work /state /home/agent && chown 10003:10003 /work /state /home/agent
USER 10003:10003
WORKDIR /work
ENTRYPOINT ["/usr/local/bin/runner-entrypoint"]

# ---- Çapa toplayıcı sidecar'ı: deploy/container/anchor-collect.sh ----
FROM alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f AS anchor
RUN apk add --no-cache bash jq coreutils
COPY deploy/container/anchor-collect.sh /usr/local/bin/anchor-collect
USER 10002:10002
ENTRYPOINT ["/usr/local/bin/anchor-collect"]

# ---- Varsayılan hedef: sunucu (release iş akışı --target vermeden derler; bu satır SON aşama kalmalı) ----
FROM runtime AS server
