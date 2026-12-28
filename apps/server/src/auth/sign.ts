import { AppError } from '../http/problem.js'
import type { ChallengePurpose } from './challenges.js'

// `/sign/options` konu kayıt defteri (spec-0001 §10.3, §20.11). Her konu türü (credential, token, ileride spec,
// approval, decision) kendi challenge'ını ve bağlanan alanlarını bir işleyiciyle tanımlar; böylece uç tek kalır,
// challenge her zaman domain fonksiyonundan üretilir ve doğrulamada DB'deki alanlardan yeniden hesaplanır.

export interface SignRequest {
  subjectType: string
  subjectId: string
  versionN?: number | undefined
  bind?: Record<string, unknown> | undefined
}

export interface SignSubject {
  purpose?: ChallengePurpose
  /** Challenge satırına yazılan konu türü; verilmezse isteğin `subjectType`'ı (örn. imza onayı `spec` konusuna çözülür). */
  subjectType?: string
  /** Normalleştirilmiş konu kimliği (DB'ye yazılır). */
  subjectId: string
  versionN?: number
  bodyHash?: string
  /** Bağlanan alanların kopyası (`bind_json`). */
  bind?: Record<string, unknown>
  /** Nonce'a bağlı domain challenge'ı (ham baytlar). */
  challenge: (nonce: string, bind: Record<string, unknown> | null) => Uint8Array
}

export type SignSubjectHandler = (req: SignRequest) => SignSubject | Promise<SignSubject>

export class SignRegistry {
  private readonly handlers = new Map<string, SignSubjectHandler>()

  register(type: string, h: SignSubjectHandler): void {
    this.handlers.set(type, h)
  }

  /** Henüz kaydedilmemiş konu (spec, approval: T-20) 404 `not_found`. */
  async resolve(req: SignRequest): Promise<SignSubject> {
    const h = this.handlers.get(req.subjectType)
    if (!h) throw new AppError(404, 'not_found', 'Not found', 'The subject type is not available.')
    return h(req)
  }
}
