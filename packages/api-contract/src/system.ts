import { z, Ulid, IsoDateTime, Scope, Title, Reason } from './common.js'

/* ---------- sağlık ---------- */
export const Healthz = z.strictObject({ status: z.literal('ok') }).openapi('Healthz')
export const Readyz = z.strictObject({ db: z.string(), migration: z.string(), auditTail: z.string(), anchorAgeH: z.number().nullable() }).openapi('Readyz')
export const VersionInfo = z.strictObject({ version: z.string(), commit: z.string(), imageDigest: z.string() }).openapi('VersionInfo')

/* ---------- WebAuthn (JSON biçimi; sunucu doğrular, sözleşme yalnız biçimi sabitler) ---------- */
const B64Url = z.string().regex(/^[A-Za-z0-9_-]+$/)
/** WebAuthn credential id: spec üst sınırı 1023 bayt -> base64url 1364 karakter. */
const CredentialId = B64Url.max(1364)
export const Nonce = z.string().min(16).max(128).regex(/^[A-Za-z0-9_-]+$/)
export const CreationOptions = z.record(z.string(), z.unknown()).openapi('PublicKeyCredentialCreationOptions')
export const RequestOptions = z.record(z.string(), z.unknown()).openapi('PublicKeyCredentialRequestOptions')

export const AttestationResponse = z
  .strictObject({
    id: CredentialId,
    rawId: CredentialId,
    type: z.literal('public-key'),
    // Chrome ek olarak publicKey/publicKeyAlgorithm/authenticatorData gönderir; bilinen alanlar kabul, bilinmeyenler 422.
    response: z.strictObject({
      clientDataJSON: B64Url.max(8192),
      attestationObject: B64Url.max(65536),
      authenticatorData: B64Url.max(8192).nullish(),
      publicKey: B64Url.max(2048).nullish(),
      publicKeyAlgorithm: z.number().int().nullish(),
      transports: z.array(z.string().max(32)).max(16).nullish(),
    }),
    clientExtensionResults: z.record(z.string(), z.unknown()).optional(),
    authenticatorAttachment: z.string().max(32).nullish(),
  })
  .openapi('AttestationResponse')

export const AssertionResponse = z
  .strictObject({
    id: CredentialId,
    rawId: CredentialId,
    type: z.literal('public-key'),
    // Üst sınırlar base64url KARAKTER sayısıdır (bayt*4/3); ölçülen gerçek yükler çok altında (ES256: imza 96, authData 50, clientDataJSON ~200).
    // Sınırlar çifte kodlanmış/şişirilmiş alanları yakalayacak kadar sıkıdır. (2048 -> 8192 yükseltmesi uzunluk değil, userHandle:null / Chrome ek alanı 422'siydi.)
    response: z.strictObject({
      clientDataJSON: B64Url.max(2048), // ~150-300 bayt JSON (type, challenge, origin, crossOrigin, topOrigin); 1536 bayt payı
      authenticatorData: B64Url.max(2048), // 37 bayt + eklentiler CBOR; 1536 bayt payı
      signature: B64Url.max(6200), // ES256 DER <=72 bayt (96), RSA-4096 512 (683), RSA-8192 1024 (1366); post-kuantum: ML-DSA-44 2420 (3227), ML-DSA-65 3309 (4412), ML-DSA-87 4627 bayt (6170 karakter)
      userHandle: B64Url.max(256).nullish(), // spec: <=64 bayt (86 karakter)
    }),
    clientExtensionResults: z.record(z.string(), z.unknown()).optional(),
    authenticatorAttachment: z.string().max(32).nullish(),
  })
  .openapi('AssertionResponse')

const Secret = z.string().min(8).max(256)

/** Üç kayıt yolu birbirini dışlar (§20.4): ilk kurulum kodu, kurtarma kodu ya da oturumlu CEO + assertion. */
export const RegisterOptionsRequest = z
  .union([
    z.strictObject({ enrollCode: Secret }),
    z.strictObject({ recoveryCode: Secret }),
    z.strictObject({ assertion: AssertionResponse, nonce: Nonce }),
  ])
  .openapi('RegisterOptionsRequest')
export const RegisterOptionsResponse = z.strictObject({ nonce: Nonce, options: CreationOptions }).openapi('RegisterOptionsResponse')
export const RegisterVerifyRequest = z.strictObject({ nonce: Nonce, attestation: AttestationResponse }).openapi('RegisterVerifyRequest')
/** `csrfToken` yalnız ilk kayıtta (oturum açılınca) döner; kurtarma kaydı oturum açmaz (§20.4). */
export const RegisterVerifyResponse = z.strictObject({ credentialId: z.string(), csrfToken: z.string().min(16).optional() }).openapi('RegisterVerifyResponse')

/** İstemci bildiği credentialId'yi gönderirse o credential'a özel hız kovası kullanılır (§8.3, C-11). */
export const LoginOptionsRequest = z.strictObject({ credentialId: B64Url.max(1024).optional() }).openapi('LoginOptionsRequest')
export const LoginOptionsResponse = z.strictObject({ nonce: Nonce, options: RequestOptions }).openapi('LoginOptionsResponse')
export const LoginVerifyRequest = z.strictObject({ nonce: Nonce, assertion: AssertionResponse }).openapi('LoginVerifyRequest')
export const LoginVerifyResponse = z.strictObject({ csrfToken: z.string().min(16) }).openapi('LoginVerifyResponse')

/* ---------- /me ---------- */
export const ProjectAccess = z.union([z.array(z.string()), z.literal('*')])
export const Me = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('ceo'), customerView: z.boolean(), recoveryReview: z.boolean().optional(), csrfToken: z.string().min(16).optional() }),
    z.strictObject({ kind: z.literal('agent'), agentId: z.string(), scopes: z.array(Scope), projects: ProjectAccess }),
  ])
  .openapi('Me')
export const CustomerViewRequest = z.strictObject({ on: z.boolean() }).openapi('CustomerViewRequest')
export const CustomerViewResponse = z.strictObject({ on: z.boolean() }).openapi('CustomerViewResponse')

/* ---------- passkey ---------- */
/** Cihaz türü kayıttaki `transports` değerlerinden türetilir: bu cihaz (dahili), telefon (hybrid), güvenlik anahtarı (usb/nfc/ble). */
export const CredentialDeviceType = z.enum(['platform', 'phone', 'security_key', 'unknown']).openapi('CredentialDeviceType')
export const Credential = z
  .strictObject({ id: z.string(), label: z.string(), createdAt: IsoDateTime, lastUsedAt: IsoDateTime.nullable(), deviceType: CredentialDeviceType })
  .openapi('Credential')
export const RenameCredentialRequest = z.strictObject({ label: z.string().trim().min(1).max(60) }).openapi('RenameCredentialRequest')
export const DeleteCredentialRequest = z.strictObject({ assertion: AssertionResponse, nonce: Nonce }).openapi('DeleteCredentialRequest')

/* ---------- ajan ve token ---------- */
export const AGENT_ID_PATTERN = /^[a-z][a-z0-9-]{1,39}$/
export const AgentId = z.string().regex(AGENT_ID_PATTERN)
export const AgentToken = z
  .strictObject({
    id: Ulid,
    prefix: z.string(),
    scopes: z.array(Scope),
    projects: ProjectAccess,
    expiresAt: IsoDateTime,
    lastUsedAt: IsoDateTime.nullable(),
    revokedAt: IsoDateTime.nullable(),
    pausedAt: IsoDateTime.nullable().optional(),
  })
  .openapi('AgentToken')
export const AgentView = z.strictObject({ id: AgentId, displayName: Title, pausedAt: IsoDateTime.nullable(), tokens: z.array(AgentToken) }).openapi('Agent')
export const CreateAgentRequest = z.strictObject({ id: AgentId, displayName: Title }).openapi('CreateAgentRequest')
export const CreateTokenRequest = z
  .strictObject({
    scopes: z.array(Scope).min(1).max(16),
    projects: ProjectAccess,
    ttlDays: z.number().int().min(1).max(90),
    assertion: AssertionResponse,
    nonce: Nonce,
  })
  .openapi('CreateTokenRequest')
/** Düz token yalnız bu yanıtta döner. */
export const CreateTokenResponse = z.strictObject({ tokenId: Ulid, token: z.string().startsWith('tt_agent_') }).openapi('CreateTokenResponse')
export const RevokeTokenRequest = z.strictObject({ reason: Reason }).openapi('RevokeTokenRequest')
export const PauseTokenRequest = z.strictObject({ reason: Reason }).openapi('PauseTokenRequest')

/* ---------- imza challenge ---------- */
/** Challenge'a bağlanan alanlar (§20.11): token (kapsam, proje, süre), karar kabulü/yerini alma, zarf onayı kararı. */
export const SignBind = z.union([
  z.strictObject({ scopes: z.array(Scope).min(1).max(16), projects: ProjectAccess, ttlDays: z.number().int().min(1).max(90) }),
  z.strictObject({ action: z.literal('accept'), optionId: z.string().min(1) }),
  z.strictObject({
    action: z.literal('supersede'),
    title: Title,
    context: z.string().max(20_000),
    options: z.array(z.strictObject({ label: z.string().trim().min(1).max(200), summary: z.string().max(2000) })).min(1).max(10),
  }),
  z.strictObject({ decision: z.enum(['approved', 'rejected']) }),
  /** WP-14: onay politikası değişikliği (`inherit` = proje geçersiz kılmasını kaldır). */
  z.strictObject({ policyMode: z.enum(['webauthn', 'session', 'auto', 'inherit']) }),
])
export const SignOptionsRequest = z
  .strictObject({
    subjectType: z.enum(['spec', 'approval', 'decision', 'credential', 'token', 'policy']),
    subjectId: z.string().min(1).max(128),
    versionN: z.number().int().min(1).optional(),
    bind: SignBind.optional(),
  })
  .openapi('SignOptionsRequest')
export const SignOptionsResponse = z
  .strictObject({ nonce: Nonce, challenge: B64Url, allowCredentials: z.array(z.strictObject({ id: B64Url, type: z.literal('public-key') })), timeout: z.literal(120000) })
  .openapi('SignOptionsResponse')
