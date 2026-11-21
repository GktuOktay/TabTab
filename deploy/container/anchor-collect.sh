#!/bin/bash
# Çapa toplayıcı sidecar'ı (Linux/konteyner). deploy/host/anchor-collect.sh'in macOS'suz karşılığı; aynı doğrulama kuralları.
#   spool (tabtab yazar, bu süreç siler) -> anchors/YYYY-MM-DD.log (yalnız ekleme; tabtab bu hacmi SALT OKUR görür)
# Spool'daki dosyalar GÜVENİLMEZ girdidir: sembolik bağ, büyük dosya, biçim dışı içerik reddedilir.
# Satır biçimi: seq hash at kind event_id received_at
# Döngü: her ANCHOR_INTERVAL sn'de bir; pazar günü ilk turda haftalık özet (anchors/weekly-YYYY-WW.txt).
set -uo pipefail
SPOOL="${ANCHOR_SPOOL:-/anchor-spool}"
OUT="${ANCHOR_OUT:-/anchors}"
STATE="${ANCHOR_STATE:-/anchors/.state}"
REJECT="${OUT}/rejected"
INTERVAL="${ANCHOR_INTERVAL:-30}"
umask 022

alert() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$1" >>"${OUT}/alerts.log"; printf 'anchor: %s\n' "$1" >&2; }
reject() { printf '%s %s %s\n' "$(date -u +%FT%TZ)" "$(basename "$1" | tr -c 'A-Za-z0-9._-' '?')" "$2" >>"${REJECT}/rejected.log"; rm -f -- "$1"; }

weekly() {
  local week dest since f
  week="$(date -u +%G-%V)"; dest="${OUT}/weekly-${week}.txt"
  since="$(date -u -d '7 days ago' +%F)"
  : >"${dest}.tmp"
  for f in "${OUT}"/20??-??-??.log; do
    [[ -f "$f" ]] || continue
    [[ "$(basename "$f" .log)" < "$since" ]] && continue
    cat "$f" >>"${dest}.tmp"
  done
  mv -f "${dest}.tmp" "$dest"
}

collect() {
  mkdir -p "$STATE" "$REJECT"
  local LAST_SEQ=-1 LAST_HASH="" files f b size seq hash at kind eid mark day log
  if [[ -f "${STATE}/last" ]]; then read -r LAST_SEQ LAST_HASH <"${STATE}/last" || true; fi
  shopt -s nullglob
  files=("${SPOOL}"/*)
  [[ ${#files[@]} -gt 0 ]] || return 0
  local sorted=()
  while IFS= read -r line; do sorted+=("$line"); done < <(
    for f in "${files[@]}"; do b="$(basename "$f")"; printf '%s\t%s\n' "${b%%-*}" "$f"; done | sort -t$'\t' -k1,1n -k2,2 | cut -f2
  )
  for f in "${sorted[@]}"; do
    b="$(basename "$f")"
    [[ "$b" =~ ^[0-9]{1,12}-[0-9A-Z]{26}\.json$ ]] || { reject "$f" "ad biçimi"; continue; }
    [[ ! -L "$f" && -f "$f" ]] || { reject "$f" "düz dosya değil"; continue; }
    size="$(stat -c %s "$f")"
    [[ "$size" -gt 0 && "$size" -le 4096 ]] || { reject "$f" "boyut"; continue; }
    local j; j="$(head -c 4097 "$f")"
    seq="$(jq -r '.seq // empty | tostring' <<<"$j" 2>/dev/null || true)"; hash="$(jq -r '.hash // empty' <<<"$j" 2>/dev/null || true)"
    at="$(jq -r '.at // empty' <<<"$j" 2>/dev/null || true)"; kind="$(jq -r '.kind // empty' <<<"$j" 2>/dev/null || true)"
    eid="$(jq -r '.event_id // empty' <<<"$j" 2>/dev/null || true)"
    if ! [[ "$seq" =~ ^[0-9]{1,12}$ && "$hash" =~ ^[0-9a-f]{64}$ && "$kind" =~ ^[A-Za-z][A-Za-z0-9_.-]{0,40}$ \
          && "$eid" =~ ^[A-Za-z0-9_-]{1,64}$ && "$at" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$ ]]; then
      reject "$f" "içerik biçimi"; continue
    fi
    [[ "$((10#${b%%-*}))" == "$((10#$seq))" ]] || { reject "$f" "ad/seq uyuşmazlığı"; continue; }
    seq=$((10#$seq))
    mark=""
    if [[ "$seq" -lt "$LAST_SEQ" ]] || { [[ "$seq" -eq "$LAST_SEQ" ]] && [[ "$hash" != "$LAST_HASH" ]]; }; then mark=" REGRESSION"; fi
    day="$(date -u +%F)"; log="${OUT}/${day}.log"
    printf '%s %s %s %s %s %s%s\n' "$seq" "$hash" "$at" "$kind" "$eid" "$(date -u +%FT%TZ)" "$mark" >>"$log"
    if [[ -n "$mark" ]]; then
      alert "REGRESSION: çapa seq ${seq} (son ${LAST_SEQ}); zincir geri sarılmış ya da yeniden yazılmış olabilir"
    else
      LAST_SEQ="$seq"; LAST_HASH="$hash"
      printf '%s %s\n' "$LAST_SEQ" "$LAST_HASH" >"${STATE}/last.tmp"; mv -f "${STATE}/last.tmp" "${STATE}/last"
    fi
    rm -f -- "$f"
  done
}

[[ "${1:-}" == "--once" ]] && { collect; exit 0; }
last_weekly=""
while true; do
  collect || alert "toplama hatası"
  if [[ "$(date -u +%u)" == 7 && "$last_weekly" != "$(date -u +%F)" ]]; then weekly && last_weekly="$(date -u +%F)"; fi
  sleep "$INTERVAL"
done
