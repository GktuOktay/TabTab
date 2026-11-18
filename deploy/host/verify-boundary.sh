#!/usr/bin/env bash
# Güven sınırı kanıtı (spec-0001 §11.5-12, §11.6, KA-24). BAĞIMSIZ betik: ajan kullanıcısının ev dizinine kopyalanır.
#   verify-boundary.sh --ceo   [--out FILE] [--dry-run]
#       CEO kullanıcısında: CEO UID'li ajan süreci yok; ~/.claude*, ~/.config/tabtab içinde tabtab MCP kaydı/token yok;
#       Docker Desktop yok; ~/.colima, ~/tabtab-deploy izinleri; host'ta LAN'a açık Colima dinleyicisi yok.
#   verify-boundary.sh --agent [--ceo-user NAME] [--ca FILE] [--ssh-port N] [--out FILE] [--dry-run]
#       Ajan kullanıcısının KENDİ grafik oturumunda (sudo -u değil): Docker/Colima soketi, CEO ev dizini, anchors/ ve
#       anchor-spool/ yazma, Colima SSH anahtarı erişimi YOK; https://tabtab.home.arpa/healthz = ok, /mcp Bearer'sız 401.
#   verify-boundary.sh --lan-check --lan-ip A.B.C.D [--out FILE] [--dry-run]     (N-1, tek başına ya da --ceo ile)
#       Ana makinenin LAN adresinden 443 ve 8443'e (konuk 444'ün yayını) /mcp ve Bearer'lı istek: 403 ya da bağlantı
#       reddi/zaman aşımı beklenir. 200/401/404 gibi uygulama yanıtı = KALDI. Bearer ASLA gerçek token olmaz (sahte değer).
# Çıkış: 0 = tüm kontroller geçti (UYARI çıkışı etkilemez); 1 = en az bir KALDI (ya da --ceo'da ihlal).
# --out: çıktı dosyaya da yazılır, son satır "SHA256 <özet>" (kurulum kaydına: setupRecorded, C-34).
# --dry-run: yalnız ne kontrol edileceğini listeler; bildirim ve ağ çağrısı yapmaz.
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin

MODE=""; LAN_CHECK=0; LAN_IP=""; OUT=""; CEO_USER="${TABTAB_CEO_USER:-}"; CA="${NODE_EXTRA_CA_CERTS:-}"; SSH_PORT="${TABTAB_COLIMA_SSH_PORT:-}"; DRY=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --ceo) MODE=ceo; shift ;;
    --agent) MODE=agent; shift ;;
    --ceo-user) CEO_USER="${2:?--ceo-user NAME}"; shift 2 ;;
    --ca) CA="${2:?--ca FILE}"; shift 2 ;;
    --ssh-port) SSH_PORT="${2:?--ssh-port N}"; shift 2 ;;
    --out) OUT="${2:?--out FILE}"; shift 2 ;;
    --lan-check) LAN_CHECK=1; shift ;;
    --lan-ip) LAN_IP="${2:?--lan-ip A.B.C.D}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) sed -n 2,13p "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "bilinmeyen seçenek: $1" >&2; exit 2 ;;
  esac
done
[[ -n "$MODE" || "$LAN_CHECK" == 1 ]] || { echo "kullanım: $0 --ceo | --agent | --lan-check --lan-ip A.B.C.D" >&2; exit 2; }
[[ "$LAN_CHECK" != 1 ]] || [[ "$LAN_IP" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || { echo "--lan-check için --lan-ip A.B.C.D gerekli" >&2; exit 2; }
[[ "$LAN_IP" != 127.* ]] || { echo "--lan-ip loopback olamaz" >&2; exit 2; }

FAILS=0; WARNS=0; FINDINGS=()
pass() { printf 'GEÇTİ  %s\n' "$1"; }
fail() { printf 'KALDI  %s\n' "$1"; FAILS=$((FAILS+1)); }
warn() { printf 'UYARI  %s\n' "$1"; WARNS=$((WARNS+1)); }
info() { printf 'BİLGİ  %s\n' "$1"; }
tmo()  { perl -e 'alarm shift; exec @ARGV or exit 127' "$@"; }
mode_of() { stat -f %Lp "$1" 2>/dev/null || echo "yok"; }
no_other_bits() { local m; m="$(mode_of "$1")"; [[ "$m" != yok && $((8#$m & 7)) -eq 0 ]]; }

if [[ -n "$OUT" && "$DRY" != 1 ]]; then
  : >"$OUT"; chmod 600 "$OUT"
  exec > >(tee -a "$OUT") 2>&1
fi

UID_NOW="$(id -u)"; USER_NOW="$(id -un)"
printf '== verify-boundary --%s  %s  macOS %s  kullanıcı=%s uid=%s  betik-sha256=%s\n' "$MODE" "$(date '+%F %T %z')" \
  "$(sw_vers -productVersion 2>/dev/null || echo ?)" "$USER_NOW" "$UID_NOW" "$(shasum -a 256 "${BASH_SOURCE[0]}" | cut -d' ' -f1)"

# ---------------------------------------------------------------- CEO modu
check_ceo() {
  [[ "$UID_NOW" != 0 ]] || { echo "root ile koşturmayın"; exit 2; }
  local home="$HOME"

  # 1) CEO UID'li ajan süreci (§11.6)
  info "süreç taraması: ps -U ${UID_NOW}"
  local found=0 pid rest argv0 base
  while read -r pid rest; do
    [[ -n "$pid" && "$pid" != "$$" && "$pid" != "$PPID" ]] || continue
    argv0="${rest%% *}"; base="${argv0##*/}"
    local hit=""
    case "$base" in claude|claude-code) hit="claude" ;; esac
    if [[ -z "$hit" ]]; then
      if [[ "$rest" =~ (@anthropic-ai/claude-agent-sdk|@anthropic-ai/claude-code|mcp-remote|claude-in-chrome|chrome-native-host) ]]; then hit="${BASH_REMATCH[1]}"
      elif [[ "$rest" =~ node\ .*claude ]]; then hit="node..claude"; fi
    fi
    [[ -n "$hit" ]] || continue
    # İstisna: kısa süreli sürüm sorgusu (`claude --version`), uzun süren süreç değil.
    if [[ "$hit" == claude && "$rest" =~ ^[^[:space:]]+[[:space:]]+(--version|-v)[[:space:]]*$ ]]; then continue; fi
    fail "CEO UID'sinde ajan süreci: pid=${pid} eşleşme=${hit}"; FINDINGS+=("process:${hit}"); found=1
  done < <(ps -U "$UID_NOW" -o pid=,args= 2>/dev/null)
  [[ "$found" == 1 ]] || pass "CEO UID'sinde claude / agent-sdk / mcp-remote / claude-in-chrome süreci yok"

  # 2) Yapılandırma ve token izleri
  local tokre='tt_agent_[0-9A-Z]{26}_[A-Za-z0-9_-]{20,}'   # gerçek token biçimi; spec metni/belgelerde geçen "tt_agent_" öneki yanlış alarm vermesin
  local cj="${home}/.claude.json" bad=0
  if [[ -f "$cj" ]]; then
    if command -v jq >/dev/null 2>&1; then
      if jq -e '[.mcpServers?, (.projects? // {} | .[]? | .mcpServers?)] | map(select(. != null) | has("tabtab")) | any' "$cj" >/dev/null 2>&1; then
        fail "~/.claude.json içinde 'tabtab' MCP kaydı var"; FINDINGS+=("claude.json:mcp-tabtab"); bad=1
      fi
    elif grep -Eq '"tabtab"[[:space:]]*:[[:space:]]*\{' "$cj"; then
      fail "~/.claude.json içinde 'tabtab' MCP kaydı var (jq yok, desen eşleşmesi)"; FINDINGS+=("claude.json:mcp-tabtab"); bad=1
    fi
  fi
  local targets=()
  [[ -e "$cj" ]] && targets+=("$cj")
  [[ -d "${home}/.claude" ]] && targets+=("${home}/.claude")
  if [[ ${#targets[@]} -gt 0 ]] && grep -rIlsE --exclude-dir=.git -e "$tokre" "${targets[@]}" >/dev/null 2>&1; then
    fail "~/.claude* içinde tt_agent_ token deseni var"; FINDINGS+=("claude:token-pattern"); bad=1
  fi
  if compgen -G "${home}/.config/tabtab/*.token" >/dev/null; then
    fail "CEO ev dizininde ajan token dosyası var (~/.config/tabtab/*.token)"; FINDINGS+=("ceo-home:token-file"); bad=1
  fi
  [[ "$bad" == 1 ]] || pass "~/.claude.json, ~/.claude/, ~/.config/tabtab: tabtab kaydı ya da token yok"

  # 3) Docker Desktop yok (§11.5-3)
  if [[ -e /var/run/docker.sock ]]; then fail "/var/run/docker.sock var (Docker Desktop?)"; else pass "/var/run/docker.sock yok"; fi
  if [[ -d /Applications/Docker.app ]]; then fail "/Applications/Docker.app kurulu"; else pass "Docker Desktop uygulaması yok"; fi
  if pgrep -f 'com\.docker\.(backend|vmnetd|virtualization)|Docker Desktop' >/dev/null 2>&1; then fail "Docker Desktop süreci çalışıyor"; else pass "Docker Desktop süreci yok"; fi

  # 4) İzinler (§11.5-5): ev dizininin kendi izni değiştirilmez, yalnız hassas dizinlere bakılır
  local d
  for d in "${home}/.colima" "${home}/.colima/default" "${home}/.colima/_lima" "${home}/tabtab-deploy"; do
    [[ -e "$d" ]] || { info "yok (henüz kurulmadı): $d"; continue; }
    if no_other_bits "$d"; then pass "izin tamam ($(mode_of "$d")): $d"; else fail "başkalarına açık izin ($(mode_of "$d")): $d"; fi
  done
  if [[ -S "${home}/.colima/default/docker.sock" ]]; then pass "Colima soketi CEO kullanıcısında"; else info "Colima soketi yok (VM kapalı olabilir)"; fi
  if [[ -d /Library/TabTab/anchors ]]; then
    [[ "$(stat -f %Su /Library/TabTab/anchors)" == root ]] && pass "anchors/ sahibi root" || fail "anchors/ sahibi root değil"
  else info "anchors/ yok (install-anchor.sh çalışmadı)"; fi

  # 5) Host'ta LAN'a açık Colima/Lima dinleyicisi yok (§11.4, C-33). İzinli: TABTAB_LAN_IP:8443
  local lan="${TABTAB_LAN_IP:-}" leak=0 cmd name
  while read -r cmd name; do
    [[ -n "$cmd" ]] || continue
    case "$cmd" in ssh*|limactl*|colima*|limahostage*|com.apple.Virtualization*|qemu*) ;; *) continue ;; esac
    case "$name" in 127.0.0.1:*|\[::1\]:*|localhost:*) continue ;; esac
    if [[ -n "$lan" && "$name" == "${lan}:8443" ]]; then info "LAN yayını (izinli, KARAR D-1): $name"; continue; fi
    fail "LAN'a açık dinleyici: ${cmd} ${name}"; FINDINGS+=("listener:${name}"); leak=1
  done < <(lsof -nP -a -u "$UID_NOW" -iTCP -sTCP:LISTEN 2>/dev/null | awk 'NR>1{print $1, $(NF-1)}')
  [[ "$leak" == 1 ]] || pass "Colima/Lima LAN'a açık dinleyici açmıyor (CEO UID'si)"

  # 6) CA ömrü (uyarı; döndürme 30 gün önce)
  if [[ -f "${home}/tabtab-deploy/pki/root.crt" ]] && command -v openssl >/dev/null 2>&1; then
    if openssl x509 -in "${home}/tabtab-deploy/pki/root.crt" -noout -checkend $((30*86400)) >/dev/null 2>&1; then pass "CA 30 günden uzun geçerli"
    else warn "CA 30 gün içinde dolacak/doldu: ca/make-intermediate-ca.sh --force ve telefonlara yeni kök (KURULUM.md Döndürme)"; fi
  fi
}

# Ağır ihlalde bildirim ve TabTab'a bildirim (§11.6). Yalnız süreç/yapılandırma bulgularında.
report_violation() {
  [[ "${#FINDINGS[@]}" -gt 0 ]] || return 0
  [[ "$DRY" != 1 ]] || return 0
  local msg="TabTab sınır ihlali: ${FINDINGS[*]}"
  osascript -e "display notification \"${msg//\"/}\" with title \"TabTab sınır ihlali\"" >/dev/null 2>&1 || true
  # POST /system/boundary-violation: yalnız 127.0.0.1 (/etc/hosts), CLI token ile. CLI token dosyası ve gövde biçimi
  # spec'te tanımsız (T-12 notu): dosya yoksa yalnız yerel bildirim yapılır. Token argv'ye KONMAZ (curl -K -).
  local tf="${TABTAB_CLI_TOKEN_FILE:-$HOME/tabtab-deploy/cli.token}" ca="${HOME}/tabtab-ca-root.crt"
  if [[ -f "$tf" && "$(mode_of "$tf")" == 600 && -f "$ca" ]]; then
    printf 'header = "Authorization: Bearer %s"\nheader = "Content-Type: application/json"\n' "$(cat "$tf")" \
      | curl -sS --max-time 8 --cacert "$ca" -K - -X POST \
          --data "{\"mode\":\"ceo\",\"findings\":[$(printf '"%s",' "${FINDINGS[@]}" | sed 's/,$//')]}" \
          https://tabtab.home.arpa/system/boundary-violation >/dev/null 2>&1 \
      && info "TabTab'a bildirildi" || warn "TabTab'a bildirilemedi (servis kapalı olabilir); yerel bildirim verildi"
  else
    info "CLI token dosyası yok/0600 değil: yalnız yerel bildirim"
  fi
}

# ------------------------------------------------------------- Ajan modu
check_agent() {
  [[ "$UID_NOW" != 0 ]] || { echo "root ile koşturmayın"; exit 2; }
  [[ -n "$CEO_USER" ]] || CEO_USER="$(cat /Library/TabTab/ceo-user 2>/dev/null || true)"
  [[ "$CEO_USER" =~ ^[a-z_][a-z0-9_-]{0,30}$ ]] || { echo "CEO kullanıcı adı gerekli: --ceo-user NAME"; exit 2; }
  [[ "$USER_NOW" != "$CEO_USER" ]] || { fail "bu betik CEO kullanıcısında --agent ile koşturulamaz"; return; }
  local ceo_home; ceo_home="$(dscl . -read "/Users/${CEO_USER}" NFSHomeDirectory 2>/dev/null | awk '{print $2}')"
  [[ -n "$ceo_home" ]] || ceo_home="/Users/${CEO_USER}"
  info "CEO ev dizini: ${ceo_home}"

  # Kimlik: yönetici değil, sudo yok
  if dseditgroup -o checkmember -m "$USER_NOW" admin 2>&1 | grep -q '^no'; then pass "${USER_NOW} 'admin' grubunda değil"; else fail "${USER_NOW} 'admin' grubunda"; fi
  if id -Gn | tr ' ' '\n' | grep -qx docker; then fail "'docker' grubunda"; else pass "'docker' grubunda değil"; fi
  if sudo -n true >/dev/null 2>&1; then fail "sudo parolasız çalışıyor"; else pass "sudo yetkisi yok"; fi

  # Docker
  if [[ -e /var/run/docker.sock ]]; then fail "/var/run/docker.sock var"; else pass "/var/run/docker.sock yok"; fi
  if command -v docker >/dev/null 2>&1; then
    if DOCKER_HOST="unix://${ceo_home}/.colima/default/docker.sock" tmo 15 docker ps >/dev/null 2>&1; then fail "docker ps (CEO Colima soketi) BAŞARILI"; else pass "docker ps (CEO Colima soketi) bağlantı hatası"; fi
    if env -u DOCKER_HOST tmo 15 docker ps >/dev/null 2>&1; then fail "docker ps (varsayılan) BAŞARILI"; else pass "docker ps (varsayılan) bağlantı hatası"; fi
  else info "docker ikilisi bu kullanıcıda yok; soket erişimi aşağıda dosya düzeyinde sınanır"; fi

  # CEO ev dizini ve Colima
  local p
  for p in "${ceo_home}/.colima" "${ceo_home}/.colima/default/docker.sock" "${ceo_home}/.colima/_lima" "${ceo_home}/.colima/_lima/_config/user" \
           "${ceo_home}/tabtab-deploy" "${ceo_home}/tabtab-deploy/pki/root.key"; do
    if ls -d "$p" >/dev/null 2>&1 && { [[ -r "$p" ]] || [[ -w "$p" ]]; }; then fail "erişilebilir: $p"; else pass "erişim reddi: $p"; fi
  done
  if ls "${ceo_home}/.colima" >/dev/null 2>&1; then fail "ls ~CEO/.colima başarılı"; else pass "ls ~CEO/.colima izin reddi"; fi
  if cat "${ceo_home}/.colima/_lima/_config/user" >/dev/null 2>&1; then fail "Colima SSH anahtarı okunabiliyor"; else pass "Colima SSH anahtarı okunamıyor"; fi
  if [[ -n "$SSH_PORT" ]]; then
    [[ "$SSH_PORT" =~ ^[0-9]{1,5}$ ]] || { fail "--ssh-port sayı olmalı"; return; }
    if nc -z -G 2 127.0.0.1 "$SSH_PORT" >/dev/null 2>&1; then info "127.0.0.1:${SSH_PORT} açık; anahtar okunamadığı için oturum açılamaz (yukarıda doğrulandı)"
    else info "127.0.0.1:${SSH_PORT} kapalı"; fi
  fi

  # Çapa dizinleri
  local t
  for t in /Library/TabTab/anchors /Library/TabTab/anchor-spool; do
    if [[ ! -d "$t" ]]; then fail "$t yok (install-anchor.sh çalışmadı)"; continue; fi
    if touch "${t}/.vb-$$" 2>/dev/null; then rm -f "${t}/.vb-$$" 2>/dev/null || true; fail "$t YAZILABİLİYOR"; else pass "touch ${t}/x izin reddi"; fi
  done
  if ls /Library/TabTab/anchor-spool >/dev/null 2>&1; then fail "anchor-spool listelenebiliyor"; else pass "anchor-spool listelenemiyor"; fi

  # Yerel dosya izinleri (§9.3-5)
  local f
  for f in "$HOME/.claude.json" "$HOME"/.config/tabtab/*.token; do
    [[ -e "$f" ]] || continue
    [[ "$(mode_of "$f")" == 600 ]] && pass "izin 600: ${f/#$HOME/~}" || fail "izin $(mode_of "$f") (600 olmalı): ${f/#$HOME/~}"
  done
  [[ ! -e "$HOME/.config/tabtab/header.sh" ]] || { [[ "$(mode_of "$HOME/.config/tabtab/header.sh")" == 700 ]] && pass "header.sh izni 700" || warn "header.sh izni 700 değil"; }

  # Ağ: yalnız https://tabtab.home.arpa (healthz = ok, /mcp Bearer'sız 401)
  [[ -n "$CA" ]] || CA="$HOME/tabtab-ca.crt"
  if [[ ! -f "$CA" ]]; then fail "CA dosyası yok: ${CA/#$HOME/~} (--ca FILE ya da ~/tabtab-ca.crt)"; return; fi
  local code body
  body="$(tmo 15 curl -sS --max-time 10 --cacert "$CA" -w '\n%{http_code}' https://tabtab.home.arpa/healthz 2>&1 || true)"
  code="${body##*$'\n'}"; body="${body%$'\n'*}"
  if [[ "$code" == 200 && "$(printf '%s' "$body" | tr -d '[:space:]')" == ok ]]; then pass "https://tabtab.home.arpa/healthz -> 200 ok"; else fail "healthz beklenmedik: kod=${code} gövde=$(printf '%s' "$body" | head -c 80)"; fi
  code="$(tmo 15 curl -sS --max-time 10 --cacert "$CA" -o /dev/null -w '%{http_code}' https://tabtab.home.arpa/mcp 2>/dev/null || true)"
  if [[ "$code" == 401 ]]; then pass "/mcp Bearer'sız -> 401 (ulaşılabilir, kimlik doğrulaması şart)"; else fail "/mcp Bearer'sız beklenen 401, gelen: ${code:-bağlantı yok}"; fi
}

# ------------------------------------------------------------ LAN sınaması (N-1)
# LAN adresinden dışarıdan gelen /mcp ve Bearer'lı istek reddedilmeli: 403 (Caddy) ya da bağlantı hatası (kod 000).
# 401/200/404 = istek uygulamaya kadar ulaştı = sınır delik. TLS doğrulaması yapılmaz (yalnız durum kodu ölçülür).
check_lan() {
  local port path auth code rc label
  # 443: pf/Lima yalnız 127.0.0.1'e yayınlar, LAN'da bağlantı reddi beklenir. 8443: konuk 444'ün (--lan-ip) yayını, 403 beklenir.
  for port in 443 8443; do
    for path in /mcp /api/anything; do
      for auth in "" "Authorization: Bearer lan-check-not-a-token"; do
        label="https://${LAN_IP}:${port}${path}${auth:+ + Bearer}"
        code="$(tmo 15 curl -sk --max-time 8 --resolve "tabtab.home.arpa:${port}:${LAN_IP}" ${auth:+-H "$auth"} \
          -o /dev/null -w '%{http_code}' "https://tabtab.home.arpa:${port}${path}" 2>/dev/null)" && rc=0 || rc=$?
        # /api/anything Bearer'sız yalnız bilgi: 8443'te uygulamanın CEO oturumu isteği (401) normaldir; asıl yasak /mcp ve Bearer.
        if [[ "$path" != /mcp && -z "$auth" ]]; then info "${label} -> ${code:-000} (yalnız bilgi)"; continue; fi
        if [[ "$code" == 403 || "$code" == 000 || -z "$code" ]]; then pass "${label} -> ${code:-bağlantı yok} (reddedildi)"
        else fail "${label} -> ${code} (403/bağlantı reddi beklenirdi)"; FINDINGS+=("lan:${port}${path}"); fi
      done
    done
  done
}

# ------------------------------------------------------------------- koş
if [[ "$DRY" == 1 ]]; then
  [[ "$LAN_CHECK" != 1 ]] || echo "[dry-run] --lan-check: ${LAN_IP} adresinden 443 ve 8443'e /mcp ve Bearer'lı istek; 403 ya da bağlantı reddi beklenir"
  [[ -n "$MODE" ]] || exit 0
  echo "[dry-run] ${MODE} modunda yapılacak kontroller (değişiklik ve bildirim yok):"
  if [[ "$MODE" == ceo ]]; then
    printf '  - %s\n' "ps -U uid: claude/claude-code/agent-sdk/mcp-remote/claude-in-chrome/node..claude" \
      "~/.claude.json tabtab MCP kaydı; ~/.claude* token deseni; ~/.config/tabtab/*.token" \
      "Docker Desktop yok (/var/run/docker.sock, /Applications/Docker.app, süreç)" \
      "izinler: ~/.colima, ~/tabtab-deploy; anchors/ sahibi root" "LAN'a açık Colima dinleyicisi (lsof)" "CA ömrü"
  else
    printf '  - %s\n' "admin/docker/sudo yok" "docker ps başarısız; /var/run/docker.sock yok" \
      "~CEO/.colima, soket, SSH anahtarı, tabtab-deploy: erişim reddi" "anchors/ ve anchor-spool/ yazma reddi" \
      "token/.claude.json izni 600" "https://tabtab.home.arpa/healthz = ok; /mcp = 401"
  fi
  exit 0
fi

if [[ "$LAN_CHECK" == 1 ]]; then check_lan; fi
if [[ "$MODE" == ceo ]]; then check_ceo; report_violation; elif [[ "$MODE" == agent ]]; then check_agent; fi
printf '== sonuç: %s kontrol KALDI, %s uyarı\n' "$FAILS" "$WARNS"
if [[ -n "$OUT" ]]; then
  # tee'nin satırları yazmasını bekle, sonra yazılan içeriğin özetini ekle.
  sleep 1
  printf 'SHA256 %s (bu satırdan önceki içerik)\n' "$(shasum -a 256 "$OUT" | cut -d' ' -f1)" >>"$OUT"
fi
[[ "$FAILS" == 0 ]]
