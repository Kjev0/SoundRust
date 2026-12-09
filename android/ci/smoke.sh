#!/usr/bin/env bash
# CI smoke test (emulator): installs the debug APK, opens SoundRust and drives it over WebView DevTools.
set -x
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell pm grant dev.soundrust android.permission.POST_NOTIFICATIONS || true
adb shell am start -W -n dev.soundrust/.MainActivity
sleep 30
mkdir -p shots
adb exec-out screencap -p > shots/1-start.png
sock=$(adb shell cat /proc/net/unix | grep -ao 'webview_devtools_remote_[0-9]*' | head -1)
adb forward tcp:9222 "localabstract:$sock"
node android/ci/smoke.js || true
adb shell ls -la /sdcard/Download || true
adb shell dumpsys activity services dev.soundrust | grep -i 'ServiceRecord\|isForeground' || true
adb logcat -d | grep -iE 'soundrust|AndroidRuntime|Uncaught' | tail -60 || true
