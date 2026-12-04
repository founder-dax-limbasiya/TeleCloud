#!/usr/bin/env bash
set -euo pipefail
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
package=com.telecloud.core.localpreview
if [[ "${GITHUB_REF_NAME:-}" == "telecloud-telegram-channels" ]]; then package=com.telecloud.core.channelspreview; fi
adb shell am instrument -w "$package.test"/androidx.test.runner.AndroidJUnitRunner | tee /tmp/telecloud-test.log
grep -F 'OK (4 tests)' /tmp/telecloud-test.log
