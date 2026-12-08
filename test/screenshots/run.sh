#!/usr/bin/env bash
# Runs inside the e2e image (see test/screenshots.sh). Starts headless
# GNOME Shell on a 3840x2400 monitor at scale 2 with the wallpaper at
# /wall.png, the extension from /ext.zip and the stager from
# /screenshots/stager, then waits for the stager to write /out/done or
# /out/error.
set -euo pipefail

UUID="soft-brightness-plus@joelkitching.com"
STAGER_UUID="sbp-screenshot-stager@test"
EXTS="${HOME}/.local/share/gnome-shell/extensions"

mkdir -p "${EXTS}/${UUID}"
unzip -q /ext.zip -d "${EXTS}/${UUID}"
glib-compile-schemas "${EXTS}/${UUID}/schemas/"
cp -r /screenshots/stager "${EXTS}/${STAGER_UUID}"

# Scale 2 gives sharp images; 1920x1200 logical leaves room for the
# preferences window.
mkdir -p "${HOME}/.config"
cat > "${HOME}/.config/monitors.xml" <<XML
<monitors version="2"><configuration><layoutmode>logical</layoutmode>
<logicalmonitor><x>0</x><y>0</y><scale>2</scale><primary>yes</primary>
<monitor><monitorspec><connector>Meta-0</connector><vendor>MetaVendor</vendor><product>MetaVirtualMonitor</product><serial>0x00</serial></monitorspec>
<mode><width>3840</width><height>2400</height><rate>60.000</rate></mode></monitor></logicalmonitor>
</configuration></monitors>
XML

dbus-run-session -- bash -s "${UUID}" "${STAGER_UUID}" <<'INNER'
set -euo pipefail
UUID="$1"; STAGER_UUID="$2"
# Before GNOME 51 the logical layout needs this; 51 dropped the key.
gsettings set org.gnome.mutter experimental-features "['scale-monitor-framebuffer']" 2>/dev/null || true
gsettings set org.gnome.desktop.background picture-uri "file:///wall.png"
gsettings set org.gnome.desktop.background picture-uri-dark "file:///wall.png"
gsettings set org.gnome.shell enabled-extensions "['${UUID}', '${STAGER_UUID}']"

# gnome-shell needs logind on the system bus (see test/e2e/run-test.sh).
FAKE_SYSTEM_BUS=/tmp/fake-system-dbus.sock
dbus-daemon --session --address="unix:path=${FAKE_SYSTEM_BUS}" --print-pid --fork >/dev/null
export DBUS_SYSTEM_BUS_ADDRESS="unix:path=${FAKE_SYSTEM_BUS}"
gjs /e2e/fake-logind.js &
sleep 1

XDG_SESSION_TYPE=wayland MUTTER_DISABLE_ANIMATIONS=1 \
    gnome-shell --headless --virtual-monitor 3840x2400 >/tmp/gs.log 2>&1 &
GS_PID=$!

for _ in $(seq 120); do
    [ -e /out/done ] || [ -e /out/error ] && break
    kill -0 "${GS_PID}" 2>/dev/null || break
    sleep 1
done
kill "${GS_PID}" 2>/dev/null || true
if [ ! -e /out/done ]; then
    echo "FAIL: the stager did not finish"
    cat /out/error 2>/dev/null || true
    tail -30 /tmp/gs.log
    exit 1
fi
INNER
