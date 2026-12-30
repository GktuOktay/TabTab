import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Spec 0021 CB-14: rehber metinleri, başlık çapaları, ADR ve yığın betiği/yorumlarının varlığı.
const root = new URL('../../../../', import.meta.url)
const read = (p: string): string => readFileSync(new URL(p, root), 'utf8')

describe('0021 yedek rehberi (CB-14)', () => {
  const kurulum = read('docs/kilavuz/kurulum.md')

  it('kurulum.md: #yedek ve #geri-yukleme çapaları, komutlar, uyarılar', () => {
    expect(kurulum).toMatch(/\{#yedek\}/)
    expect(kurulum).toMatch(/\{#geri-yukleme\}/)
    expect(kurulum).toContain('docker compose exec tabtab node apps/server/dist/cli.js backup')
    expect(kurulum).toContain('docker compose stop tabtab')
    expect(kurulum).toContain('restore /backups/daily-YYYYMMDD.full.age --identity /tmp/age-identity')
    expect(kurulum).toContain('--accept-loss --accept-unexplained')
    expect(kurulum).toContain('/tmp/yedek.age:ro')
    expect(kurulum).toContain('docker compose cp tabtab:/backups/')
    expect(kurulum).toMatch(/1\.1\.0 ve öncesinde[^\n]*yoktur/)
    expect(kurulum).toMatch(/aynı diskte/)
    expect(kurulum).toMatch(/kaybedersen yedekler açılamaz/)
    expect(kurulum).toContain('chown 10001')
  })

  it('sss, gecis, deploy README, KURULUM, compose, mimari: dosyalar yok / aynı disk / anahtar uyarısı', () => {
    for (const [p, re] of [
      ['docs/kilavuz/sss.md', /1\.1\.0 ve öncesinde[^\n]*yoktur/],
      ['docs/kilavuz/gecis.md', /1\.1\.0 ve öncesinde[^\n]*yoktur/],
      ['deploy/README.md', /1\.1\.0 ve öncesinin yedeklerinde[^\n]*YOK/],
      ['deploy/host/KURULUM.md', /1\.1\.0 ve öncesinin yedeklerinde[^\n]*yoktur/],
      ['compose.yaml', /1\.1\.0 ve öncesinde dosyalar yedekte YOK/],
      ['docs/mimari/backend-mimarisi.md', /1\.1\.0 ve öncesinin yedeklerinde dosyalar yoktur/],
    ] as const) expect(read(p), p).toMatch(re)
    expect(read('docs/kilavuz/sss.md')).toMatch(/\{#yedek-geri\}/)
    expect(read('docs/kilavuz/gecis.md')).toMatch(/\{#yedek\}/)
    expect(read('deploy/README.md')).toContain('chown 10001')
    expect(read('docs/mimari/backend-mimarisi.md')).toContain('ADR-0011')
  })

  it('ADR-0011 var; manifest v1, ad türleri, reddedilen seçenekler, çıkış yolu', () => {
    expect(existsSync(new URL('docs/mimari/ADR-0011-yedek-bicimi.md', root))).toBe(true)
    const adr = read('docs/mimari/ADR-0011-yedek-bicimi.md')
    for (const t of ['formatVersion', '.files.age', 'Ortak havuz', '.tabtab', 'zip64', '`full`', '`partial`', '`db`']) expect(adr, t).toContain(t)
  })

  it('rehberde sır değeri ve gerçek ad yok', () => {
    for (const p of ['docs/kilavuz/kurulum.md', 'deploy/README.md', 'docs/mimari/ADR-0011-yedek-bicimi.md']) expect(read(p), p).not.toMatch(/AGE-SECRET-KEY-1[0-9A-Z]{20,}/)
  })
})

describe('0024 geri yükleme rehberi (AC-14)', () => {
  const kurulum = read('docs/kilavuz/kurulum.md')
  const sss = read('docs/kilavuz/sss.md')
  const api = read('docs/kilavuz/api-anahtarlari.md')
  const section = (md: string, id: string): string => md.split(`{#${id}}`)[1]?.split(/^#{2,3} /m)[0] ?? ''
  const has = (text: string, keys: string[]): void => {
    for (const k of keys) expect(text, k).toContain(k)
  }
  const item3 = ['çapa toplayıcı hiç çalışmadıysa', '**Devam** ile aç', 'tanımadığını iptal et']
  const items1to4 = ['Yeniden giriş yaparsın', 'veritabanı okunabiliyorsa', 'veritabanı doğrulanırsa', 'token ve passkey gelmez', ...item3, 'yedekteki parola geçerli', 'Parola kapalı']
  const closes = 'eski parolanı hemen kapatır; kodun süresi dolarsa yeniden çalıştır'

  it('kurulum.md#geri-yukleme: madde 1-7', () => {
    has(section(kurulum, 'geri-yukleme'), [
      ...items1to4,
      'cli.js reset-password', './stack reset-password',
      '--identity /tmp/age-identity --accept-loss', './stack restore daily-YYYYMMDD.full.age --identity ~/tabtab-backup.key --accept-loss',
      '10 dakika içinde kullan', '4. adım: gözden geçir', 'yeniden kaydet',
      'spec imzaları, git bağlantıları ve zamanlanmış işler yedekteki haline döner', 'iki kez yapılır', 'Güvenlik',
      '1.2.0 ve öncesinde bu korumalar yoktur', 'yeniden iptal et', 'yeniden sil', 'Onay kurallarını sıkılaştırdıysan',
      'Önce passkey\'leri kontrol et', 'Saldırganın passkey\'i varsa sen silene kadar giriş yapabilir.',
      'Duraklattığın ajanları yeniden duraklat.',
    ])
    expect(section(kurulum, 'sorun-giderme')).toContain(closes)
  })

  it('sss.md: madde 1-4, kurulum bağlantısı, parola uyarısı; api-anahtarlari.md: madde 3', () => {
    has(section(sss, 'yedek-geri'), [...items1to4, '/yardim/kurulum#geri-yukleme'])
    expect(section(sss, 'passkey-kayip')).toContain(closes)
    has(section(api, 'sizdi'), item3)
  })

  it('başlık çapaları aynı', () => {
    const anchors = (md: string): string => [...md.matchAll(/^#{2,4} .*\{#([\w-]+)\}/gm)].map((m) => m[1]).join(' ')
    expect(anchors(kurulum)).toBe('ozet tek-komut yedek geri-yukleme passkey claude guncelleme eski-token eski-hacimler eski-launchd eski-surum sorun-giderme port gereksinimler yerel-derleme admin mimari colima ca imzali-guncelleme dis-bildirim verify-boundary sorun-giderme-ek')
    expect(anchors(sss)).toBe('passkey passkey-kayip anahtar-kayip eposta hesap-baskasi ikinci-passkey kurulum-kodu erisim adres telefon sertifika-uyarisi internet ajanlar git-imzasi ajan-imza guvenilmeyen kilit kapilar token-sizdi hiz-siniri sohbet gorunurluk musteri arama-yok tab-gonderim netlestirme veri veri-konumu yedek-geri tasima guncelleme guncelleme-nasil gecis bookstack penpot sorun bakim pano doctor bildirim-yok')
    expect(anchors(api)).toBe('olusturma saklama dondurme sizdi denetim turler kaynaklar saklama-ayrinti otomatik webhook rest openapi')
  })
})

describe('0025 kurtarma anahtarı rehberi (AC-15)', () => {
  const kurulum = read('docs/kilavuz/kurulum.md')
  const sss = read('docs/kilavuz/sss.md')

  it('yeni akış, e-posta yokluğu, K-1 riski, hesabı silme ve eski imaja dönüş', () => {
    for (const md of [kurulum, sss]) expect(md).toMatch(/E-posta/)
    for (const t of ['yalnız bir kez gösterilir', 'TABTAB_SETUP_OPEN_SOURCE', '**mutlaka** sil', 'runner', 'başlamaz', 'TABTAB_IMAGE=tabtab/tabtab:onceki', 'restore /tmp/yedek.age']) expect(kurulum, t).toContain(t)
    for (const t of ['Hesabı siz açmadıysanız parola sıfırlamayın; kurulumu silip yeniden kurun', 'yedek hacmini de', 'docker compose --profile tls down -v', 'Ayarlar > **Güvenlik**']) expect(sss, t).toContain(t)
  })

  it('ADR-0012 var; ADR-0008 ona işaret eder', () => {
    const adr = read('docs/mimari/ADR-0012-kurtarma-anahtari.md')
    for (const t of ['3700', '172.30.0.1', 'Kalan risk', 'Reddedilen seçenekler']) expect(adr, t).toContain(t)
    expect(read('docs/mimari/ADR-0008-parola-girisi-super-admin.md')).toContain('ADR-0012-kurtarma-anahtari.md')
  })
})

describe('0029 runner sökümü rehberi (AC-15)', () => {
  const kurulum = read('docs/kilavuz/kurulum.md')
  const sss = read('docs/kilavuz/sss.md')
  const update = 'docker compose up -d --build --remove-orphans'
  const between = (md: string, from: string, to: string): string => md.slice(md.indexOf(`{#${from}}`), md.indexOf(`{#${to}}`))

  it('güncelleme komutu --remove-orphans ile; kontrol komutu', () => {
    expect(between(kurulum, 'guncelleme', 'eski-token')).toContain(update)
    expect(between(kurulum, 'guncelleme', 'eski-token')).toContain('docker ps -a --filter label=com.docker.compose.project=tabtab-single --filter label=com.docker.compose.service=runner')
    expect(between(sss, 'guncelleme-nasil', 'gecis')).toContain(update)
  })

  it('sıra: güncelle, yeniden bağlan, eski token\'ları iptal et', () => {
    const s = between(kurulum, 'eski-token', 'eski-hacimler')
    const at = ['`--remove-orphans` ile güncelle', "**Claude'u bağla** adımını yeniden yap", "**eski** token'larının hepsini iptal et"].map((t) => s.indexOf(t))
    expect(Math.min(...at)).toBeGreaterThan(-1)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    for (const t of ["bu bilgisayardaki Claude Code'un da kullandığı token olabilir", 'Sırayı değiştirme.', 'Yeni token üretmek eskisini iptal etmez.']) expect(s, t).toContain(t)
  })

  it('hacim temizliği isteğe bağlı: üç hacim ve uyarılar; eski sürümde runner\'ı kapatma', () => {
    const s = between(kurulum, 'eski-hacimler', 'eski-launchd')
    for (const t of [
      'docker volume rm tabtab-single_runner-state tabtab-single_runner-home tabtab-single_runner-work', 'TabTab bu hacimleri kendiliğinden silmez',
      'gönderilmemiş (push edilmemiş) kod olabilir. Önce onu sakla.', 'Silme geri alınamaz.', "Dosyayı silmek token'ı iptal etmez",
      'o oturumu da kapat', 'git sağlayıcında iptal et', 'Anthropic Console', 'Hacimleri yedekleme ve paylaşma.', '`docker compose down -v` bu üç hacmi artık silmez',
    ]) expect(s, t).toContain(t)
    expect(between(kurulum, 'eski-surum', 'sorun-giderme')).toContain("O sürümde Ajanlar ekranından runner'ı kapat.")
  })

  it('sss: runner ve hacim adı yok; silme adımı --remove-orphans ve bağlantı', () => {
    expect(sss).not.toMatch(/runner|ajan kiti/i)
    expect(sss).toContain('docker compose --profile tls down -v --remove-orphans')
    expect(sss).toContain('/yardim/kurulum#eski-hacimler')
    for (const md of [kurulum, sss]) expect(md).toContain('aşka bir konteyner')
  })

  it('runner.md yok; öteki rehberler runner ve ajan kitini anlatmaz', () => {
    expect(existsSync(new URL('docs/kilavuz/runner.md', root))).toBe(false)
    for (const n of ['sss', 'mcp-baglantisi', 'kullanim', 'ajan-standardi']) expect(read(`docs/kilavuz/${n}.md`), n).not.toMatch(/runner|ajan kiti|agent.kit|get_agent_guide/i)
  })
})
