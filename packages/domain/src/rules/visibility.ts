/** Görünürlük (K-29, K-33, spec-0001 §20.7). Tek seçici: sayaç, liste ve detay hep bunu kullanır. */
import type { Visibility } from '../types.js'

export interface VisibilityOpts {
  /** Müşteri görünümü açık mı. */
  customerView: boolean
  /** Seçili proje id'leri; boş ya da verilmemiş = tüm projeler. */
  scope?: string[]
}

/**
 * - Kapsam: `scope` doluysa kaydın `projectId`'si içinde olmalı (projectId'si olmayan kayıt kapsamdan etkilenmez).
 * - Müşteri görünümü: yalnız `visibility === 'customer'`. `visibility` alanı olmayan kayıt VARSAYILAN GİZLİDİR.
 */
export function isVisible(record: { projectId?: string; visibility?: Visibility }, opts: VisibilityOpts): boolean {
  const scope = opts.scope ?? []
  if (scope.length && record.projectId !== undefined && !scope.includes(record.projectId)) return false
  return opts.customerView ? record.visibility === 'customer' : true
}

/** Müşteri görünümü açıkken yalnız müşteriye açık kayıtları bırakır. */
export function visibleRecords<T extends { visibility?: Visibility }>(records: T[], customerView: boolean): T[] {
  return records.filter((r) => isVisible(r, { customerView }))
}

/** Müşteri görünümünde iç kayda referans kimliksiz döner (§20.7): görünür değilse `null`. */
export function visibleRef<T extends { projectId?: string; visibility?: Visibility }>(target: T | undefined, opts: VisibilityOpts): T | null {
  return target && isVisible(target, opts) ? target : null
}
