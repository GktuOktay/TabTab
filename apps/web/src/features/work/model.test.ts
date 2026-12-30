import { describe, expect, it } from 'vitest'
import { useStore } from '../../mocks/store'
import { stageOf } from './model'

const run = (signatureSource: 'tabtab' | 'git' | undefined, started = false, status: 'awaiting_signature' | 'rejected' = 'awaiting_signature') => {
  const s = useStore.getState()
  const task = s.issues.find((t) => t.refs.some((r) => r.kind === 'spec' && r.id === 'spec-0004') && s.workPackages.some((w) => w.id === t.workPackageId))!
  const wp = s.workPackages.find((w) => w.id === task.workPackageId)!
  const specs = s.specs.map((x) => (x.id === 'spec-0004' ? { ...x, status, signatureSource } : x))
  return stageOf(wp, [{ ...task, status: started ? 'doing' : 'todo' }], specs, [])
}

describe('iş modeli ve imza kaynağı', () => {
  it('tabtab (ya da alan yok): imza adımında bekler', () => {
    expect(run(undefined).stage).toBe('imza')
    expect(run('tabtab').stage).toBe('imza')
  })

  it('git: imza adımına girmez', () => {
    expect(run('git').stage).toBe('gelistirme')
  })

  it('başlayan iş: tabtab\'da imza atlandı yazar, git\'te yazmaz; reddedilmiş spec git\'te de yazar', () => {
    const imza = (l: string[]) => l.filter((x) => x.startsWith('imza'))
    expect(imza(run('tabtab', true).skipped)).toHaveLength(1)
    expect(imza(run('git', true).skipped)).toHaveLength(0)
    expect(imza(run('git', true, 'rejected').skipped)).toHaveLength(1)
  })
})
