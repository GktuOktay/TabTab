import { defineConfig } from 'vitest/config'

// CLI/yedek testleri alt süreç başlatır; makine yük altındayken 5 sn varsayılanı yetmiyor.
// Bayat okuma bekçisi (spec-0031 Ek C): `setupFiles` izler, `globalSetup` STALE_GUARD=write çıktısını birleştirir.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 30_000, setupFiles: ['./test/db/stale-guard.ts'], globalSetup: ['./test/db/stale-guard.ts'] } })
