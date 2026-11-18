#!/usr/bin/env bash
# SUDO GEREKİR. 443 -> 8443 yönlendirmesi (pf rdr), böylece adres https://tabtab.home.arpa olur (spec-0001 §11.4).
#   sudo ./install-pf.sh [--lan-ip A.B.C.D [--iface en0]] [--dry-run] [--uninstall]
# Nasıl: /etc/pf.conf'a DOKUNMAZ. macOS'un varsayılan pf.conf'u `rdr-anchor "com.apple/*"` içerir; kurallar
# com.apple/250.TabTab alt çapasına yüklenir. Açılışta yeniden yüklemek için root launchd görevi kurulur.
# KAPSAM KARARI: "ajan kullanıcısı yalnız 127.0.0.1:443'e erişsin" pf kuralı UYGULANMAZ. Ajan Claude Code'u çalıştırır,
# internete (api.anthropic.com) çıkmak zorundadır; tek-kullanıcılı giden filtre bunu kırar. Sınır, Docker soketi/dosya
# izinleriyle sağlanır ve verify-boundary.sh --agent ile kanıtlanır (KA-24).
# Not: pf kuralı 443'ü yalnız yönlendirir; 8443'te kim dinler: Lima (lima-override.yaml) yalnız 127.0.0.1 (+ isteğe bağlı LAN IP).
set -euo pipefail
# shellcheck source=lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

LAN_IP=""; IFACE=""; UNINSTALL=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --lan-ip) LAN_IP="${2:?--lan-ip A.B.C.D}"; shift 2 ;;
    --iface) IFACE="${2:?--iface en0}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help) sed -n 2,11p "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "bilinmeyen seçenek: $1" ;;
  esac
done
need_root "$@"

ANCHOR="com.apple/250.TabTab"
RULES="/Library/TabTab/pf/tabtab.rules"
PLIST="/Library/LaunchDaemons/local.tabtab.pf.plist"
LABEL="local.tabtab.pf"

if [[ "$UNINSTALL" == 1 ]]; then
  run launchctl bootout "system/${LABEL}" 2>/dev/null || true
  run pfctl -a "$ANCHOR" -F all 2>/dev/null || true
  run rm -f "$PLIST" "$RULES"
  log "kaldırıldı. (pf'nin kendisi açık kalabilir; kapatmak için: sudo pfctl -d)"
  exit 0
fi

if [[ -n "$LAN_IP" ]]; then
  valid_ipv4 "$LAN_IP"
  if [[ -z "$IFACE" ]]; then
    IFACE="$(route -n get "$LAN_IP" 2>/dev/null | awk '/interface:/{print $2}')"
    [[ -n "$IFACE" ]] || IFACE="$(route -n get default | awk '/interface:/{print $2}')"
  fi
  [[ "$IFACE" =~ ^[a-z]+[0-9]+$ ]] || die "arayüz bulunamadı; --iface en0 verin"
fi

# Çakışma denetimi: 443'te başka bir şey dinlemesin (Docker Desktop vb.).
if lsof -nP -iTCP:443 -sTCP:LISTEN >/dev/null 2>&1; then
  warn "host'ta 443 dinleyen bir süreç var; pf yönlendirmesi onunla çakışabilir:"
  lsof -nP -iTCP:443 -sTCP:LISTEN | head -n 5 >&2 || true
fi

run mkdir -p /Library/TabTab/pf
run chown root:wheel /Library/TabTab /Library/TabTab/pf
run chmod 755 /Library/TabTab /Library/TabTab/pf

{
  echo "# TabTab: 443 -> 8443 (spec-0001 §11.4). Elle düzenlemeyin; install-pf.sh üretir."
  echo "rdr pass on lo0 inet proto tcp from any to 127.0.0.1 port 443 -> 127.0.0.1 port 8443"
  if [[ -n "$LAN_IP" ]]; then
    echo "# LAN (telefon): yalnız bu IP'ye gelen 443; konuk 444 dinleyicisine gider (/mcp ve Bearer Caddy'de 403)."
    echo "rdr pass on ${IFACE} inet proto tcp from any to ${LAN_IP} port 443 -> ${LAN_IP} port 8443"
  fi
} | write_file "$RULES" 644 root:wheel

# Sözdizimi denetimi: yüklemeden önce.
if [[ "$DRY_RUN" != 1 ]]; then
  pfctl -n -a "$ANCHOR" -f "$RULES" || die "pf kuralı sözdizimi hatalı: $RULES"
fi

write_file "$PLIST" 644 root:wheel <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>
    <string>/bin/sh</string><string>-c</string>
    <string>/sbin/pfctl -e 2&gt;/dev/null; /sbin/pfctl -a ${ANCHOR} -f ${RULES}</string>
  </array>
  <key>RunAtLoad</key><true/>
</dict></plist>
PL

if [[ "$DRY_RUN" == 1 ]]; then
  log "[dry-run] pfctl -e; pfctl -a ${ANCHOR} -f ${RULES}; launchctl bootstrap system ${PLIST}"
else
  pfctl -e 2>/dev/null || true
  pfctl -a "$ANCHOR" -f "$RULES"
  launchctl bootout "system/${LABEL}" 2>/dev/null || true
  launchctl bootstrap system "$PLIST"
  log "yüklü kurallar:"; pfctl -a "$ANCHOR" -s nat 2>/dev/null || true
fi
