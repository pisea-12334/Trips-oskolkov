#!/bin/bash
# Запускает игру на эмуляторе, нажимает основные кнопки и делает снимки
mkdir -p shots; P=com.tropaoskolkov.game
shot(){ adb exec-out screencap -p > "shots/$1.png"; }
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell settings put secure immersive_mode_confirmations confirmed
adb logcat -c
adb shell am start -W -n $P/.MainActivity
sleep 45; shot 1-title
# размеры экрана 1080x2400; поле имени и кнопка «Создать героя»
bash android/tap.sh heroName; adb shell input text Hero; sleep 3; shot 2-keyboard
adb shell input keyevent 111; sleep 2; bash android/tap.sh mk; sleep 6; shot 3-heroes
bash android/tap.sh play; sleep 30; shot 4-game
adb shell input swipe 250 2050 250 1750 4000; sleep 2; shot 5-move
adb shell input keyevent 4; sleep 3; shot 6-back
adb shell input keyevent 4; sleep 2; adb shell input keyevent 3; sleep 3
adb shell am start -W -n $P/.MainActivity; sleep 8; shot 7-resumed
adb logcat -d | grep -E "chromium|AndroidRuntime|$P" | tail -150 > shots/log.txt
adb shell pidof $P >> shots/log.txt || echo "ПРИЛОЖЕНИЕ НЕ ЗАПУЩЕНО" >> shots/log.txt
