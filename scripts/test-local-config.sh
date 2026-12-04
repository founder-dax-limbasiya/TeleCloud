#!/usr/bin/env bash
set -euo pipefail
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
package=com.telecloud.core.localpreview
expected='OK (9 tests)'
if [[ "${GITHUB_REF_NAME:-}" == "telecloud-telegram-channels" ]]; then package=com.telecloud.core.channelspreview; fi
if [[ "${GITHUB_REF_NAME:-}" == "telecloud-telegram-final" || "${GITHUB_REF_NAME:-}" == "telecloud-telegram-integration" ]]; then package=com.telecloud.core.telegram; fi
branch="${GITHUB_REF_NAME:-}"
if [[ "$branch" == "telecloud-brand-ui" ]]; then
  package=com.telecloud.core.ui
  adb shell wm size 720x1280
  adb shell wm density 320
  adb shell settings put secure show_ime_with_hard_keyboard 1
fi
expected='OK (10 tests)'
adb shell am instrument -w "$package.test"/androidx.test.runner.AndroidJUnitRunner | tee /tmp/telecloud-test.log
if [[ "$branch" == "telecloud-brand-ui" ]]; then
  mkdir -p app/build/design-review
  for frame in 01-home 02-project 03-projects 04-keyboard 05-telegram; do
    adb exec-out run-as "$package" cat "files/design-review/$frame.png" > "app/build/design-review/$frame.png" || true
  done
fi
grep -F "$expected" /tmp/telecloud-test.log
if [[ "$branch" == "telecloud-telegram-final" || "$branch" == "telecloud-brand-ui" ]]; then
  adb uninstall "$package"
  adb install app/build/TeleCloud-Telegram-1.0.apk
  adb shell am start -W -n "$package/com.telecloud.core.MainActivity" | tee /tmp/telecloud-launch.log
  grep -F 'Status: ok' /tmp/telecloud-launch.log
fi
