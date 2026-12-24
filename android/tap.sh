#!/bin/bash
# Нажимает элемент страницы по id через отладку WebView (только отладочная сборка)
adb forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof com.tropaoskolkov.game | tr -d '\r') > /dev/null
XY=$(python3 android/where.py "$1"); echo "$1 -> $XY"; [ -n "$XY" ] && adb shell input tap $XY; sleep 1
