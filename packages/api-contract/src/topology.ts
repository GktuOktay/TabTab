import { z, Title, Visibility } from './common.js'

// Topoloji diyagramı (sistem haritası): düğümler fiziksel/mantıksal bileşenler, bölgeler (xyflow grup düğümü) ağ, güven sınırı ve ortamdır.
// Ek alanlar `DiagramBody` içinde isteğe bağlıdır (eski gövdeler değişmeden geçerli); metinler düz metindir ve `untrusted` işaretlidir.

export const TOPO_NODE_TYPES = ['server', 'vm', 'container', 'database', 'volume', 'reverse_proxy', 'external_service', 'user', 'device', 'agent', 'queue', 'network'] as const
export const TOPO_ZONE_TYPES = ['network_zone', 'trust_boundary', 'environment'] as const
export const TopoNodeType = z.enum(TOPO_NODE_TYPES).openapi('TopoNodeType')
export const TopoZoneType = z.enum(TOPO_ZONE_TYPES).openapi('TopoZoneType')
export const TopoType = z.enum([...TOPO_NODE_TYPES, ...TOPO_ZONE_TYPES]).openapi('TopoType')
export type TopoTypeT = z.infer<typeof TopoType>

export const TOPO_LIMITS = { yaml: 100_000, prop: 200, services: 100 } as const
const Prop = z.string().max(TOPO_LIMITS.prop)

/** Yazılı (tipli) düğüm özellikleri: hepsi isteğe bağlı kısa metin. `variant`: cihaz için phone/laptop. */
export const TopoProps = z
  .strictObject({ host: Prop, port: Prop, image: Prop, os: Prop, path: Prop, env: Prop, variant: Prop, note: Prop })
  .partial()
  .openapi('TopoProps')
export const TopoNode = z.strictObject({ type: TopoType, props: TopoProps.optional() }).openapi('TopoNode')

export const TOPO_DIRECTIONS = ['forward', 'both', 'none'] as const
export const TopoEdge = z
  .strictObject({
    protocol: z.string().max(40).optional(),
    port: z.number().int().min(0).max(65535).optional(),
    direction: z.enum(TOPO_DIRECTIONS).optional(),
    /** Şifreli bağlantı düz çizgi, şifresiz kesik çizgi çizilir. */
    encrypted: z.boolean().optional(),
  })
  .openapi('TopoEdge')
export type TopoNodeT = z.infer<typeof TopoNode>
export type TopoEdgeT = z.infer<typeof TopoEdge>

export const isTopoZone = (t: TopoTypeT): boolean => (TOPO_ZONE_TYPES as readonly string[]).includes(t)

/** Docker compose YAML metninden topoloji diyagramı (dosya sistemi erişimi yok; yalnız gönderilen metin işlenir). */
export const ComposeImportInput = z
  .strictObject({ projectId: z.string().min(1).max(64), yaml: z.string().min(1).max(TOPO_LIMITS.yaml), title: Title.optional(), visibility: Visibility.optional() })
  .openapi('ComposeImportInput')

export const DiagramTemplate = z.strictObject({ id: z.string(), name: z.string(), description: z.string(), title: z.string() }).openapi('DiagramTemplate')
export const DiagramTemplateList = z.array(DiagramTemplate).openapi('DiagramTemplateList')
export const CreateDiagramFromTemplateInput = z.strictObject({ projectId: z.string().min(1).max(64), templateId: z.string().min(1).max(64), visibility: Visibility.optional() }).openapi('CreateDiagramFromTemplateInput')
