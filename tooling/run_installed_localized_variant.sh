#!/usr/bin/env bash
# Extract and observe only the authenticated original candidate.
set -euo pipefail
umask 077
test "$#" -eq 3
test "${GITHUB_ACTIONS}:${RUNNER_ENVIRONMENT}:${GITHUB_RUN_ATTEMPT}" = 'true:github-hosted:1'

archive="$(realpath -e -- "$1")"
checkout="$(realpath -e -- "$2")"
output="$(realpath -m -- "$3")"
tools="$(cd -- "$(dirname -- "$0")" && pwd -P)"
source_sha=533945d81d92fef1a09b9afb7b954c874dfa0856
runtime_sha=d0544270fc31fddc570e6f2ae25e14c49e87f02f
[[ "$archive" = "$RUNNER_TEMP/"* && "$output" = "$RUNNER_TEMP/"* ]]
test "$(git -C "$checkout" rev-parse HEAD)" = "$source_sha"
test -z "$(git -C "$checkout" --no-optional-locks status --porcelain)"
mkdir -- "$output"
package="$output/Motionwright_0.1.0_amd64.AppImage"
/usr/bin/python3 -B - "$archive" "$checkout" "$package" "$runtime_sha" <<'PY_PACKAGE'
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import sys
import zipfile

archive, checkout, package = map(Path, sys.argv[1:4])
if json.loads((checkout / "SOURCE_LOCK.json").read_bytes())["dependencies"]["semwright"]["revision"] != sys.argv[4]:
    raise SystemExit("The original candidate does not carry the admitted SDK")

def check(path, size, sha):
    with path.open("rb") as stream:
        if path.stat().st_size != size or hashlib.file_digest(stream, "sha256").hexdigest() != sha:
            raise SystemExit("The retained archive or AppImage differs from its original")

check(archive, 215469416, "62ebc1dafbe5bf336c9e7ee3895090fb15584b0e3859062e5673fc8fa1c094b1")
with zipfile.ZipFile(archive) as bundle:
    matches = [item for item in bundle.infolist() if PurePosixPath(item.filename).name == package.name]
    if len(matches) != 1 or matches[0].file_size != 187099640:
        raise SystemExit("The exact AppImage member could not be selected")
    with bundle.open(matches[0]) as source, package.open("xb") as target:
        shutil.copyfileobj(source, target, 1024 * 1024)
check(package, 187099640, "d6ec662e4152c1845ba7694d668bea5a1a79483f7928a1b662814240899d3c91")
PY_PACKAGE

chmod u+x -- "$package"
(cd -- "$output" && "$package" --appimage-extract >extraction.original.log)
export PYTHONPATH="$checkout/tooling"
export GTK_A11Y=always
export NO_AT_BRIDGE=0
unset MOTIONWRIGHT_SEMWRIGHT_CONNECTION
xvfb-run -a -s '-screen 0 1440x940x24' dbus-run-session -- \
  /usr/bin/python3 -B -s "$tools/observe_installed_variant.py" \
  --app-run "$output/squashfs-root/AppRun" \
  --binary "$output/squashfs-root/usr/bin/motionwright-desktop" \
  --candidate-checkout "$checkout" --scratch "$output/session" \
  >"$output/observer.stdout.original.log" 2>"$output/observer.stderr.original.log"
