import { useStore } from '../mocks/store'
import { fail, succeed, type Repo } from './types'

/** Bugünkü zustand store'unu sarar (davranış aynı). Bileşen testleri ve `/_kit` için. Oturum her zaman açık. */
export function createMockRepo(): Repo {
  const st = () => useStore.getState()
  return {
    auth: {
      me: async () => succeed({ kind: 'ceo' as const, customerView: st().customerView }),
      login: async () => succeed(undefined),
      enroll: async () => succeed(undefined),
      recover: async () => succeed(undefined),
      logout: async () => succeed(undefined),
    },
    projects: {
      list: async () => succeed(st().projects),
      get: async (id) => {
        const p = st().projects.find((x) => x.id === id)
        return p ? succeed(p) : fail('not_found', 'Proje bulunamadı.', 404)
      },
      create: async (input) => {
        const p = st().createProject(input)
        return p ? succeed(p) : fail('forbidden', 'İşlem reddedildi.', 403)
      },
      update: async (id, patch) => {
        st().updateProject(id, patch)
        const p = st().projects.find((x) => x.id === id)
        return p ? succeed(p) : fail('not_found', 'Proje bulunamadı.', 404)
      },
    },
  }
}
