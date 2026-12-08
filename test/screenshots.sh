#!/usr/bin/env bash
# Regenerates the images in docs/, captured in the GNOME 51 e2e image by
# test/screenshots/ (a stager extension sets up each scene):
#   docs/screenshot.png   Quick Settings with GNOME's brightness slider and
#                         the overlay slider, and the shortcut OSD under it,
#                         centred on the default wallpaper. Used at the top
#                         of the README and as the e.g.o screenshot.
#   docs/preferences.png  the preferences window.
#
# Usage: make screenshot (builds the GNOME 49-51 zip first), or
#   test/screenshots.sh with
#   ZIP=...        extension zip for GNOME 49+ (default: build/extension.zip)
#   WALLPAPER=...  default: the host's /usr/share/backgrounds/gnome/adwaita-l.jxl
#   GNOME_VERSION  default 51
#
# Needs docker and ImageMagick 7 (magick) on the host.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GNOME_VERSION="${GNOME_VERSION:-51}"
IMAGE="sbp-e2e-env-gnome${GNOME_VERSION}"
ZIP="$(realpath "${ZIP:-${REPO_ROOT}/build/extension.zip}")"
WALLPAPER="${WALLPAPER:-/usr/share/backgrounds/gnome/adwaita-l.jxl}"
DOCS="${REPO_ROOT}/docs"

# Layout, in logical pixels (doubled at scale 2): padding around the
# menu + OSD group, gap between them, shadow blur.
PAD=20
GAP=24
BLUR=5

for tool in docker magick; do
    command -v "${tool}" >/dev/null 2>&1 || { echo "ERROR: ${tool} not found in PATH"; exit 1; }
done
[ -f "${ZIP}" ] || { echo "ERROR: ${ZIP} not found (make zip, or set ZIP=)"; exit 1; }
[ -f "${WALLPAPER}" ] || { echo "ERROR: wallpaper ${WALLPAPER} not found (set WALLPAPER=)"; exit 1; }

echo "Building the GNOME ${GNOME_VERSION} e2e image..."
docker build -t "${IMAGE}" --build-arg "GNOME_VERSION=${GNOME_VERSION}" \
    ${BASE_REGISTRY:+--build-arg "BASE_REGISTRY=${BASE_REGISTRY}"} \
    -f "${REPO_ROOT}/test/e2e/Dockerfile.fedora" "${REPO_ROOT}/test/e2e/" --quiet >/dev/null

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
mkdir "${WORK}/out"
# The container user can't write to a host-owned directory otherwise.
chmod 777 "${WORK}/out"
# The image has no JPEG XL loader, so hand it a PNG. The shell scales it
# to the 4K monitor; the e.g.o image takes its background from it as is.
magick "${WALLPAPER}" -resize '1920x1080^' -gravity center -extent 1920x1080 "${WORK}/wall.png"

echo "Capturing..."
name="sbp-e2e-gnome${GNOME_VERSION}-screenshots-$$"
if ! timeout --kill-after=30 300 docker run --rm --name "${name}" --network none \
    -v "${ZIP}:/ext.zip:ro" \
    -v "${WORK}/wall.png:/wall.png:ro" \
    -v "${WORK}/out:/out" \
    -v "${REPO_ROOT}/test/e2e:/e2e:ro" \
    -v "${REPO_ROOT}/test/screenshots:/screenshots:ro" \
    --entrypoint bash "${IMAGE}" /screenshots/run.sh >"${WORK}/container.log" 2>&1; then
    docker stop -t 5 "${name}" >/dev/null 2>&1 || true
    grep -v -e '^dbus-daemon' -e 'xdg-desktop-portal' -e '^$' "${WORK}/container.log" | tail -40
    exit 1
fi

# SCALE, PANEL_H, MENU_{X,Y,W,H,R}, OSD_{X,Y,W,H,R}
# shellcheck disable=SC1091
. "${WORK}/out/geometry.env"
echo "  menu ${MENU_W}x${MENU_H}+${MENU_X}+${MENU_Y} r${MENU_R}, OSD ${OSD_W}x${OSD_H}+${OSD_X}+${OSD_Y} r${OSD_R}, scale ${SCALE}"

PAD=$((PAD * SCALE)); GAP=$((GAP * SCALE)); BLUR=$((BLUR * SCALE))

# Cuts out a rounded rectangle, 1px inside its edge so no wallpaper from
# the anti-aliased border comes along, and adds a drop shadow.
cutout() { # src x y w h r out
    local src=$1 x=$2 y=$3 w=$4 h=$5 r=$6 out=$7
    # A pill's theme radius is huge; the drawn one is at most half the height.
    [ "${r}" -le $((h / 2)) ] || r=$((h / 2))
    magick "${src}" -crop "${w}x${h}+${x}+${y}" +repage \
        \( -size "${w}x${h}" xc:black -fill white \
           -draw "roundrectangle 1,1 $((w - 2)),$((h - 2)) ${r},${r}" -blur 0x0.6 \) \
        -alpha off -compose copy_opacity -composite \
        \( +clone -background black -shadow "45x${BLUR}+0+$((SCALE * 2))" \) +swap \
        -background none -compose over -layers merge +repage "${out}"
}
cutout "${WORK}/out/menu.png" "${MENU_X}" "${MENU_Y}" "${MENU_W}" "${MENU_H}" "${MENU_R}" "${WORK}/menu.png"
cutout "${WORK}/out/osd.png" "${OSD_X}" "${OSD_Y}" "${OSD_W}" "${OSD_H}" "${OSD_R}" "${WORK}/osd.png"

# -shadow grows the image by 2 x blur on each side.
SHADOW=$((BLUR * 2))
W=$((MENU_W + 2 * PAD))
H=$((MENU_H + GAP + OSD_H + 2 * PAD))
# Background: a plain patch of the wallpaper, at full resolution.
magick "${WORK}/wall.png" -crop "${W}x${H}+$((50 * SCALE))+$((32 * SCALE))" +repage \
    "${WORK}/menu.png" -geometry "+$((PAD - SHADOW))+$((PAD - SHADOW))" -compose over -composite \
    "${WORK}/osd.png" -geometry "+$((PAD + (MENU_W - OSD_W) / 2 - SHADOW))+$((PAD + MENU_H + GAP - SHADOW))" \
    -compose over -composite "${DOCS}/screenshot.png"

# The preferences window at its logical size, as it looks at scale 1.
magick "${WORK}/out/prefs.png" -resize "$((100 / SCALE))%" "${DOCS}/preferences.png"

echo ""
for f in screenshot.png preferences.png; do
    echo "Updated docs/${f} ($(magick identify -format '%wx%h' "${DOCS}/${f}"))"
done
