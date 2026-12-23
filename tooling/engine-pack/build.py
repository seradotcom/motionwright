#!/usr/bin/env python3
"""Build the pack an installed application downloads to prepare its engine.

A recipe names the archives that come straight from their official address, each
pinned by its digest. This tool puts those together with the scene runner and its
Node packages, seals the result, and writes:

  <out>/<engine>.json    the description that ships with the application
  <out>/parts/<sha256>   the parts that have no official archive of their own

It publishes nothing. The part named "entry" is small and ships with the
application; the others need the address given with --address.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile

SOURCE = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
SCHEMA = "motionwright.engine-pack/1"
SHIPPED = "entry"
FETCH_SECONDS = 600
# Notes for people reading the packages' source; nothing loads them.
UNUSED = re.compile(r"\.map$|\.d\.[cm]?ts$")


def require(value, message):
    if not value:
        raise ValueError(message)


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def fetch(part: dict, cache: Path) -> Path:
    archive = cache / part["sha256"]
    if not archive.exists():
        partial = archive.with_suffix(".partial")
        with urllib.request.urlopen(part["url"], timeout=FETCH_SECONDS) as answer, partial.open("wb") as stream:
            shutil.copyfileobj(answer, stream)
        partial.replace(archive)
    if digest(archive) != part["sha256"]:
        archive.unlink()
        raise ValueError(f"{part['name']} is not the pinned archive")
    return archive


def contents(archive: Path, kind: str):
    """Every plain file of an archive, as the application reads it."""
    if kind == "zip":
        with zipfile.ZipFile(archive) as source:
            for entry in source.infolist():
                if not entry.is_dir():
                    yield entry.filename, source.open(entry)
    else:
        with tarfile.open(archive, "r:gz") as source:
            for entry in source:
                if entry.isfile():
                    yield entry.name.removeprefix("./"), source.extractfile(entry)


def destination(part: dict, name: str) -> str | None:
    for take in part["take"]:
        if take["from"] in ("", name) or take["from"].endswith("/"):
            if take["to"].endswith("/") and name.startswith(take["from"]):
                return take["to"] + name[len(take["from"]):]
            if take["from"] == name:
                return take["to"]
    return None


def unpack(part: dict, archive: Path, folder: Path) -> list[str]:
    files, total = [], 0
    for name, stream in contents(archive, part["format"]):
        place = destination(part, name)
        if place is None:
            continue
        path = folder / place
        require(path.resolve().is_relative_to(folder), f"{part['name']} leaves its folder")
        path.parent.mkdir(parents=True, exist_ok=True)
        with stream, path.open("xb") as output:
            shutil.copyfileobj(stream, output)
        path.chmod(0o755 if place in part["programs"] else 0o644)
        files.append(place)
        total += path.stat().st_size
    require(files, f"{part['name']} brought nothing")
    require(set(part["programs"]) <= set(files), f"{part['name']} lacks a program")
    part.update(bytes=archive.stat().st_size, unpacked_bytes=total)
    return files


def pack(name: str, root: str, files: list[str], folder: Path, parts: Path, address: str | None) -> dict:
    """The same files make the same archive, so an unchanged part keeps its digest."""
    written = io.BytesIO()
    with zipfile.ZipFile(written, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as output:
        for file in sorted(files):
            entry = zipfile.ZipInfo(file.removeprefix(root), (2020, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            output.writestr(entry, (folder / file).read_bytes())
    raw = written.getvalue()
    sha256 = hashlib.sha256(raw).hexdigest()
    (parts / sha256).write_bytes(raw)
    part = {"name": name}
    if address and name != SHIPPED:
        part["url"] = address.rstrip("/") + "/" + sha256
    return part | {
        "format": "zip", "sha256": sha256, "bytes": len(raw),
        "unpacked_bytes": sum((folder / file).stat().st_size for file in files),
        "take": [{"from": "", "to": root}],
    }


def run(command: list, folder: Path) -> str:
    done = subprocess.run([str(word) for word in command], cwd=folder, check=True, text=True,
                          stdout=subprocess.PIPE, stdin=subprocess.DEVNULL)
    return done.stdout


def first_line(program: Path, flag: str, folder: Path) -> str:
    return run([program, flag], folder).splitlines()[0].strip()


def build(recipe: dict, node: Path | None, out: Path, cache: Path, address: str | None) -> dict:
    folder, parts = out / "engine", out / "parts"
    folder.mkdir(parents=True)
    parts.mkdir()
    cache.mkdir(parents=True, exist_ok=True)
    folder, windows = folder.resolve(), recipe["platform"].startswith("windows")
    runtime, tool = folder / "runtime", folder / "tools" / ("node.exe" if windows else "node")

    described, placed = [], set()
    for part in recipe["official"]:
        placed.update(unpack(part, fetch(part, cache), folder))
        described.append(part)
    if node:
        require(not tool.exists(), "the recipe already brings Node")
        tool.parent.mkdir(exist_ok=True)
        shutil.copyfile(node, tool)
        tool.chmod(0o755)
    require(tool.is_file(), "this platform needs --node")

    shutil.copyfile(SOURCE / "tooling/hyperframes/package.json", runtime / "package.json")
    shutil.copyfile(HERE / "package-lock.json", runtime / "package-lock.json")
    npm = shutil.which("npm")
    require(npm, "npm is required")
    run([npm, "ci", "--omit=dev", "--ignore-scripts", "--bin-links=false", "--no-audit", "--no-fund",
         "--loglevel=error", "--registry=https://registry.npmjs.org"], runtime)
    (runtime / "node_modules/.package-lock.json").unlink(missing_ok=True)
    for path in list((runtime / "node_modules").rglob("*")):
        if path.is_file() and UNUSED.search(path.name):
            path.unlink()
    for path in sorted((runtime / "node_modules").rglob("*"), reverse=True):
        if path.is_dir() and not any(path.iterdir()):
            path.rmdir()
    for name in ("semwright-hyperframes-runner.mjs", "motionwright-web-cut.mjs"):
        shutil.copyfile(SOURCE / "native/hyperframes" / name, runtime / name)
    (runtime / "origin").mkdir()
    shutil.copyfile(SOURCE / "tooling/hyperframes/fixtures/hyperframes-0.8.181-original.json",
                    runtime / "origin/hyperframes-0.8.181.json")
    seal = [tool, SOURCE / "tooling/hyperframes/prepare-runtime.mjs", "--runtime", runtime]
    for name, flag in (("browser", "--version"), ("ffmpeg", "-version"), ("ffprobe", "-version")):
        seal += [f"--{name}", recipe[name], f"--{name}-version", first_line(runtime / recipe[name], flag, folder)]
    print(run(seal, folder).strip())

    ours: dict[str, list[str]] = {"modules": [], SHIPPED: []}
    for path in folder.rglob("*"):
        file = path.relative_to(folder).as_posix()
        if path.is_file() and file not in placed and path != tool:
            ours["modules" if file.startswith("runtime/node_modules/") else SHIPPED].append(file)
    described.append(pack("modules", "runtime/node_modules/", ours["modules"], folder, parts, address))
    if node:
        described.append(pack("node", "tools/", [tool.relative_to(folder).as_posix()], folder, parts, address)
                         | {"programs": [tool.relative_to(folder).as_posix()]})
    described.append(pack(SHIPPED, "runtime/", ours[SHIPPED], folder, parts, address))

    result = {"schema": SCHEMA, "engine": recipe["engine"], "version": recipe["version"],
              "platform": recipe["platform"], "parts": described}
    (out / f"{recipe['engine']}.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8", newline="\n")
    return {part["name"]: {key: part[key] for key in ("sha256", "bytes", "unpacked_bytes")} for part in described}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--recipe", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True, help="a folder that does not exist yet")
    parser.add_argument("--cache", type=Path, required=True, help="where official archives are kept between runs")
    parser.add_argument("--node", type=Path, help="the Node program, when the recipe brings none")
    parser.add_argument("--address", help="https folder the application downloads our own parts from")
    args = parser.parse_args()
    try:
        require(not args.out.exists(), "the output folder already exists")
        require(args.address is None or args.address.startswith("https://"), "--address must be https")
        recipe = json.loads(args.recipe.read_text(encoding="utf-8"))
        node = args.node.resolve() if args.node else None
        print(json.dumps(build(recipe, node, args.out.resolve(), args.cache.resolve(), args.address), indent=2))
        return 0
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        print(f"The pack was not built: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
