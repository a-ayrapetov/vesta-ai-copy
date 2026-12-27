#!/usr/bin/env bash
# Disposable emulator only. No account, photos, submitted search or model request.
set -euo pipefail
serial=$(adb -e get-serialno | tr -d '\r')
[[ $serial =~ ^emulator-[0-9]+$ ]] || exit 1
export ANDROID_SERIAL="$serial"
[[ $(adb shell getprop ro.kernel.qemu | tr -d '\r') == 1 ]] || exit 1
package=co.ayrapetov.vesta
mkdir -p screens
shot() { adb exec-out screencap -p > "screens/$1.png"; }
wait_ui() {
  for _ in $(seq 20); do
    if adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 &&
       adb pull /sdcard/ui.xml screens/ui.xml >/dev/null 2>&1 &&
       grep -qE "$1" screens/ui.xml; then return 0; fi
    sleep 1
  done
  shot failure
  echo "No visible match for $1"
  return 1
}
tap_node() {
  local node bounds='bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]"'
  while IFS= read -r node; do
    [[ $node =~ $1 && $node == *'enabled="true"'* && $node =~ $bounds ]] || continue
    local x=$(( (BASH_REMATCH[1] + BASH_REMATCH[3]) / 2 ))
    local y=$(( (BASH_REMATCH[2] + BASH_REMATCH[4]) / 2 ))
    adb shell input tap "$x" "$y"
    return 0
  done < <(grep -o '<node [^>]*>' screens/ui.xml)
  return 1
}
launch() {
  adb shell am start -W -n "$package/.MainActivity"
  wait_ui 'text="Find my look"'
  grep -q 'text="Shop by item"' screens/ui.xml
  grep -q 'package="co.ayrapetov.vesta"' screens/ui.xml
}
adb wait-for-device
adb install -r vesta/client/public/vesta.apk
launch
shot 1-native
tap_node 'text="Budget"'
wait_ui 'text="Outfit budget"'
tap_node 'class="android.widget.EditText"'
sleep 1
adb shell input text 175
wait_ui '175\.00 left'
shot 2-budget
adb shell am force-stop "$package"
launch
tap_node 'text="Budget"'
wait_ui '175\.00 left'
tap_node 'text="Home"'
wait_ui 'text="Shop by item"'
tap_node 'text="Shop by item"'
wait_ui 'class="android.widget.EditText"'
grep -q 'class="android.webkit.WebView"' screens/ui.xml
grep -qiE 'Search stores|Linen pants|Describe a piece' screens/ui.xml
! grep -q 'password="true"' screens/ui.xml || exit 1
adb shell dumpsys activity activities > screens/activity.txt
grep -E '(topResumedActivity|ResumedActivity).*co\.ayrapetov\.vesta/.*MainActivity' screens/activity.txt
shot 3-shop
tap_node 'class="android.widget.EditText"'
sleep 1
adb shell input text boots
wait_ui 'text="boots"'
shot 4-typed
adb logcat -d -b crash > screens/crash.txt
! grep -q "$package" screens/crash.txt || exit 1
echo 'RESULT: PASS'
