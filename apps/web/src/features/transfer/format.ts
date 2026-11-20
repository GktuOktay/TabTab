/** Bayt sayısı → okunur boyut. */
export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

export const ACTION_LABEL = { merge: 'Olduğu gibi ekle / birleştir', new: 'Yeni proje olarak', skip: 'Atla' } as const

/** Tablo adı → Türkçe etiket (rapor tablosu). */
export const TABLE_LABEL: Record<string, string> = {
  project: 'Proje',
  issue: 'İş',
  question: 'Soru',
  decision: 'Karar',
  spec: 'Spec',
  spec_version: 'Spec sürümü',
  signature: 'İmza',
  approval: 'Onay',
  expectation: 'Beklenti',
  document: 'Belge',
  document_version: 'Belge sürümü',
  diagram: 'Diyagram',
  diagram_version: 'Diyagram sürümü',
  comment: 'Yorum',
  chat_message: 'Sohbet mesajı',
  file: 'Dosya',
  glossary_term: 'Sözlük terimi',
  phase: 'Faz',
  work_package: 'İş paketi',
  cycle: 'Cycle',
  module: 'Modül',
  record_link: 'Bağ',
  plan_item: 'Plan kalemi',
  saved_view: 'Kayıtlı görünüm',
}

/** Rapor tablosunda gösterilen ana kayıt türleri (sıralı). */
export const SUMMARY_TABLES = ['issue', 'question', 'decision', 'spec', 'signature', 'approval', 'expectation', 'document', 'diagram', 'comment', 'chat_message', 'file', 'glossary_term'] as const
