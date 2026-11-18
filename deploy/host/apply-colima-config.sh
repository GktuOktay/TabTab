#!/usr/bin/env bash
# CEO kullanıcısı (sudo YOK): Colima profilini ve Lima port kurallarını yerine yazar; VM'i BAŞLATMAZ.
#   --lan-ip A.B.C.D   telefon için LAN yayını (konuk 444 -> A.B.C.D:8443). Verilmezse yalnız 127.0.0.1 (KARAR D-1).
#   --dry-run          yazılacakları gösterir, hiçbir şey değiştirmez.
#   --remove           yazılan iki dosyayı siler (geri alma).
# Hedefler: ~/.colima/default/colima.yaml, ~/.colima/_lima/_config/override.yaml, ~/tabtab-deploy/ (0750).
set -euo pipefail
# shellcheck source=lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
HERE="$(host_dir)"

LAN_IP=""; REMOVE=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --lan-ip) LAN_IP="${2:?--lan-ip A.B.C.D}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --remove) REMOVE=1; shift ;;
    -h|--help) sed -n 2,8p "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "bilinmeyen seçenek: $1" ;;
  esac
done
need_not_root
[[ -z "$LAN_IP" ]] || valid_ipv4 "$LAN_IP"

COLIMA_HOME="${HOME}/.colima"
CFG="${COLIMA_HOME}/default/colima.yaml"
OVR="${COLIMA_HOME}/_lima/_config/override.yaml"
DEPLOY="${HOME}/tabtab-deploy"

if [[ "$REMOVE" == 1 ]]; then
  run rm -f "$CFG" "$OVR"
  log "kaldırıldı (VM çalışıyorsa önce: colima stop)"
  exit 0
fi

command -v colima >/dev/null 2>&1 || warn "colima kurulu değil (brew install colima docker docker-compose); dosyalar yine de yazılır"
# Çalışan VM'in yapılandırması değiştirilmez: yarım uygulanmış durumu önler.
if command -v colima >/dev/null 2>&1 && colima status >/dev/null 2>&1; then
  die "Colima çalışıyor; önce 'colima stop' (yapılandırma yalnız başlatmada okunur)"
fi

[[ -f "${HERE}/colima.yaml" && -f "${HERE}/lima-override.yaml" ]] || die "colima.yaml / lima-override.yaml yan yana olmalı"

run mkdir -p "$DEPLOY" "${COLIMA_HOME}/default" "${COLIMA_HOME}/_lima/_config"
# Hassas dizinler 0700; EV DİZİNİNİN KENDİ İZNİ DEĞİŞTİRİLMEZ (§11.5-5).
run chmod 750 "$DEPLOY"
run chmod 700 "$COLIMA_HOME" "${COLIMA_HOME}/default" "${COLIMA_HOME}/_lima" "${COLIMA_HOME}/_lima/_config"

sed "s|__HOME__|${HOME}|g" "${HERE}/colima.yaml" | write_file "$CFG" 600 "$(id -un):$(id -gn)"

if [[ -n "$LAN_IP" ]]; then
  lan_rule="- guestPort: 444\n    guestIP: 127.0.0.1\n    hostIP: ${LAN_IP}\n    hostPort: 8443\n    proto: tcp\n  - guestPort: 444\n    guestIP: 0.0.0.0\n    hostIP: ${LAN_IP}\n    hostPort: 8443\n    proto: tcp"
  sed "s|# __LAN_RULE__|${lan_rule}|; s|__LAN_IP__|${LAN_IP}|g" "${HERE}/lima-override.yaml" | write_file "$OVR" 600 "$(id -un):$(id -gn)"
else
  sed "/# __LAN_RULE__/d" "${HERE}/lima-override.yaml" | write_file "$OVR" 600 "$(id -un):$(id -gn)"
fi

# Deploy kopyası (kaynak repo kopyasıdır; §11.4 dosya sahipliği).
for f in compose.yaml Caddyfile stack; do
  [[ -f "${HERE}/../${f}" ]] || die "../${f} yok"
  if [[ "$f" == stack ]]; then mode=750; else mode=640; fi
  write_file "${DEPLOY}/${f}" "$mode" "$(id -un):$(id -gn)" <"${HERE}/../${f}"
done
for f in verify-boundary.sh; do
  write_file "${DEPLOY}/${f}" 750 "$(id -un):$(id -gn)" <"${HERE}/${f}"
done
log "tamam. Sonraki: colima start (KURULUM.md adım 3)"
