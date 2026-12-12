import { COPY } from './loginCopy'

/** /giris panel çizimi: sekme cetveli ve dört durak. Yol verisi onaylı önizlemeden (docs/kanit/0017-onizleme.html) birebir. */
export const VIEW_BOX = '0 0 480 296'

export const RULER = { tick: 'M-1300 25.5H2600', tick2: 'M-1300 23H2600', base: 'M-1300 28.5H2600' }

export const GUIDE = 'M0 36V52M130 36V116M260 36V180M390 36V244'

export interface Stop {
  x: number
  /** Durak işareti yolu. */
  mark: string
  num: string
  title: string
  sub: string
  titleY: number
  /** Alt satır vurgu renginde mi. */
  accent: boolean
  /** Basamağın başlığı: delay sınıfı. */
  delay: number
  markDelay: number
}

const mark = (x: number) => `M${x} 17V28H${x + 7}`

export const STOPS: readonly Stop[] = [
  { x: 0, mark: mark(0), num: '01', title: COPY.step1Title, sub: COPY.step1Sub, titleY: 72, accent: false, delay: 6, markDelay: 2 },
  { x: 130, mark: mark(130), num: '02', title: COPY.step2Title, sub: COPY.step2Sub, titleY: 136, accent: true, delay: 8, markDelay: 3 },
  { x: 260, mark: mark(260), num: '03', title: COPY.step3Title, sub: COPY.step3Sub, titleY: 200, accent: true, delay: 10, markDelay: 4 },
  { x: 390, mark: mark(390), num: '04', title: COPY.step4Title, sub: COPY.step4Sub, titleY: 264, accent: false, delay: 13, markDelay: 5 },
]

export interface Connector {
  d: string
  delay: number
  accent: boolean
  long?: boolean
  transform?: string
}

/** Soru→Karar, Karar→Spec, imza, Spec→İş (⇥ bağlayıcılar). */
export const CONNECTORS: readonly Connector[] = [
  { d: 'M4 106V130H112M105.5 124L112 130L105.5 136M120 123V137', delay: 7, accent: false },
  { d: 'M134 170V194H242M235.5 188L242 194L235.5 200M250 187V201', delay: 9, accent: false },
  {
    d: 'M312 205C316 192 323 188 324 197C325 206 317 210 319 201C321 190 331 188 332 197C333 203 336 204 340 199C344 194 348 195 351 200C354 205 359 204 365 197L380 190',
    delay: 11,
    accent: true,
    long: true,
    transform: 'translate(4 -6)',
  },
  { d: 'M264 234V258H372M365.5 252L372 258L365.5 264M380 251V265', delay: 12, accent: true },
]

export const CARET = { x: 411, y: 249, width: 2, height: 18, rx: 1 }
