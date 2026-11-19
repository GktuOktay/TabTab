import { z } from './common.js'

// Kayıt sohbeti: bir kayda (iş, soru, spec, diyagram, onay, belge, ister) bağlı sohbet kanalı (`kind = 'record'`).
// Kanal kayıt başına tektir; `POST /chat/record-channels` al-ya-da-oluştur (idempotent). Müşteri görünümü hiçbir zaman görmez.

export const CHAT_RECORD_TYPES = ['issue', 'question', 'spec', 'diagram', 'approval', 'document', 'requirement'] as const
export type ChatRecordTypeName = (typeof CHAT_RECORD_TYPES)[number]
export const ChatRecordType = z.enum(CHAT_RECORD_TYPES).openapi('ChatRecordType')

/** Kanalın bağlı olduğu kayıt (başlık ajan yazımı olabilir: istemci düz metin gösterir). */
export const ChatRecordRef = z
  .strictObject({ type: ChatRecordType, id: z.string(), key: z.string(), title: z.string(), status: z.string() })
  .openapi('ChatRecordRef')

/** `recordId`: kaydın kimliği ya da anahtarı (örn. SR-12); kapsam içinde çözülür. */
export const RecordChannelInput = z.strictObject({ recordType: ChatRecordType, recordId: z.string().trim().min(1).max(64) }).openapi('RecordChannelInput')
