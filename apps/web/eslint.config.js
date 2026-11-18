import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { base, boundaries } from '../../eslint.base.js'

export default [
  ...base({
    patterns: boundaries.web,
    globals: globals.browser,
    extra: [
      {
        files: ['**/*.{ts,tsx}'],
        plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
        rules: {
          ...reactHooks.configs.recommended.rules,
          'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
        },
      },
      // test/yapılandırma dosyaları Node import edebilir
      {
        files: ['**/*.test.{ts,tsx}', 'src/test/**', 'vite.config.ts'],
        rules: { 'no-restricted-imports': ['error', { patterns: boundaries.web.slice(0, 1) }] },
      },
    ],
  }),
]
