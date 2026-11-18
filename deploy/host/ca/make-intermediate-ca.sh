#!/usr/bin/env bash
# Ad kısıtlı kök + ara CA üretir (spec-0001 §11.4 B-12, T-12). CEO kullanıcısında, sudo YOK.
#   make-intermediate-ca.sh [--out DIR] [--days N] [--force] [--dry-run]
# Çıktı (varsayılan DIR=~/tabtab-deploy/pki, 0700): root.crt root.key intermediate.crt intermediate.key
#   + ~/tabtab-ca-root.crt (telefon/CEO/ajan dağıtımı) ve ~/tabtab-ca-intermediate.crt (spec'in "ara CA" seçeneği).
# Kısıt: nameConstraints (critical) permitted DNS tabtab.home.arpa HEM kökte HEM aradadır.
#   Neden kökte de: (1) iOS yalnız KÖK sertifikaları tam güvenilir yapabilir, ara sertifikayı tek başına yapamaz;
#   (2) Caddy kök anahtarını da ister, yani kök anahtarı VM'dedir. Kök ad kısıtlı olduğundan sızsa bile
#   tabtab.home.arpa dışında bir ad için geçerli sertifika üretilemez (istemci zinciri doğrularken reddeder).
# Mevcut CA'nın üzerine yazmaz (--force olmadan). Anahtarlar bu betikte oluşur, ağa gitmez.
set -euo pipefail
# shellcheck source=../lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../lib.sh"

OUT="${HOME}/tabtab-deploy/pki"; DAYS=365; FORCE=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT="${2:?--out DIR}"; shift 2 ;;
    --days) DAYS="${2:?--days N}"; shift 2 ;;
    --force) FORCE=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) sed -n 2,11p "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "bilinmeyen seçenek: $1" ;;
  esac
done
need_not_root
[[ "$DAYS" =~ ^[0-9]+$ && "$DAYS" -ge 30 && "$DAYS" -le 400 ]] || die "--days 30..400 olmalı (spec: CA ömrü 1 yıl)"

# macOS'un LibreSSL'i yerine Homebrew OpenSSL tercih edilir (nameConstraints, EC anahtar için); OPENSSL ile ezilebilir.
OPENSSL="${OPENSSL:-}"
if [[ -z "$OPENSSL" ]]; then
  for c in /opt/homebrew/bin/openssl /usr/local/opt/openssl@3/bin/openssl /usr/bin/openssl; do
    [[ -x "$c" ]] && { OPENSSL="$c"; break; }
  done
fi
[[ -n "$OPENSSL" ]] || die "openssl yok (brew install openssl)"
"$OPENSSL" version | grep -q '^OpenSSL' || die "Homebrew OpenSSL gerekli (LibreSSL nameConstraints dosyası farklı davranabilir): brew install openssl"

if [[ -e "${OUT}/intermediate.crt" && "$FORCE" != 1 ]]; then
  log "CA zaten var: ${OUT}/intermediate.crt (yeniden üretmek için --force; telefonlara yeni kök gerekir)"
  "$OPENSSL" x509 -in "${OUT}/intermediate.crt" -noout -enddate
  exit 0
fi

CONSTRAINT='nameConstraints=critical,permitted;DNS:tabtab.home.arpa'
if [[ "$DRY_RUN" == 1 ]]; then
  log "[dry-run] ${OUT} içinde EC P-256 kök+ara üretilecek, ömür ${DAYS} gün, ${CONSTRAINT}"
  log "[dry-run] kopyalar: ~/tabtab-ca-root.crt ~/tabtab-ca-intermediate.crt"
  exit 0
fi

umask 077
mkdir -p "$OUT"; chmod 700 "$OUT"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

cat >"$tmp/root.ext" <<EXT
basicConstraints=critical,CA:true,pathlen:1
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
${CONSTRAINT}
EXT
cat >"$tmp/int.ext" <<EXT
basicConstraints=critical,CA:true,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid
${CONSTRAINT}
EXT

gen_key() { "$OPENSSL" ecparam -genkey -name prime256v1 -noout | "$OPENSSL" pkcs8 -topk8 -nocrypt -out "$1"; }

gen_key "$tmp/root.key"
"$OPENSSL" req -new -key "$tmp/root.key" -subj "/O=TabTab/CN=TabTab Name-Constrained Root" -out "$tmp/root.csr"
"$OPENSSL" x509 -req -in "$tmp/root.csr" -signkey "$tmp/root.key" -sha256 -days "$DAYS" -extfile "$tmp/root.ext" -out "$tmp/root.crt" 2>/dev/null

gen_key "$tmp/int.key"
"$OPENSSL" req -new -key "$tmp/int.key" -subj "/O=TabTab/CN=TabTab Name-Constrained Intermediate" -out "$tmp/int.csr"
"$OPENSSL" x509 -req -in "$tmp/int.csr" -CA "$tmp/root.crt" -CAkey "$tmp/root.key" -CAcreateserial -sha256 -days "$DAYS" -extfile "$tmp/int.ext" -out "$tmp/int.crt" 2>/dev/null

# Beklenen kısıtın gerçekten sertifikada olduğunu doğrula (sessizce kısıtsız CA üretmemek için).
for c in root int; do
  "$OPENSSL" x509 -in "$tmp/$c.crt" -noout -text | grep -q 'DNS:tabtab.home.arpa' || die "$c.crt: nameConstraints yok"
done

install -m 644 "$tmp/root.crt" "${OUT}/root.crt"
install -m 600 "$tmp/root.key" "${OUT}/root.key"
install -m 644 "$tmp/int.crt" "${OUT}/intermediate.crt"
install -m 600 "$tmp/int.key" "${OUT}/intermediate.key"
install -m 644 "$tmp/root.crt" "${HOME}/tabtab-ca-root.crt"
install -m 644 "$tmp/int.crt" "${HOME}/tabtab-ca-intermediate.crt"
chmod 700 "$OUT"

echo "Kök SHA-256 parmak izi (telefonla/ekranla karşılaştır, B-10):"
"$OPENSSL" x509 -in "${OUT}/root.crt" -noout -fingerprint -sha256
echo "Ara SHA-256 parmak izi:"
"$OPENSSL" x509 -in "${OUT}/intermediate.crt" -noout -fingerprint -sha256
"$OPENSSL" x509 -in "${OUT}/root.crt" -noout -enddate
log "tamam: ${OUT}. Sonraki: ca/test-name-constraints.sh, sonra ./stack up"
