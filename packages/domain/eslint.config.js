import { base, boundaries } from '../../eslint.base.js'

export default [
  ...base({
    patterns: boundaries.domain,
    extra: [
      {
        // testler vitest kullanabilir
        files: ['test/**', 'vitest.config.ts'],
        rules: { 'no-restricted-imports': 'off' },
      },
    ],
  }),
]
