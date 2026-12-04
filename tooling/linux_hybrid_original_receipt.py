"""Read durable original MP4 receipt pairs without production authority."""
from __future__ import annotations

from contextlib import closing
from dataclasses import dataclass
import json
from pathlib import Path, PurePosixPath
import re
import sqlite3
import uuid

from source_checkout_observation import regular_file

COMMAND = "driver.mlt-video.av.mux"
CONTEXT = "motionwright.original-hybrid-media-reopen/1"
MAX_MASTER_BYTES = 32 * 1024 * 1024
LARGE_MASTER_CONTEXT = "motionwright.original-media-reopen/1"
LARGE_MASTER_MIN_BYTES = 16 * 1024 * 1024
LARGE_MASTER_MAX_BYTES = 1024 * 1024 * 1024
SHA256 = re.compile(r"[0-9a-f]{64}")


@dataclass(frozen=True)
class Source:
    project: str
    generation: str
    revision: int
    deliverable: str


@dataclass(frozen=True)
class Master:
    id: str
    request_id: str
    sha256: str
    size: int
    path: Path


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def canonical_uuid(text: str) -> str:
    parsed = uuid.UUID(text)
    require(parsed.int != 0 and str(parsed) == text, "invalid installed AAC31 identity")
    return text


def _validate_database(database: Path, source: Source) -> None:
    canonical_uuid(source.project)
    canonical_uuid(source.generation)
    canonical_uuid(source.deliverable)
    require(type(source.revision) is int and source.revision >= 0, "invalid saved revision")
    require(database.is_absolute() and database == database.resolve(strict=True)
            and database.is_file(), "expected the installed profile database")


def rows(database: Path, source: Source) -> list[sqlite3.Row]:
    _validate_database(database, source)
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        return db.execute(
            "SELECT receipt_id, request_id, request_sha256, stage, payload_json "
            "FROM production_receipts WHERE project_id = ? AND generation = ? "
            "AND revision = ? AND command = ? LIMIT 3",
            (source.project, source.generation, source.revision, COMMAND)
        ).fetchall()


def original_master(database: Path, source: Source, output: Path) -> Master:
    """Bind one dispatch and its completed original to the file on disk."""
    return _original_pair(rows(database, source), source, output)


def _original_pair(records, source, output, *, large=False) -> Master:
    case = "large master" if large else "AAC31"
    dispatch = [row for row in records if row["stage"] == "dispatching"]
    completed = [row for row in records if row["stage"] == "completed"]
    require(len(records) == 2 and len(dispatch) == len(completed) == 1,
            f"expected one original completed {case} mux")
    begin, end = dispatch[0], completed[0]
    require(begin["request_id"] == end["request_id"]
            and begin["request_sha256"] == end["request_sha256"]
            and SHA256.fullmatch(end["request_sha256"]) is not None,
            f"{case} dispatch and terminal identity differ")
    provenance = json.loads(end["payload_json"])
    original = provenance["original_media_reopen"]
    contexts = (CONTEXT, LARGE_MASTER_CONTEXT) if large else (CONTEXT,)
    require(original == json.loads(begin["payload_json"])["original_media_reopen"]
            and original["schema"] in contexts
            and original["deliverable_id"] == source.deliverable,
            f"{case} receipt refers to another saved delivery")
    args = original["args"]
    clock = tuple(args[key] for key in ("frame_count", "fps_num", "fps_den", "sample_rate", "channels"))
    if large:
        require(all(type(value) is int and 0 < value <= 2**32 - 1 for value in clock)
                and clock[3:] == (48_000, 2), "invalid large master clock")
    else:
        require(clock == (31, 30, 1, 48_000, 2), "AAC31 mux receipt has the wrong clock")
    result = provenance["result"]
    execution = result["execution"]
    require(result["provenance_checked"] is True and execution["dry_run"] is False
            and execution["provenance"]["provider"] == "driver:mlt-video",
            f"{case} completion does not prove real MLT execution")
    artifact = result["data"]["artifact"]
    rel = PurePosixPath(artifact["path"])
    require(str(rel) == artifact["path"] == args["output_path"]
            and not rel.is_absolute() and ".." not in rel.parts
            and not any(character in str(rel) for character in (":", "\\"))
            and rel.suffix == ".mp4" and artifact["root"] == "output",
            f"{case} receipt points outside its scoped output")
    parent = output.resolve(strict=True)
    path = parent.joinpath(*rel.parts)
    require(output == parent and path == path.resolve(strict=True)
            and path.is_relative_to(parent), f"{case} original path changed")
    maximum = LARGE_MASTER_MAX_BYTES if original["schema"] == LARGE_MASTER_CONTEXT else MAX_MASTER_BYTES
    if large:
        require(result["data"]["profile"] == "h264-aac-mp4"
                and type(artifact["bytes"]) is int
                and LARGE_MASTER_MIN_BYTES < artifact["bytes"] <= maximum,
                "receipt does not identify a large original H.264/AAC MP4")
    observed = regular_file(path, maximum)
    digest = observed["sha256"]
    require(digest == artifact["sha256"] and observed["bytes"] == artifact["bytes"],
            f"{case} MP4 differs from the retained owner original")
    return Master(canonical_uuid(end["receipt_id"]), end["request_id"],
                  digest, observed["bytes"], path)


def retained_large_master(database: Path, source: Source, output: Path, *,
                          receipt_id: str, sha256: str, size: int) -> tuple[Master, tuple]:
    """Read the explicitly selected pair and bind both rows to the admitted file.

    The caller supplies the independently admitted identity. Discovery and
    current production authority still belong to the installed application.
    """
    canonical_uuid(receipt_id)
    require(SHA256.fullmatch(sha256) is not None
            and type(size) is int and LARGE_MASTER_MIN_BYTES < size <= LARGE_MASTER_MAX_BYTES,
            "invalid admitted large master identity")
    _validate_database(database, source)
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        records = db.execute(
            """WITH selected AS (
                SELECT project_id, request_id FROM production_receipts
                WHERE project_id = ? AND generation = ? AND revision = ?
                  AND command = ? AND receipt_id = ? AND stage = 'completed'
            )
            SELECT r.receipt_id, r.request_id, r.request_sha256, r.stage,
                   CASE WHEN length(CAST(r.payload_json AS BLOB)) <= 1048576
                        THEN r.payload_json END AS payload_json,
                   o.sequence, r.generation, r.revision, r.command
            FROM selected
            JOIN production_receipts AS r
              ON r.project_id = selected.project_id AND r.request_id = selected.request_id
            LEFT JOIN production_receipt_order AS o
              ON o.receipt_id = r.receipt_id AND o.project_id = r.project_id
            ORDER BY o.sequence LIMIT 3""",
            (source.project, source.generation, source.revision, COMMAND, receipt_id),
        ).fetchall()
    require(all(type(row["sequence"]) is int and row["sequence"] > 0 for row in records),
            "invalid large master receipt commit order")
    if len(records) == 2:
        begin, end = records
        require(begin["stage"] == "dispatching" and end["stage"] == "completed"
                and begin["sequence"] < end["sequence"],
                "large master receipts are out of commit order")
        require(all((row["generation"], row["revision"], row["command"])
                    == (source.generation, source.revision, COMMAND) for row in records),
                "large master receipt scope changed")
    require(all(row["payload_json"] is not None for row in records), "oversized large master receipt")
    master = _original_pair(records, source, output, large=True)
    require((master.id, master.sha256, master.size) == (receipt_id, sha256, size),
            "large master differs from the admitted receipt or bytes")
    return master, tuple(tuple(row) for row in records)
