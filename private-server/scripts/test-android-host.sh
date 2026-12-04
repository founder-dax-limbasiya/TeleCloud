#!/usr/bin/env bash
# CI only: the debug Termux distribution permits adb run-as for fixtures and logs.
set -euo pipefail
root="$(mktemp -d)"
finish() {
  local exit_status=$?
  if [ "$exit_status" -ne 0 ]; then
    app /system/bin/cat files/home/telecloud-ci/run.log || true
    app /system/bin/cat files/home/telecloud-ci/host.log || true
  fi
  adb forward --remove tcp:18443 >/dev/null 2>&1 || true
  rm -rf "$root"
}
trap finish EXIT
termux_apk='https://github.com/termux/termux-app/releases/download/v0.118.3/termux-app_v0.118.3%2Bgithub-debug_x86_64.apk'
curl --fail --silent --show-error --location --retry 3 --max-time 90 "$termux_apk" -o "$root/termux.apk"
adb install "$root/termux.apk"
adb shell input keyevent 82
adb shell am start -W -n com.termux/.app.TermuxActivity
app() { adb shell -T "run-as com.termux $*"; }
for i in $(seq 1 90); do
  if app /system/bin/test -x files/usr/bin/bash >/dev/null 2>&1; then break; fi
  sleep 2
done
app /system/bin/test -x files/usr/bin/bash
app /system/bin/mkdir -p files/home/telecloud-ci
tar -C private-server --exclude='./data' --exclude='./node_modules' -cf "$root/source.tar" .
app "/system/bin/sh -c 'cat > files/home/telecloud-ci/source.tar'" < "$root/source.tar"
app "/system/bin/sh -c 'cat > files/home/telecloud-ci/run.sh'" <<'APP_SCRIPT'
set -eu
cd "$HOME/telecloud-ci"
exec >run.log 2>&1
trap 'echo "$?" > result' EXIT
echo "Android SDK: $(getprop ro.build.version.sdk); app uid: $(id -u)"
test "$(id -u)" -ge 10000
export DEBIAN_FRONTEND=noninteractive
apt-get -o Acquire::Retries=3 update
# The APK bootstrap may contain older libraries than current packages.
apt-get -o Acquire::Retries=3 -o Dpkg::Options::=--force-confold -y upgrade
apt-get -o Acquire::Retries=3 -o Dpkg::Options::=--force-confold --no-install-recommends -y install libc++ nodejs-lts openssl-tool
tar -xf source.tar
node --version
openssl version
sh scripts/local-certificate.sh "$HOME/telecloud-ci/external-tls"
node -e 'const s=new (require("node:sqlite").DatabaseSync)(":memory:"); console.log("SQLite:",s.prepare("select sqlite_version() version").get().version); s.close()'
node --test

export TC_DB="$HOME/telecloud-ci/device-db/live.sqlite"
export TC_ORIGIN=https://localhost:18443 TC_PORT=18443 TC_BIND=127.0.0.1
export TC_CERT="$HOME/telecloud-ci/external-tls/cert.pem" TC_KEY="$HOME/telecloud-ci/external-tls/key.pem"
# Synthetic CI accounts only. All files and data below remain in the emulator.
printf '%s\n' 'synthetic-host-scenario-pass' | node operator.mjs add-user owner@example.test orbit write >/dev/null
printf '%s\n' 'synthetic-host-scenario-pass' | node operator.mjs add-user outsider@example.test separate write >/dev/null

boot() {
  : >host.log
  node server.mjs >host.log 2>&1 &
  service_pid=$!
  for i in $(seq 1 80); do
    if grep -q 'private server:' host.log; then return; fi
    if ! kill -0 "$service_pid" 2>/dev/null; then return 1; fi
    sleep .25
  done
  return 1
}
wait_signal() {
  for i in $(seq 1 120); do
    if [ -f "$1" ]; then return; fi
    sleep 1
  done
  echo "Timed out waiting for host-client signal $1" >&2
  return 1
}

boot
touch booted
wait_signal restart
kill -TERM "$service_pid"
wait "$service_pid"
boot
touch rebooted
wait_signal checked
kill -TERM "$service_pid"
wait "$service_pid"
echo "External client verified persistence across Android process restart."
APP_SCRIPT
# Start inside the genuine Termux terminal session, not a Linux runner or root shell.
adb shell am start -W -n com.termux/.app.TermuxActivity
sleep 3
adb shell input text 'bash%stelecloud-ci/run.sh'
adb shell input keyevent 66
wait_for_app() {
  local marker=$1
  for i in $(seq 1 155); do
    if app /system/bin/test -f "files/home/telecloud-ci/$marker" >/dev/null 2>&1; then return; fi
    if [ "$marker" != result ] && app /system/bin/test -f files/home/telecloud-ci/result >/dev/null 2>&1; then
      echo "Android session exited before $marker" >&2
      return 1
    fi
    sleep 5
  done
  echo "Timed out waiting for Android marker: $marker" >&2
  return 1
}
wait_for_app booted
adb forward tcp:18443 tcp:18443
app /system/bin/cat files/home/telecloud-ci/external-tls/cert.pem >"$root/server-cert.pem"
node private-server/scripts/external-android-client.mjs before-restart "$root/server-cert.pem"
app /system/bin/touch files/home/telecloud-ci/restart
wait_for_app rebooted
node private-server/scripts/external-android-client.mjs after-restart "$root/server-cert.pem"
app /system/bin/touch files/home/telecloud-ci/checked
wait_for_app result
app /system/bin/cat files/home/telecloud-ci/run.log
test "$(app /system/bin/cat files/home/telecloud-ci/result | tr -d '\r')" = 0
