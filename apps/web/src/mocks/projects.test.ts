import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from './store'
import { LOGO_MAX_BYTES, PROJECTS_KEY, isLogoDataUrl, logoFileError } from './projects'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

describe('proje bilgileri ve logo', () => {
  beforeEach(() => useStore.getState().resetMock())

  it('logo dosyası: tür ve 512 KB sınırı', () => {
    expect(logoFileError({ type: 'image/png', size: 1000 })).toBeNull()
    expect(logoFileError({ type: 'image/svg+xml', size: LOGO_MAX_BYTES })).toBeNull()
    expect(logoFileError({ type: 'image/jpeg', size: LOGO_MAX_BYTES + 1 })).toMatch(/512 KB/)
    expect(logoFileError({ type: 'image/gif', size: 10 })).toMatch(/PNG, SVG/)
    expect(isLogoDataUrl(PNG)).toBe(true)
    expect(isLogoDataUrl('javascript:alert(1)')).toBe(false)
    expect(isLogoDataUrl('data:text/html;base64,AAAA')).toBe(false)
  })

  it('tohum projeleri zengin bilgi taşır', () => {
    for (const p of useStore.getState().projects) {
      expect(p.client).not.toBe('')
      expect(p.agents.length).toBeGreaterThan(0)
      expect(p.targetDate >= p.startDate).toBe(true)
      expect(p.logo).toBeNull()
    }
  })

  it('yeni proje benzersiz kimlik/kod alır, iş akışı kurulur ve saklanır', () => {
    const p = useStore.getState().createProject({ title: 'Atlas Stok', client: 'Acme', logo: PNG })!
    const s = useStore.getState()
    expect(s.projects).toHaveLength(5)
    expect(p.id).not.toBe('sr')
    expect(new Set(s.projects.map((x) => x.short)).size).toBe(5)
    expect(new Set(s.projects.map((x) => x.key)).size).toBe(5)
    expect(s.issueStates.filter((x) => x.projectId === p.id).length).toBeGreaterThanOrEqual(5)
    expect(s.phases.some((f) => f.id === p.activePhaseId)).toBe(true)
    expect(p.logo).toBe(PNG)
    expect(JSON.parse(localStorage.getItem(PROJECTS_KEY)!)).toHaveLength(5)
  })

  it('updateProject: geçerli logo kaydolur, geçersiz yok sayılır, kaldırılır', () => {
    const { updateProject } = useStore.getState()
    updateProject('sr', { logo: PNG, client: 'Yeni Müşteri' })
    expect(useStore.getState().projects[0].logo).toBe(PNG)
    expect(useStore.getState().projects[0].client).toBe('Yeni Müşteri')
    updateProject('sr', { logo: 'data:text/html;base64,AAAA' })
    expect(useStore.getState().projects[0].logo).toBe(PNG)
    updateProject('sr', { logo: null })
    expect(useStore.getState().projects[0].logo).toBeNull()
  })

  it('resetMock saklanan proje verisini siler', () => {
    useStore.getState().createProject({ title: 'Geçici' })
    useStore.getState().resetMock()
    expect(localStorage.getItem(PROJECTS_KEY)).toBeNull()
    expect(useStore.getState().projects).toHaveLength(4)
  })
})
