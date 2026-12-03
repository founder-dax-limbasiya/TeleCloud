#!/usr/bin/env bash
set -euo pipefail
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
adb shell am instrument -w com.telecloud.core.localpreview.test/androidx.test.runner.AndroidJUnitRunner | tee /tmp/telecloud-test.log
grep -F 'OK (1 test)' /tmp/telecloud-test.log
