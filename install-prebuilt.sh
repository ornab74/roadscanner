#!/usr/bin/env bash
set -Eeuo pipefail

# Recommended production path: use the published, already-built Roadscanner
# image while retaining the full hardened host, secret, PQ, and Cloudflare
# setup implemented by docker-install.sh.
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PREBUILT_IMAGE="${PREBUILT_IMAGE:-}"

[[ "$PREBUILT_IMAGE" =~ ^[^[:space:]@]+@sha256:[0-9a-f]{64}$ ]] || {
  printf 'error: PREBUILT_IMAGE must be an independently verified name@sha256 digest\n' >&2
  exit 1
}
export PREBUILT_IMAGE

printf 'Roadscanner prebuilt-image installer\n'
printf 'Verified image requested: %s\n\n' "$PREBUILT_IMAGE"

exec bash "$SCRIPT_DIR/docker-install.sh" "$@"
