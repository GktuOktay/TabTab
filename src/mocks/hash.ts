/** Basit, deterministik gövde özeti (FNV-1a 32 bit, 8 hane hex). Güvenlik amaçlı değildir; sunucuda SHA-256 olur. */
export function hashBody(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}
