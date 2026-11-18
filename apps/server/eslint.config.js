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
]
