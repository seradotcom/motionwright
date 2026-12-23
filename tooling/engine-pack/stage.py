#!/usr/bin/env python3
"""Put together the engine/ folder that travels with the application.

It takes the pack made by build.py and the programs already compiled for this
platform, and writes:

  <out>/                 the programs, the description and the parts without an address
  <out>.tauri.json       the build configuration that ships that folder as engine/

Build the application with `tauri build --config <out>.tauri.json`. The folder
is also what a copy of the application without an installer needs beside it.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import shutil
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build import SCHEMA, digest, require

PROGRAMS = {
    "windows": ("semwrightd.exe", "semwright.exe", "semwright-hyperframes-driver.exe"),
    "linux": ("semwrightd", "semwright", "semwright-hyperframes-driver", "semwright-sandbox"),
}


def find(name: str, folders: list[Path]) -> Path:
    for folder in folders:
        if (folder / name).is_file():
            return folder / name
    raise ValueError(f"{name} is in none of the --programs folders")


def stage(pack: Path, programs: list[Path], out: Path) -> dict:
    [description] = pack.glob("*.json")
    described = json.loads(description.read_text(encoding="utf-8"))
    require(described["schema"] == SCHEMA, "this is not an engine pack")
    system = described["platform"].partition("-")[0]
    require(system in PROGRAMS, f"there are no programs for {described['platform']}")

    carried = {description.name: description}
    carried |= {name: find(name, programs) for name in PROGRAMS[system]}
    for part in described["parts"]:
        if "url" not in part:
            path = pack / "parts" / part["sha256"]
            require(path.is_file() and digest(path) == part["sha256"], f"{part['name']} is missing or changed")
            carried[f"parts/{part['sha256']}"] = path

    (out / "parts").mkdir(parents=True)
    for name, path in carried.items():
        shutil.copy(path, out / name)
    configuration = {"bundle": {"resources": {f"{out.as_posix()}/": "engine/"}}}
    out.with_name(out.name + ".tauri.json").write_text(
        json.dumps(configuration, indent=2) + "\n", encoding="utf-8", newline="\n")
    return {name: (out / name).stat().st_size for name in carried}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pack", type=Path, required=True, help="what build.py wrote")
    parser.add_argument("--programs", type=Path, required=True, action="append", help="a folder with compiled programs")
    parser.add_argument("--out", type=Path, required=True, help="a folder that does not exist yet")
    args = parser.parse_args()
    try:
        require(not args.out.exists(), "the output folder already exists")
        print(json.dumps(stage(args.pack.resolve(), args.programs, args.out.resolve()), indent=2))
        return 0
    except (OSError, ValueError, KeyError) as error:
        print(f"The folder was not put together: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
