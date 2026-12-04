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
adb shell am instrument -w "$package.test"/androidx.test.runner.AndroidJUnitRunner | tee /tmp/telecloud-test.log
grep -F "$expected" /tmp/telecloud-test.log
if [[ "${GITHUB_REF_NAME:-}" == "telecloud-telegram-final" ]]; then
  adb uninstall "$package"
  adb install app/build/TeleCloud-Telegram-1.0.apk
  adb shell am start -W -n "$package/com.telecloud.core.MainActivity" | tee /tmp/telecloud-launch.log
  grep -F 'Status: ok' /tmp/telecloud-launch.log
fi
