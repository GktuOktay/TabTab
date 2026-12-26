// Sihirbaz metinleri (Türkçe). Sunucu yalnız durum tutar; açıklama, "neden gerekli" ve ipuçları burada.
// Tür dosyası (setupApi.ts) zod ister; burada yalnız dize kimlikleri kullanılır ki ana pakete zod girmesin.

export type StepKey = 'admin' | 'ortam' | 'yedek' | 'proje' | 'ajan' | 'bildirim' | 'aktarim' | 'penpot' | 'runner' | 'bitti'

export interface StepInfo {
  title: string
  /** Menüde kısa ad. */
  short: string
  /** Bu adım ne yapar. */
  what: string
  /** "Neden gerekli". */
  why: string
}

/** Gerekli kurulum adımları bitince yazılır; sonraki yüklemelerde durum sorgusu gitmez (sayfa başına istek bütçesi). */
export const SETUP_DONE_KEY = 'tabtab-kurulum-tamam'

/** Sihirbaz ipuçları uygulama içi yardım sayfasına bağlanır (çapalar docs/kilavuz/*.md başlıklarıdır; setup.test.tsx doğrular). */
export const GUIDE = '/yardim/kurulum'
export const GUIDE_DATA_IMPORT = '/yardim/gecis#hazirlik'

export const STEP_ORDER: StepKey[] = ['admin', 'ortam', 'yedek', 'proje', 'ajan', 'bildirim', 'aktarim', 'penpot', 'runner', 'bitti']

/** Ekranlar: çekirdek akış (hos → admin → yedek → bitti) + "Sonraki adımlar" + isteğe bağlı ek sihirbazlar (`?s=`). */
export type ScreenKey = 'hos' | 'admin' | 'yedek' | 'bitti' | 'sonraki' | 'proje' | 'ajan' | 'bildirim' | 'ortam' | 'runner'
export const CORE_FLOW = ['hos', 'admin', 'yedek', 'bitti'] as const
/** Ek sihirbaz ekranları (Sonraki adımlar kartlarından açılır); `aktarim` ve `penpot` kendi rotalarındadır. */
export const FOLLOW_UP: ScreenKey[] = ['proje', 'ajan', 'bildirim', 'ortam', 'runner']
export const ROUTE_IMPORT = '/baslangic/aktarim'
export const ROUTE_PENPOT = '/baslangic/penpot'
export const NEXT_URL = '/baslangic?s=sonraki'

/** Sunucuda kurulum kodunu okuma komutları (kod sunucu günlüğünde ve veri hacmindeki `setup-code.txt` dosyasındadır). */
export const CODE_CMD_LOGS = `./stack tabtab logs tabtab | grep 'kurulum kodu'`
export const CODE_CMD_FILE = './stack tabtab setup-code'
export const CODE_CMD_DOCKER_LOGS = `docker compose logs tabtab | grep 'kurulum kodu'`
export const CODE_CMD_DOCKER_FILE = 'docker compose exec tabtab cat /data/setup-code.txt'

export const STEPS: Record<StepKey, StepInfo> = {
  admin: {
    title: 'Süper admin oluştur',
    short: 'Süper admin',
    what: 'Bir kullanıcı adı ve parola seçin; hepsi bu. Bu hesap TabTab\'ın tek süper adminidir: giriş, imza ve onaylar bu hesapla yapılır.',
    why: 'TabTab yerel, tek kullanıcılı bir web uygulamasıdır; giriş parolayladır. İlk kurulum, boş bir kurulumda bu bilgisayardan kodsuz, diğer durumlarda sunucuda yazan tek kullanımlık kurulum koduyla yapılır; böylece ağdaki başkası süper admin olamaz. Passkey isteğe bağlı bir ek giriş yöntemidir (Ayarlar > Güvenlik).',
  },
  ortam: {
    title: 'Ortam kontrolü',
    short: 'Ortam',
    what: 'Sunucu kendi kendini denetler: güvenilir proxy, TLS adresi, passkey alan adı (rp.id), veri dizini, yedek dizini ve çapa (anchor) klasörü.',
    why: 'Bu ayarlardan biri yanlışsa yedekler alınmaz ya da denetim zinciri bağımsız kanıt üretemez. Yalnız yerel kullanımda http://localhost kabul edilir (uyarı); ağa açıkken TLS gerekir.',
  },
  yedek: {
    title: 'Yedekleriniz nereye gider?',
    short: 'Yedekleme',
    what: 'TabTab her gün kendiliğinden yedek alır. Burada yedeklerin nerede durduğunu ve her şeyin hazır olup olmadığını görürsünüz. Hiçbir şey yapmanız gerekmez.',
    why: 'Yedek, veritabanı bozulursa tek geri dönüş yoludur. Çalıştığını ilk günde görmek, ihtiyaç anında görmekten çok daha ucuzdur. Bu adım isteğe bağlıdır; sonra da bakabilirsiniz.',
  },
  proje: {
    title: 'Proje oluştur',
    short: 'Proje',
    what: 'Projenizi adı, kodu (2-5 büyük harf) ve isteğe bağlı logoyla oluşturursunuz. Proje olmadan da TabTab\'ı kullanmaya başlayabilirsiniz; veriyi BookStack ya da Plane\'den aktaracaksanız bu adıma gerek yok.',
    why: 'İşler, sorular, speclar ve belgeler bir projeye bağlıdır; proje olmadan Pano boş kalır. İstediğiniz zaman sonra da ekleyebilirsiniz.',
  },
  ajan: {
    title: 'Claude\'u bağla',
    short: 'Claude',
    what: 'Tek tıkla Claude için bir anahtar (token) oluşturursunuz: tüm projelerde, 1 yıl geçerli. İsterseniz "Özelleştir" ile süreyi ve projeleri seçersiniz. Sonra Claude Code\'u bağlayan hazır komutları kopyalarsınız.',
    why: 'TabTab\'ın değeri, ajanların işi TabTab üzerinden yapmasıdır. Düz token yalnız bir kez gösterilir; istediğiniz an Ayarlar > Ajanlar\'dan iptal edebilirsiniz.',
  },
  bildirim: {
    title: 'Bildirimler',
    short: 'Bildirimler',
    what: 'Tarayıcı bildirimleri için izin istenir. Yalnız sekme arka plandayken yeni soru ve imza/onay için bildirim gelir.',
    why: 'Sizi bekleyen sorular ve imzalar işi durdurur; bildirim beklemeyi kısaltır. İzin yalnız anahtara tıklayınca istenir.',
  },
  aktarim: {
    title: 'Veri aktarımı',
    short: 'Veri aktarımı',
    what: 'BookStack ve Plane\'deki mevcut veriyi TabTab\'a taşır. Önce deneme (--dry-run), sonra gerçek aktarım, sonra doğrulama.',
    why: 'Eski kayıtlarınızı elle yeniden yazmak yerine bir kez aktarıp doğrulamak güvenlidir. Gerek yoksa bu sihirbazı hiç açmayın.',
  },
  penpot: {
    title: 'Penpot',
    short: 'Penpot',
    what: 'Tasarımlar için Penpot kullanıyorsanız adresini kaydedersiniz; TabTab ilgili yerlerde bağlantı verir.',
    why: 'Tasarım dosyalarına işten, specten ya da belgeden tek tıkla ulaşmanızı sağlar. Kullanmıyorsanız atlayın.',
  },
  runner: {
    title: 'Runner',
    short: 'Runner',
    what: 'Runner, ajan işlerini sizin yerinize başlatan isteğe bağlı bileşendir. Varsayılan kapalıdır.',
    why: 'Her çalıştırma ajan token\'ı (Claude kullanımı) harcar: iş hızlanır ama maliyet artar. Bilinçli açılması için varsayılan kapalıdır. Adımlar: Yardım > Runner kurulumu.',
  },
  bitti: {
    title: 'Bitti',
    short: 'Bitti',
    what: 'Kurulum tamam. Atladığınız isteğe bağlı sihirbazlar sonra Ayarlar > "Kurulum" kartından sürdürülür.',
    why: 'Sistem hazır; bundan sonra Pano\'dan kullanıma başlarsınız.',
  },
}

export const CHECK_LABEL: Record<string, string> = {
  proxy: 'Güvenilir proxy koruması',
  tls: 'TLS adresi (origin https)',
  rpid: 'Passkey alan adı (rp.id, isteğe bağlı)',
  data: 'Veri dizini yazılabilir',
  backups: 'Yedek dizini',
  anchors: 'Çapa (anchor) klasörü',
}

/** Kontrol kodu → düzeltme ipucu. `GUIDE` bağlantısı ayrıca gösterilir. */
export const CHECK_HINT: Record<string, { hint: string; anchor: string }> = {
  proxy_not_exact_ip: { hint: 'TABTAB_TRUSTED_PROXY tek ve tam bir adres olmalı (Caddy\'nin Compose adresi). Joker ve geniş bloklar yasak.', anchor: '/yardim/kurulum#sorun-giderme' },
  proxy_mismatch: { hint: 'TABTAB_TRUSTED_PROXY, Compose\'taki Caddy adresiyle (172.30.0.2) eşleşmiyor. deploy/compose.yaml ile aynı olmalı.', anchor: '/yardim/kurulum#sorun-giderme' },
  public_listen: { hint: 'Sunucu herkese açık bir arayüzde dinliyor. HOST değerini Compose ağı adresine ya da loopback\'e çekin.', anchor: '/yardim/kurulum#sorun-giderme' },
  origin_not_https: { hint: 'Ağa açık kullanımda TABTAB_ORIGIN https:// ile başlamalı (Caddy ile TLS). Yalnız bu makinede kullanıyorsanız http://localhost yeter.', anchor: '/yardim/kurulum#ca' },
  origin_local_http: { hint: 'Yerel kullanım için http://localhost yeterlidir (uyarı). Başka cihazdan erişecekseniz Caddy ile TLS ekleyin.', anchor: '/yardim/kurulum#ca' },
  rpid_mismatch: { hint: 'TABTAB_RP_ID, TABTAB_ORIGIN\'in ana makine adıyla (ya da üst alan adıyla) aynı olmalı. Yalnız isteğe bağlı passkey\'leri etkiler; sonradan değişirse kayıtlı passkey\'ler geçersiz olur.', anchor: '/yardim/kurulum#passkey' },
  data_not_writable: { hint: 'Veri dizinine yazılamıyor. Hacim bağlamasını ve konteyner kullanıcısının (UID 10001) yazma iznini kontrol edin.', anchor: '/yardim/sss#veri-konumu' },
  backup_dir_missing: { hint: 'TABTAB_BACKUP_DIR tanımlı değil. Üretimde /backups hacmi bağlanır; yoksa yedekler alınmaz.', anchor: '/yardim/kurulum#yedek' },
  backup_dir_not_writable: { hint: 'Yedek dizinine yazılamıyor. Hacim bağlamasını ve izinleri kontrol edin.', anchor: '/yardim/kurulum#yedek' },
  anchor_spool_missing: { hint: 'TABTAB_ANCHOR_SPOOL_DIR tanımlı değil. Çapa olmadan denetim zinciri bağımsız doğrulanamaz.', anchor: '/yardim/kurulum#ozet' },
  anchor_spool_not_writable: { hint: 'Çapa klasörüne yazılamıyor. /anchor-spool hacmini ve izinlerini kontrol edin.', anchor: '/yardim/kurulum#ozet' },
}

export const BACKUP_CODE_TEXT: Record<string, string> = {
  ok: 'Test yedeği başarılı: yedek alındı, şifrelendi ve geçici dosya silindi.',
  age_not_found: 'age bulunamadı. Üretim imajında age hazırdır; kendi kurulumunuzda `brew install age` / `apt install age` gerekir.',
  age_failed: 'age şifrelemesi başarısız. Alıcı (açık anahtar) dosyasının biçimini kontrol edin: satır age1… ile başlamalı.',
  recipient_missing: 'Alıcı (açık anahtar) dosyası yok ya da boş. deploy/backup.pub içine `age-keygen` çıktısındaki açık anahtarı yazın.',
  incomplete: 'Test yedeği tamamlanmadı: yüklenen dosyalardan bazıları eksik. Veritabanı şifrelendi ama dosyalar yedeğe girmeyecek; sunucudaki dosya klasörünü kontrol edin.',
  failed: 'Test yedeği alınamadı. Sunucu günlüğüne bakın: docker compose logs tabtab (./stack ile kurduysanız ./stack tabtab logs tabtab).',
}

export const importCmdDocker = (args: string) => `docker compose exec tabtab node apps/server/dist/cli.js ${args}`
export const importCmdStack = (args: string) => `./stack tabtab ${args}`

export interface ImportCmd {
  key: string
  label: string
  /** CLI argümanları; iki kurulumun komutu bundan türetilir. */
  args: string
}

export const IMPORT_SOURCES: Array<{ id: 'bookstack' | 'plane'; title: string; cmds: ImportCmd[] }> = [
  {
    id: 'bookstack',
    title: 'BookStack',
    cmds: [
      { key: 'bsDry', label: '1. Deneme çalıştırma (hiçbir şey yazmaz)', args: 'import-bookstack /data/import/bs.json --map "Raf adı=KOD" --ceo "Adınız" --dry-run' },
      { key: 'bsRun', label: '2. Gerçek aktarım', args: 'import-bookstack /data/import/bs.json --map "Raf adı=KOD" --ceo "Adınız"' },
      { key: 'bsVerify', label: '3. Doğrulama', args: 'import-verify --source bookstack /data/import/bs.json' },
    ],
  },
  {
    id: 'plane',
    title: 'Plane',
    cmds: [
      { key: 'plDry', label: '1. Deneme çalıştırma (hiçbir şey yazmaz)', args: 'import-plane /data/import/plane.json --map "SRI=KOD" --dry-run' },
      { key: 'plRun', label: '2. Gerçek aktarım', args: 'import-plane /data/import/plane.json --map "SRI=KOD"' },
      { key: 'plVerify', label: '3. Doğrulama', args: 'import-verify --source plane /data/import/plane.json' },
    ],
  },
]

/** "Sonraki adımlar" kartları. `to`: rota ya da `?s=` ekranı. */
export interface NextCard {
  id: StepKey
  title: string
  text: string
  to: string
}
export const NEXT_CARDS: NextCard[] = [
  { id: 'proje', title: 'Proje oluştur', text: 'İşlerinizi, sorularınızı ve belgelerinizi toplayacağınız ilk proje.', to: '/baslangic?s=proje' },
  { id: 'ajan', title: 'Claude\'u bağla', text: 'Tek tıkla anahtar oluşturun; Claude Code TabTab\'ı kullanmaya başlasın.', to: '/baslangic?s=ajan' },
  { id: 'aktarim', title: 'Eski verileri taşı', text: 'BookStack ya da Plane\'den kayıtlarınızı adım adım aktarın.', to: ROUTE_IMPORT },
  { id: 'penpot', title: 'Penpot\'u bağla', text: 'Tasarım dosyalarınıza işten ve specten tek tıkla ulaşın.', to: ROUTE_PENPOT },
  { id: 'bildirim', title: 'Bildirimler', text: 'Sizi bekleyen soru ve imzalar için tarayıcı bildirimi.', to: '/baslangic?s=bildirim' },
  { id: 'ortam', title: 'Sistem kontrolü', text: 'Adres, TLS, veri ve yedek klasörleri yolunda mı, bir bakın.', to: '/baslangic?s=ortam' },
  { id: 'runner', title: 'Runner', text: 'Ajan işlerini sizin yerinize başlatan isteğe bağlı bileşen.', to: '/baslangic?s=runner' },
]

/** Yedek dosya adından (daily-20261214.full.age) gün; tanınmazsa null. */
export function backupFileDate(name: string | null): string | null {
  const m = name ? /(\d{4})(\d{2})(\d{2})/.exec(name) : null
  return m ? `${m[1]}-${m[2]}-${m[3]}T12:00:00` : null
}

/** Son yedeğin neden tam olmadığı (sabit kod -> sade cümle). */
export const BACKUP_PROBLEM_TEXT: Record<string, string> = {
  files_missing: 'Yüklenen dosyaların bir kısmı sunucuda bulunamadı.',
  no_space: 'Yedek diskinde yer kalmadı.',
  too_large: 'Yüklenen dosyalar yedek için çok büyük.',
  files_failed: 'Yüklenen dosyalar yedeğe eklenemedi.',
}

/** Kurulum hesap adımı (spec-0025; docs/kanit/0025-copy.md, harfi harfine). `{komut}` iki `forgotHint` parçasının arasına girer. */
export const SETUP = {
  codeNotNeeded: 'Bu bilgisayardan bağlandığınız için kurulum kodu gerekmiyor.',
  codeNeeded: 'Kurulum kodu gerekiyor: sunucu bu bağlantıyı bu bilgisayardan saymıyor ya da bu kurulumda önceden kalma kayıtlar var.',
  adminExists: "Süper admin hesabı oluşturuldu. Kurtarma anahtarını saklamadıysanız Ayarlar > Güvenlik'ten, mevcut parolanızla yenisini oluşturun. Bu hesabı siz açmadıysanız parolayı sıfırlamayın; kurulumu silip yeniden kurun.",
  forgotHintBefore: 'Parolanızı unutursanız giriş ekranındaki "Parolamı unuttum" sayfasında kurtarma anahtarınızı girin. Anahtar da yoksa son çare',
  forgotHintAfter: 'komutudur.',
  toLogin: 'Girişe git',
  statusLoading: 'Yükleniyor…',
  statusError: 'Kurulum durumu alınamadı.',
  statusRetry: 'Yeniden dene',
} as const
