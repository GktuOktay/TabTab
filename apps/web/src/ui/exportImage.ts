// Diyagram dışa aktarma ortak yardımcıları (DiagramViewer ve tuval): bağlantıdan dosya indirme ve yüklenmiş görüntüden PNG üretimi.
// Satır içi betik/stil yok; indirme geçici <a download> ile yapılır (CSP uyumlu).

/** Adresi (data: / blob:) `ad.uzantı` olarak indirir. */
export function saveHref(href: string, filename: string, ext: string): void {
  const a = document.createElement('a')
  a.href = href
  a.download = `${filename}.${ext}`
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/** Metni (blob) indirir; adres bellek sızıntısı olmasın diye sonra serbest bırakılır. */
export function saveText(text: string, mime: string, filename: string, ext: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  saveHref(url, filename, ext)
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Yüklenmiş görüntüyü beyaz zeminli PNG'ye çevirir (en uzun kenar ~2400 px'e kadar ölçeklenir). Başarısızlıkta `null`. */
export function imageToPngBlob(im: HTMLImageElement): Promise<Blob | null> {
  const w = im.naturalWidth || 1600
  const h = im.naturalHeight || Math.round(w * 0.6)
  const k = Math.min(3, Math.max(1, 2400 / Math.max(w, h)))
  try {
    const c = document.createElement('canvas')
    c.width = Math.round(w * k)
    c.height = Math.round(h * k)
    const g = c.getContext('2d')
    if (!g) return Promise.resolve(null)
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, c.width, c.height)
    g.drawImage(im, 0, 0, c.width, c.height)
    return new Promise((ok) => c.toBlob((b) => ok(b), 'image/png'))
  } catch {
    return Promise.resolve(null)
  }
}

/** PNG blob'unu indirir. */
export function savePng(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  saveHref(url, filename, 'png')
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** `data:` adresinden görüntü yükler. */
export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((ok, no) => {
    const im = new Image()
    im.onload = () => ok(im)
    im.onerror = () => no(new Error('image'))
    im.src = src
  })
}
