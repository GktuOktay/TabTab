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
      // T-33 / spec-0001 §11: sıkı CSP (style-src 'self'). Satır içi style yok; dinamik değerler ui/dyn.ts (CSSOM + CSS değişkeni) ile.
      // eslint-plugin-react yok (yeni bağımlılık yasak): react/forbid-dom-props yerine no-restricted-syntax (DOM ve bileşen prop'u).
      {
        files: ['src/**/*.{ts,tsx}'],
        ignores: ['**/*.test.{ts,tsx}'],
        rules: {
          'no-restricted-syntax': [
            'error',
            { selector: "JSXAttribute[name.name='style']", message: "Satır içi style yasak (CSP style-src 'self'): sınıf ya da dyn() (ui/dyn.ts) kullan." },
            { selector: "JSXSpreadAttribute > ObjectExpression Property[key.name='style']", message: 'style prop yasak (CSP).' },
          ],
        },
      },
      // UI denetimi (2026-11-28): ui/ dışında çıplak input/select/textarea yok; ui/Form'daki Input, Select, Combobox, Checkbox, Toggle, FileInput kullanılır.
      // Meşru istisna (ör. mono editör) için satır başına `eslint-disable-next-line no-restricted-syntax -- gerekçe`.
      // Bu blok yukarıdakini ui/ ve test dışı dosyalar için ezer; style kuralları burada da yinelenir.
      {
        files: ['src/**/*.{ts,tsx}'],
        ignores: ['**/*.test.{ts,tsx}', 'src/ui/**'],
        rules: {
          'no-restricted-syntax': [
            'error',
            { selector: "JSXAttribute[name.name='style']", message: "Satır içi style yasak (CSP style-src 'self'): sınıf ya da dyn() (ui/dyn.ts) kullan." },
            { selector: "JSXSpreadAttribute > ObjectExpression Property[key.name='style']", message: 'style prop yasak (CSP).' },
            { selector: "JSXOpeningElement[name.type='JSXIdentifier'][name.name=/^(input|select|textarea)$/]", message: 'Çıplak <input>/<select>/<textarea> yasak: ui içindeki Input, Textarea, Select, Combobox, Checkbox, Radio, Toggle, FileInput, DatePicker kullanın.' },
          ],
        },
      },
      // T-28 / spec-0001 §12.1: taşınan modüllerde bileşenler `useStore`'u doğrudan import edemez; veri `src/data` kancalarıyla gelir
      // (mock: store, http: TanStack Query). B2 ekranları (sohbet, belge, diyagram, git, ajan işleri) kapsam dışıdır ve mock'ta kalır.
      {
        files: [
          'src/features/issues/**/*.{ts,tsx}',
          'src/features/questions/**/*.{ts,tsx}',
          'src/features/dashboard/**/*.{ts,tsx}',
          'src/features/specs/{SpecDetailPage,SpecsListPage,ApprovalsPage,SignModal,parts,scoped,SpecBody}.tsx',
          'src/features/work/PlanPage.tsx',
          'src/features/auth/**/*.{ts,tsx}',
          'src/app/**/*.{ts,tsx}',
          'src/ui/**/*.{ts,tsx}',
        ],
        ignores: ['**/*.test.{ts,tsx}'],
        rules: {
          'no-restricted-imports': [
            'error',
            {
              patterns: [
                ...boundaries.web,
                { group: ['**/mocks/store'], importNamePattern: '^useStore$', message: "useStore doğrudan import edilemez: src/data kancalarını (useQuestions, useActions, ...) kullanın (spec-0001 §12.1)." },
              ],
            },
          ],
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
