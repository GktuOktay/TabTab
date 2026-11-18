/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `mock` (varsayılan) | `http` - veri kaynağı (spec-0001 §12.1). */
  readonly VITE_DATA_SOURCE?: 'mock' | 'http'
  /** API taban adresi (varsayılan `/api/v1`). */
  readonly VITE_API_BASE?: string
}
