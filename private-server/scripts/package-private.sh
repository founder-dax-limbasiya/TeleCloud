#!/usr/bin/env bash
# Build from an explicit runtime allowlist: never copy databases, credentials or tests.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
target="${1:?Pass output path ending in .zip}"
case "$target" in /*) ;; *) target="$PWD/$target";; esac
case "$target" in *.zip) ;; *) echo "Output must end in .zip" >&2; exit 1;; esac
test ! -e "$target"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
root="$stage/Swayam-Private"
for f in README.md START-HERE.md package.json host.mjs operator.mjs server.mjs store.mjs snapshots.mjs automation.mjs vault.mjs text-model.mjs \
  static/index.html static/app.js static/app.css static/swayam-mark.svg scripts/local-certificate.sh \
  deploy/telecloud.service.example deploy/telecloud-backup.service deploy/telecloud-backup.timer examples/node-red-flow.json; do
  mkdir -p "$root/$(dirname "$f")"
  cp "$here/$f" "$root/$f"
done
(cd "$stage" && zip -q -r "$target" Swayam-Private)
