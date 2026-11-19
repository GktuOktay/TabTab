import type { z } from 'zod'
import type { DiagramBody } from '@tabtab/api-contract'
import type { DiagramTemplateDef } from './topology-templates.js'

// WP-19 (F-56): akış diyagramı şablonları: C4 sistem bağlamı, C4 kapsayıcı ve karar içeren süreç akışı. Konumlar mutlaktır
// (tuval modeliyle aynı); grup çocukları `parentId` taşır. Sıra (sequence) şablonu mermaid bloklu belge şablonudur (`templates.ts`).

type Body = z.infer<typeof DiagramBody>
type N = Body['nodes'][number]

const node = (id: string, label: string, kind: N['kind'], x: number, y: number, extra: Partial<N> = {}): N => ({ id, label, kind, status: null, x, y, ...extra })
const edge = (id: string, source: string, target: string, label?: string): Body['edges'][number] => ({ id, source, target, ...(label ? { label } : {}) })

export const c4Context = (): Body => ({
  nodes: [
    node('kullanici', 'Kullanıcı [Kişi]', 'dış', 0, 120),
    node('sistem', 'Sistemimiz [Yazılım sistemi]', 'süreç', 300, 120),
    node('eposta', 'E-posta hizmeti [Dış sistem]', 'dış', 600, 40),
    node('odeme', 'Ödeme sağlayıcı [Dış sistem]', 'dış', 600, 200),
  ],
  edges: [edge('e1', 'kullanici', 'sistem', 'Kullanır'), edge('e2', 'sistem', 'eposta', 'Bildirim gönderir'), edge('e3', 'sistem', 'odeme', 'Ödeme alır')],
  steps: [],
})

export const c4Container = (): Body => ({
  nodes: [
    node('sinir', 'Sistemimiz [Sistem sınırı]', 'süreç', 260, 0, { shape: 'grup', w: 520, h: 300 }),
    node('kullanici', 'Kullanıcı [Kişi]', 'dış', 0, 120),
    node('web', 'Web uygulaması [Kapsayıcı]', 'süreç', 300, 40, { parentId: 'sinir' }),
    node('api', 'API [Kapsayıcı]', 'süreç', 300, 200, { parentId: 'sinir' }),
    node('db', 'Veritabanı [Kapsayıcı]', 'veri', 580, 200, { parentId: 'sinir' }),
    node('dis', 'E-posta hizmeti [Dış sistem]', 'dış', 860, 120),
  ],
  edges: [edge('e1', 'kullanici', 'web', 'Kullanır [HTTPS]'), edge('e2', 'web', 'api', 'Çağırır [JSON/HTTPS]'), edge('e3', 'api', 'db', 'Okur/yazar [SQL]'), edge('e4', 'api', 'dis', 'Gönderir [SMTP]')],
  steps: [],
})

export const processFlow = (): Body => ({
  nodes: [
    node('basla', 'Başla', 'süreç', 0, 120, { status: 'todo' }),
    node('kontrol', 'Koşul sağlandı mı?', 'karar', 220, 120),
    node('isle', 'İşle', 'süreç', 460, 40),
    node('duzelt', 'Düzelt', 'süreç', 460, 200),
    node('bitir', 'Bitir', 'süreç', 700, 120),
  ],
  edges: [edge('e1', 'basla', 'kontrol'), edge('e2', 'kontrol', 'isle', 'Evet'), edge('e3', 'kontrol', 'duzelt', 'Hayır'), edge('e4', 'duzelt', 'kontrol', 'Yeniden dene'), edge('e5', 'isle', 'bitir')],
  steps: [],
})

export const FLOW_TEMPLATES: readonly DiagramTemplateDef[] = [
  { id: 'c4-baglam', name: 'C4: sistem bağlamı', description: 'Kullanıcılar, sistem ve dış sistemler (C4 düzey 1).', title: 'Sistem bağlamı (C4)', body: c4Context },
  { id: 'c4-kapsayici', name: 'C4: kapsayıcılar', description: 'Sistem sınırı içinde web, API ve veritabanı (C4 düzey 2).', title: 'Kapsayıcılar (C4)', body: c4Container },
  { id: 'surec-akisi', name: 'Süreç akışı', description: 'Başla, karar, iki yol ve bitiş.', title: 'Süreç akışı', body: processFlow },
]
