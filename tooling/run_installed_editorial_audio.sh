#!/usr/bin/env bash
# Execute against the authenticated unsigned Linux candidate in a new isolated profile.
set -euo pipefail
umask 077

if [[ $# != 3 ]]; then
  echo "usage: run_installed_editorial_audio.sh <official zip> <candidate checkout> <new output directory>" >&2
  exit 2
fi

archive="$(realpath -e -- "$1")"
checkout="$(realpath -e -- "$2")"
output="$(realpath -m -- "$3")"
tools="$(cd -- "$(dirname -- "$0")" && pwd -P)"
source_sha=a7aeb4d71ab792793ae858d5957976b54bed83a3
sdk_sha=d0544270fc31fddc570e6f2ae25e14c49e87f02f
appimage_sha=3a7af14ebc25ade55a6b1ddab8a415e582cb7035e696114c2230e9abb2a40250
binary_sha=4cfdc8e73e2e831132ce0211dc0486760e60d80aae96290acf6aa3f811933713
archive_sha=701e21922da2811e593ea42fcdcce097a146e7784497b5335a2d970973bdaa39
test "$(git -C "$checkout" rev-parse HEAD)" = "$source_sha"
test -z "$(git -C "$checkout" --no-optional-locks status --porcelain --untracked-files=no)"
test -f "$archive"
[[ "$output" != "$checkout" && "$output" != "$checkout/"* ]]
test "$(stat -c '%s' -- "$archive")" = 215460295
test "$(sha256sum -- "$archive" | cut -d ' ' -f 1)" = "$archive_sha"
/usr/bin/python3 -B - "$checkout/SOURCE_LOCK.json" "$sdk_sha" <<'PY_LOCK'
import json, sys
with open(sys.argv[1], encoding="utf-8") as file:
    lock = json.load(file)
if lock["dependencies"]["semwright"]["revision"] != sys.argv[2]:
    raise SystemExit("Candidate SDK pin does not match the authenticated build")
PY_LOCK

mkdir -- "$output"
package="$output/Motionwright_0.1.0_amd64.AppImage"
/usr/bin/python3 -B - "$archive" "$package" <<'PY_PACKAGE'
from pathlib import Path, PurePosixPath
import shutil
import sys
import zipfile
with zipfile.ZipFile(sys.argv[1]) as archive:
    members = [
        entry for entry in archive.infolist()
        if PurePosixPath(entry.filename).name == "Motionwright_0.1.0_amd64.AppImage"
    ]
    if len(members) != 1 or members[0].file_size != 187111928:
        raise SystemExit("Exactly one size-bound AppImage member is required")
    with archive.open(members[0]) as source, Path(sys.argv[2]).open("xb") as out:
        shutil.copyfileobj(source, out, 1024 * 1024)
PY_PACKAGE
test "$(sha256sum -- "$package" | cut -d ' ' -f 1)" = "$appimage_sha"
chmod u+x -- "$package"
(
  cd -- "$output"
  "$package" --appimage-extract >appimage-extraction.original.log
)
binary="$output/squashfs-root/usr/bin/motionwright-desktop"
test -f "$binary" && test -x "$binary" && test ! -L "$binary"
test "$(stat -c '%s' -- "$binary")" = 90632064
test "$(sha256sum -- "$binary" | cut -d ' ' -f 1)" = "$binary_sha"

export PYTHONPATH="$checkout/tooling"
export GTK_A11Y=always
export NO_AT_BRIDGE=0
unset MOTIONWRIGHT_SEMWRIGHT_CONNECTION
xvfb-run -a -s '-screen 0 1440x940x24' dbus-run-session -- \
  /usr/bin/python3 -B -s "$tools/observe_installed_editorial_audio.py" \
  --app-run "$output/squashfs-root/AppRun" --binary "$binary" \
  --binary-sha256 "$binary_sha" --candidate-checkout "$checkout" --source-sha "$source_sha" \
  --scratch "$output/profile" --evidence "$output/observations" \
  --result "$output/readback.original.json" \
  >"$output/readback.stdout.original.log" 2>"$output/readback.stderr.original.log"
test "$(sha256sum -- "$package" | cut -d ' ' -f 1)" = "$appimage_sha"
test "$(sha256sum -- "$binary" | cut -d ' ' -f 1)" = "$binary_sha"
