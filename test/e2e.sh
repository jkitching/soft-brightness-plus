#!/usr/bin/env bash
# E2E test runner: builds a Docker image and runs the extension inside
# GNOME Shell in Wayland headless and (where supported) X11/Xvfb modes.
#
# Usage: test/e2e.sh [wayland|x11|both]
#
# GNOME version matrix: images build on ghcr.io/jkitching/gnome-shell-XY
# (x11docker-gnome; one image per GNOME release). Select with GNOME_VERSION:
#   GNOME_VERSION=49 test/e2e.sh
# Dimming method under test (default: the schema default, overlay):
#   DIMMING_MODE=shader test/e2e.sh
#
# GNOME 49+ removed the X11 session upstream, so the x11 lane is skipped
# there automatically — wayland headless (+ mutter screencast pixel checks)
# is the lane that carries forward.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GNOME_VERSION="${GNOME_VERSION:-46}"
IMAGE="sbp-e2e-env-gnome${GNOME_VERSION}"
ZIP="${REPO_ROOT}/build/extension.zip"
MODES="${1:-both}"

command -v docker >/dev/null 2>&1 || { echo "ERROR: docker not found in PATH"; exit 1; }

# Build the extension zip if not present
if [ ! -f "${ZIP}" ]; then
    echo "Building extension zip..."
    make -C "${REPO_ROOT}" zip
fi

echo "Building test container image (GNOME ${GNOME_VERSION})..."
# Retried: pulling the base image fails now and then on a DNS or
# registry hiccup.
for attempt in 1 2 3; do
    docker build -t "${IMAGE}" \
        --build-arg "GNOME_VERSION=${GNOME_VERSION}" \
        ${BASE_REGISTRY:+--build-arg "BASE_REGISTRY=${BASE_REGISTRY}"} \
        -f "${REPO_ROOT}/test/e2e/Dockerfile.fedora" \
        "${REPO_ROOT}/test/e2e/" --quiet && break
    [ "${attempt}" -eq 3 ] && exit 1
    echo "Image build failed (attempt ${attempt}), retrying in 10s..."
    sleep 10
done

FAILED=0

run_mode() {
    local mode="$1"
    echo ""
    echo "────────────────────────────────────── ${mode} (GNOME ${GNOME_VERSION})"
    # Named so a stuck run can be found and stopped (sbp-e2e-gnome*), and
    # killed after 20 minutes so one hang can't block the rest.
    local name="sbp-e2e-gnome${GNOME_VERSION}-${mode}-$$"
    # No network: GNOME Shell checks extensions.gnome.org for updates and
    # would replace the extension under test with the e.g.o build.
    if timeout --kill-after=30 1200 docker run --rm --name "${name}" --network none \
        -e "DIMMING_MODE=${DIMMING_MODE:-}" \
        -e "OLD_MONITOR_NAME=${OLD_MONITOR_NAME:-}" \
        -v "${ZIP}:/ext.zip:ro" \
        -v "${REPO_ROOT}/test/e2e:/e2e:ro" \
        "${IMAGE}" \
        /e2e/run-test.sh "${mode}"; then
        echo "── ${mode}: PASSED"
    else
        docker stop -t 5 "${name}" >/dev/null 2>&1 || true
        FAILED=$((FAILED + 1))
        echo "── ${mode}: FAILED"
    fi
}

# Stock GNOME >= 49 has no X11 session. Images with an explicit -x11
# suffix (e.g. GNOME_VERSION=49-x11, the COPR-restored session) are
# x11-capable by construction.
x11_supported() {
    case "${GNOME_VERSION}" in
        *-x11) return 0 ;;
        *)     [ "${GNOME_VERSION%%-*}" -lt 49 ] ;;
    esac
}

run_x11() {
    if x11_supported; then
        run_mode x11
    else
        echo ""
        echo "── x11: SKIPPED (GNOME ${GNOME_VERSION} has no X11 session support)"
    fi
}

case "${MODES}" in
    wayland) run_mode wayland ;;
    x11)     run_x11 ;;
    both)    run_mode wayland; run_x11 ;;
    *)       echo "Usage: $0 [wayland|x11|both]"; exit 1 ;;
esac

echo ""
if [ "${FAILED}" -eq 0 ]; then
    echo "All E2E tests passed."
else
    echo "${FAILED} E2E test(s) failed."
    exit 1
fi
