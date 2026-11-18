# shellcheck shell=bash
# Ortak yardımcılar (deploy/host/*.sh tarafından `source` edilir). verify-boundary.sh bağımsızdır, bunu kullanmaz.
# Kurallar: set -euo pipefail çağıranda; --dry-run hiçbir şeyi değiştirmez; her adım idempotent.

DRY_RUN=0
SCRIPT_NAME="$(basename "${BASH_SOURCE[1]:-$0}")"

log()  { printf '%s: %s\n' "$SCRIPT_NAME" "$*"; }
warn() { printf '%s: UYARI: %s\n' "$SCRIPT_NAME" "$*" >&2; }
die()  { printf '%s: HATA: %s\n' "$SCRIPT_NAME" "$*" >&2; exit 1; }

# run <komut...>: dry-run'da yalnız yazdırır.
run() {
  if [[ "$DRY_RUN" == 1 ]]; then
    printf '[dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

# write_file <hedef> <mod> <sahip:grup>  (içerik stdin). Aynıysa dokunmaz (idempotent).
write_file() {
  local dest="$1" mode="$2" owner="$3" tmp
  tmp="$(mktemp)"
  cat >"$tmp"
  if [[ -f "$dest" ]] && cmp -s "$tmp" "$dest"; then
    log "değişiklik yok: $dest"
    rm -f "$tmp"
    # Mod/sahip yine de doğrulanır.
    run chmod "$mode" "$dest"
    run chown "$owner" "$dest"
    return 0
  fi
  if [[ "$DRY_RUN" == 1 ]]; then
    printf '[dry-run] yazılacak: %s (mod %s, sahip %s)\n' "$dest" "$mode" "$owner"
    sed 's/^/[dry-run]   | /' "$tmp"
    rm -f "$tmp"
    return 0
  fi
  install -m "$mode" -o "${owner%%:*}" -g "${owner##*:}" "$tmp" "$dest"
  rm -f "$tmp"
  log "yazıldı: $dest"
}

need_root() {
  [[ "$DRY_RUN" == 1 || "$(id -u)" == 0 ]] || die "root gerekli: sudo $0 $*"
}

need_not_root() {
  [[ "$(id -u)" != 0 ]] || die "bu betik root ile ÇALIŞTIRILMAZ (CEO kullanıcısında koşar)"
}

need_cmd() { command -v "$1" >/dev/null 2>&1 || die "$1 bulunamadı${2:+ ($2)}"; }

# Bu depo kopyasının host dizini (betiklerin yanındaki dosyalar için).
host_dir() { cd "$(dirname "${BASH_SOURCE[1]}")" && pwd; }

valid_user() { [[ "$1" =~ ^[a-z_][a-z0-9_-]{0,30}$ ]] || die "geçersiz kullanıcı adı: $1"; }
valid_ipv4() { [[ "$1" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || die "geçersiz IPv4: $1"; }
