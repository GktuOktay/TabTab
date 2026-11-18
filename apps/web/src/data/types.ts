/** Okuma kancalarının ortak dönüşü: mock modunda `status` hep `ready`. */
export interface Read<T> {
  data: T
  status: 'loading' | 'ready' | 'error'
  /** Kullanıcıya gösterilecek mesaj (`status==='error'`). */
  error?: string
}
export const ready = <T,>(data: T): Read<T> => ({ data, status: 'ready' })
