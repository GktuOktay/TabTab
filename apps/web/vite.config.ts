import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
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
    // Soğuk ilk render (tembel sayfa parçaları) tüm paket paralel koşarken 5 sn'yi aşabiliyor.
    testTimeout: 30_000,
  },
})
