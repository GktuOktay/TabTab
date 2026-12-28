import globals from 'globals'
import { base, boundaries } from '../../eslint.base.js'
import tabtab from './eslint-rules/index.js'


const COOKIE_RULES = [
  { selector: "CallExpression[callee.property.name=/^(setCookie|clearCookie)$/]", message: 'Oturum çerezi yalnız auth/session-cookie.ts ile verilir/silinir (spec 0010 REQ-8).' },
  { selector: "Identifier[name='COOKIE_NAME']", message: 'COOKIE_NAME kalktı: config.sessionCookie.name (spec 0010).' },
  { selector: "MemberExpression[property.name='cookies']", message: 'request.cookies okunmaz: sessionCandidates(request.headers, config.sessionCookie.name) (spec 0010).' },
  { selector: "MemberExpression[property.name='cookie']", message: 'Ham cookie başlığı yalnız sessionCandidates/hasSessionCookie çağrısına verilir (spec 0010).' },
  { selector: "MemberExpression[computed=true][property.value='cookie']", message: 'Ham cookie başlığı yalnız sessionCandidates/hasSessionCookie çağrısına verilir (spec 0010).' },
  { selector: "CallExpression[callee.property.name='header'][arguments.0.value=/^set-cookie$/i]", message: 'Set-Cookie başlığı elle yazılmaz: auth/session-cookie.ts (spec 0010 REQ-8).' },
]

export default [
  ...base({ patterns: boundaries.server, globals: globals.node }),
  // Spec 0031 Ek D: tür bilgili unutulan `await` kuralları. Başka blok bu adları yinelemez.
  {
    files: ['src/**/*.ts', 'test/**/*.ts'],
    languageOptions: { parserOptions: { project: './tsconfig.lint.json', tsconfigRootDir: import.meta.dirname } },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    plugins: { tabtab },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/return-await': ['error', 'error-handling-correctness-only'],
      'tabtab/promise-handled': 'error',
      'no-restricted-properties': ['error', { property: 'enterWith', message: 'AsyncLocalStorage.enterWith yasak: als.run kullanın (spec 0031 Ek D).' }],
    },
  },
  // Spec 0010 AC-9: çerez verme/silme/okuma tek yerde. Düz yapılandırmada sonraki blok öncekini ezer: `src/work/**` bloğu kuralı yineler.
  {
    files: ['src/**/*.ts'],
    ignores: ['src/auth/session-cookie.ts'],
    rules: { 'no-restricted-syntax': ['error', ...COOKIE_RULES] },
  },
  // `session-cookie.ts` kipi yalnız yapılandırmadan alır: istek, protokol, ana makine, `cookie` paketi yasak.
  {
    files: ['src/auth/session-cookie.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "MemberExpression[object.name=/^(request|req)$/]", message: 'session-cookie.ts istek okumaz (spec 0010 REQ-8).' },
        { selector: "MemberExpression[property.name=/^(protocol|hostname|host|origin)$/]", message: 'session-cookie.ts protokol/ana makine okumaz (spec 0010 REQ-8).' },
        { selector: "Literal[value=/^x-forwarded-/i]", message: 'session-cookie.ts x-forwarded-* okumaz (spec 0010 REQ-8).' },
        { selector: "MemberExpression[computed=true][property.value=/^(host|origin|protocol|hostname|x-forwarded-.*|forwarded)$/i]", message: 'session-cookie.ts hesaplanmış host/x-forwarded-* okuması yapmaz (spec 0010 REQ-8).' },
      ],
      'no-restricted-imports': ['error', { patterns: [...boundaries.server, { group: ['cookie', '@fastify/cookie'], message: 'session-cookie.ts cookie paketi import etmez (spec 0010).' }] }],
    },
  },
  // T-15 (§20.7): görünürlük süzgeci repository düzeyindedir. Çekirdek kaynak servisleri SQL yazamaz; sorgular yalnız
  // `src/work/repo.ts` içinde ve `Scope` parametresiyle yazılır (süzgeçsiz sorgu yalnız `system` kapsamıyla).
  {
    files: ['src/work/**/*.ts'],
    ignores: ['src/work/repo.ts'],
    plugins: { tabtab },
    rules: {
      'tabtab/no-data-layer-call': 'error',
      'no-restricted-syntax': [
        'error',
        ...COOKIE_RULES,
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
