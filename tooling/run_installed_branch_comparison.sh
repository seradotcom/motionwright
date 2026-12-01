#!/usr/bin/env bash
# Observe only the original AppImage bound to the selected package run.
set -euo pipefail
umask 077

if [[ $# != 4 ]]; then
  echo "usage: run_installed_branch_comparison.sh <official zip> <candidate checkout> <package identity json> <new output directory>" >&2
  exit 2
fi

archive="$(realpath -e -- "$1")"
checkout="$(realpath -e -- "$2")"
identity="$(realpath -e -- "$3")"
output="$(realpath -m -- "$4")"
tools="$(cd -- "$(dirname -- "$0")" && pwd -P)"
source_sha=ccda66a85952ff44d8d5a3fd59cf86234af5c595
sdk_sha=d0544270fc31fddc570e6f2ae25e14c49e87f02f
test "$GITHUB_ACTIONS:$GITHUB_RUN_ATTEMPT" = "true:1"
test "$(git -C "$checkout" rev-parse HEAD)" = "$source_sha"
test -z "$(git -C "$checkout" --no-optional-locks status --porcelain)"
[[ "$output" != "$checkout" && "$output" != "$checkout/"* ]]
mkdir -- "$output"
package="$output/Motionwright_0.1.0_amd64.AppImage"
/usr/bin/python3 -B - "$archive" "$checkout" "$identity" "$package" "$source_sha" "$sdk_sha" <<'PY_PACKAGE'
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import sys
import zipfile

archive, repo, identity, package = map(Path, sys.argv[1:5])
source, sdk = sys.argv[5:]
expected = json.loads(identity.read_text(encoding="utf-8"))
if expected["source_revision"] != source or expected["run_id"] != 46579721540 or expected["attempt"] != 1:
    raise SystemExit("Unexpected source, package run or attempt")
lock = json.loads((repo / "SOURCE_LOCK.json").read_text(encoding="utf-8"))
if lock["dependencies"]["semwright"]["revision"] != sdk:
    raise SystemExit("The candidate SDK pin differs from the retained build")

def check(path, record):
    with path.open("rb") as stream:
        actual = {"bytes": path.stat().st_size, "sha256": hashlib.file_digest(stream, "sha256").hexdigest()}
    if actual != record:
        raise SystemExit("Size or digest mismatch for " + path.name)

check(archive, expected["zip"])
with zipfile.ZipFile(archive) as bundle:
    members = [entry for entry in bundle.infolist() if PurePosixPath(entry.filename).name == package.name]
    if len(members) != 1 or members[0].file_size != expected["appimage"]["bytes"]:
        raise SystemExit("Expected one size-bound AppImage member")
    with bundle.open(members[0]) as source, package.open("xb") as out:
        shutil.copyfileobj(source, out, 1024 * 1024)
check(package, expected["appimage"])
PY_PACKAGE

chmod u+x -- "$package"
(
  cd -- "$output"
  "$package" --appimage-extract >appimage-extraction.original.log
)
binary="$output/squashfs-root/usr/bin/motionwright-desktop"
test -f "$binary" && test -x "$binary" && test ! -L "$binary"
binary_sha="$(sha256sum -- "$binary" | cut -d ' ' -f 1)"
/usr/bin/python3 -B - "$identity" "$(stat -c '%s' -- "$binary")" "$binary_sha" <<'PY_BINARY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as source:
    expected = json.load(source)["desktop"]
if expected != {"bytes": int(sys.argv[2]), "sha256": sys.argv[3]}:
    raise SystemExit("Executable size or digest differs from the candidate")
PY_BINARY

export PYTHONPATH="$checkout/tooling"
export GTK_A11Y=always
export NO_AT_BRIDGE=0
unset MOTIONWRIGHT_SEMWRIGHT_CONNECTION
xvfb-run -a -s '-screen 0 1440x940x24' dbus-run-session -- \
  /usr/bin/python3 -B -s "$tools/observe_installed_branch_comparison.py" \
  --app-run "$output/squashfs-root/AppRun" --binary "$binary" \
  --binary-sha256 "$binary_sha" --candidate-checkout "$checkout" --source-sha "$source_sha" \
  --scratch "$output/profile" --evidence "$output/observations" \
  --result "$output/readback.original.json" \
  >"$output/readback.stdout.original.log" 2>"$output/readback.stderr.original.log"

test "$(sha256sum -- "$binary" | cut -d ' ' -f 1)" = "$binary_sha"
