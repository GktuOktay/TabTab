#!/usr/bin/env bash
# SUDO GEREKİR. /etc/hosts içine "127.0.0.1 tabtab.home.arpa" ekler (spec-0001 §11.4 çözümleme). İdempotent.
#   sudo ./install-hosts.sh [--dry-run] [--remove]
# Telefon için /etc/hosts yetmez: yönlendirici DNS kaydı ya da dnsmasq (KURULUM.md, KARAR D-1).
set -euo pipefail
# shellcheck source=lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
REMOVE=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --remove) REMOVE=1; shift ;;
    -h|--help) sed -n 2,4p "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "bilinmeyen seçenek: $1" ;;
  esac
done
need_root "$@"
HOSTS=/etc/hosts
MARK="# local.tabtab"
LINE="127.0.0.1 tabtab.home.arpa ${MARK}"

if [[ "$REMOVE" == 1 ]]; then
  if grep -q "${MARK}\$" "$HOSTS"; then
    if [[ "$DRY_RUN" == 1 ]]; then log "[dry-run] ${MARK} satırı silinecek"; else
      cp "$HOSTS" "${HOSTS}.tabtab.bak"; grep -v "${MARK}\$" "${HOSTS}.tabtab.bak" >"${HOSTS}"; log "silindi (yedek ${HOSTS}.tabtab.bak)"; fi
  else log "satır yok"; fi
  exit 0
fi
# Başka bir satırda aynı ad farklı adrese gidiyorsa dur (sessiz çakışma olmasın).
if grep -E '(^|[[:space:]])tabtab\.home\.arpa([[:space:]]|$)' "$HOSTS" | grep -v "${MARK}\$" | grep -q .; then
  die "/etc/hosts'ta tabtab.home.arpa için başka bir satır var; elle inceleyin"
fi
if grep -qxF "$LINE" "$HOSTS"; then log "satır zaten var"; exit 0; fi
if [[ "$DRY_RUN" == 1 ]]; then log "[dry-run] eklenecek: $LINE"; exit 0; fi
cp "$HOSTS" "${HOSTS}.tabtab.bak"
printf '%s\n' "$LINE" >>"$HOSTS"
dscacheutil -flushcache 2>/dev/null || true
killall -HUP mDNSResponder 2>/dev/null || true
log "eklendi. Doğrulama: dscacheutil -q host -a name tabtab.home.arpa"
