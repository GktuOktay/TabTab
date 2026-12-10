import { createHash, randomBytes } from 'node:crypto'
import type { z } from 'zod'
import type { ClaudeConnectInput, ClaudeConnectResult } from '@tabtab/api-contract'
import type { Clock as DomainClock, Principal } from '@tabtab/domain'
import { AGENCY_GATE_AGENT_ID, AGENCY_GATE_MAX_TTL_DAYS, AGENCY_GATE_SCOPES, ALL_SCOPES, assertAgencyGateGrant, normalizeGrant, PROJECT_CREATE_SCOPE, type AgentService } from '../agents/service.js'
import type { RequestCtx } from '../auth/identity.js'
import { AppError } from '../http/problem.js'
import type { CeoPrincipal } from '../http/route-kit.js'

// "Claude'u bağla" tek tık kurulumu. Sunucu token'ı üretir ve BELLEKTE tutar; ona yalnız tek kullanımlık, 10 dk geçerli kod karşılığında
// kurulum betiği içinde bir kez verilir. Kod ve düz token diske, denetim kaydına ya da log'a yazılmaz (istek log'u yalnız rota kalıbını içerir).

export const CLAUDE_AGENT_ID = 'claude-code'
export const INSTALL_TTL_MS = 10 * 60_000
const MAX_PENDING = 20
const SAFE_URL = /^https?:\/\/[A-Za-z0-9.:\-[\]]+$/

interface Pending {
  token: string
  tokenId: string
  agentId: string
  expiresAt: number
}

const INSTALL_SYSTEM: Principal = { kind: 'system', job: 'agency-gate-install' }
const validationFailed = (path: string, message: string, extra: Record<string, unknown> = {}): AppError =>
  new AppError(422, 'validation_failed', 'Validation failed', 'Request validation failed.', { ...extra, errors: [{ path, message }] })

/** REQ-9: düz http yalnız loopback'te (`localhost`, `127.0.0.0/8`, `[::1]`). */
export function isSecureOrigin(origin: string): boolean {
  const u = new URL(origin)
  if (u.protocol === 'https:') return true
  if (u.protocol !== 'http:') return false
  const h = u.hostname
  return h === 'localhost' || h === '[::1]' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)
}

const hash = (code: string): string => createHash('sha256').update(code).digest('hex')

export interface ClaudeConnectDeps {
  agents: AgentService
  clock: DomainClock
  origin: string
}

export class ClaudeConnectService {
  private readonly pending = new Map<string, Pending>()
  /** agency-gate kurulum token'ları, onaylanana kadar (bellek; süreç yeniden başlarsa sonraki onay hepsini iptal eder). */
  private readonly unconfirmed = new Set<string>()
  /** Son tüketilen agency-gate kurulumunun token'ı; yalnız o onaylanabilir (409 `not_pending`). */
  private latestConsumed: string | null = null

  constructor(private readonly d: ClaudeConnectDeps) {}

  private nowMs(): number {
    return Date.parse(this.d.clock.nowIso())
  }

  private prune(now: number): void {
    for (const [k, v] of this.pending) if (v.expiresAt <= now) this.pending.delete(k)
    while (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value as string)
  }

  async issue(input: z.infer<typeof ClaudeConnectInput>, principal: CeoPrincipal, ctx: RequestCtx): Promise<z.infer<typeof ClaudeConnectResult>> {
    if (!SAFE_URL.test(this.d.origin)) throw new Error('TABTAB_ORIGIN betiğe gömülemez')
    const gate = input.role === 'agency-gate'
    const agentId = gate ? AGENCY_GATE_AGENT_ID : CLAUDE_AGENT_ID
    let grant: { scopes: string[]; projects: string[] | '*'; ttlDays: number }
    // Tüm doğrulama ajan/token satırından ÖNCE: red hiçbir satır bırakmaz (AC-2).
    if (gate) {
      if (!isSecureOrigin(this.d.origin)) throw validationFailed('role', 'insecure_origin', { subcode: 'insecure_origin' })
      if (input.projects !== undefined && input.projects !== '*') throw validationFailed('projects', 'agency-gate tokens cover all projects')
      grant = { scopes: [...(input.scopes ?? AGENCY_GATE_SCOPES)], projects: '*', ttlDays: input.ttlDays ?? AGENCY_GATE_MAX_TTL_DAYS }
      assertAgencyGateGrant(grant.scopes, grant.ttlDays)
    } else {
      // REQ-8: kapı izni yalnız ayrı agency-gate kimliğinde (öz-inceleme engeli).
      if (input.scopes?.some((s) => s.startsWith('gate:'))) throw validationFailed('scopes', 'gate scopes need role agency-gate')
      grant = { scopes: [...(input.scopes ?? ALL_SCOPES.filter((s) => !s.startsWith('gate:') && s !== PROJECT_CREATE_SCOPE))], projects: input.projects ?? '*', ttlDays: input.ttlDays ?? 365 }
    }
    normalizeGrant(grant) // spec-0011: write:projects kuralları ajan satırı yazılmadan önce (AC-2); createToken aynı kuralı yine uygular
    if (!this.d.agents.exists(agentId)) this.d.agents.create({ id: agentId, displayName: gate ? 'Agency gate' : 'Claude Code' }, principal, ctx)
    const { tokenId, token } = await this.d.agents.createToken(agentId, grant, principal, ctx)
    const now = this.nowMs()
    this.prune(now)
    const code = randomBytes(32).toString('base64url')
    const expiresAt = now + INSTALL_TTL_MS
    this.pending.set(hash(code), { token, tokenId, agentId, expiresAt })
    if (gate) this.unconfirmed.add(tokenId)
    return {
      agentId,
      tokenId,
      command: `curl -fsSL '${this.d.origin}/api/v1/setup/claude-install?code=${code}' | sh`,
      expiresAt: new Date(expiresAt).toISOString(),
    }
  }

  /** Kodu tüketir (tek kullanım) ve betiği döndürür; geçersiz/kullanılmış/süresi dolmuş kod için null. */
  consume(code: string, ctx: RequestCtx = { requestId: null }): string | null {
    const k = hash(code)
    const p = this.pending.get(k)
    if (!p) return null
    this.pending.delete(k)
    if (p.expiresAt <= this.nowMs()) return null
    if (p.agentId !== AGENCY_GATE_AGENT_ID) return installScript({ token: p.token, mcpUrl: `${this.d.origin}/mcp`, agentId: p.agentId })
    // REQ-6 (S-06): diğer bekleyen agency-gate kodları düşer, onaysız kurulum token'ları iptal (`superseded`).
    for (const [ck, cv] of this.pending) if (cv.agentId === AGENCY_GATE_AGENT_ID) this.pending.delete(ck)
    const stale = [...this.unconfirmed].filter((id) => id !== p.tokenId)
    if (stale.length > 0) this.d.agents.revokeActive(AGENCY_GATE_AGENT_ID, { only: stale }, 'superseded', INSTALL_SYSTEM, ctx)
    for (const id of stale) this.unconfirmed.delete(id)
    this.latestConsumed = p.tokenId
    return agencyGateScript({ token: p.token, confirmUrl: `${this.d.origin}/api/v1/setup/agency-gate/confirm`, agentId: p.agentId })
  }

  /** REQ-7: betik başarıyı bildirince (bearer = yeni token) diğer tüm etkin agency-gate token'ları tek işlemde iptal (`rotated`). */
  confirm(principal: Principal, ctx: RequestCtx): void {
    if (principal.kind !== 'agent' || principal.agentId !== AGENCY_GATE_AGENT_ID) throw new AppError(403, 'forbidden', 'Forbidden', 'Only an agency-gate install token can confirm.')
    if (principal.tokenId !== this.latestConsumed) throw new AppError(409, 'not_pending', 'Not pending', 'This token is not the latest pending agency-gate install.')
    this.d.agents.revokeActive(AGENCY_GATE_AGENT_ID, { keep: principal.tokenId }, 'rotated', principal, ctx)
    this.latestConsumed = null
    this.unconfirmed.clear()
  }
}

/** İki betiğin yazdığı başlık yardımcısı; bayt bayt aynı (AC-6). */
const HEADER_SH = `#!/bin/sh
printf '{"Authorization":"Bearer %s"}' "$(cat "$HOME/.config/tabtab/$1.token")"
`

/**
 * POSIX sh, agency-gate (REQ-4): yalnız token dosyası (0600) ve yoksa başlık yardımcısı (0700) yazılır; MCP istemcisi ya da
 * konteyner ayarı yapılmaz. Onay, token dosyadan okunup stdin başlığıyla gönderilir (komut satırına girmez); onay olmadan başarı yok.
 */
export function agencyGateScript(v: { token: string; confirmUrl: string; agentId: string }): string {
  return `#!/bin/sh
# TabTab - agency-gate kimliği (tek kullanımlık kurulum; bu betik token içerir, paylaşmayın)
set -eu
umask 077
AGENT='${v.agentId}'
CONFIRM_URL='${v.confirmUrl}'
DIR="$HOME/.config/tabtab"
mkdir -p "$DIR"
printf '%s\\n' '${v.token}' > "$DIR/$AGENT.token"
chmod 600 "$DIR/$AGENT.token"
if [ ! -f "$DIR/header.sh" ]; then
cat > "$DIR/header.sh" <<'EOF'
${HEADER_SH}EOF
chmod 700 "$DIR/header.sh"
fi
if ! printf 'Authorization: Bearer %s\\n' "$(cat "$DIR/$AGENT.token")" | curl -fsS -X POST -H @- "$CONFIRM_URL" >/dev/null; then
  echo "TabTab: onay gönderilemedi; eski anahtar geçerli kalır. Bağlantıyı panelden yeniden başlatın." >&2
  exit 1
fi
echo "TabTab: agency-gate anahtarı $DIR/$AGENT.token dosyasına yazıldı (0600) ve onaylandı; önceki anahtarlar iptal edildi."
`
}

/** POSIX sh. Token 0600 dosyaya yazılır; Claude Code `headersHelper` ile başlığı dosyadan okur (token ~/.claude.json'a girmez). */
export function installScript(v: { token: string; mcpUrl: string; agentId: string }): string {
  return `#!/bin/sh
# TabTab - Claude Code bağlantısı (tek kullanımlık kurulum; bu betik token içerir, paylaşmayın)
set -eu
umask 077
AGENT='${v.agentId}'
MCP_URL='${v.mcpUrl}'
DIR="$HOME/.config/tabtab"
mkdir -p "$DIR"
printf '%s\\n' '${v.token}' > "$DIR/$AGENT.token"
chmod 600 "$DIR/$AGENT.token"
cat > "$DIR/header.sh" <<'EOF'
${HEADER_SH}EOF
chmod 700 "$DIR/header.sh"
echo "TabTab: anahtar $DIR/$AGENT.token dosyasına yazıldı (0600)."

if command -v claude >/dev/null 2>&1; then
  claude mcp remove tabtab --scope user >/dev/null 2>&1 || true
  claude mcp add-json tabtab "{\\"type\\":\\"http\\",\\"url\\":\\"$MCP_URL\\",\\"headersHelper\\":\\"$DIR/header.sh $AGENT\\"}" --scope user
  echo "TabTab: Claude Code'a 'tabtab' MCP sunucusu eklendi. Claude Code'u yeniden başlatın."
else
  echo "TabTab: 'claude' komutu bulunamadı. Claude Code'u kurduktan sonra şunu çalıştırın:"
  echo "  claude mcp add-json tabtab '{\\"type\\":\\"http\\",\\"url\\":\\"$MCP_URL\\",\\"headersHelper\\":\\"$DIR/header.sh $AGENT\\"}' --scope user"
fi

# Runner (isteğe bağlı): TabTab'ın Docker yığınında runner konteyneri varsa aynı anahtar ona da yazılır (stdin; komut satırına girmez).
if [ "\${TABTAB_SKIP_RUNNER:-}" != 1 ] && command -v docker >/dev/null 2>&1; then
  rcid="$(docker ps -q --filter label=com.docker.compose.service=runner --filter ancestor=tabtab/runner:local 2>/dev/null | head -n 1 || true)"
  [ -n "$rcid" ] || rcid="$(for c in $(docker ps -q --filter label=com.docker.compose.service=runner 2>/dev/null); do case "$(docker inspect -f '{{.Config.Image}}' "$c")" in *tabtab*) echo "$c"; break ;; esac; done)"
  if [ -n "$rcid" ]; then
    # Çalışan runner'a doğrudan yazılır: compose run sabit IP'li ağda "Address already in use" verir.
    if docker exec -i "$rcid" /usr/local/bin/runner-entrypoint set-token < "$DIR/$AGENT.token" >/dev/null 2>&1; then
      echo "TabTab: runner anahtarı da yazıldı."
    else
      echo "TabTab: runner anahtarı yazılamadı; elle: docker exec -i $rcid /usr/local/bin/runner-entrypoint set-token < $DIR/$AGENT.token"
    fi
  fi
fi
echo "TabTab: hazır. Tarayıcıdaki sihirbaz bağlantıyı kendiliğinden doğrular."
`
}
