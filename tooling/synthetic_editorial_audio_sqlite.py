"""Read only the closed synthetic SQLite snapshot for the no-voice scenario."""

import argparse
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
from uuid import UUID

SCRIPT = "This is an authored script without a recorded take."
MAX_DB = 32 * 1024 * 1024
MAX_DOCUMENT = 2 * 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unchanged_snapshot(path):
    wal = path.with_name(path.name + "-wal")
    require(not wal.is_symlink() and (not wal.exists() or (
        wal.is_file() and wal.stat().st_size == 0
    )), "a live or unsafe WAL cannot be admitted")
    journal = path.with_name(path.name + "-journal")
    require(not journal.exists() and not journal.is_symlink(),
            "a rollback journal cannot be admitted")
    before = path.stat()
    require(path.is_file() and 0 < before.st_size <= MAX_DB,
            "snapshot must be one bounded regular database")
    with path.open("rb") as input_file:
        digest = hashlib.sha256(input_file.read(MAX_DB + 1)).hexdigest()
    after = path.stat()
    identity = (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns)
    require(identity == (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns),
            "snapshot file changed while hashing")
    return identity, digest


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "stored JSON contains duplicate fields")
        result[key] = value
    return result


def check_closed_project(database, *, project_id, generation, revision):
    require(type(revision) is int and revision >= 0, "expected revision must be nonnegative")
    path = Path(database).absolute()
    require(not path.is_symlink() and path == path.resolve(strict=True),
            "snapshot path must identify a direct, regular file")
    original = unchanged_snapshot(path)
    expected = (str(project_id), str(generation), revision)
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        require(db.execute("PRAGMA quick_check(1)").fetchone() == ("ok",),
                "closed SQLite failed its integrity check")
        rows = db.execute(
            "SELECT id,generation,revision,CASE WHEN length(CAST(document_json AS BLOB)) "
            "<=? THEN document_json ELSE NULL END FROM projects ORDER BY id LIMIT 2",
            (MAX_DOCUMENT,),
        ).fetchall()
        require(len(rows) == 1 and rows[0][:3] == expected,
                "snapshot does not contain the one expected project identity")
        raw = rows[0][3]
        require(isinstance(raw, str) and bool(raw), "stored project exceeds its document budget")
        document = json.loads(raw, object_pairs_hook=unique_fields)
        require(isinstance(document, dict) and (
            document.get("id"), document.get("generation"), document.get("revision")
        ) == expected and type(document.get("revision")) is int,
                "document disagrees with the recorded project identity")
        audio = document["audio"]
        require(audio["active_voice_track_id"] is None
                and all(audio[key] == [] for key in ("voice_tracks", "transcript", "cues")),
                "snapshot contains a measured take, voice tracks, transcript or cues")
        assets = document["assets"]
        require(isinstance(assets, list) and all(isinstance(asset.get("media_type"), str)
                and not asset["media_type"].startswith("audio/") for asset in assets),
                "snapshot contains an audio asset or an invalid asset descriptor")
        script = document["narrative"]["editing"]["script"]
        script_digest = hashlib.sha256(SCRIPT.encode("utf-8")).hexdigest()
        require(script["text"] == SCRIPT and script["sha256"] == script_digest,
                "saved editorial text or its original digest does not match the scenario")
        require(db.execute("SELECT 1 FROM production_receipts LIMIT 1").fetchone() is None,
                "a Native receipt exists for this no-production scenario")
    require(original == unchanged_snapshot(path), "snapshot changed during the observation")
    return {
        "scope": "closed_sqlite_observation_only",
        "project_id": expected[0], "generation": expected[1], "revision": revision,
        "database_sha256": original[1], "database_bytes": original[0][2],
        "editorial_script_sha256": script_digest, "document_sha256": hashlib.sha256(
            raw.encode("utf-8"),
        ).hexdigest(),
        "voice_tracks": 0, "transcript_segments": 0, "cues": 0, "native_receipts": 0,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True, type=Path)
    parser.add_argument("--project-id", required=True, type=UUID)
    parser.add_argument("--generation", required=True, type=UUID)
    parser.add_argument("--revision", required=True, type=int)
    args = parser.parse_args()
    try:
        report = check_closed_project(args.database, project_id=args.project_id,
                                      generation=args.generation, revision=args.revision)
    except (OSError, ValueError, TypeError, AttributeError, KeyError, sqlite3.Error) as error:
        parser.exit(1, "SQLite observation failed: " + str(error) + "\n")
    print(json.dumps(report, sort_keys=True))


if __name__ == "__main__":
    main()
