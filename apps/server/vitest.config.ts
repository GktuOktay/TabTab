import { defineConfig } from 'vitest/config'

// CLI/yedek testleri alt süreç başlatır; makine yük altındayken 5 sn varsayılanı yetmiyor.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 30_000 } })
