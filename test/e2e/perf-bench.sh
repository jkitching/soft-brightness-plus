#!/usr/bin/env bash
# Runs inside the e2e container (test/perf.sh starts it). Measures what the
# dimming costs: for each scenario, moves a virtual pointer for a few
# seconds and prints the stage redraws and gnome-shell CPU time the perf
# helper (perf-helper/) recorded. Rendering is llvmpipe (software), so
# compare scenarios with each other, not with a real GPU.
set -euo pipefail

UUID="soft-brightness-plus@joelkitching.com"
HELPER_UUID="sbp-perf-helper@test"
EXT_DIR="${HOME}/.local/share/gnome-shell/extensions/${UUID}"
LOG=/tmp/gnome-shell.log
SECONDS_PER_RUN="${SECONDS_PER_RUN:-5}"
REPEATS="${REPEATS:-3}"
export PERF_LOG_LINES="${PERF_LOG_LINES:-0}"
MONITORS="${MONITORS:-1920x1080}"

mkdir -p "${EXT_DIR}"
unzip -q /ext.zip -d "${EXT_DIR}"
glib-compile-schemas "${EXT_DIR}/schemas/"
cp -r /e2e/perf-helper "${HOME}/.local/share/gnome-shell/extensions/${HELPER_UUID}"

dbus-run-session -- bash -s "${UUID}" "${HELPER_UUID}" "${LOG}" "${SECONDS_PER_RUN}" "${REPEATS}" "${MONITORS}" <<'INNER'
set -euo pipefail
UUID="$1"; HELPER_UUID="$2"; LOG="$3"; SECS="$4"; REPEATS="$5"; MONITORS="$6"
SCHEMA_DIR="${HOME}/.local/share/gnome-shell/extensions/${UUID}/schemas"
sbp() { GSETTINGS_SCHEMA_DIR="${SCHEMA_DIR}" gsettings "$1" org.gnome.shell.extensions.soft-brightness-plus "${@:2}"; }

gsettings set org.gnome.shell enabled-extensions "['${HELPER_UUID}']"
gsettings set org.gnome.desktop.background picture-options 'none'
gsettings set org.gnome.desktop.background primary-color '#202020'
gsettings set org.gnome.desktop.background secondary-color '#e0e0e0'
gsettings set org.gnome.desktop.background color-shading-type 'vertical'

FAKE_SYSTEM_BUS=/tmp/fake-system-dbus.sock
dbus-daemon --session --address="unix:path=${FAKE_SYSTEM_BUS}" --print-pid --fork >/dev/null
export DBUS_SYSTEM_BUS_ADDRESS="unix:path=${FAKE_SYSTEM_BUS}"
gjs /e2e/fake-logind.js &
LOGIND_PID=$!
sleep 1

VM_ARGS=()
for m in ${MONITORS}; do VM_ARGS+=(--virtual-monitor "$m"); done
XDG_SESSION_TYPE=wayland MUTTER_DISABLE_ANIMATIONS=1 \
    gnome-shell --headless "${VM_ARGS[@]}" >"${LOG}" 2>&1 &
GS_PID=$!
trap 'kill ${GS_PID} ${LOGIND_PID} 2>/dev/null || true' EXIT
for _ in $(seq 60); do
    gnome-extensions info "${HELPER_UUID}" 2>/dev/null | grep -q 'State: ACTIVE' && break
    sleep 1
done
sleep 3
if [ -n "${CLIENT:-}" ]; then
    gjs -m /e2e/perf-client.js >/tmp/perf-client.log 2>&1 &
    sleep 3
fi
echo "gnome-shell $(gnome-shell --version | awk '{print $3}'), monitors: ${MONITORS}${CLIENT:+, animated client window}"

measure() {
    rm -f /tmp/sbp-perf.out
    echo "$1 ${SECS}" > /tmp/sbp-perf-cmd && mv /tmp/sbp-perf-cmd /tmp/sbp-perf-trigger
    for _ in $(seq $((SECS * 10 + 50))); do
        [ -s /tmp/sbp-perf.out ] && break
        sleep 0.1
    done
    cat /tmp/sbp-perf.out
}

# Prints one line per run: scenario, kind, then the helper's JSON.
scenario() {
    local name="$1"
    sleep 2
    for kind in ${KINDS:-idle motion clip}; do
        for _ in $(seq "${REPEATS}"); do
            echo "RESULT ${name} ${kind} $(measure "${kind}")"
        done
    done
}

scenario off

gnome-extensions enable "${UUID}"
sleep 3
sbp set current-brightness 1.0
scenario on-1.0

sbp set current-brightness 0.5
scenario on-0.5-clone

sbp set clone-mouse false
scenario on-0.5-noclone
sbp set clone-mouse true

for extra in ${EXTRA_SCENARIOS:-}; do
    eval "${extra//,/ }"
    scenario "${extra}"
done

[ -d /out ] && cp "${LOG}" /out/ || true
if grep -A8 "JS ERROR" "${LOG}" | grep -q -e "${UUID}" -e "${HELPER_UUID}"; then
    echo "JS errors:"
    grep -A8 "JS ERROR" "${LOG}" | head -30
fi
INNER
