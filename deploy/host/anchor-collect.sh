#!/bin/bash
# ROOT launchd görevi (install-anchor.sh /Library/TabTab/bin/ altına kurar). spec-0001 §20.8.
#   anchor-collect.sh            spool -> anchors/YYYY-MM-DD.log (yalnız ekleme), spool dosyasını sil
#   anchor-collect.sh --weekly   son 7 günün satırlarından weekly-YYYY-WW.txt üret, CEO ~/Downloads/TabTab-anchors/'a kopyala
# Spool'daki dosyalar GÜVENİLMEZ girdidir (konteyner/CEO sahibi): sembolik bağ, büyük dosya, biçim dışı içerik reddedilir.
# Satır biçimi: seq hash at kind event_id received_at
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin

BASE=/Library/TabTab
SPOOL="${BASE}/anchor-spool"
OUT="${BASE}/anchors"
STATE="${BASE}/state"
REJECT="${OUT}/rejected"
CEO_USER="$(cat "${BASE}/ceo-user" 2>/dev/null || true)"
umask 022
[[ "$(id -u)" == 0 ]] || { echo "root gerekli" >&2; exit 1; }

notify() { # notify <metin>: CEO'nun grafik oturumuna bildirim (en iyi çaba)
  local uid
  [[ -n "$CEO_USER" ]] && uid="$(id -u "$CEO_USER" 2>/dev/null || true)" || uid=""
  printf '%s %s\n' "$(date -u +%FT%TZ)" "$1" >>"${OUT}/alerts.log"
  if [[ -n "${uid:-}" ]]; then
    launchctl asuser "$uid" /usr/bin/osascript -e "display notification \"$1\" with title \"TabTab çapa\"" >/dev/null 2>&1 || true
  fi
}

append_only() { # append_only <dosya>: yoksa oluştur (0644), yalnız-ekleme bayrağı
  local f="$1"
  [[ -e "$f" ]] || { : >"$f"; chmod 644 "$f"; chown root:wheel "$f"; chflags uappnd "$f"; }
}

weekly() {
  local week dest dir since
  week="$(date +%G-%V)"
  dest="${OUT}/weekly-${week}.txt"
  since="$(date -v-7d +%F)"
  : >"${dest}.tmp"
  for f in "${OUT}"/20??-??-??.log; do
    [[ -f "$f" ]] || continue
    [[ "$(basename "$f" .log)" < "$since" ]] && continue
    cat "$f" >>"${dest}.tmp"
  done
  mv -f "${dest}.tmp" "$dest"; chmod 644 "$dest"
  if [[ -n "$CEO_USER" ]] && id "$CEO_USER" >/dev/null 2>&1; then
    dir="$(eval echo "~${CEO_USER}")/Downloads/TabTab-anchors"
    mkdir -p "$dir"; cp -f "$dest" "$dir/"
    chown -R "${CEO_USER}" "$dir"; chmod 700 "$dir"
  fi
  echo "haftalık özet: $dest"
}

[[ "${1:-}" == "--weekly" ]] && { weekly; exit 0; }

mkdir -p "$STATE" "$REJECT"; chmod 700 "$STATE"
LAST_SEQ=-1; LAST_HASH=""
if [[ -f "${STATE}/last" ]]; then read -r LAST_SEQ LAST_HASH <"${STATE}/last" || true; fi

reject() { # reject <dosya> <neden>
  local f="$1"
  # Şüpheli içerik kopyalanmaz; yalnız ad ve neden kaydedilir.
  printf '%s %s %s\n' "$(date -u +%FT%TZ)" "$(basename "$f" | tr -c 'A-Za-z0-9._-' '?')" "$2" >>"${REJECT}/rejected.log"
  rm -f -- "$f"
}

# seq'e göre sayısal sıra (dosya adı <seq>-<ulid>.json).
shopt -s nullglob
files=("${SPOOL}"/*)
[[ ${#files[@]} -gt 0 ]] || exit 0
sorted=()
while IFS= read -r line; do sorted+=("$line"); done < <(
  for f in "${files[@]}"; do b="$(basename "$f")"; printf '%s\t%s\n' "${b%%-*}" "$f"; done | sort -t$'\t' -k1,1n -k2,2 | cut -f2
)

for f in "${sorted[@]}"; do
  b="$(basename "$f")"
  [[ "$b" =~ ^[0-9]{1,12}-[0-9A-Z]{26}\.json$ ]] || { reject "$f" "ad biçimi"; continue; }
  [[ ! -L "$f" && -f "$f" ]] || { reject "$f" "düz dosya değil"; continue; }
  size="$(stat -f %z "$f")"
  [[ "$size" -gt 0 && "$size" -le 4096 ]] || { reject "$f" "boyut"; continue; }

  tmpj="$(mktemp "${STATE}/in.XXXXXX")"
  head -c 4097 "$f" >"$tmpj"
  get() { plutil -extract "$1" raw -o - "$tmpj" 2>/dev/null || true; }
  seq="$(get seq)"; hash="$(get hash)"; at="$(get at)"; kind="$(get kind)"; eid="$(get event_id)"
  rm -f "$tmpj"
  if ! [[ "$seq" =~ ^[0-9]{1,12}$ && "$hash" =~ ^[0-9a-f]{64}$ && "$kind" =~ ^[A-Za-z][A-Za-z0-9_.-]{0,40}$ \
        && "$eid" =~ ^[A-Za-z0-9_-]{1,64}$ && "$at" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$ ]]; then
    reject "$f" "içerik biçimi"; continue
  fi
  [[ "$((10#${b%%-*}))" == "$((10#$seq))" ]] || { reject "$f" "ad/seq uyuşmazlığı"; continue; }
  seq=$((10#$seq))

  mark=""
  if [[ "$seq" -lt "$LAST_SEQ" ]]; then
    mark=" REGRESSION"
  elif [[ "$seq" -eq "$LAST_SEQ" && "$hash" != "$LAST_HASH" ]]; then
    mark=" REGRESSION"   # aynı seq, farklı hash: zincir yeniden yazılmış
  fi

  day="$(date -u +%F)"
  log="${OUT}/${day}.log"
  append_only "$log"
  printf '%s %s %s %s %s %s%s\n' "$seq" "$hash" "$at" "$kind" "$eid" "$(date -u +%FT%TZ)" "$mark" >>"$log"
  if [[ -n "$mark" ]]; then
    notify "REGRESSION: çapa seq ${seq} (son ${LAST_SEQ}); zincir geri sarılmış ya da yeniden yazılmış olabilir"
  else
    # Yalnız ileri hareket durumu güncellenir; regresyon son bilinen en yüksek değeri düşürmez.
    LAST_SEQ="$seq"; LAST_HASH="$hash"
    printf '%s %s\n' "$LAST_SEQ" "$LAST_HASH" >"${STATE}/last.tmp"; mv -f "${STATE}/last.tmp" "${STATE}/last"
  fi
  rm -f -- "$f"
done
