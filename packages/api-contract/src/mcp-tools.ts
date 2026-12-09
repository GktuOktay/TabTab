/** Bir MCP aracının yetki kılavuzu satırı (spec-0012). Katalog `apps/server/scripts/gen-mcp-tools.mjs` ile üretilir. */
export interface McpToolRow {
  name: string
  title: string
  /** Domain `ACTIONS` anahtarı. */
  action: string
  write: boolean
  /** Tek kapsam `write:issues`; kapı: `gate:a|gate:b|gate:c` (herhangi biri) ya da `gate:*` (girdideki kapı). */
  scope: string
}
