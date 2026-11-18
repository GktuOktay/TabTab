import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from './store'
import { commitsOfIssue, productRepos, pullRequestOfDelivery, pullRequestsOfIssue, reposOfProject } from './selectors'
import { issueKeysIn } from './seed/git'

const st = () => useStore.getState()
beforeEach(() => st().resetMock())

describe('git modeli (taslak)', () => {
  it('ürün deposu tek ve projesiz; her projenin kendi `project` deposu var', () => {
    const prod = productRepos(st().repositories)
    expect(prod).toHaveLength(1)
    expect(prod[0]).toMatchObject({ kind: 'product', projectId: null, defaultBranch: 'main' })
    for (const p of st().projects) {
      const mine = reposOfProject(st().repositories, p.id)
      expect(mine, p.id).toHaveLength(1)
      expect(mine[0].kind).toBe('project')
    }
    expect(st().repositories.filter((r) => r.kind === 'project').every((r) => r.projectId !== null)).toBe(true)
    expect(reposOfProject(st().repositories, 'sr').some((r) => r.kind === 'product')).toBe(false)
  })

  it('PR ve commit kayıtları var olan depo ve işlere bağlıdır', () => {
    const ids = new Set(st().repositories.map((r) => r.id))
    const keys = new Set(st().issues.map((i) => i.key))
    expect(st().pullRequests.length).toBeGreaterThanOrEqual(5)
    for (const p of st().pullRequests) {
      expect(ids.has(p.repoId)).toBe(true)
      for (const k of p.issueKeys) expect(keys.has(k), `${p.number} ${k}`).toBe(true)
      expect(p.url).toContain(`/pull/${p.number}`)
    }
    for (const c of st().commits) {
      expect(ids.has(c.repoId)).toBe(true)
      for (const k of c.issueKeys) expect(keys.has(k), `${c.sha} ${k}`).toBe(true)
    }
    // ürün deposunun PR'ları yönetilen projelerin işlerine bağlanmaz
    const prod = productRepos(st().repositories)[0]
    expect(st().pullRequests.filter((p) => p.repoId === prod.id).every((p) => p.issueKeys.length === 0)).toBe(true)
  })

  it('issueKeysIn [SRI-42] biçimini okur', () => {
    expect(issueKeysIn('[SRI-42][sri-43] Docker, SRI-99 değil')).toEqual(['SRI-42', 'SRI-43'])
  })

  it('işe bağlı PR/commit anahtarla bulunur: SRI-42 -> #131 (CI çalışıyor)', () => {
    const prs = pullRequestsOfIssue(st().pullRequests, 'SRI-42')
    expect(prs.map((p) => p.number)).toEqual([131])
    expect(prs[0]).toMatchObject({ state: 'open', ciStatus: 'running' })
    expect(commitsOfIssue(st().commits, 'SRI-42').length).toBe(2)
    expect(pullRequestsOfIssue(st().pullRequests, 'SRI-9999')).toEqual([])
  })

  it('teslimdeki PR numarası projenin deposundaki PR kaydıyla eşleşir', () => {
    const dl3 = st().deliveries.find((d) => d.id === 'dl-3')!
    expect(pullRequestOfDelivery(st().pullRequests, st().repositories, dl3)).toMatchObject({ number: 131, repoId: 'repo-sr' })
    expect(pullRequestOfDelivery(st().pullRequests, st().repositories, { projectId: 'ia', pr: '#131' })).toBeUndefined()
    expect(pullRequestOfDelivery(st().pullRequests, st().repositories, { projectId: 'sr', pr: null })).toBeUndefined()
  })

  it('yeni proje depoyla açılınca `project` deposu eklenir; repo güncellenince url eşlenir', () => {
    const p = st().createProject({ title: 'Git Deneme', repo: 'https://git.example/x' })!
    expect(reposOfProject(st().repositories, p.id)).toEqual([expect.objectContaining({ kind: 'project', url: 'https://git.example/x' })])
    st().updateProject(p.id, { repo: 'https://git.example/y' })
    expect(reposOfProject(st().repositories, p.id)[0].url).toBe('https://git.example/y')
    expect(productRepos(st().repositories)).toHaveLength(1)
  })
})
