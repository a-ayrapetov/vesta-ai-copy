#!/usr/bin/env bash
# Installs Vesta on the connected phone or emulator, opens it, and takes pictures into screens/
set -uo pipefail
mkdir -p screens
shot() { adb exec-out screencap -p > "screens/$1.png"; echo "screen: $1"; }
adb root >/dev/null 2>&1; sleep 3; adb wait-for-device
# Chrome's welcome questions, which a phone in use has long answered
adb shell "echo 'chrome --disable-fre --no-default-browser-check --no-first-run' > /data/local/tmp/chrome-command-line"
adb shell am set-debug-app --persistent com.android.chrome
adb shell dumpsys package com.android.chrome | grep -m1 versionName
adb install -r vesta/client/public/vesta.apk || exit 1
sleep 20 # Android asks Google whether app and site belong together
adb shell pm get-app-links co.ayrapetov.vesta | tee screens/links.txt
adb shell am start -W -n co.ayrapetov.vesta/com.google.androidbrowserhelper.trusted.LauncherActivity
sleep 2; shot 1-start
sleep 20; shot 2-open
adb shell dumpsys activity activities | grep -E "topResumedActivity|ResumedActivity" | head -3 | tee screens/activity.txt
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml screens/ui.xml >/dev/null 2>&1
adb logcat -d | grep -iE "TWALauncher|OriginVerifier|digital_asset|DigitalAsset|co.ayrapetov.vesta" | tail -40 > screens/log.txt
if grep -q 'com.android.chrome:id/url_bar' screens/ui.xml; then echo "RESULT: address bar visible"; else echo "RESULT: full screen, no address bar"; fi
adb shell input keyevent KEYCODE_HOME; sleep 2
adb shell input swipe 540 1900 540 500 300; sleep 3; shot 3-apps
adb shell monkey -p co.ayrapetov.vesta -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 6; shot 4-again
grep -q 'com.android.chrome:id/url_bar' screens/ui.xml && exit 1 || exit 0
