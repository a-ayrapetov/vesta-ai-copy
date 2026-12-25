#!/usr/bin/env bash
# Installs Vesta on the connected phone or emulator, opens it, and takes pictures into screens/
set -uo pipefail
mkdir -p screens
shot() { adb exec-out screencap -p > "screens/$1.png"; echo "screen: $1"; }
# What is on the screen, in words, once the wanted ones are there; a slow emulator gets a minute and a half
words() { for _ in $(seq 18); do adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml "screens/$1" >/dev/null 2>&1; grep -q "$2" "screens/$1" && return; sleep 5; done; }
adb root >/dev/null 2>&1; sleep 3; adb wait-for-device
# A fresh emulator is busy: its own home screen stops responding and says so on top of everything (2026-12-25)
adb shell settings put global hide_error_dialogs 1
adb shell settings put secure show_first_crash_dialog 0
for _ in $(seq 24); do [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ] && adb shell dumpsys activity activities | grep -q "ResumedActivity.*[Ll]auncher" && break; sleep 5; done; sleep 30
# Chrome's welcome questions, which a phone in use has long answered
adb shell "echo 'chrome --disable-fre --no-default-browser-check --no-first-run' > /data/local/tmp/chrome-command-line"
adb shell am set-debug-app --persistent com.android.chrome
adb shell dumpsys package com.android.chrome | grep -m1 versionName
adb install -r vesta/client/public/vesta.apk || exit 1
sleep 20 # Android asks Google whether app and site belong together
adb shell pm get-app-links co.ayrapetov.vesta | tee screens/links.txt
adb shell am start -W -n co.ayrapetov.vesta/com.google.androidbrowserhelper.trusted.LauncherActivity
sleep 2; shot 1-start
words ui.xml 'private test'; shot 2-open
adb shell dumpsys activity activities | grep -E "topResumedActivity|ResumedActivity" | head -3 | tee screens/activity.txt
adb logcat -d | grep -iE "TWALauncher|OriginVerifier|digital_asset|DigitalAsset|co.ayrapetov.vesta" | tail -80 > screens/log.txt
# Proof, not absence: Vesta's own words are on the screen, Chrome is showing them for the app, no address bar, no crash
ok=1
says() { if eval "$2"; then echo "PASS $1"; else echo "FAIL $1"; ok=0; fi; }
says "Vesta's page is on the screen" "grep -q 'private test' screens/ui.xml"
says "it fills the screen, no address bar" "grep -q 'private test' screens/ui.xml && ! grep -qE 'id/(url_bar|title_url_container|toolbar)\"' screens/ui.xml"
says "shown by the app, not by a browser tab" "grep -qi 'customtab\|TrustedWeb' screens/activity.txt"
adb shell input keyevent KEYCODE_HOME; sleep 2
adb shell input swipe 540 1900 540 500 300; sleep 3; shot 3-apps
adb shell monkey -p co.ayrapetov.vesta -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 10; shot 4-again
adb shell dumpsys activity activities | grep -E "topResumedActivity" | head -1 | tee screens/activity2.txt
says "opened a second time, still there" "grep -qi 'customtab\|TrustedWeb' screens/activity2.txt"
adb logcat -d -b crash > screens/crash.txt
says "no crash" "! grep -q co.ayrapetov.vesta screens/crash.txt"
[ $ok = 1 ] && echo "RESULT: PASS" || { echo "RESULT: FAIL"; exit 1; }
