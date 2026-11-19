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

export const STEPS: Record<StepKey, StepInfo> = {
  admin: {
    title: 'Süper admin oluştur',
    short: 'Süper admin',
    what: 'Kullanıcı adı ve parolanızı seçersiniz. Bu hesap TabTab\'ın tek süper adminidir: giriş, imza ve onaylar bu oturumla yapılır.',
    why: 'TabTab yerel, tek kullanıcılı bir web uygulamasıdır; giriş parolayladır. İlk kurulum yalnız bu makineden (ya da sunucu günlüğündeki kurulum koduyla) yapılabilir; böylece ağdaki başkası süper admin olamaz. Passkey isteğe bağlı bir ek giriş yöntemidir (Ayarlar > Güvenlik).',
  },
  ortam: {
    title: 'Ortam kontrolü',
    short: 'Ortam',
    what: 'Sunucu kendi kendini denetler: güvenilir proxy, TLS adresi, passkey alan adı (rp.id), veri dizini, yedek dizini ve çapa (anchor) klasörü.',
    why: 'Bu ayarlardan biri yanlışsa yedekler alınmaz ya da denetim zinciri bağımsız kanıt üretemez. Yalnız yerel kullanımda http://localhost kabul edilir (uyarı); ağa açıkken TLS gerekir.',
  },
  yedek: {
    title: 'Yedekleme',
    short: 'Yedekleme',
    what: 'Yedek işinin ayarı doğrulanır: yedek dizini yazılabilir mi, age alıcı (açık) anahtarı var mı, age çalışıyor mu. İsterseniz şimdi bir test yedeği alırsınız.',
    why: 'Yedek, veritabanı bozulursa tek geri dönüş yoludur. Çalıştığını ilk günde görmek, ihtiyaç anında görmekten çok daha ucuzdur.',
  },
  proje: {
    title: 'İlk proje',
    short: 'İlk proje',
    what: 'İlk projenizi adı, kodu (2-5 büyük harf) ve isteğe bağlı logoyla oluşturursunuz. Veriyi BookStack ya da Plane\'den aktaracaksanız bu adımı atlayın.',
    why: 'İşler, sorular, speclar ve belgeler bir projeye bağlıdır; proje olmadan Pano boş kalır.',
  },
  ajan: {
    title: 'Ajan bağlantısı',
    short: 'Ajan',
    what: 'Bir ajan hesabı ve token oluşturursunuz (düz token yalnız bir kez gösterilir). Claude Code\'u TabTab MCP\'ye bağlamak için kopyalanabilir komutlar verilir ve bağlantı canlı test edilir.',
    why: 'TabTab\'ın değeri, ajanların işi TabTab üzerinden yapmasıdır. Token kapsamı, projesi ve süresi sınırlıdır; böylece ajan yalnız izin verdiğiniz yere dokunur.',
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
    what: 'BookStack ve Plane\'deki mevcut veriyi TabTab\'a taşıyan komutların kontrol listesi. Önce deneme (--dry-run), sonra gerçek aktarım, sonra doğrulama.',
    why: 'Eski kayıtlarınızı elle yeniden yazmak yerine bir kez aktarıp doğrulamak güvenlidir. Gerek yoksa bu adımı atlayın.',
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
    why: 'Her çalıştırma ajan token\'ı (Claude kullanımı) harcar: iş hızlanır ama maliyet artar. Bilinçli açılması için varsayılan kapalıdır.',
  },
  bitti: {
    title: 'Bitti',
    short: 'Bitti',
    what: 'Kurulum özetini görürsünüz. Atladığınız isteğe bağlı adımlar sonra Ayarlar > "Kurulum" kartından sürdürülür.',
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
  failed: 'Test yedeği alınamadı. Sunucu günlüğüne bakın (./stack tabtab logs tabtab).',
}

export interface ImportCmd {
  key: string
  label: string
  cmd: string
}

export const IMPORT_SOURCES: Array<{ id: 'bookstack' | 'plane'; title: string; cmds: ImportCmd[] }> = [
  {
    id: 'bookstack',
    title: 'BookStack',
    cmds: [
      { key: 'bsDry', label: '1. Deneme çalıştırma (hiçbir şey yazmaz)', cmd: './stack tabtab import-bookstack /data/import/bs.json --map "Raf adı=KOD" --ceo "Adınız" --dry-run' },
      { key: 'bsRun', label: '2. Gerçek aktarım', cmd: './stack tabtab import-bookstack /data/import/bs.json --map "Raf adı=KOD" --ceo "Adınız"' },
      { key: 'bsVerify', label: '3. Doğrulama', cmd: './stack tabtab import-verify --source bookstack /data/import/bs.json' },
    ],
  },
  {
    id: 'plane',
    title: 'Plane',
    cmds: [
      { key: 'plDry', label: '1. Deneme çalıştırma (hiçbir şey yazmaz)', cmd: './stack tabtab import-plane /data/import/plane.json --map "SRI=KOD" --dry-run' },
      { key: 'plRun', label: '2. Gerçek aktarım', cmd: './stack tabtab import-plane /data/import/plane.json --map "SRI=KOD"' },
      { key: 'plVerify', label: '3. Doğrulama', cmd: './stack tabtab import-verify --source plane /data/import/plane.json' },
    ],
  },
]
