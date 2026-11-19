import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Copy } from 'lucide-react'
import { useAgentAccounts } from '../../data'
import { Button, Card, Input, Select, pushFlag } from '../../ui'
import { AgentKitCard } from './AgentKitCard'
import { copyText } from './agentsLib'
import { GATES, connectSteps, gateBrief, type Gate } from './connectLib'
import './dashboard.css'

function Code({ text, label }: { text: string; label: string }) {
  return (
    <div className="u-display-grid_gap-8">
      <pre className="ag-code" tabIndex={0} aria-label={label}>{text}</pre>
      <div>
        <Button
          size="sm"
          aria-label={`${label}: kopyala`}
          onClick={async () => {
            const ok = await copyText(text)
            pushFlag({ channel: ok ? 'basari' : 'hata', title: ok ? 'Kopyalandı' : 'Kopyalanamadı', description: ok ? label : 'Metni elle seçip kopyalayın.' })
          }}
        >
          <Copy size={14} strokeWidth={1.75} aria-hidden="true" /> Kopyala
        </Button>
      </div>
    </div>
  )
}

/** Ayarlar > Bağlanma (§9.3, KA-23): CEO'nun ajan kullanıcısında yaptığı 6 adım ve kapı ajanı brief şablonu. */
export function ConnectTab() {
  const { data: agents } = useAgentAccounts()
  const [pick, setPick] = useState('')
  const [gate, setGate] = useState<Gate>('spec-critic')
  const [specKey, setSpecKey] = useState('')
  const agent = pick || agents[0]?.id || 'backend-engineer'
  const s = connectSteps(agent)
  return (
    <div className="dash-grid">
      <p className="subtle u-margin-0">
        Bu adımlar ajan kullanıcısında (CEO hesabında değil) yapılır. Token hiçbir komuta, kabuk geçmişine, <code>.mcp.json</code> dosyasına ya da repoya düz yazılmaz.{' '}
        <Link to="/yardim/mcp-baglantisi#claude-mcp-add">MCP bağlantı kılavuzu</Link>
      </p>
      <Select
        label="Ajan"
        value={agent}
        onChange={(e) => setPick(e.target.value)}
        options={[...new Set([...agents.map((a) => a.id), 'backend-engineer'])].map((id) => ({ value: id, label: id }))}
        help="Komutlardaki ajan kimliği buna göre dolar."
      />
      <Card aria-labelledby="cn-1">
        <h2 id="cn-1" className="dash-card-h u-font-size-14">1. Token oluşturun</h2>
        <p className="subtle">Ayarlar &gt; Ajanlar sekmesinde ajan için token oluşturun (oturum onayı), kapsam, proje ve süreyi seçin (7, 30 ya da 90 gün; varsayılan 7). Token yalnız bir kez gösterilir.</p>
      </Card>
      <Card aria-labelledby="cn-2">
        <h2 id="cn-2" className="dash-card-h u-font-size-14">2. TabTab ara CA'sını verin</h2>
        <p className="subtle">Ajan kullanıcısına yalnız TabTab ara CA sertifikası verilir; anahtar zincirine eklenmez.</p>
        <Code text={s.ca} label="CA kurulumu" />
      </Card>
      <Card aria-labelledby="cn-3">
        <h2 id="cn-3" className="dash-card-h u-font-size-14">3. Token'ı dosyaya yazın</h2>
        <p className="subtle">Dosya yalnız sahibine açık (600) olur; içeriği bir editörle yapıştırın. Komut başındaki boşluk, kabuk geçmişine yazılmaması içindir (<code>HIST_IGNORE_SPACE</code>).</p>
        <Code text={s.tokenFile} label="Token dosyası" />
      </Card>
      <Card aria-labelledby="cn-4">
        <h2 id="cn-4" className="dash-card-h u-font-size-14">4. MCP sunucusunu kaydedin</h2>
        <p className="subtle">Claude Code'un <code>headersHelper</code> desteğiyle başlık bir betikten üretilir; token yapılandırmaya düz yazılmaz. <code>--scope project</code> ve repo içindeki <code>.mcp.json</code> yasaktır.</p>
        <Code text={s.header} label="header.sh betiği" />
        <div className="u-margin-top-8"><Code text={s.add} label="MCP kaydı" /></div>
        <details className="u-margin-top-12">
          <summary>Yedek yol: <code>headersHelper</code> çalışmıyorsa</summary>
          <div className="dash-warn u-margin-top-8" role="note">
            <span><b>Sızıntı notu:</b> bu yolda token <code>~/.claude.json</code> içine düz yazılır ve komut satırında görünür. Yalnız <code>headersHelper</code> kullanılamazsa seçin; ardından dosya iznini 600 yapın ve token'ı bir kez iptal edip yenileyin.</span>
          </div>
          <Code text={s.fallback} label="Yedek kayıt komutu" />
        </details>
      </Card>
      <Card aria-labelledby="cn-5">
        <h2 id="cn-5" className="dash-card-h u-font-size-14">5. Doğrulayın</h2>
        <p className="subtle">
          <code>claude mcp list</code> çıktısında <code>tabtab … connected</code> görünmeli; dosya izinleri <code>600</code> olmalı; Claude Code'da <code>/mcp</code> ekranında araç listesi açılmalı ve <code>list_projects</code> token projelerini dönmeli.
        </p>
        <Code text={s.verify} label="Doğrulama komutları" />
      </Card>
      <Card aria-labelledby="cn-6">
        <h2 id="cn-6" className="dash-card-h u-font-size-14">6. İptal</h2>
        <p className="subtle">Ayarlar &gt; Ajanlar sekmesinden token'ı iptal edin; ajanın bir sonraki araç çağrısı <code>401</code> alır.</p>
      </Card>
      <AgentKitCard />
      <Card aria-labelledby="cn-b">
        <h2 id="cn-b" className="dash-card-h u-font-size-14">Kapı ajanı brief şablonu</h2>
        <p className="subtle">Kapı ajanına (spec-critic, appsec, architecture-board) verilecek görev metni. Güvenilmeyen içerik kuralı zorunludur.</p>
        <div className="dash-grid dash-2">
          <Select label="Kapı" value={gate} onChange={(e) => setGate(e.target.value as Gate)} options={GATES.map((g) => ({ value: g, label: g }))} />
          <Input label="Spec anahtarı" value={specKey} placeholder="spec-0004" onChange={(e) => setSpecKey(e.target.value)} autoComplete="off" />
        </div>
        <div className="u-margin-top-8"><Code text={gateBrief(gate, specKey)} label="Kapı ajanı brief şablonu" /></div>
      </Card>
    </div>
  )
}
