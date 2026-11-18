#!/usr/bin/env bash
# CEO kullanıcısı (sudo YOK): verify-boundary.sh --ceo'yu 30 dakikada bir koşturan LaunchAgent (spec-0001 §11.6).
#   ./install-boundary-check.sh [--dry-run] [--uninstall] [--lan-ip A.B.C.D]
# Kurar: ~/tabtab-deploy/verify-boundary.sh (0750), ~/Library/LaunchAgents/local.tabtab.boundary.plist,
#        gui/<uid> alanına bootstrap. Çıktı: ~/tabtab-deploy/boundary.log (son 200 KB tutulur).
# İhlalde (çıkış 1): macOS bildirimi + (CLI token dosyası varsa) TabTab'a bildirim; script içinde.
set -euo pipefail
# shellcheck source=lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
HERE="$(host_dir)"
UNINSTALL=0; LAN_IP=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --lan-ip) LAN_IP="${2:?--lan-ip A.B.C.D}"; valid_ipv4 "$LAN_IP"; shift 2 ;;
    -h|--help) sed -n 2,6p "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "bilinmeyen seçenek: $1" ;;
  esac
done
need_not_root
LABEL=local.tabtab.boundary
PLIST="${HOME}/Library/LaunchAgents/${LABEL}.plist"
DEPLOY="${HOME}/tabtab-deploy"
DOMAIN="gui/$(id -u)"

if [[ "$UNINSTALL" == 1 ]]; then
  run launchctl bootout "${DOMAIN}/${LABEL}" 2>/dev/null || true
  run rm -f "$PLIST"
  log "kaldırıldı (betik ve boundary.log duruyor)"
  exit 0
fi

[[ -f "${HERE}/verify-boundary.sh" ]] || die "verify-boundary.sh yan yana olmalı"
run mkdir -p "$DEPLOY" "${HOME}/Library/LaunchAgents"
run chmod 750 "$DEPLOY"
write_file "${DEPLOY}/verify-boundary.sh" 750 "$(id -un):$(id -gn)" <"${HERE}/verify-boundary.sh"

env_block=""
[[ -z "$LAN_IP" ]] || env_block="<key>EnvironmentVariables</key><dict><key>TABTAB_LAN_IP</key><string>${LAN_IP}</string></dict>"

write_file "$PLIST" 644 "$(id -un):$(id -gn)" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>
    <string>/bin/bash</string><string>-c</string>
    <string>${DEPLOY}/verify-boundary.sh --ceo &gt;&gt; ${DEPLOY}/boundary.log 2&gt;&amp;1; /usr/bin/tail -c 200000 ${DEPLOY}/boundary.log &gt; ${DEPLOY}/boundary.log.tmp &amp;&amp; /bin/mv ${DEPLOY}/boundary.log.tmp ${DEPLOY}/boundary.log</string>
  </array>
  ${env_block}
  <key>StartInterval</key><integer>1800</integer>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
</dict></plist>
PL

if [[ "$DRY_RUN" == 1 ]]; then
  log "[dry-run] launchctl bootout/bootstrap ${DOMAIN} ${PLIST}"
else
  plutil -lint "$PLIST" >/dev/null || die "plist geçersiz"
  launchctl bootout "${DOMAIN}/${LABEL}" 2>/dev/null || true
  launchctl bootstrap "$DOMAIN" "$PLIST"
  log "tamam. Doğrulama: launchctl print ${DOMAIN}/${LABEL} | head; tail ${DEPLOY}/boundary.log"
fi
