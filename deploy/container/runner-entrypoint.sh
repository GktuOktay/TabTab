#!/bin/bash
# TabTab runner konteyneri giriş betiği (spec-0007). Token DOSYADAN okunur (/state/agent.token, 0600); ortamda taşınmaz.
#   (varsayılan)    token gelene dek bekler, sonra runner'ı başlatır
#   set-token       token'ı stdin'den alıp /state/agent.token'a yazar:  docker exec -i tabtab-single-runner-1 /usr/local/bin/runner-entrypoint set-token < token.txt
#   başka komut     olduğu gibi çalıştırılır (ör. `claude login`, `claude --version`, `bash`)
set -euo pipefail
TOKEN_FILE="${TABTAB_TOKEN_FILE:-/state/agent.token}"
umask 077
case "${1:-run}" in
  set-token)
    t="$(tr -d '[:space:]')"
    [[ "$t" =~ ^tt_agent_[A-Za-z0-9_-]+$ ]] || { echo "stdin bir ajan token'ı (tt_agent_...) içermiyor" >&2; exit 1; }
    printf '%s\n' "$t" >"$TOKEN_FILE"; chmod 600 "$TOKEN_FILE"; echo "token yazıldı: $TOKEN_FILE"; exit 0 ;;
  run)
    n=0
    until [[ -s "$TOKEN_FILE" ]]; do
      (( n % 12 == 0 )) && echo "runner: token yok ($TOKEN_FILE). Arayüzde token üretin, sonra: docker exec -i tabtab-single-runner-1 /usr/local/bin/runner-entrypoint set-token < token.txt" >&2
      n=$((n+1)); sleep 5
    done
    if ! claude auth status >/dev/null 2>&1 && [[ -z "${ANTHROPIC_API_KEY:-}" ]]; then
      echo "runner: UYARI Claude Code oturumu yok. Giriş: docker exec -it tabtab-single-runner-1 claude login (ya da .env içine ANTHROPIC_API_KEY)" >&2
    fi
    exec node /app/apps/runner/dist/main.js ;;
  *) exec "$@" ;;
esac
