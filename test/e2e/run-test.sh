#!/usr/bin/env bash
# Runs inside the Docker container. Exit 0 = pass, 1 = fail.
# Usage: run-test.sh <wayland|x11>
set -euo pipefail

MODE="${1:-wayland}"
UUID="soft-brightness-plus@joelkitching.com"
EXT_DIR="${HOME}/.local/share/gnome-shell/extensions/${UUID}"
LOG="/tmp/gnome-shell-${MODE}.log"
# Startup: wait up to STARTUP_TIMEOUT for the extension's "Extension
# enabled" debug line, then SETTLE more for its delayed setup (slider
# polling, the 500 ms cursor start).
STARTUP_TIMEOUT=60
SETTLE=3

echo "=== E2E (${MODE}) ==="

# Install extension from the mounted zip
mkdir -p "${EXT_DIR}"
unzip -q /ext.zip -d "${EXT_DIR}"
echo "  installed ${UUID}"

# Test-only helper that takes Print-Screen-style screenshots on request.
HELPER_UUID="sbp-screenshot-helper@test"
cp -r /e2e/screenshot-helper "${HOME}/.local/share/gnome-shell/extensions/${HELPER_UUID}"

# Compile schemas — the zip ships only the .xml (e.g.o. requirement);
# we must compile locally before GNOME Shell tries to load them.
glib-compile-schemas "${EXT_DIR}/schemas/"

# Start Xvfb for X11 mode before the dbus session
XVFB_PID=""
if [ "${MODE}" = "x11" ]; then
    Xvfb :99 -screen 0 1920x1080x24 -ac -noreset &
    XVFB_PID=$!
    sleep 1
    if ! kill -0 "${XVFB_PID}" 2>/dev/null; then
        echo "  FAIL: Xvfb failed to start"
        exit 1
    fi
    echo "  Xvfb on :99"
fi

cleanup() {
    [ -n "${XVFB_PID}" ] && kill "${XVFB_PID}" 2>/dev/null || true
}
trap cleanup EXIT

# Run GNOME Shell inside a dedicated dbus session
# bash -s passes positional args ($1..$3) to the here-doc script
dbus-run-session -- bash -s "${MODE}" "${UUID}" "${LOG}" "${SETTLE}" "${STARTUP_TIMEOUT}" "${DIMMING_MODE:-}" "${HELPER_UUID}" "${OLD_MONITOR_NAME:-}" <<'INNER'
set -euo pipefail
MODE="$1"; UUID="$2"; LOG="$3"; SETTLE="$4"; STARTUP_TIMEOUT="$5"; DIMMING_MODE="$6"; HELPER_UUID="$7"; OLD_MONITOR_NAME="$8"
EXT_DIR="${HOME}/.local/share/gnome-shell/extensions/${UUID}"
SCHEMA_DIR="${EXT_DIR}/schemas"
SCHEMA_ID="org.gnome.shell.extensions.soft-brightness-plus"

# Enable the extension before gnome-shell reads settings
gsettings set org.gnome.shell enabled-extensions "['${UUID}', '${HELPER_UUID}']"

# Enable extension debug logging so brightness changes appear in gnome-shell log
GSETTINGS_SCHEMA_DIR="${SCHEMA_DIR}" \
    gsettings set "${SCHEMA_ID}" debug true
if [ -n "${DIMMING_MODE}" ]; then
    GSETTINGS_SCHEMA_DIR="${SCHEMA_DIR}" \
        gsettings set "${SCHEMA_ID}" dimming-mode "${DIMMING_MODE}"
fi
# Simulate a built-in monitor saved by an old version, under its connector
# name. Wayland only: Meta-0 is the headless virtual monitor's connector.
[ "${MODE}" = wayland ] || OLD_MONITOR_NAME=""
if [ -n "${OLD_MONITOR_NAME}" ]; then
    GSETTINGS_SCHEMA_DIR="${SCHEMA_DIR}" gsettings set "${SCHEMA_ID}" monitors built-in
    GSETTINGS_SCHEMA_DIR="${SCHEMA_DIR}" gsettings set "${SCHEMA_ID}" builtin-monitor "${OLD_MONITOR_NAME}"
fi
echo "  dimming-mode: $(GSETTINGS_SCHEMA_DIR="${SCHEMA_DIR}" gsettings get "${SCHEMA_ID}" dimming-mode)"

# Set a vertical-gradient background so brightness changes are visually
# measurable AND the baseline has pixel variation (a solid background makes
# the "screen must not be a solid colour after dimming" check meaningless:
# it cannot distinguish a healthy screen from the full-screen-gray shader bug).
gsettings set org.gnome.desktop.background picture-options 'none'
gsettings set org.gnome.desktop.background primary-color '#202020'
gsettings set org.gnome.desktop.background secondary-color '#e0e0e0'
gsettings set org.gnome.desktop.background color-shading-type 'vertical'

# Kill every daemon we started on any exit path (the failure paths below
# `exit 1` directly and would otherwise orphan pipewire/wireplumber/logind).
GS_PID=""
PIPEWIRE_PID=""
WIREPLUMBER_PID=""
LOGIND_PID=""
inner_cleanup() {
    kill ${GS_PID} ${WIREPLUMBER_PID} ${PIPEWIRE_PID} ${LOGIND_PID} 2>/dev/null || true
}
trap inner_cleanup EXIT

# Stop gnome-shell, but never wait for it forever: GNOME 45 on X11 once
# ignored SIGTERM and hung the run for 21 hours. After 10 s, log what each
# thread is blocked in, then SIGKILL.
stop_shell() {
    kill "${GS_PID}" 2>/dev/null || return 0
    for _ in $(seq 1 100); do
        if ! kill -0 "${GS_PID}" 2>/dev/null; then
            wait "${GS_PID}" 2>/dev/null || true
            return 0
        fi
        sleep 0.1
    done
    echo "  WARN: gnome-shell still running 10s after SIGTERM; threads:"
    for t in /proc/"${GS_PID}"/task/*; do
        echo "    $(cat "$t/comm" 2>/dev/null) $(awk '/^State/ {print $2}' "$t/status" 2>/dev/null) $(cat "$t/wchan" 2>/dev/null)"
    done
    kill -9 "${GS_PID}" 2>/dev/null || true
    wait "${GS_PID}" 2>/dev/null || true
}

# Start PipeWire inside this session: org.gnome.Mutter.ScreenCast (used for
# the pixel checks below) hands frames over via a PipeWire stream.
# XDG_RUNTIME_DIR is already set by the container.
pipewire >/tmp/pipewire.log 2>&1 &
PIPEWIRE_PID=$!
wireplumber >/tmp/wireplumber.log 2>&1 &
WIREPLUMBER_PID=$!
sleep 1

# Start a fake system D-Bus and register a logind stub on it.
# gnome-shell connects to org.freedesktop.login1 on the system bus during
# background init. Without this, it throws an uncaught exception that
# causes a C-level heap abort in the GNOME Shell 46 error path.
FAKE_SYSTEM_BUS=/tmp/fake-system-dbus.sock
dbus-daemon --session \
    --address="unix:path=${FAKE_SYSTEM_BUS}" \
    --print-pid --fork >/dev/null
export DBUS_SYSTEM_BUS_ADDRESS="unix:path=${FAKE_SYSTEM_BUS}"
gjs /e2e/fake-logind.js &
LOGIND_PID=$!
sleep 1

if [ "${MODE}" = "x11" ]; then
    DISPLAY=:99 \
    XDG_SESSION_TYPE=x11 \
    LIBGL_ALWAYS_SOFTWARE=1 \
    MUTTER_DISABLE_ANIMATIONS=1 \
        gnome-shell >"${LOG}" 2>&1 &
else
    # --virtual-monitor is required for the pixel checks: plain --headless
    # has zero monitors, so there is nothing to render or screencast.
    # (MUTTER_DEBUG_DUMMY_MODE_SPECS only affects the nested/x11 backend
    # and is a no-op here, so it is not set.)
    XDG_SESSION_TYPE=wayland \
    MUTTER_DISABLE_ANIMATIONS=1 \
        gnome-shell --headless --virtual-monitor 1920x1080 >"${LOG}" 2>&1 &
fi
GS_PID=$!

echo "  gnome-shell PID ${GS_PID}, waiting for the extension (up to ${STARTUP_TIMEOUT}s)..."
for _ in $(seq "${STARTUP_TIMEOUT}"); do
    grep -q "soft-brightness-plus: Extension enabled" "${LOG}" 2>/dev/null && break
    kill -0 "${GS_PID}" 2>/dev/null || break
    sleep 1
done
if ! grep -q "soft-brightness-plus: Extension enabled" "${LOG}" 2>/dev/null; then
    echo "  FAIL: extension not enabled within ${STARTUP_TIMEOUT}s"
    tail -40 "${LOG}" 2>/dev/null || true
    exit 1
fi
sleep "${SETTLE}"

# Check 1: still alive
if ! kill -0 "${GS_PID}" 2>/dev/null; then
    echo "  FAIL: gnome-shell exited early"
    tail -40 "${LOG}" 2>/dev/null || true
    exit 1
fi
echo "  PASS: gnome-shell alive with the extension enabled"

# Check 2: no extension errors
if grep -qiE \
    "Error in extension ${UUID}|Failed to load extension ${UUID}|extension.*${UUID}.*error" \
    "${LOG}" 2>/dev/null; then
    echo "  FAIL: extension error in log"
    grep -iE "Error|Failed" "${LOG}" | grep -i "${UUID}" || true
    kill "${GS_PID}" 2>/dev/null || true
    exit 1
fi
echo "  PASS: no extension errors"

if [ -n "${OLD_MONITOR_NAME}" ]; then
    BUILTIN=$(GSETTINGS_SCHEMA_DIR="${SCHEMA_DIR}" gsettings get "${SCHEMA_ID}" builtin-monitor)
    echo "  builtin-monitor: ${OLD_MONITOR_NAME} -> ${BUILTIN}"
    if [ "${BUILTIN}" = "'${OLD_MONITOR_NAME}'" ]; then
        echo "  FAIL: old connector-name builtin-monitor was not converted"
        exit 1
    fi
    echo "  PASS: old connector-name builtin-monitor converted"
fi

# Check 3: extension appears in log (informational)
if grep -q "${UUID}" "${LOG}" 2>/dev/null; then
    echo "  INFO: extension UUID found in gnome-shell log"
else
    echo "  INFO: extension UUID not in log (may still be active)"
fi

# Check 4: visual pixel checks.
#
# Capture goes through org.gnome.Mutter.ScreenCast + PipeWire + gst-launch
# (see grab-frame.js). org.gnome.Shell.Screenshot is NOT usable here:
# GNOME >= 41 restricts it to an allowlist of senders, and the extension
# itself monkey-patches Shell.Screenshot to hide its dimming during
# screenshots — either one alone would silently defeat the check. The X11
# root window is not usable either: under a compositor it is always black.
#
# Policy: in wayland mode a capture failure is a HARD FAILURE — a silent
# skip here previously let a full-screen-gray shader bug ship. In x11 mode
# (Xvfb) screencast support is less certain, so a capture failure skips
# the pixel checks loudly instead.
SCREEN_BASE="/tmp/screen-base.png"
SCREEN_DIMMED="/tmp/screen-dimmed.png"
PIXEL_CHECKS=true

pixel_capture_failed() {
    if [ "${MODE}" = "wayland" ]; then
        echo "  FAIL: $1 (pixel checks are mandatory in wayland mode — not skippable)"
        tail -20 /tmp/pipewire.log 2>/dev/null || true
        kill "${GS_PID}" 2>/dev/null || true
        exit 1
    fi
    echo "  SKIPPED (x11): $1 — mutter screencast not usable under Xvfb here"
    PIXEL_CHECKS=false
}

if ! gjs /e2e/grab-frame.js "${SCREEN_BASE}" auto; then
    pixel_capture_failed "screencast baseline capture failed"
fi

if [ "${PIXEL_CHECKS}" = "true" ]; then
    # Note: the fx symbol is "standard_deviation"; "%[fx:std]" is an
    # undefined-variable error that the "|| echo 0" fallback would mask.
    # -alpha off matters: screencast PNGs are RGBA with constant alpha=1,
    # which would otherwise dilute both the mean drop and the stddev.
    STDDEV_BASE=$(convert "${SCREEN_BASE}" -alpha off -colorspace Gray -format "%[fx:standard_deviation]" info: 2>/dev/null || echo "0")
    MEAN_BASE=$(convert "${SCREEN_BASE}" -alpha off -colorspace Gray -format "%[fx:mean]" info: 2>/dev/null || echo "0")
    echo "  Visual: baseline stddev=${STDDEV_BASE} mean=${MEAN_BASE}"
    BASE_RENDERS=$(awk "BEGIN { print (${STDDEV_BASE} > 0.01) ? \"yes\" : \"no\" }")
    if [ "${BASE_RENDERS}" = "no" ]; then
        pixel_capture_failed "baseline has no pixel variation (stddev=${STDDEV_BASE}) — gradient background did not render"
    fi
fi

# Trigger dimming and verify the extension logs it (always runs)
GSETTINGS_SCHEMA_DIR="${SCHEMA_DIR}" \
    gsettings set "${SCHEMA_ID}" current-brightness 0.5
sleep 3

if grep -q "current-brightness=0.5\|_on_brightness_change.*0.5\|show(0.5\|show.*brightness.*0.5" "${LOG}" 2>/dev/null; then
    echo "  PASS: extension log confirms brightness change was applied"
else
    if grep -q "OverlayManager\|GammaCurveEffect\|soft-brightness.*show\|_on_brightness" "${LOG}" 2>/dev/null; then
        echo "  PASS: extension log shows overlay activity"
    else
        echo "  WARN: could not confirm brightness change in log"
        grep -i "brightness\|overlay\|shader" "${LOG}" 2>/dev/null | tail -10 || true
    fi
fi

if [ "${PIXEL_CHECKS}" = "true" ]; then
    if ! gjs /e2e/grab-frame.js "${SCREEN_DIMMED}" auto; then
        pixel_capture_failed "screencast dimmed capture failed"
    fi
fi

if [ "${PIXEL_CHECKS}" = "true" ]; then
    # Visual check A: dimmed screenshot must NOT be solid colour.
    # The shader-on-stage bug produces stddev ≈ 0 (all pixels same grey value).
    # The gradient baseline (checked above) guarantees this is a real signal.
    STDDEV=$(convert "${SCREEN_DIMMED}" -alpha off -colorspace Gray -format "%[fx:standard_deviation]" info: 2>/dev/null || echo "0")
    echo "  Visual: dimmed screenshot stddev=${STDDEV}"
    STDDEV_OK=$(awk "BEGIN { print (${STDDEV} > 0.01) ? \"yes\" : \"no\" }")
    if [ "${STDDEV_OK}" = "no" ]; then
        echo "  FAIL: solid-colour screen after dimming (stddev=${STDDEV} ≤ 0.01)"
        echo "        Baseline had variation but dimmed is solid — GammaCurveEffect shader bug"
        kill "${GS_PID}" 2>/dev/null || true
        exit 1
    fi
    echo "  PASS: screen has pixel variation — not solid colour"

    # Visual check B: dimmed screenshot must be darker than the baseline.
    MEAN_DIMMED=$(convert "${SCREEN_DIMMED}" -alpha off -colorspace Gray -format "%[fx:mean]" info: 2>/dev/null || echo "0")
    echo "  Visual: mean brightness baseline=${MEAN_BASE} dimmed=${MEAN_DIMMED}"
    DIMMED_OK=$(awk "BEGIN { print (${MEAN_DIMMED} < ${MEAN_BASE} * 0.90) ? \"yes\" : \"no\" }")
    if [ "${DIMMED_OK}" = "no" ]; then
        echo "  FAIL: dimming not detected — mean(dimmed)=${MEAN_DIMMED} not below 0.90*mean(base)=${MEAN_BASE}"
        kill "${GS_PID}" 2>/dev/null || true
        exit 1
    fi
    echo "  PASS: screen is measurably dimmer at brightness=0.5"

    # Visual check C: shell chrome (top bar) should dim too. The shader is
    # currently known NOT to dim chrome: window_group lives inside uiGroup,
    # and the uiGroup-level effect does not render its dimming, so only
    # window actors and stage-level children darken. WARN-only until chrome
    # dimming is implemented — then flip this to a hard FAIL.
    # x28 = full image width, top 28 rows: a measurement band over the top
    # bar, independent of screen resolution.
    BAR_BASE=$(convert "${SCREEN_BASE}" -alpha off -crop x28+0+0 -colorspace Gray -format "%[fx:mean]" info: 2>/dev/null || echo "0")
    BAR_DIMMED=$(convert "${SCREEN_DIMMED}" -alpha off -crop x28+0+0 -colorspace Gray -format "%[fx:mean]" info: 2>/dev/null || echo "0")
    echo "  Visual: top-bar mean baseline=${BAR_BASE} dimmed=${BAR_DIMMED}"
    BAR_MEASURABLE=$(awk "BEGIN { print (${BAR_BASE} > 0.005) ? \"yes\" : \"no\" }")
    if [ "${BAR_MEASURABLE}" = "no" ]; then
        echo "  INFO: top bar has no measurable brightness — skipping chrome check"
    else
        BAR_OK=$(awk "BEGIN { print (${BAR_DIMMED} < ${BAR_BASE} * 0.95) ? \"yes\" : \"no\" }")
        if [ "${BAR_OK}" = "yes" ]; then
            echo "  PASS: shell chrome (top bar) is dimmed"
        else
            if [ "${DIMMING_MODE:-overlay}" = "shader" ]; then
                echo "  WARN: shell chrome (top bar) is NOT dimmed — known gap in the shader path"
            else
                echo "  FAIL: shell chrome (top bar) is NOT dimmed in overlay mode"
                kill "${GS_PID}" 2>/dev/null || true
                exit 1
            fi
        fi
    fi
fi

# Check: a screenshot taken the way Print Screen takes it (stage to
# content) is neither black nor transparent, shows the screen undimmed
# (the extension hides its dimming while capturing), and the dimming comes
# back afterwards (#59).
SHOT="/tmp/sbp-shot.png"
rm -f "${SHOT}" "${SHOT}.err"
touch /tmp/sbp-shot-trigger
for _ in $(seq 1 40); do
    [ -s "${SHOT}" ] || [ -e "${SHOT}.err" ] && break
    sleep 0.25
done
if [ ! -s "${SHOT}" ]; then
    echo "  FAIL: no stage screenshot from the helper ($(cat "${SHOT}.err" 2>/dev/null || echo timeout))"
    kill "${GS_PID}" 2>/dev/null || true
    exit 1
fi
MEAN_SHOT=$(convert "${SHOT}" -alpha off -colorspace Gray -format "%[fx:mean]" info: 2>/dev/null || echo "0")
ALPHA_SHOT=$(convert "${SHOT}" -alpha extract -format "%[fx:mean]" info: 2>/dev/null || echo "0")
echo "  Visual: stage screenshot mean=${MEAN_SHOT} alpha=${ALPHA_SHOT}"
SHOT_OK=$(awk "BEGIN { print (${ALPHA_SHOT} > 0.9 && ${MEAN_SHOT} > 0.02) ? \"yes\" : \"no\" }")
if [ "${SHOT_OK}" = "no" ]; then
    echo "  FAIL: stage screenshot is black or transparent (#59)"
    kill "${GS_PID}" 2>/dev/null || true
    exit 1
fi
echo "  PASS: stage screenshot is not black or transparent"
if [ "${PIXEL_CHECKS}" = "true" ]; then
    UNDIMMED_OK=$(awk "BEGIN { print (${MEAN_SHOT} > ${MEAN_DIMMED} * 1.05) ? \"yes\" : \"no\" }")
    if [ "${UNDIMMED_OK}" = "yes" ]; then
        echo "  PASS: stage screenshot is undimmed"
    else
        echo "  FAIL: stage screenshot is dimmed (mean=${MEAN_SHOT}, dimmed screen=${MEAN_DIMMED})"
        kill "${GS_PID}" 2>/dev/null || true
        exit 1
    fi
    sleep 2
    SCREEN_AFTER="/tmp/screen-after-shot.png"
    if ! gjs /e2e/grab-frame.js "${SCREEN_AFTER}" auto; then
        pixel_capture_failed "screencast capture after the screenshot failed"
    fi
    MEAN_AFTER=$(convert "${SCREEN_AFTER}" -alpha off -colorspace Gray -format "%[fx:mean]" info: 2>/dev/null || echo "0")
    echo "  Visual: mean after screenshot=${MEAN_AFTER} (baseline ${MEAN_BASE})"
    REDIMMED_OK=$(awk "BEGIN { print (${MEAN_AFTER} < ${MEAN_BASE} * 0.90) ? \"yes\" : \"no\" }")
    if [ "${REDIMMED_OK}" = "no" ]; then
        echo "  FAIL: screen is not dimmed again after the screenshot"
        kill "${GS_PID}" 2>/dev/null || true
        exit 1
    fi
    echo "  PASS: screen is dimmed again after the screenshot"
fi

# Check: the keyboard shortcuts step the brightness and show the OSD with
# a tinted icon, and the OSD switches cleanly to and from GNOME's own
# brightness OSD (icon colour and bar level follow whichever showed last).
# Skipped for builds without the shortcuts.
probe() {
    rm -f /tmp/sbp-probe.out
    echo "$1" > /tmp/sbp-probe-cmd && mv /tmp/sbp-probe-cmd /tmp/sbp-probe-trigger
    for _ in $(seq 1 40); do
        [ -s /tmp/sbp-probe.out ] && break
        sleep 0.25
    done
    cat /tmp/sbp-probe.out 2>/dev/null || echo "timeout"
}
osd_fail() {
    echo "  FAIL: $1"
    kill "${GS_PID}" 2>/dev/null || true
    exit 1
}
brightness() {
    GSETTINGS_SCHEMA_DIR="${SCHEMA_DIR}" gsettings get "${SCHEMA_ID}" current-brightness
}
# Read the keys first: piping gsettings into grep -q can kill gsettings with
# SIGPIPE, and under pipefail that skips the checks at random.
SCHEMA_KEYS="$(GSETTINGS_SCHEMA_DIR="${SCHEMA_DIR}" gsettings list-keys "${SCHEMA_ID}")"
if grep -qx brightness-up <<< "${SCHEMA_KEYS}"; then
    GSETTINGS_SCHEMA_DIR="${SCHEMA_DIR}" gsettings set "${SCHEMA_ID}" current-brightness 0.85
    sleep 1
    read -r OURS_FG LEVEL VISIBLE <<< "$(probe key-down)"
    echo "  OSD: shortcut -> icon ${OURS_FG} level ${LEVEL} visible ${VISIBLE}, brightness $(brightness)"
    awk "BEGIN { exit !($(brightness) > 0.799 && $(brightness) < 0.801) }" || osd_fail "Ctrl+BrightnessDown did not step 0.85 to 0.8"
    [ "${LEVEL}" = "0.8" ] && [ "${VISIBLE}" = "true" ] || osd_fail "OSD not shown at 0.8 after the shortcut"
    read -r GNOME_FG LEVEL VISIBLE <<< "$(probe 'gnome-osd 0.3')"
    echo "  OSD: GNOME's -> icon ${GNOME_FG} level ${LEVEL} visible ${VISIBLE}"
    [ "${LEVEL}" = "0.3" ] || osd_fail "GNOME's OSD did not show its own level"
    [ "${GNOME_FG}" != "${OURS_FG}" ] || osd_fail "same icon colour on our OSD and GNOME's (ours not tinted, or the tint stayed)"
    read -r FG LEVEL VISIBLE <<< "$(probe key-down)"
    echo "  OSD: shortcut again -> icon ${FG} level ${LEVEL} visible ${VISIBLE}"
    [ "${LEVEL}" = "0.75" ] || osd_fail "OSD level ${LEVEL} after GNOME's OSD, expected the overlay's 0.75"
    [ "${FG}" = "${OURS_FG}" ] || osd_fail "icon not tinted again after GNOME's OSD"
    echo "  PASS: shortcuts step the brightness; OSD tint and level follow the OSD shown last"
else
    echo "  INFO: no keyboard shortcuts in this build, skipping the OSD checks"
fi

# Check: no JS exception from the extension while dimmed (cursor cloning
# starts with the dimming). A JS ERROR line is followed by its stack, so
# look for the extension's files in the lines after it.
# grep -c reads all its input: with grep -q, the first grep could die of
# SIGPIPE and, under pipefail, hide a match.
extension_js_errors() {
    grep -A8 "JS ERROR" "${LOG}" 2>/dev/null | grep -c "${UUID}" || true
}
sleep 2
if [ "$(extension_js_errors)" -gt 0 ]; then
    echo "  FAIL: JS exception from the extension while dimmed"
    grep -A8 "JS ERROR" "${LOG}" | head -20
    kill "${GS_PID}" 2>/dev/null || true
    exit 1
fi
echo "  PASS: no JS exceptions from the extension while dimmed"

# Check: disabling and re-enabling quickly, while dimmed, leaves no JS
# exception behind (e.g. an async D-Bus reply arriving after disable()).
# The check above already failed on any earlier exception, so any match
# now is new.
for _ in $(seq 1 10); do
    gnome-extensions disable "${UUID}"
    gnome-extensions enable "${UUID}"
done
sleep 3
if [ "$(extension_js_errors)" -gt 0 ]; then
    echo "  FAIL: JS exception from the extension after quick disable/enable"
    grep -A8 "JS ERROR" "${LOG}" | tail -20
    kill "${GS_PID}" 2>/dev/null || true
    exit 1
fi
echo "  PASS: no JS exceptions after quick disable/enable"

stop_shell
kill "${LOGIND_PID}" 2>/dev/null || true
kill "${WIREPLUMBER_PID}" "${PIPEWIRE_PID}" 2>/dev/null || true
echo "  PASS: ${MODE} test complete"
INNER
