import { createHash, randomBytes } from 'node:crypto'
import type { z } from 'zod'
import type { ClaudeConnectInput, ClaudeConnectResult } from '@tabtab/api-contract'
import type { Clock as DomainClock } from '@tabtab/domain'
import { ALL_SCOPES, type AgentService } from '../agents/service.js'
import type { RequestCtx } from '../auth/identity.js'
import type { CeoPrincipal } from '../http/route-kit.js'

// "Claude'u bağla" tek tık kurulumu. Sunucu token'ı üretir ve BELLEKTE tutar; ona yalnız tek kullanımlık, 10 dk geçerli kod karşılığında
// kurulum betiği içinde bir kez verilir. Kod ve düz token diske, denetim kaydına ya da log'a yazılmaz (istek log'u yalnız rota kalıbını içerir).

export const CLAUDE_AGENT_ID = 'claude-code'
export const INSTALL_TTL_MS = 10 * 60_000
const MAX_PENDING = 20
const SAFE_URL = /^https?:\/\/[A-Za-z0-9.:\-[\]]+$/

interface Pending {
  token: string
  expiresAt: number
}

const hash = (code: string): string => createHash('sha256').update(code).digest('hex')

export interface ClaudeConnectDeps {
  agents: AgentService
  clock: DomainClock
  origin: string
}

export class ClaudeConnectService {
  private readonly pending = new Map<string, Pending>()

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
    if (!this.d.agents.exists(CLAUDE_AGENT_ID)) this.d.agents.create({ id: CLAUDE_AGENT_ID, displayName: 'Claude Code' }, principal, ctx)
    const scopes = input.scopes ?? ALL_SCOPES.filter((s) => !s.startsWith('gate:'))
    const { tokenId, token } = await this.d.agents.createToken(CLAUDE_AGENT_ID, { scopes: [...scopes], projects: input.projects ?? '*', ttlDays: input.ttlDays ?? 365 }, principal, ctx)
    const now = this.nowMs()
    this.prune(now)
    const code = randomBytes(32).toString('base64url')
    const expiresAt = now + INSTALL_TTL_MS
    this.pending.set(hash(code), { token, expiresAt })
    return {
      agentId: CLAUDE_AGENT_ID,
      tokenId,
      command: `curl -fsSL '${this.d.origin}/api/v1/setup/claude-install?code=${code}' | sh`,
      expiresAt: new Date(expiresAt).toISOString(),
    }
  }

  /** Kodu tüketir (tek kullanım) ve betiği döndürür; geçersiz/kullanılmış/süresi dolmuş kod için null. */
  consume(code: string): string | null {
    const k = hash(code)
    const p = this.pending.get(k)
    if (!p) return null
    this.pending.delete(k)
    if (p.expiresAt <= this.nowMs()) return null
    return installScript({ token: p.token, mcpUrl: `${this.d.origin}/mcp`, agentId: CLAUDE_AGENT_ID })
  }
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
#!/bin/sh
printf '{"Authorization":"Bearer %s"}' "$(cat "$HOME/.config/tabtab/$1.token")"
EOF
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
  rcid="$(docker ps -aq --filter label=com.docker.compose.service=runner 2>/dev/null | head -n 1 || true)"
  if [ -n "$rcid" ]; then
    img="$(docker inspect -f '{{.Config.Image}}' "$rcid" 2>/dev/null || true)"
    case "$img" in
      *tabtab*)
        proj="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$rcid")"
        wd="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$rcid")"
        files="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$rcid")"
        set --
        old_ifs="$IFS"; IFS=','
        for f in $files; do set -- "$@" -f "$f"; done
        IFS="$old_ifs"
        if docker compose --project-name "$proj" --project-directory "$wd" "$@" run --rm -T --no-deps runner set-token < "$DIR/$AGENT.token" >/dev/null 2>&1; then
          echo "TabTab: runner anahtarı da yazıldı."
        else
          echo "TabTab: runner anahtarı yazılamadı; elle: docker compose run --rm -T runner set-token < $DIR/$AGENT.token"
        fi ;;
    esac
  fi
fi
echo "TabTab: hazır. Tarayıcıdaki sihirbaz bağlantıyı kendiliğinden doğrular."
`
}
