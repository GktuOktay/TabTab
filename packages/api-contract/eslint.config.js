import { base } from '../../eslint.base.js'

// api-contract: göreli import, zod ve zod-to-openapi (OpenAPI üretimi, spec §8 / T-5).
const allowed = ['zod', '@asteasolutions/zod-to-openapi'].map((a) => a.replace(/[/.]/g, '\\$&')).join('|')
const patterns = [{ regex: `^(?!\\.{1,2}(/|$)|(${allowed})(/|$)).`, message: 'packages/api-contract yalnız zod ve @asteasolutions/zod-to-openapi import edebilir.' }]

export default [
  ...base({
    patterns,
    extra: [{ files: ['test/**', 'vitest.config.ts'], rules: { 'no-restricted-imports': 'off' } }],
  }),
]
