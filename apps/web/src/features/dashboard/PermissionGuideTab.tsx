import { useMemo } from 'react'
import { buildPermissionGuide, type Scope } from '@tabtab/domain'
import { MCP_TOOL_CATALOG } from '@tabtab/api-contract'
import { Card } from '../../ui'
import { SCOPES as TOKEN_SCOPES } from './agentsLib'
import './dashboard.css'

/** Yetki kılavuzu metinleri (spec-0012, docs/kanit/0012-copy-deck.md). i18n katmanı yok: yerel TR tablo. */
const TXT = {
  title: 'Yetkiler',
  intro: 'Kimin hangi eylemi yapabildiğini gösterir. Bu sayfa yalnız okunur; burada hiçbir ayar değişmez.',
  humanTitle: 'İnsan',
  humanIntro: 'CEO oturumu ve müşteri görünümü. Bu üründe başka insan rolü yoktur.',
  agentTitle: 'Ajan',
  agentIntro: "Ajan token'ı yalnız kapsamın verdiği eylemleri yapabilir.",
  mcpTitle: 'MCP araçları',
  mcpIntro: 'Her araç tek bir eyleme bağlıdır. Kapsam, aracı çağırmak için token\'da gereken izindir.',
  action: 'Eylem',
  ceo: 'CEO oturumu',
  customer: 'Müşteri görünümü',
  passkey: 'Ek passkey',
  scope: 'Kapsam',
  actions: 'Eylemler',
  tool: 'Araç',
  write: 'Yazma',
  description: 'Açıklama',
  notAllowedTitle: 'Ajanın yapamadığı eylemler',
  notAllowedNote: 'Bu eylemlerin hepsi yalnız CEO oturumunda yapılır.',
  projectsNote: 'Proje listesi: token tüm projelere ya da seçili projelere erişir. Bu sınır kapsamdan bağımsız çalışır.',
  passkeyNote: 'Ek passkey: oturum yeter. Onay politikası passkey kipindeyse doğrulama zorunlu olur.',
  can: 'Yapabilir',
  read: 'Okuma',
  none: 'Yok',
  needed: 'Gerekir',
  yes: 'Evet',
  no: 'Hayır',
  anyGate: 'Bu kapılardan biri yeterli.',
  inputGate: 'Kapı, araç girdisindeki kapıya göre seçilir.',
} as const

const gateText = (gate: string) => `${gate} kapısını geçirir ve bu kapının bulgularını kapatır.`

/** Her kapsam için açıklama; `Scope`a üye eklenirse `satisfies` derlemeyi kırar. */
export const SCOPE_DESCRIPTION = {
  read: 'Kayıtları okur. Çalıştırıcı başlangıç ve çalışma kayıtlarını (recordRunnerStart, recordRunnerRun) ve iş özeti yazımını (saveWorkSummary) da bu kapsamla yapar. Salt okuma değildir.',
  'write:issues': 'İş, görev, modül, etiket, döngü, risk, teslim ve beklenti kayıtlarını oluşturur ve günceller. İş ilişkisi, PR bağlantısı ve CI durumu ekler. İş üstlenir, yeniler ve bırakır.',
  'write:questions': 'Soru açar, geri çeker ve yorumla yanıtlar; gereksinim oluşturur ve günceller (reddetme ve teslim CEO\'dadır). Cevaplama CEO\'dadır.',
  'write:specs': 'Karardan spec oluşturur, gönderir ve revize eder; kapı ekler (addGate). İmzalama CEO\'dadır.',
  'write:comments': 'Soru ve iş kayıtlarına yorum ekler; mesaj gönderir (sendMessage), belgeye yorum yazar (addDocComment), diyagram pini yanıtlar (answerDiagramPin) ve diyagram isteğini işler (handleDiagramRequest).',
  'write:docs': 'Belge, diyagram, diyagram pini, rapor ve sözlük terimi oluşturur; Penpot bağlantısı ekler, değişiklik önerir ve dosya yükler.',
  'write:approvals': 'Onay ister. Onayı CEO verir.',
  'write:projects': 'Ajan onay beklemeden proje açar. Yalnız tüm projeler erişimiyle verilebilir.',
  'gate:spec-critic': gateText('spec-critic'),
  'gate:appsec': gateText('appsec'),
  'gate:architecture-board': gateText('architecture-board'),
} as const satisfies Record<Scope, string>

const SCOPE_LABEL = Object.fromEntries(TOKEN_SCOPES.map((s) => [s.value, s.label])) as Record<Scope, string>

function scopeNote(scope: string): string | null {
  if (scope.includes('|')) return TXT.anyGate
  if (scope === 'gate:*') return TXT.inputGate
  return null
}

/** Ayarlar > Yetkiler: salt okunur kılavuz; veri derleme zamanında gömülü, istek ve denetim yok. */
export function PermissionGuideTab() {
  const guide = useMemo(() => buildPermissionGuide(MCP_TOOL_CATALOG), [])
  return (
    <div className="dash-grid">
      <p className="subtle">{TXT.intro}</p>
      <Card aria-labelledby="yk-i">
        <h2 id="yk-i" className="dash-card-h u-font-size-14">{TXT.humanTitle}</h2>
        <p className="subtle small">{TXT.humanIntro}</p>
        <div className="u-overflow-auto">
          <table className="dash-mtx">
            <caption className="sr-only">{TXT.humanTitle}: eylemler</caption>
            <thead><tr><th scope="col">{TXT.action}</th><th scope="col">{TXT.ceo}</th><th scope="col">{TXT.customer}</th><th scope="col">{TXT.passkey}</th></tr></thead>
            <tbody>
              {guide.human.map((r) => (
                <tr key={r.action}>
                  <td>{r.action}</td>
                  <td>{TXT.can}</td>
                  <td>{r.customerView === 'okuma' ? TXT.read : TXT.none}</td>
                  <td>{r.webauthn ? TXT.needed : <span aria-label="gerekmez">-</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="subtle small">{TXT.passkeyNote}</p>
      </Card>
      <Card aria-labelledby="yk-a">
        <h2 id="yk-a" className="dash-card-h u-font-size-14">{TXT.agentTitle}</h2>
        <p className="subtle small">{TXT.agentIntro}</p>
        <div className="u-overflow-auto">
          <table className="dash-mtx">
            <caption className="sr-only">{TXT.agentTitle}: kapsamlar</caption>
            <thead><tr><th scope="col">{TXT.scope}</th><th scope="col">{TXT.actions}</th></tr></thead>
            <tbody>
              {guide.agentScopes.map((r) => (
                <tr key={r.scope}>
                  <td><b>{SCOPE_LABEL[r.scope]}</b> <code>{r.scope}</code><div className="subtle small">{SCOPE_DESCRIPTION[r.scope]}</div></td>
                  <td>{r.actions.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="subtle small">{TXT.projectsNote}</p>
        <h3 className="u-font-size-14">{TXT.notAllowedTitle}</h3>
        <p className="subtle small">{TXT.notAllowedNote}</p>
        <ul className="dash-list">
          {guide.agentCannot.map((a) => <li key={a}>{a}</li>)}
        </ul>
      </Card>
      <Card aria-labelledby="yk-m">
        <h2 id="yk-m" className="dash-card-h u-font-size-14">{TXT.mcpTitle}</h2>
        <p className="subtle small">{TXT.mcpIntro}</p>
        <div className="u-overflow-auto">
          <table className="dash-mtx">
            <caption className="sr-only">{TXT.mcpTitle}</caption>
            <thead><tr><th scope="col">{TXT.tool}</th><th scope="col">{TXT.action}</th><th scope="col">{TXT.scope}</th><th scope="col">{TXT.write}</th><th scope="col">{TXT.description}</th></tr></thead>
            <tbody>
              {guide.mcp.map((r) => {
                const note = scopeNote(r.scope)
                return (
                  <tr key={r.name}>
                    <td>{r.name}</td>
                    <td>{r.action}</td>
                    <td>{r.scope}{note && <div className="subtle small">{note}</div>}</td>
                    <td>{r.mode === 'yazar' ? TXT.yes : TXT.no}</td>
                    <td>{r.title}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
