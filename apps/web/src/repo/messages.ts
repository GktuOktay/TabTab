import type { Problem } from '@tabtab/api-contract'

/** Tam liste sınırı aşıldı (`fetchAll`; REQ-13): sessizce kesmek yerine hata. */
export const LIST_TRUNCATED_TEXT = 'Liste çok büyük; tamamı yüklenemedi. Süzgeç kullanın.'

/** spec-0043: ilişki ekleme ekranı bu metinlerden nedeni ayırır (`Result` alt kod taşımaz). */
export const RELATION_CYCLE_TEXT = 'Eklenemedi: bu ilişki döngü oluşturur, işler dönüp birbirini bekler.'
export const RELATION_FORBIDDEN_TEXT = 'Bu ilişkiyi değiştirme yetkiniz yok.'
export const RULE_FALLBACK_TEXT = 'İşlem kurallara aykırı; reddedildi.'
export const PROJECT_ARCHIVED_TEXT = 'Proje arşivde; değişiklik yapılamaz. Önce arşivden çıkarın.'

/** Hata kodu -> kullanıcıya gösterilen Türkçe mesaj (§20.6). Sunucu `detail`'i gösterilmez (iç ayrıntı sızmasın). */
const BY_CODE: Record<string, string> = {
  unauthenticated: 'Oturum açmanız gerekiyor.',
  webauthn_required: 'Politika bu işlem için passkey doğrulaması istiyor.',
  admin_exists: 'Süper admin zaten oluşturulmuş; giriş yapın.',
  assertion_invalid: 'Passkey doğrulaması başarısız. Yeniden deneyin.',
  precondition_failed: 'Kayıt başka yerde değişmiş; güncel hali yüklendi. Değişikliğinizi yeniden uygulayın.',
  precondition_required: 'Kayıt sürümü bilinmiyor; sayfayı yenileyin.',
  idempotency_required: 'İstek anahtarı eksik.',
  idempotency_in_flight: 'Aynı işlem sürüyor; birazdan yeniden deneyin.',
  idempotency_mismatch: 'Aynı istek anahtarı farklı içerikle kullanıldı.',
  rate_limited: 'Çok fazla deneme. Biraz bekleyip yeniden deneyin.',
  not_found: 'Kayıt bulunamadı.',
  validation_failed: 'Girilen bilgiler geçersiz.',
  hidden_characters: 'Metinde görünmez karakterler var.',
  bad_request: 'İstek geçersiz.',
  csrf: 'Oturum doğrulaması başarısız; yeniden giriş yapın.',
  origin: 'İstek kaynağı kabul edilmedi.',
  enroll_used: 'Bu kayıt kodu zaten kullanılmış.',
  customer_view_readonly: 'Müşteri görünümünde yazma yapılamaz.',
  scope_missing: 'Bu işlem için yetkiniz yok.',
  agent_not_allowed: 'Bu işlemi ajan yapamaz.',
  self_review: 'Kendi işinizi onaylayamazsınız.',
  maintenance: 'Sunucu bakımda; biraz sonra yeniden deneyin.',
  not_ready: 'Sunucu henüz hazır değil.',
  internal_error: 'Sunucu hatası. Yeniden deneyin.',
  not_configured: 'Dış bildirim kanalı yapılandırılmamış.',
  step_not_available: 'Bu adım bu kurulumda yok; atlayabilirsiniz.',
  step_not_verified: 'Adım doğrulanamadı; önce eksikleri giderin.',
  step_not_skippable: 'Bu adım atlanamaz.',
  'list.truncated': LIST_TRUNCATED_TEXT,
  upstream_error: 'Sunucu bir dış hizmete ulaşamadı. Biraz sonra yeniden deneyin.',
}

/** Git alt kodları; RepoSpecs bu metinleri tanır (KNOWN buradan türetilir). */
export const GIT_SUBCODE_TEXT: Record<string, string> = {
  git_not_connected: 'Bu projede git bağlantısı yok. Önce bağlantıyı kurun.',
  git_ref_missing: 'Varsayılan dal depoda bulunamadı. Git bağlantısını kontrol edin.',
  git_read_failed: 'Depo okunamadı. Depo yolunu ve sunucu erişimini kontrol edin.',
}

const BY_SUBCODE: Record<string, string> = {
  spec_unsigned: "Spec henüz imzalanmamış.",
  gates_pending: 'Kapılar bitmeden imzalanamaz.',
  open_findings: 'Açık bulgular var.',
  wrong_stage: 'Kayıt bu aşamada bu işleme uygun değil.',
  already_signed: 'Zaten imzalanmış.',
  project_archived: PROJECT_ARCHIVED_TEXT,
  cycle_in_dependency: RELATION_CYCLE_TEXT,
  dependency_protected: RELATION_FORBIDDEN_TEXT,
  approval_stale: 'Onay eskimiş; yeniden isteyin.',
  too_many_pending: 'Bekleyen kayıt sayısı sınırda.',
  signature_source_pending: 'Ayar değiştirilemedi. Bekleyen spec imza onayı var. Önce onaylar ekranında sonuçlandırın.',
  signature_source_git: "Bu projede spec imzası git'te atılır. İşlem yapılmadı.",
}

/** `422 validation_failed` altında dosya yükleme alan kodları (spec-0003 §5). */
const BY_FIELD: Record<string, string> = {
  bundle_too_large: 'Paket içe aktarma sınırını aşıyor (en çok 30.000 kayıt ve 100 MB kayıt verisi). Projeleri ayrı ayrı dışa aktarın; masanın tamamını yedek alıp geri yükleyerek taşıyın.',
  forbidden_file_type: 'Bu dosya türüne izin verilmiyor (PNG, JPEG, WebP, GIF, PDF ya da SVG).',
  type_mismatch: 'Dosya uzantısı içeriğiyle uyuşmuyor.',
  file_too_large: 'Dosya çok büyük (logo en çok 1 MB, ek en çok 10 MB).',
  empty_file: 'Dosya boş.',
  required: 'Dosya seçilmedi.',
  too_short: 'Parola en az 12 karakter olmalı.',
  too_long: 'Parola en çok 256 karakter olabilir.',
  contains_username: 'Parola kullanıcı adını içermemeli.',
  too_common: 'Bu parola çok yaygın; başka bir parola seçin.',
  too_simple: 'Parola çok basit (tekrar eden ya da ardışık karakterler).',
  same_as_current: 'Yeni parola eskisiyle aynı olamaz.',
}

/** Saklanan sonuç/alt kod (ör. başarısız git eyleminin `result`'ı) için bilinen kullanıcı metni; bilinmiyorsa kodun kendisi. */
export function textForCode(code: string): string {
  return GIT_SUBCODE_TEXT[code] ?? BY_SUBCODE[code] ?? code
}

export function messageFor(status: number, p: Pick<Problem, 'code' | 'subcode'> & { errors?: Array<{ message: string }> } | null): string {
  if (p) {
    const git = p.subcode && GIT_SUBCODE_TEXT[p.subcode]
    if (git) return git
    const field = p.errors?.map((e) => BY_FIELD[e.message]).find(Boolean)
    if (field) return field
    if (p.code === 'rule_violation') return (p.subcode && BY_SUBCODE[p.subcode]) || RULE_FALLBACK_TEXT
    if (p.code === 'version_conflict') return BY_CODE.precondition_failed!
    if (status === 403 && !BY_CODE[p.code]) return 'İşlem reddedildi.'
    const m = BY_CODE[p.code]
    if (m) return m
  }
  if (status === 401) return BY_CODE.unauthenticated!
  if (status === 403) return 'İşlem reddedildi.'
  if (status === 0) return 'Sunucuya ulaşılamadı. Bağlantınızı kontrol edin.'
  if (status >= 500) return BY_CODE.internal_error!
  return 'İşlem tamamlanamadı.'
}
