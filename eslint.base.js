import js from '@eslint/js'
import tseslint from 'typescript-eslint'

// Ortak ESLint tabanı + paket sınır kuralları (spec-0001 §5).
// Her çalışma alanı kendi eslint.config.js'inde `base(...)` çağırır.

const NODE_BUILTINS = 'node:*'

/** Yalnız göreli import ve izinli paketler; gerisi yasak. */
function allowOnly(allowed, message) {
  const names = allowed.map((a) => a.replace(/[/.]/g, '\\$&')).join('|')
  const tail = names ? `|(${names})(/|$)` : ''
  return [{ regex: `^(?!\\.{1,2}(/|$)${tail}).`, message }]
}

export const boundaries = {
  // domain: saf TS. Hiçbir pakete, React'e, Node'a bağımlı olamaz (tek istisna @noble/hashes).
  domain: allowOnly(
    ['@noble/hashes'],
    'packages/domain saf olmalı: yalnız göreli import ve @noble/hashes (React, Node, workspace paketleri yasak).',
  ),
  // api-contract: yalnız zod.
  apiContract: allowOnly(['zod'], 'packages/api-contract yalnız zod import edebilir.'),
  // server: web, React yasak.
  server: [
    { group: ['@tabtab/web', '@tabtab/web/*', '**/apps/web/**'], message: 'apps/server apps/web import edemez.' },
    { group: ['react', 'react-dom', 'react/*', 'react-dom/*', 'react-router*'], message: 'apps/server React import edemez.' },
  ],
  // web: server ve sunucu tarafı paketleri yasak; domain ve api-contract serbest.
  web: [
    { group: ['@tabtab/server', '@tabtab/server/*', '**/apps/server/**'], message: 'apps/web apps/server import edemez.' },
    { group: ['fastify', '@fastify/*', 'better-sqlite3', 'drizzle-orm', 'drizzle-orm/*', NODE_BUILTINS], message: 'apps/web sunucu/Node paketlerini import edemez.' },
  ],
}

/** @param {{ patterns: Array<object>, extra?: Array<object>, globals?: object, files?: string[] }} o */
export function base({ patterns, extra = [], globals = {}, files = ['**/*.{ts,tsx}'] }) {
  return tseslint.config(
    { ignores: ['dist', 'node_modules', 'coverage'] },
    {
      extends: [js.configs.recommended, ...tseslint.configs.recommended],
      files,
      languageOptions: { ecmaVersion: 2023, globals },
      rules: {
        '@typescript-eslint/no-explicit-any': 'error',
        'no-console': ['error', { allow: ['warn', 'error'] }],
        'no-restricted-imports': ['error', { patterns }],
      },
    },
    ...extra,
  )
}
