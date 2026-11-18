import type { WorkSettings } from '@tabtab/domain'

/** Ajan iş alımı kuralları ve zamanlanmış işler (ilk durum). */
export const workSettings: WorkSettings = {
  autoIntake: true,
  intake: [
    { role: 'react-engineer', lanes: 'Lane 1-3', note: 'Spec imzalı, iş Yapılacak', enabled: true },
    { role: 'devops-sre', lanes: 'Lane 1-3', note: 'Altyapı ve Docker işleri', enabled: true },
    { role: 'qa-engineer', lanes: 'Lane 1-3', note: "İş İncelemede'ye geçince", enabled: true },
    { role: 'appsec', lanes: 'Lane 2-3', note: 'Kimlik, girdi, gizli değer, dış çağrı', enabled: true },
    { role: 'business-analyst', lanes: 'Lane 1-3', note: 'Bekleyen iş için hızlı spec', enabled: false },
  ],
  jobs: [
    { id: 'j1', title: 'Haftalık durum raporu', agentId: 'delivery-manager', rule: 'Her Cuma 17:00', next: 'Cuma 17:00', enabled: true },
    { id: 'j2', title: 'Bağımlılık güvenlik taraması', agentId: 'appsec', rule: 'Her gün 03:00', next: 'Yarın 03:00', enabled: true },
    { id: 'j3', title: 'Yedekleme geri dönüş denemesi', agentId: 'devops-sre', rule: "Ayın ilk Pazartesi'si 10:00", next: '7 Aralık 10:00', enabled: false },
  ],
}
