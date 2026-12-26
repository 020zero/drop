#!/usr/bin/env bash
# Starts an Android phone on one of GitHub's Linux machines and waits until it can be used: emulator.sh <API level> <kind of image>
set -euo pipefail
API=$1 KIND=$2 IMAGE="system-images;android-$1;$2;x86_64"
# GitHub points this somewhere else for one of the tools, but not for the other.
export ANDROID_AVD_HOME=$HOME/.android/avd; mkdir -p "$ANDROID_AVD_HOME"
echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm4all.rules >/dev/null
sudo udevadm control --reload-rules && sudo udevadm trigger --name-match=kvm
TOOLS=$ANDROID_HOME/cmdline-tools/latest/bin
"$TOOLS/sdkmanager" --install emulator platform-tools "$IMAGE" </dev/null | tail -2
echo no | "$TOOLS/avdmanager" create avd --force --name phone --package "$IMAGE" --device pixel_6
{ echo "hw.ramSize=4096"; echo "disk.dataPartition.size=6G"; echo "hw.keyboard=yes"; } >>"$ANDROID_AVD_HOME/phone.avd/config.ini"
nohup "$ANDROID_HOME/emulator/emulator" -avd phone -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -cores 4 >emulator.log 2>&1 &
echo "$ANDROID_HOME/platform-tools" >>"$GITHUB_PATH"
export PATH=$ANDROID_HOME/platform-tools:$PATH
timeout 300 adb wait-for-device
timeout 300 bash -c 'until [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d "\r")" = 1 ]; do sleep 2; done'
adb shell settings put global hide_error_dialogs 1 # "isn't responding" about the home screen, on a slow machine
adb shell settings put global window_animation_scale 0; adb shell settings put global transition_animation_scale 0; adb shell settings put global animator_duration_scale 0
adb shell input keyevent 82
adb shell getprop ro.build.version.release; adb shell getprop ro.product.cpu.abilist; adb shell dumpsys package com.google.android.webview | grep versionName | head -1; adb shell dumpsys package com.android.chrome | grep versionName | head -1
