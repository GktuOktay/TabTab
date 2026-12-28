import type { AsyncDb } from '../db/async.js'

// İnceleme raporu ↔ spec bağı ve eski adres yönlendirmesi (aktarım ve onarım ortak). Denetim çağıranın işidir.

/** `reviews` bağı (rapor → spec) ve rapor gövdesinin başına "İlgili spec" satırı; ikinci çağrı yeni bir şey yazmaz. */
export async function attachReviewToSpec(db: AsyncDb, o: { reportId: string; specId: string; specKey: string; linkId: string; by: string; at: string }): Promise<boolean> {
  const ins = await db.run("INSERT INTO record_link (id, from_type, from_id, to_type, to_id, kind, created_by, created_at) VALUES (?, 'report', ?, 'spec', ?, 'reviews', ?, ?) ON CONFLICT DO NOTHING", [o.linkId, o.reportId, o.specId, o.by, o.at])
  const line = `> İlgili spec: ${o.specKey}`
  const row = await db.get('SELECT body FROM report WHERE id = ?', [o.reportId]) as { body: string } | undefined
  if (row && !row.body.startsWith(line)) await db.run('UPDATE report SET body = ? WHERE id = ?', [`${line}\n\n${row.body}`, o.reportId])
  return ins.changes > 0
}

export interface Redirect {
  from_type: string
  from_id: string
  from_key: string
  to_type: string
  to_id: string
  to_key: string
}

export async function redirectOf(db: AsyncDb, type: string, id: string): Promise<Redirect | null> {
  return (await db.get('SELECT from_type, from_id, from_key, to_type, to_id, to_key FROM record_redirect WHERE from_type = ? AND from_id = ?', [type, id]) as Redirect | undefined) ?? null
}

export async function addRedirect(db: AsyncDb, r: Redirect, by: string, at: string): Promise<void> {
  await db.run('INSERT INTO record_redirect (from_type, from_id, from_key, to_type, to_id, to_key, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (from_type, from_id) DO NOTHING', [r.from_type, r.from_id, r.from_key, r.to_type, r.to_id, r.to_key, by, at])
}
