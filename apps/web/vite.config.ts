import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// `npm run dev:http`: TABTAB_DEV_API verilirse /api (ve dev-login) yerel sunucuya vekillenir; Origin/Host olduğu gibi geçer.
const devApi = process.env.TABTAB_DEV_API

export default defineConfig({
  plugins: [react()],
  server: devApi ? { proxy: { '/api': { target: devApi }, '/dev': { target: devApi }, '/healthz': { target: devApi }, '/readyz': { target: devApi } } } : {},
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Çalışma alanı paketi doğrudan kaynaktan okunur (dist derlemesi gerekmez).
      '@tabtab/domain': fileURLToPath(new URL('../../packages/domain/src/index.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    // Tam paralel koşuda (yük altında) http-modu ekranları 5 sn varsayılanını aşabiliyor; asyncUtilTimeout ile uyumlu.
    testTimeout: 30_000,
  },
})
