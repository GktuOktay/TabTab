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

/* Kurtarma anahtarı metinleri (spec-0025; docs/kanit/0025-copy.md, harfi harfine). */

export const RK = {
  title: 'Kurtarma anahtarınız',
  purpose: 'Parolanızı unutursanız bu anahtarla yeni parola belirlersiniz. E-posta gönderilmez. Anahtarın süresi dolmaz, ama bir kez kullanılır; ardından yenisi verilir.',
  once: 'Anahtarı yalnız şimdi görebilirsiniz. Uygulama okunabilir hâlini saklamadığı için yeniden gösteremez.',
  keepHint: "Parola yöneticinize ya da güvenli bir yere kaydedin. Kaybederseniz Ayarlar > Güvenlik'ten, mevcut parolanızla yenisini oluşturun.",
  keyLabel: 'Kurtarma anahtarı',
  copy: 'Kopyala',
  download: 'İndir',
  copied: 'Kopyalandı.',
  copyFailed: 'Kopyalanamadı. Anahtarı seçip elle kopyalayın ya da indirin.',
  saved: 'Anahtarı sakladım',
  continue: 'Devam',
  fileName: (tarih: string) => `tabtab-kurtarma-anahtari-${tarih}.txt`,
  fileHeader: (tarih: string) =>
    `TabTab kurtarma anahtarı\nOluşturulma: ${tarih}\n\nParolanızı unutursanız giriş ekranındaki "Parolamı unuttum" sayfasında bu anahtarı girin.\nAnahtar bir kez kullanılır; kullanınca yenisi verilir. Bu dosyayı güvenli bir yerde saklayın.\n\nAnahtar:`,
} as const

export const FORGOT = {
  title: 'Parolanız değişti',
  done: 'Tüm oturumlar kapatıldı. Eski anahtar artık çalışmaz. Aşağıdaki yeni anahtarı saklayın, sonra yeni parolanızla giriş yapın.',
  toLogin: 'Girişe git',
  introKey: 'Sakladığınız kurtarma anahtarını ve yeni parolanızı yazın. E-posta gönderilmez.',
  /** `{komut}` bu iki parçanın arasına girer. */
  introCommandBefore: "Anahtarınız yoksa son çare: uygulamanın kurulu olduğu bilgisayarda Terminal'i açıp",
  introCommandAfter: 'komutunu çalıştırın. Bu komut şu anki parolanızı ve eski kurtarma anahtarınızı hemen geçersiz kılar, oturumları kapatır. Verdiği sıfırlama kodunu aynı alana yazın. Kod 10 dakika geçerlidir ve bir kez kullanılır.',
  secretLabel: 'Kurtarma anahtarı ya da sıfırlama kodu',
  secretShort: 'Kurtarma anahtarını ya da sıfırlama kodunu yazın.',
  rejected: 'Anahtar ya da kod kabul edilmedi. Yazdığınızı kontrol edip yeniden deneyin. Olmazsa yukarıdaki komutla yeni bir sıfırlama kodu alın.',
  noResponse: "Yanıt alınamadı; parolanız değişmiş olabilir. Önce yeni parolanızla giriş yapmayı deneyin. Girebilirseniz Ayarlar > Güvenlik'ten yeni anahtar oluşturun. Giremezseniz bu sayfada yeniden deneyin.",
} as const

export const SEC_KEY = {
  title: 'Kurtarma anahtarı',
  none: 'Henüz kurtarma anahtarınız yok. Parolanızı unutursanız kullanmak için mevcut parolanızla bir anahtar oluşturun.',
  create: 'Anahtar oluştur',
  created: (tarih: string) => `Oluşturulma: ${tarih}. Güvenlik nedeniyle anahtar yeniden gösterilemez.`,
  renew: 'Anahtarı yenile',
  replaceWarn: 'Yenilerseniz eski anahtar hemen çalışmaz olur. Kaybettiyseniz ya da başkasının gördüğünü düşünüyorsanız yenileyin.',
  loading: 'Yükleniyor…',
  loadError: 'Kurtarma anahtarı bilgisi alınamadı.',
  retry: 'Yeniden dene',
  pwRequired: 'Mevcut parolanızı girin.',
  noResponse: 'Yanıt alınamadı; size gösterilemeyen yeni bir anahtar oluşturulmuş olabilir. Bu durumda varsa eski anahtarınız artık çalışmaz. Anahtarı burada yeniden oluşturun.',
  forgotHint: 'Parolanızı unutursanız giriş ekranındaki "Parolamı unuttum" sayfasında kurtarma anahtarınızı kullanın.',
} as const
