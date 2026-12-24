import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Database, FlaskConical, PartyPopper, Play, ShieldCheck, Upload } from 'lucide-react'
import { Lozenge, Toggle } from '../../ui'
import { ImportArt } from './art'
import { FollowUpWizard } from './FollowUp'
import { CopyBlock } from './panels'
import type { SetupApi } from './setupApi'
import { GUIDE_DATA_IMPORT, IMPORT_SOURCES, ROUTE_IMPORT, importCmdDocker, importCmdStack } from './setupText'

const ITEMS = [
  { key: 'kaynak', label: 'Nereden taşıyoruz?', Icon: Database },
  { key: 'dosya', label: 'Dosyayı hazırlayın', Icon: Upload },
  { key: 'deneme', label: 'Deneme çalıştırması', Icon: FlaskConical },
  { key: 'aktar', label: 'Gerçek aktarım', Icon: Play },
  { key: 'dogrula', label: 'Doğrulama', Icon: ShieldCheck },
  { key: 'bitti', label: 'Bitti', Icon: PartyPopper },
]

/** Aynı işin iki komutu: önce kök kurulum (`docker compose`), sonra `./stack`. */
function TwoInstallCmds({ label, docker, stack }: { label: string; docker: string; stack: string }) {
  return (
    <>
      <p className="subtle small">Kök klasörde <code>docker compose</code> ile kurduysanız:</p>
      <CopyBlock label={label} text={docker} />
      <p className="subtle small"><code>./stack</code> ile kurduysanız:</p>
      <CopyBlock label={`${label} (./stack)`} text={stack} />
    </>
  )
}

/** Veri aktarımı sihirbazı (kendi rotası: /baslangic/aktarim). BookStack ya da Plane; her adım tek bir iş. */
export function ImportWizard({ api }: { api?: SetupApi }) {
  const [src, setSrc] = useState<'bookstack' | 'plane'>('bookstack')
  const source = IMPORT_SOURCES.find((s) => s.id === src)!
  const file = src === 'bookstack' ? 'bs.json' : 'plane.json'
  return (
    <FollowUpWizard
      {...(api ? { api } : {})}
      stepId="aktarim"
      from={ROUTE_IMPORT}
      title="Veri aktarımı"
      items={ITEMS}
      render={(key, c) => {
        const present = c.status.importers[src]
        const cmdStep = (i: number, intro: string) => {
          const cmd = source.cmds[i]!
          return {
            body: (
              <>
                <p className="sw-what">{intro}</p>
                <TwoInstallCmds label={`${source.title} ${cmd.label}`} docker={importCmdDocker(cmd.args)} stack={importCmdStack(cmd.args)} />
                <Toggle label="Tamamlandı" size="sm" checked={c.step.data[cmd.key] === true} disabled={!present} onChange={(v) => void c.saveData({ [cmd.key]: v })} />
                {!present && <p className="subtle small">Aktarıcı bu kurulumda henüz yok; komut hazır olunca çalışır.</p>}
              </>
            ),
          }
        }
        switch (key) {
          case 'kaynak':
            return {
              art: <ImportArt />,
              body: (
                <>
                  <p className="sw-what">Eski kayıtlarınızı elle yazmadan TabTab'a taşıyabilirsiniz. Önce hiçbir şeyi değiştirmeyen bir deneme yapılır; emin olunca gerçek aktarım gelir.</p>
                  <div className="sw-choice" role="radiogroup" aria-label="Kaynak">
                    {IMPORT_SOURCES.map((s) => (
                      <button key={s.id} type="button" role="radio" aria-checked={src === s.id} className={`sw-pick${src === s.id ? ' on' : ''}`} onClick={() => setSrc(s.id)}>
                        <Database size={20} aria-hidden="true" /> <b>{s.title}</b>
                        {!c.status.importers[s.id] && <Lozenge tone="warn">Bu sürümde yok</Lozenge>}
                      </button>
                    ))}
                  </div>
                </>
              ),
            }
          case 'dosya':
            return {
              body: (
                <>
                  <p className="sw-what">{source.title} dökümünü (<code>{file}</code>) kendi bilgisayarınızda alın, sonra bu komutla sunucuya koyun. Komut host'ta, sizin kullanıcınızla çalışır.</p>
                  <TwoInstallCmds
                    label="Dökümü sunucuya koy"
                    docker={`docker compose exec -T tabtab sh -c 'umask 077 && mkdir -p /data/import && cat > /data/import/${file}' < ./${file}`}
                    stack={`./stack tabtab import-put ./${file}`}
                  />
                  <p className="sw-note">Ayrıntılı anlatım: <Link to={GUIDE_DATA_IMPORT}>Plane ve BookStack'ten geçiş</Link></p>
                </>
              ),
            }
          case 'deneme': return cmdStep(0, 'Bu komut hiçbir şey yazmaz; yalnız ne yapacağını gösterir. Çıktıda hata yoksa devam edin.')
          case 'aktar': return cmdStep(1, 'Şimdi gerçek aktarım. Birkaç dakika sürebilir.')
          case 'dogrula': return cmdStep(2, 'Aktarılan kayıtların sayısı ve içeriği kaynakla karşılaştırılır.')
          default:
            return { body: <p className="sw-what">Harika! Aktarımı bitirdiyseniz aşağıdaki düğmeyle "Sonraki adımlar"a dönün. İsterseniz diğer kaynağı da (BookStack ya da Plane) aynı sihirbazla taşıyabilirsiniz.</p> }
        }
      }}
    />
  )
}
