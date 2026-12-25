#!/usr/bin/env bash
# Runs on the CI emulator: with the network off, the installed app must start, and one tap must start a solo game.
set -u
PKG=com.uniquetreasure.wordrelay
mkdir -p smoke
fail() { echo "SMOKE FAILED: $1"; adb logcat -d > smoke/logcat.txt; adb exec-out screencap -p > smoke/failed.png; exit 1; }
alive() { adb shell pidof $PKG > /dev/null; }
dump() { adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1; adb shell cat /sdcard/ui.xml > smoke/ui.xml; }

adb install -r app.apk || fail install
adb shell cmd connectivity airplane-mode enable
adb logcat -c
adb shell am start -W -n $PKG/.LauncherActivity || fail launch
pos=''
for i in $(seq 1 30); do
  sleep 3
  dump
  pos=$(python3 scripts/find-node.py smoke/ui.xml 'Play solo' '혼자 하기') && break
  # a system "isn't responding" dialog on a slow emulator would cover the app
  wait_pos=$(python3 scripts/find-node.py smoke/ui.xml 'Wait') && adb shell input tap $wait_pos
done
[ -n "$pos" ] || fail "home screen not shown"
alive || fail "app died on start"
adb exec-out screencap -p > smoke/1-home.png
adb shell input tap $pos
t0=$(date +%s)
started=''
while [ $(( $(date +%s) - t0 )) -lt 90 ]; do
  sleep 2
  dump
  if python3 scripts/find-node.py smoke/ui.xml 'Submit' '제출' > /dev/null; then started=1; break; fi
done
echo "solo game after $(( $(date +%s) - t0 ))s"
alive || fail "app died in solo game"
adb exec-out screencap -p > smoke/2-solo.png
[ -n "$started" ] || fail "solo game did not start"
adb shell input keyevent BACK
sleep 1
alive || fail "one back press closed a running game"
adb logcat -d > smoke/logcat.txt
grep -E "FATAL EXCEPTION|ANR in $PKG" smoke/logcat.txt && fail "crash in logcat"
grep -E "Uncaught .*appassets" smoke/logcat.txt && fail "page script error"
echo "SMOKE OK"
