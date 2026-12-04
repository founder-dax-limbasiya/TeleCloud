#!/usr/bin/env sh
set -eu
umask 077
folder="${1:-data}"
mkdir -p "$folder"
if [ -e "$folder/key.pem" ] || [ -e "$folder/cert.pem" ]; then
  echo "Certificate or key already exists; refusing to overwrite" >&2
  exit 1
fi
openssl req -x509 -newkey rsa:2048 -sha256 -days 30 -nodes \
  -keyout "$folder/key.pem" -out "$folder/cert.pem" -subj "/CN=localhost" \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" >/dev/null 2>&1
echo "Local development certificate generated; use your trusted internal CA for LAN devices"
