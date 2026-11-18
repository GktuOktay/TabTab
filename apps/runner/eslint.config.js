import globals from 'globals'
import { base, boundaries } from '../../eslint.base.js'

// Runner yalnız sözleşme paketini ve Node'u kullanır; sunucu/web/DB import edemez (yalnız HTTP ile konuşur).
export default base({
  patterns: [
    ...boundaries.server,
    { group: ['@tabtab/server', '@tabtab/server/*', '**/apps/server/**', 'better-sqlite3', 'drizzle-orm', 'fastify', '@fastify/*'], message: 'apps/runner sunucuya yalnız HTTP ile bağlanır.' },
  ],
  globals: globals.node,
})
