#!/usr/bin/env node
// Sahte `claude`: gerçek süreç AÇMAZ. argv + stdin'i FAKE_CLAUDE_LOG dosyasına JSON satırı olarak ekler ve usage içeren JSON döner.
// Triage çağrısı (`--max-turns 1`, MCP yok) için `{"action":...}` cevabı verir (FAKE_TRIAGE=no → eylem yok, haiku/sonnet seçimi FAKE_TRIAGE_MODEL).
import { appendFileSync, readFileSync, statSync } from 'node:fs'

const args = process.argv.slice(2)
let stdin = ''
process.stdin.setEncoding('utf8')
for await (const chunk of process.stdin) stdin += chunk

const flag = (n) => {
  const i = args.indexOf(n)
  return i >= 0 ? args[i + 1] : undefined
}
const cfg = flag('--mcp-config')
let mcp = null
if (cfg) {
  const st = statSync(cfg)
  const body = JSON.parse(readFileSync(cfg, 'utf8'))
  mcp = { mode: (st.mode & 0o777).toString(8), hasAuthHeader: typeof body.mcpServers?.tabtab?.headers?.Authorization === 'string', url: body.mcpServers?.tabtab?.url }
}
const model = flag('--model')
const resume = flag('--resume')
const triage = !cfg && flag('--max-turns') === '1'
appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ args, stdin, mcp, tokenInEnv: Object.keys(process.env).some((k) => /TOKEN/i.test(k) && /^tt_agent_/.test(process.env[k] ?? '')) }) + '\n')

if (resume && process.env.FAKE_RESUME_FAIL === '1') {
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'error', is_error: true, result: 'No conversation found', session_id: '', usage: { input_tokens: 5, output_tokens: 1 }, duration_ms: 20, num_turns: 1 }))
  process.exit(1)
}
const usage = triage
  ? { input_tokens: 120, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  : resume
    ? { input_tokens: 40, output_tokens: 200, cache_read_input_tokens: 9000, cache_creation_input_tokens: 300 }
    : { input_tokens: 300, output_tokens: 400, cache_read_input_tokens: 1000, cache_creation_input_tokens: 5000 }
const result = triage ? JSON.stringify({ action: process.env.FAKE_TRIAGE !== 'no', model: process.env.FAKE_TRIAGE_MODEL ?? 'sonnet' }) : 'done'
process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result, session_id: resume ?? `sess-${model}-${Date.now()}`, usage, duration_ms: 77, num_turns: 3 }))
