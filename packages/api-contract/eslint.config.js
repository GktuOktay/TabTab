import { base, boundaries } from '../../eslint.base.js'

export default [
  ...base({
    patterns: boundaries.apiContract,
    extra: [{ files: ['test/**', 'vitest.config.ts'], rules: { 'no-restricted-imports': 'off' } }],
  }),
]
