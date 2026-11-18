/** Simüle ajan cevapları (mock): hangi ajan, hangi metin. Gönderme store eylemidir (`scheduleAgentReply`). */
import type { ChatMessage } from '@tabtab/domain'

const REPLIES: Record<string, string[]> = {
  'business-analyst': ['Anladım, kısa bir spec taslağı çıkarıyorum; lane önerisiyle birlikte Sorular sayfasına düşecek.', 'Notunuzu aldım. Etkilenen kabul ölçütlerini gözden geçirip size dönüyorum.'],
  'software-architect': ['Mimari açıdan bakıyorum; gerekirse diyagramı güncelleyip öneri katmanı olarak paylaşırım.', 'Bunu ADR olarak kaydetmeyi öneririm; seçenekleri hazırlıyorum.'],
  'qa-engineer': ['Test kapsamını güncelledim; sonucu raporda göreceksiniz.', 'Kabul ölçütleriyle eşleştirip kanıtı ekliyorum.'],
  appsec: ['Güvenlik açısından inceliyorum; güven sınırı değişiyorsa imzadan önce haber veririm.', 'Notunuz kapıya girdi, bulgu çıkarsa spec üzerinde işaretlerim.'],
  'react-engineer': ['Üzerindeyim, ekran tarafında hallediyorum.', 'Tamam, ilgili görevi güncelliyorum.'],
  'devops-sre': ['CI ve dağıtım tarafını kontrol ediyorum; yayın onayı sizde kalır.', 'Not düştüm, ortam değişikliği için onay isteği hazırlayacağım.'],
  'delivery-manager': ['Faz planına işledim; kritik yoldaki etkiyi bildiriyorum.', 'Takvim etkisini hesaplayıp özet gönderiyorum.'],
  'spec-critic': ['Spec üzerinde eksik ölçüt var mı diye bakıyorum.', 'Bulguları yazıp spec sayfasına ekliyorum.'],
}

/** `@ajan` anılmışsa o; yoksa kanalda son konuşan ajan; yoksa business-analyst. */
export function pickReplyAgent(text: string, history: ChatMessage[], agentIds: string[]): string {
  const mentioned = text.match(/@([\w-]+)/g)?.map((x) => x.slice(1)).find((r) => agentIds.includes(r))
  if (mentioned) return mentioned
  return [...history].reverse().find((x) => x.author !== 'ceo')?.author ?? 'business-analyst'
}

export function replyText(agentId: string, seed: number): string {
  const list = REPLIES[agentId] ?? REPLIES['business-analyst']
  return list[seed % list.length]
}
