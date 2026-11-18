#!/usr/bin/env bash
# Yerel gizli değer taraması (KA-23, spec-0001 §20.12). gitleaks kuruluysa çalışır; yoksa uyarıp kurulum yolunu söyler.
# CI'daki gerçek tarama `.github/workflows/ci.yml` içindeki `secrets` işidir (sabit sürüm + sağlama toplamı).
set -euo pipefail
cd "$(dirname "$0")/.."
if ! command -v gitleaks >/dev/null 2>&1; then
  echo "secrets:scan: gitleaks kurulu değil (macOS: brew install gitleaks). Tarama ATLANDI; CI'da zorunludur." >&2
  [ "${SECRETS_SCAN_STRICT:-0}" = "1" ] && exit 2
  exit 0
fi
exec gitleaks detect --source . --config .gitleaks.toml --redact --no-banner --verbose
