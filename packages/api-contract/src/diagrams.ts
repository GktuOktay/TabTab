import { z, Ulid, IsoDateTime, RowVersion, Visibility, Title, Actor } from './common.js'
import { PageQuery, ProjectFilter, pageOf } from './pagination.js'
import { BodyHash } from './specs.js'
import { VersionSource } from './documents.js'
import { TopoEdge, TopoNode, isTopoZone } from './topology.js'

// B3 diyagram sürümleri (spec-0003 §4-§6). Gövde `@xyflow` düğüm/kenar JSON'u; etiketler düz metindir.

export const DIAGRAM_LIMITS = { nodes: 500, edges: 1000, steps: 100, label: 200, mermaid: 50_000 } as const

const Id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_.:-]+$/)
const Label = z.string().max(DIAGRAM_LIMITS.label)

export const DiagramNode = z.strictObject({
  id: Id,
  label: Label,
  kind: z.enum(['süreç', 'karar', 'veri', 'dış']),
  status: z.enum(['done', 'doing', 'todo', 'blocked']).nullable(),
  x: z.number().min(-1e6).max(1e6),
  y: z.number().min(-1e6).max(1e6),
  issueKey: z.string().max(40).optional(),
  /** WP-6: yapışkan not (`not`) ya da gruplama çerçevesi (`grup`); düz düğümde yok. */
  shape: z.enum(['not', 'grup']).optional(),
  /** WP-6: bir `grup` düğümünün çocuğu. */
  parentId: Id.optional(),
  w: z.number().min(10).max(5000).optional(),
  h: z.number().min(10).max(5000).optional(),
  /** Topoloji: düğüm türü ve tipli özellikler; bölge türleri `grup` biçimindedir. */
  topo: TopoNode.optional(),
})
export const DiagramEdge = z.strictObject({ id: Id, source: Id, target: Id, label: Label.optional(), topo: TopoEdge.optional() })
export const DiagramStep = z.strictObject({ nodes: z.array(Id).max(DIAGRAM_LIMITS.nodes), edges: z.array(Id).max(DIAGRAM_LIMITS.edges), text: z.string().max(1000) })

export const DiagramBody = z
  .strictObject({
    /** `topology`: sistem topolojisi diyagramı (yoksa akış diyagramı). */
    kind: z.literal('topology').optional(),
    nodes: z.array(DiagramNode).max(DIAGRAM_LIMITS.nodes),
    edges: z.array(DiagramEdge).max(DIAGRAM_LIMITS.edges),
    mermaid: z.string().max(DIAGRAM_LIMITS.mermaid).optional(),
    steps: z.array(DiagramStep).max(DIAGRAM_LIMITS.steps).default([]),
  })
  .superRefine((b, ctx) => {
    const ids = new Set<string>()
    for (const n of b.nodes) {
      if (ids.has(n.id)) ctx.addIssue({ code: 'custom', message: 'duplicate_node', path: ['nodes'] })
      ids.add(n.id)
    }
    for (const n of b.nodes) if (n.topo && isTopoZone(n.topo.type) !== (n.shape === 'grup')) ctx.addIssue({ code: 'custom', message: 'zone_must_be_group', path: ['nodes'] })
    const shapes = new Map(b.nodes.map((n) => [n.id, n.shape]))
    for (const n of b.nodes) if (n.parentId !== undefined && (n.parentId === n.id || shapes.get(n.parentId) !== 'grup')) ctx.addIssue({ code: 'custom', message: 'bad_parent', path: ['nodes'] })
    const eids = new Set<string>()
    for (const e of b.edges) {
      if (eids.has(e.id)) ctx.addIssue({ code: 'custom', message: 'duplicate_edge', path: ['edges'] })
      eids.add(e.id)
      if (!ids.has(e.source) || !ids.has(e.target)) ctx.addIssue({ code: 'custom', message: 'dangling_edge', path: ['edges'] })
    }
  })
  .openapi('DiagramBody')

export const DiagramSummary = z
  .strictObject({
    id: Ulid,
    key: z.string(),
    title: z.string(),
    projectId: Ulid,
    visibility: Visibility,
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
    rowVersion: RowVersion,
    versionN: z.number().int().min(1),
    nodeCount: z.number().int().min(0),
    pendingProposals: z.number().int().min(0),
  })
  .openapi('DiagramSummary')
export const Diagram = DiagramSummary.extend({ body: DiagramBody, bodyHash: BodyHash }).openapi('Diagram')

export const CreateDiagramInput = z
  .strictObject({ projectId: z.string().min(1).max(64), title: Title, body: DiagramBody, visibility: Visibility.optional(), summary: z.string().trim().max(300).optional() })
  .openapi('CreateDiagramInput')
export const DiagramPatch = z
  .strictObject({ title: Title.optional(), visibility: Visibility.optional(), body: DiagramBody.optional(), summary: z.string().trim().max(300).optional() })
  .refine((v) => Object.keys(v).length > 0, { message: 'empty_patch' })
  .openapi('DiagramPatch')

export const ListDiagramsQuery = PageQuery.extend({ project: ProjectFilter.optional() }).openapi('ListDiagramsQuery')
export const DiagramPage = pageOf(DiagramSummary).openapi('DiagramPage')

export const DiagramVersionSummary = z.strictObject({ n: z.number().int().min(1), bodyHash: BodyHash, summary: z.string(), author: Actor, source: VersionSource, createdAt: IsoDateTime }).openapi('DiagramVersionSummary')
export const DiagramVersion = DiagramVersionSummary.extend({ body: DiagramBody }).openapi('DiagramVersion')
export const DiagramVersionList = z.array(DiagramVersionSummary).openapi('DiagramVersionList')

const DiffSet = z.strictObject({ added: z.array(z.string()), removed: z.array(z.string()), changed: z.array(z.string()) })
export const DiagramDiff = z.strictObject({ from: z.number().int().nullable(), to: z.number().int(), nodes: DiffSet, edges: DiffSet }).openapi('DiagramDiff')

export const CreateDiagramProposalInput = z.strictObject({ body: DiagramBody, summary: z.string().trim().max(300).default('') }).openapi('CreateDiagramProposalInput')

export const DiagramPin = z.strictObject({ id: Ulid, diagramId: Ulid, nodeId: z.string().nullable(), edgeId: z.string().nullable(), questionId: Ulid, by: Actor, at: IsoDateTime }).openapi('DiagramPin')
export const DiagramPinList = z.array(DiagramPin).openapi('DiagramPinList')
export const CreateDiagramPinInput = z
  .strictObject({ nodeId: Id.optional(), edgeId: Id.optional(), questionId: z.string().min(1).max(64) })
  .refine((v) => (v.nodeId === undefined) !== (v.edgeId === undefined), { message: 'node_or_edge' })
  .openapi('CreateDiagramPinInput')
