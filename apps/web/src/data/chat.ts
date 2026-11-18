import { useCallback, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { repo, type ChatAttachmentInfo, type ChatChannelInfo, type ChatConvertInput, type ChatMessageInfo } from '../repo'
import { chatKeys, keys } from './keys'
import { unwrap } from './records'
import type { Read } from './types'

// Sohbet okuma/yazma kancaları (yalnız http modunda kullanılır; mock modunda sohbet store'dadır). SSE `message` olayı
// kanal ve mesaj sorgularını geçersiz kılar (data/live.ts); yedek yoklama DataProvider varsayılanındadır.

const EMPTY_CH: { items: ChatChannelInfo[]; totalUnread: number } = { items: [], totalUnread: 0 }

export function useChatChannels(enabled = true): Read<{ items: ChatChannelInfo[]; totalUnread: number }> {
  const q = useQuery({ queryKey: chatKeys.channels, enabled, queryFn: () => unwrap(repo.chat.channels()) })
  if (q.isPending) return { data: q.data ?? EMPTY_CH, status: enabled ? 'loading' : 'ready' }
  if (q.isError) return { data: q.data ?? EMPTY_CH, status: 'error', error: q.error.message }
  return { data: q.data, status: 'ready' }
}

const PAGE = 100

/** Kanalın son mesajları (eskiden yeniye) + "daha eski" sayfalama. */
export function useChatMessages(channelId: string | undefined): Read<ChatMessageInfo[]> & { hasOlder: boolean; loadOlder: () => Promise<void>; lastSeq: number } {
  const q = useQuery({ queryKey: chatKeys.messages(channelId ?? ''), enabled: !!channelId, queryFn: () => unwrap(repo.chat.messages(channelId!, { limit: PAGE })) })
  const [older, setOlder] = useState<{ channelId: string; items: ChatMessageInfo[]; before: number | null | undefined }>({ channelId: '', items: [], before: undefined })
  const mine = older.channelId === channelId ? older : { channelId: channelId ?? '', items: [], before: undefined }
  const nextBefore = mine.before === undefined ? (q.data?.nextBefore ?? null) : mine.before
  const loadOlder = useCallback(async () => {
    if (!channelId || nextBefore === null) return
    const page = await unwrap(repo.chat.messages(channelId, { before: nextBefore, limit: PAGE }))
    setOlder((prev) => {
      const base = prev.channelId === channelId ? prev.items : []
      return { channelId, items: [...page.items, ...base], before: page.nextBefore }
    })
  }, [channelId, nextBefore])
  const live = q.data?.items ?? []
  const seen = new Set(live.map((m) => m.id))
  const items = [...mine.items.filter((m) => !seen.has(m.id)), ...live]
  const status = !channelId ? 'ready' : q.isPending ? 'loading' : q.isError ? 'error' : 'ready'
  return { data: items, status, ...(q.isError ? { error: q.error.message } : {}), hasOlder: nextBefore !== null, loadOlder, lastSeq: q.data?.lastSeq ?? 0 }
}

export function useSendChatMessage() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { channelId: string; text: string; attachmentIds?: string[] }) => unwrap(repo.chat.send(v.channelId, v.text, v.attachmentIds)),
    onSuccess: (m) => {
      void qc.invalidateQueries({ queryKey: chatKeys.messages(m.channelId) })
      void qc.invalidateQueries({ queryKey: chatKeys.channels })
    },
  })
}

/** Mesajdan soru / beklenen / onay / iş / belge üretir; sohbet ve tüm kayıt sorguları yenilenir (rozetler, listeler). */
export function useConvertChatMessage() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { messageId: string; input: ChatConvertInput }) => unwrap(repo.chat.convert(v.messageId, v.input)),
    onSuccess: () => void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] }),
  })
}

/** Sohbet eki yükleme (B3 dosya deposu: tür ve boyut sunucuda). */
export function useUploadChatFile() {
  return useMutation<ChatAttachmentInfo, Error, { file: File; projectId?: string }>({ mutationFn: (v) => unwrap(repo.chat.upload(v.file, v.projectId)) })
}

/** Açık kanalın okunmamışlarını, yeni mesaj geldikçe okundu işaretler (aynı `seq` için bir kez). */
export function useMarkChannelRead(channelId: string | undefined, lastSeq: number, unread: number, enabled: boolean): void {
  const qc = useQueryClient()
  const done = useRef('')
  useEffect(() => {
    if (!enabled || !channelId || unread <= 0 || lastSeq <= 0) return
    const tag = `${channelId}:${lastSeq}`
    if (done.current === tag) return
    done.current = tag
    void repo.chat.markRead(channelId, lastSeq).then(() => qc.invalidateQueries({ queryKey: chatKeys.channels }))
  }, [channelId, lastSeq, unread, enabled, qc])
}
