#!/usr/bin/env bash
# CA'nın ad kısıtını SİSTEME DOKUNMADAN sınar (yalnız openssl, geçici dizin): tabtab.home.arpa yaprağı geçer,
# example.com yaprağı "permitted subtree violation" ile reddedilir; hem kök hem (partial_chain ile) ara güven çapası için.
#   test-name-constraints.sh [--pki DIR] [--dry-run]     çıkış 0 = kısıt çalışıyor
set -euo pipefail
# shellcheck source=../lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../lib.sh"
PKI="${HOME}/tabtab-deploy/pki"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --pki) PKI="${2:?--pki DIR}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    *) die "bilinmeyen seçenek: $1" ;;
  esac
done
OPENSSL="${OPENSSL:-}"
for c in /opt/homebrew/bin/openssl /usr/local/opt/openssl@3/bin/openssl /usr/bin/openssl; do
  [[ -z "$OPENSSL" && -x "$c" ]] && OPENSSL="$c"
done
[[ -n "$OPENSSL" ]] || die "openssl yok"
if [[ "$DRY_RUN" == 1 ]]; then log "[dry-run] $PKI içindeki CA ile iki yaprak (izinli/izinsiz ad) üretilip doğrulanacak"; exit 0; fi
for f in root.crt intermediate.crt intermediate.key; do [[ -f "$PKI/$f" ]] || die "$PKI/$f yok"; done

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
fail=0
leaf() { # leaf <ad>
  local n="$1"
  "$OPENSSL" ecparam -genkey -name prime256v1 -noout | "$OPENSSL" pkcs8 -topk8 -nocrypt -out "$tmp/l.key"
  printf 'basicConstraints=critical,CA:false\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:%s\nauthorityKeyIdentifier=keyid\n' "$n" >"$tmp/l.ext"
  "$OPENSSL" req -new -key "$tmp/l.key" -subj "/CN=$n" -out "$tmp/l.csr"
  "$OPENSSL" x509 -req -in "$tmp/l.csr" -CA "$PKI/intermediate.crt" -CAkey "$PKI/intermediate.key" -CAcreateserial -CAserial "$tmp/serial" \
    -sha256 -days 1 -extfile "$tmp/l.ext" -out "$tmp/leaf-$n.crt" 2>/dev/null
}
check() { # check <ad> <beklenen: ok|red> <etiket> <openssl doğrulama argümanları...>
  local n="$1" want="$2" label="$3"; shift 3
  if "$OPENSSL" verify "$@" -verify_hostname "$n" "$tmp/leaf-$n.crt" >/dev/null 2>&1; then got=ok; else got=red; fi
  if [[ "$got" == "$want" ]]; then printf 'GEÇTİ  %-34s %s -> %s\n' "$label" "$n" "$got"
  else printf 'KALDI  %-34s %s -> %s (beklenen %s)\n' "$label" "$n" "$got" "$want"; fail=1; fi
}
leaf tabtab.home.arpa
leaf example.com
check tabtab.home.arpa ok  "kök güven çapası"  -CAfile "$PKI/root.crt" -untrusted "$PKI/intermediate.crt"
check example.com      red "kök güven çapası"  -CAfile "$PKI/root.crt" -untrusted "$PKI/intermediate.crt"
check tabtab.home.arpa ok  "ara güven çapası"  -partial_chain -CAfile "$PKI/intermediate.crt"
check example.com      red "ara güven çapası"  -partial_chain -CAfile "$PKI/intermediate.crt"
exit "$fail"
