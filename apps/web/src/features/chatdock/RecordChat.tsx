import { MessageCircle } from 'lucide-react'
import { Button, pushFlag } from '../../ui'
import { useCustomerView } from '../../data'
import { useChatChannels } from '../../data/chat'
import { DATA_SOURCE, type ChatRecordKind } from '../../repo'
import { RecordThread } from './RecordThread'
import { useDock } from './dockStore'
import { useEnsureRecordChannel, useOpenRecordChat, RECORD_LABEL } from './hooks'
import './chatdock.css'

// Kayıt sayfalarına gömülen parçalar: "Claude'la konuş" düğmesi (kutuyu açar/oluşturur) ve "Sohbet" bölümü (aynı akış, oku + yanıtla).
// İkisi de müşteri görünümünde ve mock modunda çizilmez.

interface ButtonProps {
  recordType: ChatRecordKind
  recordId: string
  size?: 'sm' | 'md'
  /** Kutu açıldıktan sonra (örn. çekmeceyi kapatmak için). */
  onOpened?: () => void
}

// Mock modunda (sunucu yok) hiçbir şey çizilmez ve sunucu kancaları çağrılmaz: DATA_SOURCE derleme zamanı sabitidir.
export function ChatWithClaudeButton(props: ButtonProps) {
  return DATA_SOURCE === 'http' ? <HttpButton {...props} /> : null
}

function HttpButton({ recordType, recordId, size = 'md', onOpened }: ButtonProps) {
  const customerView = useCustomerView()
  const o = useOpenRecordChat()
  if (customerView) return null
  return (
    <Button
      size={size}
      disabled={o.pending}
      aria-label={`Claude'la konuş: ${RECORD_LABEL[recordType]}`}
      onClick={() => {
        o.open(recordType, recordId, onOpened)
      }}
    >
      <MessageCircle size={16} strokeWidth={1.75} aria-hidden="true" /> Claude'la konuş
    </Button>
  )
}

/** Kayıt sayfasında "Sohbet" bölümü: kutuyla aynı akış. Kanal yoksa ilk yanıtta oluşturulur. */
export function RecordChatSection(props: { recordType: ChatRecordKind; recordId: string }) {
  return DATA_SOURCE === 'http' ? <HttpSection {...props} /> : null
}

function HttpSection({ recordType, recordId }: { recordType: ChatRecordKind; recordId: string }) {
  const customerView = useCustomerView()
  const channels = useChatChannels(!customerView)
  const ensure = useEnsureRecordChannel()
  const open = useDock((s) => s.open)
  if (customerView) return null
  const channel = channels.data.items.find((c) => c.kind === 'record' && c.record?.type === recordType && c.record.id === recordId)
  return (
    <section className="cd-sec" aria-label="Sohbet" data-testid="record-chat-section">
      <div className="cd-sec-h">
        <h2 className="is-h3">Sohbet</h2>
        {channel && (
          <Button size="sm" variant="subtle" onClick={() => open(channel.id)}>
            Kutuda aç
          </Button>
        )}
      </div>
      <RecordThread
        channel={channel}
        label="Kayıt sohbeti"
        active
        ensure={async () => {
          try {
            return await ensure.mutateAsync({ recordType, recordId })
          } catch (e) {
            pushFlag({ channel: 'hata', title: 'Sohbet açılamadı', ...(e instanceof Error ? { description: e.message } : {}) })
            throw e
          }
        }}
      />
    </section>
  )
}
