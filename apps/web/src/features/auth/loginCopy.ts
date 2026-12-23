/** /giris panel ve altlık metinleri (ux-writer destesi docs/copy/0017-copy.md; i18n kütüphanesi yok, metinler sabit). */
export const COPY = {
  panelLabel: 'Dört adım (soru, karar, spec, iş) sırayla ilerler; iş ancak spec imzalanınca başlar.',
  panelTitle1: 'Ajanlar çalışır.',
  panelTitle2: 'Kararı siz verirsiniz.',
  panelText: "Soru, karar, spec ve iş tek zincirde ilerler. İmzasız spec'in işi başlamaz.",
  step1Title: 'Soru',
  step1Sub: 'Ajan sorar.',
  step2Title: 'Karar',
  step2Sub: 'Siz karar verirsiniz.',
  step3Title: 'Spec',
  step3Sub: 'Siz imzalarsınız.',
  step4Title: 'İş',
  step4Sub: 'Ajan uygular.',
  or: 'ya da',
  footLocal: 'Bu masa kendi makinenizde çalışır.',
} as const

/** Parola sıfırlama komutu: kök kurulum (`docker compose`) ve `./stack` kurulumu. */
export const RESET_CMD_DOCKER = 'docker compose exec tabtab node apps/server/dist/cli.js reset-password'
export const RESET_CMD_STACK = './stack tabtab reset-password'
