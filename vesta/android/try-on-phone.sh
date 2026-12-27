#!/usr/bin/env bash
# Install and test only on the workflow's disposable Android emulator.
set -uo pipefail
serial=$(adb -e get-serialno | tr -d '\r') || exit 1
[[ $serial =~ ^emulator-[0-9]+$ ]] || exit 1
export ANDROID_SERIAL="$serial"
[[ $(adb shell getprop ro.kernel.qemu | tr -d '\r') == 1 ]] || exit 1
mkdir -p screens
shot() { adb exec-out screencap -p > "screens/$1.png"; echo "screen: $1"; }
# TalkBack exposes the web search box as an editable node. A title alone is not a usable shop.
search_box() {
  local node blank=0 bounds='bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]"'
  while IFS= read -r node; do
    # Chrome on Android 15 sometimes labels only the adjacent submit button in the UI dump.
    if [[ $blank == 1 && $node == *'class="android.widget.Button"'* && $node == *'enabled="true"'* && $node == *'text="Search stores"'* ]]; then
      return 0
    fi
    blank=0
    [[ $node == *'class="android.widget.EditText"'* && $node == *'enabled="true"'* && $node != *'password="true"'* ]] || continue
    [[ $node =~ $bounds ]] || continue
    (( BASH_REMATCH[3] > BASH_REMATCH[1] && BASH_REMATCH[4] > BASH_REMATCH[2] )) || continue
    x=$(( (BASH_REMATCH[1] + BASH_REMATCH[3]) / 2 ))
    y=$(( (BASH_REMATCH[2] + BASH_REMATCH[4]) / 2 ))
    [[ $node =~ $2 ]] && return 0
    if [[ $2 == 'Search stores|Black boots under' && $node == *'text=""'* && $node == *'focusable="true"'* ]]; then
      blank=1
    fi
  done < <(grep -o '<node [^>]*>' "$1")
  return 1
}
wait_box() {
  for _ in $(seq "$3"); do
    if adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 &&
       adb pull /sdcard/ui.xml "$1" >/dev/null 2>&1 && search_box "$1" "$2"; then return 0; fi
    sleep 5
  done
  return 1
}
no_bar() { [[ -s $1 ]] && ! grep -qE 'id/(url_bar|title_url_container|toolbar)"' "$1"; }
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
adb shell am start -W -n co.ayrapetov.vesta/com.google.androidbrowserhelper.trusted.LauncherActivity || exit 1
sleep 2; shot 1-start
found=0
wait_box screens/ui.xml 'Search stores|Black boots under' 18 && found=1
shot 2-open
adb shell dumpsys activity activities | grep -E "topResumedActivity|ResumedActivity" | head -3 | tee screens/activity.txt
adb logcat -d | grep -iE "TWALauncher|OriginVerifier|digital_asset|DigitalAsset|co.ayrapetov.vesta" | tail -80 > screens/log.txt
# Proof, not absence: Vesta's own words are on the screen, Chrome is showing them for the app, no address bar, no crash
ok=1
says() { if eval "$2"; then echo "PASS $1"; else echo "FAIL $1"; ok=0; fi; }
says "Vesta's storefront and search box are on screen" "[[ \$found == 1 ]] && grep -qiE 'My stylist|Vesta home|Describe a piece' screens/ui.xml"
says "it fills the screen, no address bar" "no_bar screens/ui.xml"
says "shown by the app, not by a browser tab" "grep -qi 'customtab\|TrustedWeb' screens/activity.txt"
# Tap the real bounds on this screen. Type without submitting or contacting a store.
if [[ $ok == 1 ]]; then
  says "search accepts text" 'adb shell input tap "$x" "$y" && sleep 1 && adb shell input text boots && wait_box screens/typed.xml "text=\"boots" 4'
  shot 2-typed
fi
adb shell input keyevent KEYCODE_HOME; sleep 2
size=$(adb shell wm size | tr -d '\r' | tail -1)
if [[ $size =~ ([0-9]+)x([0-9]+) ]]; then
  mid=$(( BASH_REMATCH[1] / 2 )); height=$(( BASH_REMATCH[2] ))
  adb shell input swipe "$mid" "$((height * 4 / 5))" "$mid" "$((height / 4))" 300
fi
sleep 3; shot 3-apps
adb shell monkey -p co.ayrapetov.vesta -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || exit 1
sleep 10; shot 4-again
adb shell dumpsys activity activities | grep -E "topResumedActivity" | head -1 | tee screens/activity2.txt
says "opened a second time, still there" "grep -qi 'customtab\|TrustedWeb' screens/activity2.txt"
adb logcat -d -b crash > screens/crash.txt
says "no crash" "! grep -q co.ayrapetov.vesta screens/crash.txt"
[ $ok = 1 ] && echo "RESULT: PASS" || { echo "RESULT: FAIL"; exit 1; }
