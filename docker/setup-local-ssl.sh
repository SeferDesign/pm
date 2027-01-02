#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(dirname "$SCRIPT_DIR")"
cd "$REPO_ROOT"

DOMAIN="${APP_DOMAIN:-pm.localhost}"
API_DOMAIN="${API_DOMAIN:-api.${DOMAIN}}"
CERT_DIR="docker/certs"
CERT_FILE="${CERT_DIR}/${DOMAIN}.pem"
KEY_FILE="${CERT_DIR}/${DOMAIN}-key.pem"

if ! command -v mkcert >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    echo "mkcert not found. Installing via Homebrew..."
    brew install mkcert nss
  else
    echo "Error: mkcert is not installed and Homebrew is unavailable."
    echo "Install mkcert first, then rerun: npm run local -- setup"
    exit 1
  fi
fi

echo "Installing local CA (mkcert -install)..."
mkcert -install

mkdir -p "${CERT_DIR}"

# One certificate covers the app and API hostnames so nginx loads a single pair.
if [[ -f "${CERT_FILE}" && -f "${KEY_FILE}" ]] \
  && openssl x509 -in "${CERT_FILE}" -noout -text | grep -q "DNS:${API_DOMAIN}"; then
  echo "Certificate already covers ${DOMAIN} and ${API_DOMAIN}."
else
  echo "Generating certificate for ${DOMAIN}, ${API_DOMAIN}, *.${DOMAIN}..."
  mkcert -cert-file "${CERT_FILE}" -key-file "${KEY_FILE}" "${DOMAIN}" "${API_DOMAIN}" "*.${DOMAIN}"
fi

# Routes https://${DOMAIN} and its subdomains through Local by Flywheel's router to nginx.
route_through_local() {
  if ! command -v devproxy >/dev/null 2>&1; then
    echo "Error: devproxy is not on PATH (rsefer/dotfiles, bin/devproxy)."
    exit 1
  fi
  devproxy add "${DOMAIN}" "https:${HTTPS_PORT:-9543}"
}

route_through_local

echo "Local SSL setup complete."
echo "App: https://${DOMAIN}"
echo "API: https://${API_DOMAIN}"
