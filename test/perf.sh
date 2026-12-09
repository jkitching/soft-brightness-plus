#!/usr/bin/env bash
# Dimming performance bench: runs test/e2e/perf-bench.sh in the e2e
# container and summarises the results per scenario (mean of the repeats).
#
# Usage: GNOME_VERSION=51 test/perf.sh
#   MONITORS="1920x1080 2560x1440"  virtual monitors (default one 1080p)
#   SECONDS_PER_RUN=5 REPEATS=3
#   KINDS="idle motion clip"         which runs per scenario
#   CLIENT=1                         keep an animated window open
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GNOME_VERSION="${GNOME_VERSION:-51}"
IMAGE="sbp-e2e-env-gnome${GNOME_VERSION}"
ZIP="${REPO_ROOT}/build/extension.zip"
OUT="$(mktemp)"
trap 'rm -f "${OUT}" "${OUT}.log"' EXIT

docker image inspect "${IMAGE}" >/dev/null 2>&1 || \
    docker build -t "${IMAGE}" --build-arg "GNOME_VERSION=${GNOME_VERSION}" \
        -f "${REPO_ROOT}/test/e2e/Dockerfile.fedora" "${REPO_ROOT}/test/e2e/" --quiet

# No network: GNOME Shell would otherwise update the extension from e.g.o.
timeout --kill-after=30 900 docker run --rm --name "sbp-e2e-perf-gnome${GNOME_VERSION}-$$" \
    --network none \
    -e "SECONDS_PER_RUN=${SECONDS_PER_RUN:-5}" -e "REPEATS=${REPEATS:-3}" \
    -e "MONITORS=${MONITORS:-1920x1080}" -e "PERF_LOG_LINES=${PERF_LOG_LINES:-0}" -e "EXTRA_SCENARIOS=${EXTRA_SCENARIOS:-}" -e "KINDS=${KINDS:-idle motion clip}" -e "CLIENT=${CLIENT:-}" \
    ${PERF_OUT:+-v "${PERF_OUT}:/out"} -v "${ZIP}:/ext.zip:ro" -v "${REPO_ROOT}/test/e2e:/e2e:ro" \
    "${IMAGE}" /e2e/perf-bench.sh 2>"${OUT}.log" | tee "${OUT}" | grep -v '^RESULT' || true
grep -E 'sbp-perf|JS ERROR' "${OUT}.log" | head -20 || true

python3 - "${OUT}" <<'PY'
import json, sys
from collections import defaultdict
runs = defaultdict(list)
for line in open(sys.argv[1]):
    if line.startswith('RESULT '):
        _, name, kind, js = line.split(' ', 3)
        runs[(name, kind)].append(json.loads(js))
cols = ['frames', 'fullFrames', 'paintedMpx', 'cpuMs', 'paintMs', 'cloneFrames', 'cloneLagFrames', 'cloneLagPx', 'motions', 'posInvalidated', 'visChanged', 'cursorChanged']
print(f"{'scenario':<18}{'kind':<7}" + ''.join(f'{c[:9]:>10}' for c in cols))
for (name, kind), rs in runs.items():
    def mean(k):
        if k == 'paintedMpx':
            return sum(r['paintedPx'] for r in rs) / len(rs) / 1e6
        return sum(r[k] for r in rs) / len(rs)
    print(f'{name:<18}{kind:<7}' + ''.join(f'{mean(c):>10.1f}' for c in cols))
PY
