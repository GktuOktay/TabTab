import { useMemo, useState } from 'react'
import { Input } from '../../ui'
import { encodeQr } from './qr'

/** Telefon CA kurulumu: indirme adresinin QR kodu + kurulum yönergeleri. QR her zaman koyu-üstü-beyaz (tarayıcılar için). */
export function PhoneCa() {
  const [base, setBase] = useState(() => (typeof window === 'undefined' ? '' : window.location.origin))
  const url = `${base.trim().replace(/\/+$/, '')}/tabtab-ca.crt`
  const valid = /^https?:\/\/[^\s/]+(:\d+)?$/i.test(base.trim().replace(/\/+$/, ''))
  const matrix = useMemo(() => (valid ? encodeQr(url) : null), [valid, url])
  const n = matrix?.length ?? 0
  const quiet = 4
  return (
    <div className="sw-ca">
      <p className="subtle small">Bu adımlar <code>./stack</code> ile yapılan TLS'li kurulum içindir. Kök klasörde <code>docker compose</code> ile kurduysanız TabTab yalnız bu bilgisayardan açılır; telefon bağlanamaz.</p>
      <ol className="sw-steps-list">
        <li>Telefonun TabTab'a ulaşabildiği adresi yazın (aynı ağdaki LAN adresi; <code>./stack</code> kurulumundaki <code>--lan-ip</code> ile açtığınız dinleyici). Alan adı telefonda çözülmüyorsa LAN IP kullanın.</li>
        <li>Aşağıdaki QR kodu telefonun kamerasıyla okuyun; kök CA dosyası (<code>tabtab-ca.crt</code>) iner. Tarayıcı sertifika uyarısı verebilir: dosya herkese açık bir sertifikadır, parmak izini aşağıdaki adımda doğrulayacaksınız.</li>
        <li><b>iPhone:</b> Ayarlar → "Profil indirildi" → Yükle. Sonra Ayarlar → Genel → Hakkında → Sertifika Güven Ayarları → "TabTab Name-Constrained Root" için tam güveni açın.</li>
        <li><b>Android:</b> Ayarlar → Güvenlik → Şifreleme ve kimlik bilgileri → Sertifika yükle → CA sertifikası.</li>
        <li>Sertifikanın SHA-256 parmak izini, kurulumda (host'ta <code>./stack tabtab doctor</code> çıktısı ya da KURULUM kaydı) not ettiğinizle <b>birebir</b> karşılaştırın. Eşleşmiyorsa profili silin.</li>
      </ol>
      <Input label="Telefonun açacağı adres" value={base} onChange={(e) => setBase(e.target.value)} help="Örn. https://192.168.1.20:8443" error={valid ? undefined : 'http:// ya da https:// ile başlayan bir adres girin.'} autoComplete="off" spellCheck={false} />
      {matrix ? (
        <figure className="sw-qr">
          <svg role="img" aria-label={`QR kod: ${url}`} viewBox={`0 0 ${n + quiet * 2} ${n + quiet * 2}`} shapeRendering="crispEdges">
            <rect width={n + quiet * 2} height={n + quiet * 2} fill="#fff" />
            {matrix.flatMap((row, y) => row.map((dark, x) => (dark ? <rect key={`${x}-${y}`} x={x + quiet} y={y + quiet} width="1" height="1" fill="#000" /> : null)))}
          </svg>
          <figcaption><code>{url}</code></figcaption>
        </figure>
      ) : valid ? (
        <p className="subtle" role="status">Adres QR için çok uzun; bağlantıyı elle açın: <code>{url}</code></p>
      ) : null}
    </div>
  )
}
