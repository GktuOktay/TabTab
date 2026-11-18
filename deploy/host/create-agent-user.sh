#!/usr/bin/env bash
# SUDO GEREKİR. Ajan macOS kullanıcısı `tabtab-agent` (spec-0001 §11.5-1, V-3). İdempotent.
#   sudo ./create-agent-user.sh --ceo-user NAME [--agent-user tabtab-agent] [--ca FILE] [--dry-run]
#     [--password-from-prompt]   (varsayılan: sysadminctl parolayı kendisi sorar; parola argümanda/loga GİRMEZ)
# Yapar:
#   1. Standart (yönetici değil) kullanıcı oluşturur (yoksa); admin/sudo/docker üyeliği olmadığını doğrular.
#   2. Ev dizinini 0700 yapar; ~/.config/tabtab (0700), header.sh (0700), ~/.zprofile (NODE_EXTRA_CA_CERTS, HIST_IGNORE_SPACE).
#   3. --ca verilirse yalnız o CA'yı ~/tabtab-ca.crt olarak kopyalar (anahtar zincirine EKLENMEZ, B-12).
#   4. verify-boundary.sh'i ajan ev dizinine kopyalar.
#   5. Ön kontrol: CEO ev dizinindeki hassas yollar bu kullanıcıdan erişilemez (sudo -u ile; kesin kanıt ajanın kendi
#      grafik oturumunda `~/verify-boundary.sh --agent` komutudur, §11.5-12).
# CLAUDE CODE: yalnız bu kullanıcının oturumunda kurulur ve çalıştırılır (CEO hesabında DEĞİL, V-3). Kurulum için bu
# hesabın grafik oturumuna geçin (hızlı kullanıcı değiştirme) ve Anthropic'in güncel kurulum belgesini izleyin.
set -euo pipefail
# shellcheck source=lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
HERE="$(host_dir)"

CEO_USER=""; AGENT="tabtab-agent"; CA=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --ceo-user) CEO_USER="${2:?--ceo-user NAME}"; shift 2 ;;
    --agent-user) AGENT="${2:?--agent-user NAME}"; shift 2 ;;
    --ca) CA="${2:?--ca FILE}"; shift 2 ;;
    --password-from-prompt) shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) sed -n 2,16p "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "bilinmeyen seçenek: $1" ;;
  esac
done
need_root "$@"
[[ -n "$CEO_USER" ]] || CEO_USER="${SUDO_USER:-}"
[[ -n "$CEO_USER" && "$CEO_USER" != root ]] || die "--ceo-user gerekli"
valid_user "$CEO_USER"; valid_user "$AGENT"
[[ "$CEO_USER" != "$AGENT" ]] || die "CEO ve ajan kullanıcısı aynı olamaz"
[[ -z "$CA" || -f "$CA" ]] || die "CA dosyası yok: $CA"

CEO_HOME="$(dscl . -read "/Users/${CEO_USER}" NFSHomeDirectory 2>/dev/null | awk '{print $2}' || true)"
[[ -n "$CEO_HOME" ]] || CEO_HOME="/Users/${CEO_USER}"

# 1) Kullanıcı
if id "$AGENT" >/dev/null 2>&1; then
  log "kullanıcı zaten var: $AGENT"
else
  log "kullanıcı oluşturuluyor (standart, yönetici DEĞİL). Parolayı sysadminctl sorar; yönetici parolanızı da isteyebilir."
  # -admin YOK: standart kullanıcı. Parola '-' ile etkileşimli sorulur (argv'de görünmez).
  run sysadminctl -addUser "$AGENT" -fullName "TabTab Agent" -password -
fi
if [[ "$DRY_RUN" != 1 ]]; then
  id "$AGENT" >/dev/null 2>&1 || die "kullanıcı oluşmadı"
  AGENT_HOME="$(dscl . -read "/Users/${AGENT}" NFSHomeDirectory | awk '{print $2}')"
  # Üyelik denetimleri (kanıt)
  if dseditgroup -o checkmember -m "$AGENT" admin 2>&1 | grep -q '^no'; then log "OK: admin değil"; else die "$AGENT admin grubunda! Sistem Ayarları > Kullanıcılar'dan standart yapın"; fi
  if dseditgroup -o checkmember -m "$AGENT" docker 2>&1 | grep -q '^yes'; then die "$AGENT docker grubunda"; fi
  if sudo -l -U "$AGENT" 2>&1 | grep -q 'not allowed'; then log "OK: sudo yetkisi yok"; else warn "sudo -l -U ${AGENT} çıktısını inceleyin"; fi
else
  AGENT_HOME="/Users/${AGENT}"
  log "[dry-run] dseditgroup -o checkmember -m ${AGENT} admin  -> 'no' beklenir"
fi

# 2) Ev dizini ve yapılandırma
run chown "${AGENT}" "$AGENT_HOME"
run chmod 700 "$AGENT_HOME"
run install -d -m 700 -o "$AGENT" "${AGENT_HOME}/.config" "${AGENT_HOME}/.config/tabtab"

write_file "${AGENT_HOME}/.config/tabtab/header.sh" 700 "${AGENT}:staff" <<'HDR'
#!/bin/sh
# Claude Code headersHelper (spec-0001 §9.3-4): token dosyadan okunur, yapılandırmaya/geçmişe düz yazılmaz.
# Kullanım: header.sh <agentId>   (token: ~/.config/tabtab/<agentId>.token, 0600)
set -eu
case "${1:-}" in ''|*[!a-z0-9_-]*) echo "geçersiz agentId" >&2; exit 2 ;; esac
f="$HOME/.config/tabtab/$1.token"
[ -f "$f" ] || { echo "token dosyası yok: $f" >&2; exit 1; }
printf '{"Authorization":"Bearer %s"}' "$(tr -d '\n\r ' < "$f")"
HDR

# .zprofile: idempotent, yalnız eksik satırlar eklenir.
zp="${AGENT_HOME}/.zprofile"
add_line() { # add_line <satır>
  if [[ -f "$zp" ]] && grep -qxF "$1" "$zp"; then return 0; fi
  if [[ "$DRY_RUN" == 1 ]]; then log "[dry-run] ${zp} += $1"; else printf '%s\n' "$1" >>"$zp"; fi
}
[[ "$DRY_RUN" == 1 ]] || { [[ -f "$zp" ]] || install -m 600 -o "$AGENT" /dev/null "$zp"; }
add_line 'setopt HIST_IGNORE_SPACE'
add_line 'export NODE_EXTRA_CA_CERTS="$HOME/tabtab-ca.crt"'
run chown "${AGENT}" "$zp" 2>/dev/null || true
run chmod 600 "$zp" 2>/dev/null || true

# 3) CA (yalnız bu dosya; anahtar zincirine eklenmez)
if [[ -n "$CA" ]]; then
  write_file "${AGENT_HOME}/tabtab-ca.crt" 644 "${AGENT}:staff" <"$CA"
else
  log "CA verilmedi; sonra: sudo install -m 644 -o ${AGENT} ~/tabtab-ca-root.crt ${AGENT_HOME}/tabtab-ca.crt"
fi

# 4) Sınır betiği
write_file "${AGENT_HOME}/verify-boundary.sh" 755 "${AGENT}:staff" <"${HERE}/verify-boundary.sh"
run chmod 600 "${AGENT_HOME}/.zprofile" 2>/dev/null || true
printf '%s\n' "$CEO_USER" | write_file "${AGENT_HOME}/.config/tabtab/ceo-user" 644 "${AGENT}:staff"

# 5) Ön kontrol: bu kullanıcı CEO'nun hassas yollarını açamıyor mu?
if [[ "$DRY_RUN" == 1 ]]; then
  log "[dry-run] sudo -u ${AGENT} test -r ${CEO_HOME}/.colima ... (reddedilmesi beklenir)"
else
  bad=0
  for p in "${CEO_HOME}/.colima" "${CEO_HOME}/.colima/default/docker.sock" "${CEO_HOME}/tabtab-deploy" "${CEO_HOME}/.claude.json"; do
    if sudo -u "$AGENT" /bin/sh -c 'ls -d "$1" >/dev/null 2>&1 && { [ -r "$1" ] || [ -w "$1" ]; }' _ "$p"; then
      warn "ERİŞİLEBİLİR: $p  (chmod 700 gerekir; ev dizini izni değil, o dizin)"; bad=1
    fi
  done
  [[ "$bad" == 0 ]] && log "OK: CEO hassas yolları ajan kullanıcısından erişilemez (ön kontrol)"
  hm="$(stat -f %Lp "$CEO_HOME")"
  [[ $((8#$hm & 5)) -eq 0 ]] || log "BİLGİ: CEO ev dizini modu ${hm} (macOS varsayılanı 755). Ev dizini DEĞİŞTİRİLMEZ (§11.5-5); içindeki Desktop/Documents/Downloads varsayılan 700'dür. Proje klasörlerinizi bunların içinde tutun."
fi

cat <<NOTE

Sonraki adımlar (KURULUM.md 10-12):
  - ${AGENT} kullanıcısının KENDİ grafik oturumuna geçin (hızlı kullanıcı değiştirme), Claude Code'u orada kurun.
  - Token'ı orada ~/.config/tabtab/<agentId>.token dosyasına yazın (editörle), 0600.
  - Orada: ~/verify-boundary.sh --agent --out ~/verify-boundary-agent.txt
NOTE
