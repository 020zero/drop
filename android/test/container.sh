#!/usr/bin/env bash
# Runs Android as a container on a Linux machine with an ARM processor, and waits until it can be used: container.sh <version>
set -euo pipefail
sudo modprobe binder_linux devices=binder,hwbinder,vndbinder 2>/dev/null || {
  sudo timeout 240 apt-get install -y --no-install-recommends "linux-modules-extra-$(uname -r)" >/dev/null
  sudo modprobe binder_linux devices=binder,hwbinder,vndbinder
}
grep binder /proc/filesystems || true; ls -la /dev/binder* 2>/dev/null || true
docker run -d --privileged --name phone -p 5600:5555 -v phone-data:/data "redroid/redroid:$1-latest" \
  androidboot.redroid_width=1080 androidboot.redroid_height=2400 androidboot.redroid_dpi=420 androidboot.redroid_gpu_mode=guest \
  androidboot.redroid_net_ndns=2 androidboot.redroid_net_dns1=1.1.1.1 androidboot.redroid_net_dns2=8.8.8.8
# adb looks for phones at 5555 by itself and would then know this one twice.
for i in $(seq 100); do
  adb connect localhost:5600 >/dev/null 2>&1 || true
  [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
  [ "$i" = 100 ] && { docker logs phone | tail -40; docker ps -a; sudo dmesg | tail -40; exit 1; }
  sleep 2
done
adb shell settings put global hide_error_dialogs 1
for scale in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $scale 0; done
adb shell input keyevent 82
adb shell getprop ro.build.version.release; adb shell getprop ro.product.cpu.abilist; adb shell uname -m
adb shell dumpsys webviewupdate | head -12
