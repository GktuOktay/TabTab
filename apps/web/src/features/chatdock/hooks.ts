import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { pushFlag } from '../../ui'
import { repo, type ChatChannelInfo, type ChatRecordKind } from '../../repo'
import { chatKeys } from '../../data/keys'
import { unwrap } from '../../data/records'
import { useDock, MAX_OPEN_BOXES } from './dockStore'

/** Dar ekran (tek tam ekran sayfa) eşiği; uygulamanın mobil kırılımıyla aynı. */
export const MOBILE_PX = 860
const BOX_W = 340
const GAP = 12
/** Sağdaki rayın (çipler + başlatıcı) payı. */
const RAIL = 96

export interface DockLayout {
  mobile: boolean
  /** Aynı anda yan yana açık kutu sayısı (genişliğe göre 1-3). */
  max: number
}

const measure = (): DockLayout => {
  const w = typeof window === 'undefined' ? 1440 : window.innerWidth
  if (w < MOBILE_PX) return { mobile: true, max: 1 }
  return { mobile: false, max: Math.min(MAX_OPEN_BOXES, Math.max(1, Math.floor((w - RAIL - 16) / (BOX_W + GAP)))) }
}

export function useDockLayout(): DockLayout {
  const [l, setL] = useState(measure)
  useEffect(() => {
    const on = (): void => setL((cur) => {
      const n = measure()
      return n.mobile === cur.mobile && n.max === cur.max ? cur : n
    })
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return l
}

/** Kayıt sohbetini al-ya-da-oluştur; kanal listesini yeniler. */
export function useEnsureRecordChannel() {
  const qc = useQueryClient()
  return useMutation<ChatChannelInfo, Error, { recordType: ChatRecordKind; recordId: string }>({
    mutationFn: (v) => unwrap(repo.chat.recordChannel(v.recordType, v.recordId)),
    // Kanal listesi yenilenmeden kutu açılırsa ChatDock yeni kanalı "kapsam dışı" sanıp düşürür: yenileme beklenir.
    onSuccess: () => qc.invalidateQueries({ queryKey: chatKeys.channels }),
  })
}

/** Kaydın sohbet kutusunu açar (yoksa oluşturur). */
export function useOpenRecordChat() {
  const ensure = useEnsureRecordChannel()
  const open = useDock((s) => s.open)
  return {
    pending: ensure.isPending,
    error: ensure.error?.message ?? null,
    open: (recordType: ChatRecordKind, recordId: string, onOpened?: () => void): void => {
      ensure.mutate(
        { recordType, recordId },
        {
          onSuccess: (ch) => {
            open(ch.id)
            onOpened?.()
          },
          onError: (e) => pushFlag({ channel: 'hata', title: 'Sohbet açılamadı', description: e.message }),
        },
      )
    },
  }
}

/** Kayıt türü → sayfa yolu (başlık bağlantısı). */
export function recordPath(type: ChatRecordKind, id: string, projectId: string | null): string {
  switch (type) {
    case 'issue':
      return `/isler/${id}`
    case 'question':
      return `/sorular/${id}`
    case 'spec':
      return `/specler/${id}`
    case 'diagram':
      return `/mimari?d=${id}${projectId ? `&p=${projectId}` : ''}`
    case 'approval':
      return '/onaylar'
    case 'document':
      return `/belgeler/${id}`
    case 'requirement':
      return '/isterler'
  }
}

export const RECORD_LABEL: Record<ChatRecordKind, string> = { issue: 'İş', question: 'Soru', spec: 'Spec', diagram: 'Diyagram', approval: 'Onay', document: 'Belge', requirement: 'İster' }
