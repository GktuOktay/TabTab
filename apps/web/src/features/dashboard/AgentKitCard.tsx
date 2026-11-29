import { useState } from 'react'
import { Download, Eye } from 'lucide-react'
import { useAllProjects } from '../../data'
import { Button, Card, buttonClass } from '../../ui'
import { agentKitApi, type AgentKitApi } from './agentKitApi'
import './dashboard.css'

/** Proje başına "Ajan kiti indir" ve CLAUDE.md önizlemesi. Kit token içermez; ajan kılavuzu ayrıca `get_agent_guide` ile alınır. */
export function AgentKitCard({ api = agentKitApi() }: { api?: AgentKitApi }) {
  const { data: projects } = useAllProjects()
  const [open, setOpen] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [err, setErr] = useState('')

  const preview = async (id: string) => {
    if (open === id) return setOpen(null)
    setErr('')
    const r = await api.preview(id)
    if (!r.ok) return setErr(r.reason)
    setText(r.data.files.find((f) => f.path === 'CLAUDE.md')?.content ?? '')
    setOpen(id)
  }

  return (
    <Card aria-labelledby="ak-h">
      <h2 id="ak-h" className="dash-card-h u-font-size-14">Ajan kiti</h2>
      <p className="subtle">
        Projeye göre doldurulmuş <code>CLAUDE.md</code>, <code>mcp.json.example</code> ve kontrol listesi. Ajan TabTab'ı doğru ve ucuz kullansın diye repoya koyun. Token içermez; ajan kılavuzu oturum başında <code>get_agent_guide</code> ile de alınır.
      </p>
      {projects.length === 0 && <p className="subtle">Henüz proje yok.</p>}
      {projects.map((p) => (
        <div key={p.id} className="u-margin-top-8">
          <div className="u-display-flex_gap-8_align-items-center_flex-wrap-wrap">
            <b>{p.title}</b>
            <code>{p.key}</code>
            <Button size="sm" className="ag-right" aria-label={`${p.title}: CLAUDE.md önizle`} onClick={() => void preview(p.id)}>
              <Eye size={14} strokeWidth={1.75} aria-hidden="true" /> {open === p.id ? 'Önizlemeyi kapat' : 'CLAUDE.md önizle'}
            </Button>
            <a className={buttonClass({ variant: 'primary', size: 'sm' })} href={api.zipUrl(p.id)} download aria-label={`${p.title}: ajan kitini indir`}>
              <Download size={14} strokeWidth={1.75} aria-hidden="true" /> Ajan kitini indir
            </a>
          </div>
          {open === p.id && <pre className="ag-code u-margin-top-8" tabIndex={0} aria-label={`${p.title} CLAUDE.md önizlemesi`}>{text}</pre>}
        </div>
      ))}
      {err && <div className="dash-warn u-margin-top-8" role="alert">{err}</div>}
    </Card>
  )
}
