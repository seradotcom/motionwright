#!/usr/bin/env python3
"""Prepare one synthetic point cue with existing source-only application commands."""

import argparse
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import select
import sqlite3
import struct
import subprocess
import sys
import time
import uuid
import wave


CANDIDATE = "874704d1f422c7e730a5d1c2a0cc587269368bf4"
SDK = "d0544270fc31fddc570e6f2ae25e14c49e87f02f"
TIME = {"num": "1", "den": "8"}
RATE = {"num": 30, "den": 1}
SAMPLE_RATE = 48_000
FRAME_COUNT = 60
MAX_REPLY = 2 * 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write_tone(path):
    tone = b"".join(struct.pack("<hh", v, v)
                    for v in (1300 if i % 48 < 24 else -1300 for i in range(480)))
    silence = bytes(6000 * 4)
    tail = bytes((2 * SAMPLE_RATE - 6480) * 4)
    with path.open("xb") as stream, wave.open(stream, "wb") as output:
        output.setparams((2, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
        output.writeframes(silence + tone + tail)


def verify_film(film, native_id):
    roster = film["cues"]
    require(roster["version"] == 1 and len(roster["cues"]) == 1, "Film cue roster differs")
    cue = roster["cues"][0]
    require(cue["id"] == native_id
            and cue["method"] == "motionwright-manual-cue"
            and cue["anchor"] == {"kind": "absolute", "time": TIME}
            and cue["duration"] == {"num": "0", "den": "1"},
            "Film does not contain the exact authored manual point")


class ReviewSession:
    def __init__(self, process):
        self.process = process
        self.count = 0

    def call(self, command, request):
        self.count += 1
        tag = str(self.count)
        process = self.process
        process.stdin.write(json.dumps({"id": tag, "command": command,
                                        "args": {"request": request}}).encode() + b"\n")
        process.stdin.flush()
        raw = bytearray()
        deadline = time.monotonic() + 30
        while not raw.endswith(b"\n"):
            left = deadline - time.monotonic()
            require(left > 0 and select.select([process.stdout], [], [], left)[0],
                    "Studio service response timed out")
            block = os.read(process.stdout.fileno(), 65536)
            require(block and len(raw) + len(block) <= MAX_REPLY,
                    "Studio service response is absent or exceeds its bound")
            raw.extend(block)
        reply = json.loads(raw)
        require(reply.get("id") == tag and reply.get("ok") is True and "result" in reply,
                f"Studio service rejected {command}")
        return reply["result"]


def stamp(project):
    return {"project_id": project["id"], "generation": project["generation"],
            "revision": project["revision"]}


def effect_token(session, expected, effect, subject):
    require(effect in ("project_edit", "import_local"), "Unsupported fixture effect")
    grant = session.call("issue_effect_grant", dict(expected, effect=effect, subject=subject))
    require(grant["effect"] == effect and grant["one_time"] is True
            and all(grant[k] == v for k, v in expected.items()), "Grant subject scope differs")
    return str(uuid.UUID(grant["token"]))


def require_revised(before, after):
    require(after["id"] == before["id"] and after["generation"] == before["generation"]
            and after["revision"] == before["revision"] + 1,
            "Unexpected project revision after source change")
    return after


def apply(session, project, request_id, change):
    scope = stamp(project)
    grant = effect_token(session, scope, "project_edit", request_id)
    return require_revised(project, session.call("apply_change", dict(
        scope, request_id=request_id, effect_grant=grant, change=change)))


def cue_delivery_recipe():
    return {"schema": "motionwright.delivery-recipe/1",
            "scene_intents": [], "original_mix": None,
            "motion_canvas_audio_cues": "preserve_authored_time"}


def save_manual_cue(session, tone_path, tone_digest):
    page = session.call("list_projects", {"limit": 2})
    require(len(page["items"]) == 1 and not page["truncated"], "Expected one freshly seeded project")
    index = page["items"][0]
    project_id = str(uuid.UUID(index["id"]))
    bootstrap = session.call("bootstrap", {"project_id": project_id})
    project = bootstrap["project"]
    require(bootstrap["native_sdk"]["pinned_revision"] == SDK
            and project["id"] == project_id and project["generation"] == index["generation"]
            and str(project["revision"]) == index["revision"], "Seeded Store identity differs")
    require(len(project["scenes"]) == 1 and project["deliverables"]
            and not project["audio"]["voice_tracks"] and not project["audio"]["cues"],
            "The seed lacks its scene or profile, or already contains voice or cues")
    scene = project["scenes"][0]
    # Both of the candidate's source export and render entry points select
    # the first profile. Keep the factory's other profiles intact.
    original_profile, *other_profiles = project["deliverables"]
    require(scene["start"] == {"num": "0", "den": "1"}
            and scene["duration"] == {"num": "2", "den": "1"}
            and original_profile["name"] == "Master 16:9"
            and (original_profile["width"], original_profile["height"]) == (1920, 1080)
            and original_profile["frame_rate"] == {"num": "30", "den": "1"}
            and original_profile["burn_in_captions"] is False,
            "The seed does not have the exact two-second master profile")

    scope = stamp(project)
    prepared = session.call("prepare_file_import", dict(
        scope, kind="voice", path=str(tone_path), label="Synthetic non-speech cue tone"))
    require(all(prepared[k] == v for k, v in scope.items())
            and Path(prepared["path"]).resolve(strict=True) == tone_path,
            "Voice preparation does not refer to the newly generated tone")
    grant = effect_token(session, scope, "import_local", prepared["path"])
    receipt = session.call("import_voice_file", dict(
        scope, request_id="point-cue-synthetic-voice", path=prepared["path"],
        intent=prepared["intent"], effect_grant=grant))
    require(receipt["replayed"] is False and receipt["request_id"] == "point-cue-synthetic-voice",
            "Voice import did not produce a new original")
    project = require_revised(project, receipt["project"])
    tracks = project["audio"]["voice_tracks"]
    require(len(tracks) == 1, "Expected a single imported voice track")
    track = tracks[0]
    require(track["source_sha256"] == tone_digest and track["sample_rate_hz"] == SAMPLE_RATE
            and track["channels"] == 2 and track["measured_duration"] == {"num": "2", "den": "1"},
            "Saved audio does not match the exact generated PCM source")
    profile = dict(original_profile, voice_track_id=track["id"], burn_in_captions=False)
    project = apply(session, project, "point-cue-fixture-profile", {
        "type": "upsert_deliverable", "profile": profile})
    cue_id = uuid.uuid4()
    cue = {"id": str(cue_id), "label": "Synthetic manual point cue",
           "at": TIME, "source_segment_id": None, "evidence": "manual"}
    project = apply(session, project, "point-cue-fixture-anchor", {"type": "upsert_audio_cue", "cue": cue})
    project = apply(session, project, "point-cue-fixture-policy", {
        "type": "set_delivery_recipe", "deliverable_profile_id": profile["id"],
        "recipe": cue_delivery_recipe()})
    reopened = session.call("reopen", {"project_id": project_id})
    require(reopened == project and project["audio"]["cues"] == [cue]
            and project["deliverables"] == [profile, *other_profiles], "Saved point-cue state differs on reopen")
    return project, profile, scene, cue_id


def call_source(executable, command, root, *paths):
    require(command in ("seed", "film"), "Only source commands are admitted")
    return subprocess.run([executable, command, *paths], cwd=root, check=True, timeout=60,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout


def save_preparation(root, studio, renderer, studio_sha, renderer_sha):
    root.mkdir(mode=0o700)
    database = root / "project.sqlite3"
    tone = root / "synthetic-cue.wav"
    write_tone(tone)
    tone_sha = sha256(tone)
    call_source(renderer, "seed", root, database)
    with subprocess.Popen([studio, "--database", database], cwd=root, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as process:
        try:
            project, profile, scene, cue_id = save_manual_cue(ReviewSession(process), tone, tone_sha)
            process.stdin.close()
            require(process.wait(timeout=10) == 0, "Studio service did not close normally")
        finally:
            if process.poll() is None:
                process.kill()
    film_path = root / "film.original.json"
    exported = json.loads(call_source(renderer, "film", root, database, film_path))
    require(exported["direct_parity_source"] == "PASS"
            and all(exported[k] == v for k, v in stamp(project).items())
            and exported["frame_count"] == FRAME_COUNT and bool(exported["segment_id"]),
            "Film export differs from the reopened saved source")
    require(film_path.stat().st_size == exported["bytes"] <= MAX_REPLY,
            "Original Film length differs from export")
    native_id = "audio-cue-" + cue_id.hex
    verify_film(json.loads(film_path.read_bytes()), native_id)
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as store:
        require(store.execute("SELECT count(*) FROM production_receipts").fetchone() == (0,),
                "Preparation already has Native receipts")
    require(sha256(studio) == studio_sha and sha256(renderer) == renderer_sha
            and sha256(tone) == tone_sha, "Executable or original audio changed during preparation")
    receipt = {
        "schema": "motionwright.point-cue-preparation/1",
        "source_sha": CANDIDATE, "sdk_sha": SDK,
        **stamp(project), "project_resource": "project:" + project["id"],
        "deliverable_id": profile["id"], "scene_id": scene["id"],
        "segment_id": exported["segment_id"], "cue_id": str(cue_id), "native_cue_id": native_id,
        "expected_at": TIME, "frame_rate": RATE, "frame_count": FRAME_COUNT,
        "expected_sampling_frame": 4, "sampling_residual": {"num": "1", "den": "120"},
        "voice_sha256": tone_sha, "voice_anchor_sample": 6000, "voice_rate_hz": SAMPLE_RATE,
        "film_file_sha256": sha256(film_path), "studio_sha256": studio_sha,
        "seed_export_sha256": renderer_sha, "native_receipt_count": 0,
    }
    receipt_path = root / "point-cue-preparation.original.json"
    with receipt_path.open("xb") as output:
        output.write((json.dumps(receipt, sort_keys=True, indent=2) + "\n").encode())
    return sha256(receipt_path)


def checked_executable(path, expected):
    require(re.fullmatch(r"[a-f0-9]{64}", expected) and path.is_absolute()
            and path.resolve(strict=True) == path and path.is_file()
            and os.access(path, os.X_OK) and sha256(path) == expected,
            "Expected executable is absent, redirected or has a different SHA-256")
    return path


def locked_sdk(checkout):
    return json.loads((checkout / "SOURCE_LOCK.json").read_bytes())["dependencies"]["semwright"]["revision"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidate-checkout", required=True, type=Path)
    parser.add_argument("--studio", required=True, type=Path)
    parser.add_argument("--studio-sha256", required=True)
    parser.add_argument("--seed-export", required=True, type=Path)
    parser.add_argument("--seed-export-sha256", required=True)
    parser.add_argument("--output-root", required=True, type=Path)
    args = parser.parse_args()
    require(sys.platform == "linux" and os.environ.get("GITHUB_ACTIONS") == "true"
            and os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted",
            "Preparation expects the admitted disposable Linux environment")
    checkout = args.candidate_checkout.resolve(strict=True)
    git = ["git", "-C", str(checkout)]
    require(subprocess.check_output([*git, "rev-parse", "HEAD"]).decode().strip() == CANDIDATE
            and not subprocess.check_output([*git, "status", "--porcelain", "--untracked-files=no"]),
            "Candidate source is not the exact clean evaluation revision")
    require(locked_sdk(checkout) == SDK, "Candidate SDK differs")
    runner = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    root = args.output_root
    require(root.is_absolute() and root.resolve() == root and root.is_relative_to(runner)
            and root != runner, "Output must be a newly created path inside runner scratch")
    studio = checked_executable(args.studio, args.studio_sha256)
    renderer = checked_executable(args.seed_export, args.seed_export_sha256)
    print(save_preparation(root, studio, renderer, args.studio_sha256, args.seed_export_sha256))


if __name__ == "__main__":
    main()
