#!/usr/bin/env bash
# SUDO GEREKİR. Denetim çapası host tarafı (spec-0001 §20.8, KA-16, KA-34).
#   sudo ./install-anchor.sh --ceo-user NAME [--dry-run] [--uninstall]
# Kurar:
#   /Library/TabTab/anchor-spool   root:wheel 0700 + ACL (yalnız CEO: dosya EKLE/arama; listeleme, okuma, silme yok)
#   /Library/TabTab/anchors        root:wheel 0755; günlükler root:wheel 0644 + chflags uappnd (yalnız ekleme)
#   /Library/TabTab/bin/anchor-collect.sh (root:wheel 0755), /Library/TabTab/ceo-user (0644), state/ (0700)
#   LaunchDaemon local.tabtab.anchor       WatchPaths=spool + StartInterval=300
#   LaunchDaemon local.tabtab.anchor-weekly Pazar 03:00 haftalık özet -> ~CEO/Downloads/TabTab-anchors/
# SPEC SAPMASI (bilinçli): spec "0733 sticky" der; 0733'te HERKES (ajan kullanıcısı dahil) spool'a dosya yazabilir ve
# KA-24 ("anchor-spool/x izin reddi") geçemez. Bunun yerine 0700 + yalnız CEO için ACL kullanılır: Colima VM'i CEO olarak
# koşar, dolayısıyla konteyner yazabilir; ajan kullanıcısı yazamaz.
set -euo pipefail
# shellcheck source=lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
HERE="$(host_dir)"

CEO_USER=""; UNINSTALL=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --ceo-user) CEO_USER="${2:?--ceo-user NAME}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help) sed -n 2,14p "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "bilinmeyen seçenek: $1" ;;
  esac
done
need_root "$@"
[[ -n "$CEO_USER" ]] || CEO_USER="${SUDO_USER:-}"
[[ -n "$CEO_USER" && "$CEO_USER" != root ]] || die "--ceo-user gerekli"
valid_user "$CEO_USER"
if [[ "$DRY_RUN" != 1 ]]; then id "$CEO_USER" >/dev/null 2>&1 || die "kullanıcı yok: $CEO_USER"; fi

BASE=/Library/TabTab
D1=local.tabtab.anchor; D2=local.tabtab.anchor-weekly
P1="/Library/LaunchDaemons/${D1}.plist"; P2="/Library/LaunchDaemons/${D2}.plist"

if [[ "$UNINSTALL" == 1 ]]; then
  run launchctl bootout "system/${D1}" 2>/dev/null || true
  run launchctl bootout "system/${D2}" 2>/dev/null || true
  run rm -f "$P1" "$P2" "${BASE}/bin/anchor-collect.sh"
  log "görevler kaldırıldı. ÇAPA GÜNLÜKLERİ SİLİNMEDİ (${BASE}/anchors): kanıttır; silme CEO kararıdır (chflags nouappnd gerekir)."
  exit 0
fi

[[ -f "${HERE}/anchor-collect.sh" ]] || die "anchor-collect.sh yan yana olmalı"

run mkdir -p "$BASE" "${BASE}/bin" "${BASE}/state" "${BASE}/anchor-spool" "${BASE}/anchors"
run chown root:wheel "$BASE" "${BASE}/bin" "${BASE}/state" "${BASE}/anchor-spool" "${BASE}/anchors"
run chmod 755 "$BASE" "${BASE}/bin" "${BASE}/anchors"
run chmod 700 "${BASE}/state" "${BASE}/anchor-spool"

# Spool ACL'i: önce eski girişler temizlenir (idempotent), sonra yalnız CEO'ya "ekle + ara".
run chmod -N "${BASE}/anchor-spool"
run chmod 700 "${BASE}/anchor-spool"
run chmod +a "user:${CEO_USER} allow search,add_file,readattr" "${BASE}/anchor-spool"

printf '%s\n' "$CEO_USER" | write_file "${BASE}/ceo-user" 644 root:wheel
write_file "${BASE}/bin/anchor-collect.sh" 755 root:wheel <"${HERE}/anchor-collect.sh"
[[ "$DRY_RUN" == 1 ]] || bash -n "${BASE}/bin/anchor-collect.sh"

write_file "$P1" 644 root:wheel <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${D1}</string>
  <key>ProgramArguments</key><array><string>${BASE}/bin/anchor-collect.sh</string></array>
  <key>WatchPaths</key><array><string>${BASE}/anchor-spool</string></array>
  <key>StartInterval</key><integer>300</integer>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardErrorPath</key><string>${BASE}/state/collect.err</string>
  <key>StandardOutPath</key><string>${BASE}/state/collect.out</string>
</dict></plist>
PL
write_file "$P2" 644 root:wheel <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${D2}</string>
  <key>ProgramArguments</key><array><string>${BASE}/bin/anchor-collect.sh</string><string>--weekly</string></array>
  <key>StartCalendarInterval</key><dict><key>Weekday</key><integer>0</integer><key>Hour</key><integer>3</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardErrorPath</key><string>${BASE}/state/weekly.err</string>
</dict></plist>
PL

for d in "$D1:$P1" "$D2:$P2"; do
  lbl="${d%%:*}"; pl="${d##*:}"
  if [[ "$DRY_RUN" == 1 ]]; then log "[dry-run] launchctl bootout/bootstrap system $pl"; continue; fi
  launchctl bootout "system/${lbl}" 2>/dev/null || true
  launchctl bootstrap system "$pl"
done
log "tamam. Doğrulama: ls -le ${BASE}; sudo launchctl print system/${D1} | head"
log "Not: CEO oturumunda grup/ACL değişikliği Colima yeniden başlatılana dek VM mount'una yansımayabilir: colima restart"
