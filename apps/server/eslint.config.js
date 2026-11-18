import globals from 'globals'
import { base, boundaries } from '../../eslint.base.js'

export default [
  ...base({ patterns: boundaries.server, globals: globals.node }),
  // T-15 (§20.7): görünürlük süzgeci repository düzeyindedir. Çekirdek kaynak servisleri SQL yazamaz; sorgular yalnız
  // `src/work/repo.ts` içinde ve `Scope` parametresiyle yazılır (süzgeçsiz sorgu yalnız `system` kapsamıyla).
  {
    files: ['src/work/**/*.ts'],
    ignores: ['src/work/repo.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.property.name='prepare']", message: 'Çekirdek kaynak servisleri SQL yazamaz; sorguyu repo.ts içinde Scope ile yazın (§20.7).' },
        { selector: "CallExpression[callee.property.name='exec']", message: 'Çekirdek kaynak servisleri SQL yazamaz; işlem sarmalayıcısı için core/tx.ts kullanın.' },
      ],
    },
  },
  // T-23 (§9.1, ADR-0003): MCP modülünün DB bağlantısı yoktur; yalnız servis katmanını (`Services`) çağırır.
  // `no-restricted-imports` kuralı yinelenir: düz yapılandırmada sonraki blok öncekini ezer.
  {
    files: ['src/mcp/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...boundaries.server,
            { group: ['drizzle-orm', 'drizzle-orm/*', 'better-sqlite3', '**/db/*', '**/db', '**/work/repo*', '**/audit/service*'], message: 'src/mcp veritabanına dokunamaz: servis katmanını (Services) kullanın (§9.1).' },
          ],
        },
      ],
    },
  },
]
