#!/usr/bin/env bash
# CI only: the debug Termux distribution permits adb run-as for fixtures and logs.
set -euo pipefail
root="$(mktemp -d)"
trap 'rm -rf "$root"' EXIT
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
apt-get -o Acquire::Retries=3 -o Dpkg::Options::=--force-confold --no-install-recommends -y install libc++ nodejs-lts openssl
tar -xf source.tar
node --version
openssl version
sh -x scripts/local-certificate.sh "$HOME/telecloud-ci/cert-probe"
node -e 'const s=new (require("node:sqlite").DatabaseSync)(":memory:"); console.log("SQLite:",s.prepare("select sqlite_version() version").get().version); s.close()'
node --test
APP_SCRIPT
# Start inside the genuine Termux terminal session, not a Linux runner or root shell.
adb shell am start -W -n com.termux/.app.TermuxActivity
sleep 3
adb shell input text 'bash%stelecloud-ci/run.sh'
adb shell input keyevent 66
for i in $(seq 1 160); do
  if app /system/bin/test -f files/home/telecloud-ci/result >/dev/null 2>&1; then
    app /system/bin/cat files/home/telecloud-ci/run.log
    test "$(app /system/bin/cat files/home/telecloud-ci/result | tr -d '\r')" = 0
    exit
  fi
  sleep 5
done
app /system/bin/cat files/home/telecloud-ci/run.log || true
adb shell dumpsys activity activities | grep -E 'com.termux|topResumed' | tail -20 || true
echo "Timed out waiting for the Android test session" >&2
exit 1
