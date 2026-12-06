import { lazy, Suspense } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Button, Card, Lozenge, PageHeader, Segmented, TabPanel, Tabs, Toggle, LoadingState } from '../../ui'
import { MOTION_LABEL, THEME_LABEL, usePreferences, type Motion, type Theme } from '../../app/preferences'
import { NotificationPrefs } from './settings'
import { AuditTab } from './AuditTab'
import { AgentsTab } from './AgentsTab'
import { ConnectTab } from './ConnectTab'
import { useAllProjects, useGit } from '../../data'
import { SetupResumeCard } from '../setup/SetupResumeCard'
import { productRepos } from '../../mocks/selectors'
import './dashboard.css'
import { PageGuideButton } from '../tour/PageGuideButton'

// Güncelleme sekmesi api-contract (zod) ister: ana pakete girmez (CSP/Trusted Types, bkz. zodConfig.ts).
const SecurityTab = lazy(() => import('./SecurityTab').then((m) => ({ default: m.SecurityTab })))
const UpdateTab = lazy(() => import('../git/UpdateTab').then((m) => ({ default: m.UpdateTab })))

// Onay politikaları sekmesi de api-contract (zod) ister: UpdateTab gibi ana pakete girmez.
const PermissionGuideTab = lazy(() => import('./PermissionGuideTab').then((m) => ({ default: m.PermissionGuideTab })))
const TransferTab = lazy(() => import('../transfer/TransferTab').then((m) => ({ default: m.TransferTab })))
const PoliciesTab = lazy(() => import('../policies/PoliciesTab').then((m) => ({ default: m.PoliciesTab })))

const TABS = [{ id: 'genel', label: 'Genel' }, { id: 'ajanlar', label: 'Ajanlar' }, { id: 'yetkiler', label: 'Yetkiler' }, { id: 'politikalar', label: 'Onay politikaları' }, { id: 'baglanma', label: 'Bağlanma' }, { id: 'guvenlik', label: 'Güvenlik' }, { id: 'guncelleme', label: 'Güncelleme' }, { id: 'tasima', label: 'Taşıma' }, { id: 'denetim', label: 'Denetim' }]

/** Proje listesi yalnız burada okunur; sekme kodu (zod) tembel yüklenir. */
function PoliciesPanel() {
  const { data: projects } = useAllProjects()
  return (
    <Suspense fallback={<LoadingState />}>
      <PoliciesTab projects={projects.map((p) => ({ id: p.id, code: p.key, title: p.title }))} />
    </Suspense>
  )
}

/** TabTab'ın kendi (ürün) deposu: yönetilen projelerin depolarından ayrı gösterilir. */
function ProductRepos() {
  const { repositories: repos, pullRequests: prs } = useGit()
  const list = productRepos(repos)
  return (
    <Card aria-labelledby="s-r">
      <h2 id="s-r" className="dash-card-h u-font-size-14">Ürün deposu (TabTab)</h2>
      <p className="subtle">TabTab uygulamasının kendi kaynak kodu. Yönetilen projelerin depoları ilgili projenin bilgi kartındadır.</p>
      <ul className="dash-list">
        {list.map((r) => (
          <li key={r.id}>
            <div className="t">
              <a href={r.url} target="_blank" rel="noreferrer noopener">{r.url}</a>
              <div className="m">{r.defaultBranch} · {prs.filter((p) => p.repoId === r.id && p.state === 'open').length} açık PR</div>
            </div>
            <Lozenge tone="def">Ürün</Lozenge>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** /ayarlar: sekmeler `?t=genel|denetim`. */
export function SettingsPage() {
  const { theme, motion, setTheme, setMotion, tab: tabPrefs, setTab: setTabPrefs } = usePreferences()
  const [params, setParams] = useSearchParams()
  const raw = params.get('t')
  const tab = TABS.some((t) => t.id === raw) ? (raw as string) : 'genel'
  const setTab = (id: string) =>
    setParams((prev) => {
      const p = new URLSearchParams(prev)
      if (id === 'genel') p.delete('t')
      else p.set('t', id)
      return p
    })
  return (
    <>
      <PageHeader meta={<PageGuideButton id="ayarlar" />} title="Ayarlar" description="Bildirimler, görünüm, ajanlar ve token'lar, yetkiler, ajan bağlantısı, güvenlik (parola, isteğe bağlı passkey), onay politikaları, taşıma (dışa/içe aktarma) ve denetim kaydı." />
      <Tabs aria-label="Ayar bölümleri" idPrefix="ayar" items={TABS} value={tab} onChange={setTab} />
      <div className="u-margin-top-16">
        <TabPanel idPrefix="ayar" id="denetim" value={tab}>
          <AuditTab />
        </TabPanel>
        <TabPanel idPrefix="ayar" id="ajanlar" value={tab}>
          <AgentsTab />
        </TabPanel>
        <TabPanel idPrefix="ayar" id="yetkiler" value={tab}>
          <Suspense fallback={<LoadingState />}>
            <PermissionGuideTab />
          </Suspense>
        </TabPanel>
        <TabPanel idPrefix="ayar" id="politikalar" value={tab}>
          <PoliciesPanel />
        </TabPanel>
        <TabPanel idPrefix="ayar" id="baglanma" value={tab}>
          <ConnectTab />
        </TabPanel>
        <TabPanel idPrefix="ayar" id="guvenlik" value={tab}>
          <Suspense fallback={<LoadingState />}>
            <SecurityTab />
          </Suspense>
        </TabPanel>
        <TabPanel idPrefix="ayar" id="guncelleme" value={tab}>
          <Suspense fallback={<LoadingState />}>
            <UpdateTab />
          </Suspense>
        </TabPanel>
        <TabPanel idPrefix="ayar" id="tasima" value={tab}>
          <Suspense fallback={<LoadingState />}>
            <TransferTab />
          </Suspense>
        </TabPanel>
        <TabPanel idPrefix="ayar" id="genel" value={tab}>
          <div className="dash-grid">
            <SetupResumeCard />
            <Card aria-labelledby="s-b">
              <h2 id="s-b" className="dash-card-h u-font-size-14">Bildirimler</h2>
              <NotificationPrefs />
            </Card>
            <Card aria-labelledby="s-g">
              <h2 id="s-g" className="dash-card-h u-font-size-14">Görünüm</h2>
              <div className="dash-grid dash-2">
                <div><b id="tema-l">Tema</b><div className="u-margin-top-8"><Segmented<Theme> aria-label="Tema" value={theme} onChange={setTheme} options={(['light', 'system', 'dark'] as Theme[]).map((v) => ({ value: v, label: THEME_LABEL[v] }))} /></div></div>
                <div><b id="hareket-l">Animasyonlar</b><p className="subtle small">Geçiş ve vurgu animasyonları. Azaltılmış: yalnız solma; Kapalı: animasyon yok.</p><div className="u-margin-top-8"><Segmented<Motion> aria-label="Animasyonlar" value={motion} onChange={setMotion} options={(['full', 'reduced', 'off'] as Motion[]).map((v) => ({ value: v, label: MOTION_LABEL[v] }))} /></div></div>
              </div>
            </Card>
            <Card aria-labelledby="s-t">
              <h2 id="s-t" className="dash-card-h u-font-size-14">Tab kısayolları</h2>
              <p className="subtle small">Cevap alanında soluk öneriyi Tab ile kabul et; Panoda Sıradaki kararlar listesinde Tab ile öneriyi kabul edip sonraki satıra geç. Onay ve imza asla Tab ile verilmez.</p>
              <div className="u-margin-top-8"><Toggle label="Tab kısayolları" checked={tabPrefs.enabled} onChange={(v) => setTabPrefs({ enabled: v })} /></div>
              <div className="u-margin-top-8"><Toggle label="Tab ile cevap onayını bir daha sorma" checked={tabPrefs.skipConfirm} onChange={(v) => setTabPrefs({ skipConfirm: v })} disabled={!tabPrefs.enabled} /></div>
              <div className="u-margin-top-8"><Button size="sm" variant="subtle" onClick={() => setTabPrefs({ tourSeen: false })}>Tab turunu yeniden göster</Button></div>
            </Card>
            <ProductRepos />
            <Card aria-labelledby="s-p">
              <h2 id="s-p" className="dash-card-h u-font-size-14">Onay politikaları</h2>
              <p className="subtle">Hangi eylemin oturum onayı, ek passkey ya da onaysız geçeceğini yalnız CEO belirler; ajan değiştiremez. <Link to="?t=politikalar">Politikaları yönet</Link> · <Link to="/onaylar">Bekleyen onaylar</Link></p>
            </Card>
          </div>
        </TabPanel>
      </div>
    </>
  )
}
