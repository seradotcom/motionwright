"""Verify the locked/localized variant path from bounded installed-store snapshots.

Snapshots use the existing sqlite_state reader. This verifier takes no UI action
and does not establish installation identity, grant issuance, or visual fidelity.
"""
from __future__ import annotations

import hashlib
import json
import re

if __package__:
    from .observe_installed_branch_comparison import authored_receipt_revisions, require
else:
    from observe_installed_branch_comparison import authored_receipt_revisions, require


VTT = b"WEBVTT\n\n00:00:00.250 --> 00:00:00.750\nTexto de la variante\n\n"


def clock(num, den=1):
    return {"num": str(num), "den": str(den)}


def verify_voice_fixture(document, audio_sha256, parent):
    tracks = document["audio"]["voice_tracks"]
    require(set(audio_sha256) == {"parent_voice", "locale_voice"}
            and all(isinstance(digest, str) and re.fullmatch(r"[0-9a-f]{64}", digest)
                    for digest in audio_sha256.values())
            and len(set(audio_sha256.values())) == 2 and len(tracks) == 2,
            "Expected two original synthetic WAV identities")
    voices = []
    for name, duration in (("parent_voice", 6), ("locale_voice", 12)):
        found = [track for track in tracks if track["source_sha256"] == audio_sha256[name]]
        require(len(found) == 1, "The saved WAV identity differs from the original")
        track = found[0]
        require(track["measured_duration"] == clock(duration)
                and track["sample_rate_hz"] == 48_000 and track["channels"] == 2,
                "Measured PCM clock differs from the fixture")
        voices.append(track["id"])
    parent_voice, locale_voice = voices
    require(parent_voice != locale_voice and parent["voice_track_id"] == parent_voice,
            "The current parent does not select its own 6-second source")
    expected = [
        (parent_voice, clock(1, 5), clock(4, 5), "Parent caption", "manual"),
        (locale_voice, clock(1, 4), clock(3, 4), "Texto de la variante", "manual"),
        (locale_voice, clock(3), clock(13, 4), "Texto fuera del corte", "manual"),
    ]
    actual = [
        (cue["voice_track_id"], cue["start"], cue["end"], cue["text"], cue["alignment"]["kind"])
        for cue in document["audio"]["transcript"]
    ]
    require(actual == expected, "The saved manual cue identities or exact times changed")
    return locale_voice


def verify_variant_persistence(before, blocked, saved, audio_sha256):
    """Verify one refused locked save and the exact unlocked commit."""
    require(blocked == before, "The locked save changed the SQLite document, journal or receipts")
    original, current = before["document"], saved["document"]
    require(original["title"] == "Motion study"
            and all(current[key] == original[key] for key in ("id", "generation", "active_branch", "title")),
            "The original project or branch was replaced")
    revision = original["revision"]
    require(current["revision"] == revision + 1, "The unlocked save did not commit exactly one revision")
    require(len(original["deliverables"]) == len(current["deliverables"]) == 2,
            "Expected one source and one derived profile")
    parent, variant = original["deliverables"]
    require(parent["parent_profile_id"] is None and parent["language"] == "en-US"
            and parent["caption_format"] == "web_vtt" and parent["captions"] is True
            and parent["burn_in_captions"] is False
            and variant["parent_profile_id"] == parent["id"] and variant["id"] != parent["id"]
            and variant["source_revision"] == revision - 1
            and variant["voice_track_id"] == parent["voice_track_id"] and variant["timing_locked"] is True,
            "The saved preimage is not the original locked derivative")
    require(current["deliverables"][0] == parent, "Parent profile changed during the localized save")
    require(all(current[key] == original[key] for key in ("audio", "assets", "scenes")),
            "Saving the variant altered original media, cues or scenes")
    scenes = original["scenes"]
    require(len(scenes) == 2 and [(scene["name"], scene["start"], scene["duration"]) for scene in scenes] == [
        ("Slide in", clock(0), clock(3)), ("Settle", clock(3), clock(3)),
    ] and scenes[0]["id"] != scenes[1]["id"], "The installed Motion study cut differs from the fixture")
    locale_voice = verify_voice_fixture(original, audio_sha256, parent)
    expected = dict(variant, name="Square localized cut", width=1080, height=1080,
                    language="es-MX", voice_track_id=locale_voice, framing_strategy="replan",
                    timing_locked=False, included_scene_ids=[scenes[0]["id"]])
    require(current["deliverables"][1] == expected,
            "The saved variant does not match the explicitly unlocked square locale cut")

    previous = before["events"]
    require(saved["events"][:len(previous)] == previous, "Original authored events changed")
    appended = saved["events"][len(previous):]
    require(len(appended) == 1 and appended[0][1:4] == (original["id"], revision + 1, "change")
            and json.loads(appended[0][4]) == {"type": "upsert_deliverable", "profile": expected},
            "Expected exactly one authored save of the reviewed variant")
    require(authored_receipt_revisions(before, saved, appended) == [revision + 1],
            "The new receipt does not match the exact authored revision")
    original_receipts = {row[:2] for row in before["receipts"]}
    published, = [row for row in saved["receipts"] if row[:2] not in original_receipts]
    require(json.loads(published[3])["project"] == current, "The save receipt and SQLite document disagree")

    return {
        "status": "VERIFIED_PERSISTENCE",
        "project_id": original["id"],
        "generation": original["generation"],
        "profile_id": expected["id"],
        "parent_profile_id": parent["id"],
        "blocked_revision": revision,
        "saved_revision": revision + 1,
        "saved_document_sha256": saved["document_sha256"],
    }


def verify_variant_output(saved, reopened, vtt, persistence):
    require(persistence["status"] == "VERIFIED_PERSISTENCE"
            and persistence["saved_document_sha256"] == saved["document_sha256"],
            "The persistence proof belongs to a different save")
    require(vtt == VTT, "The VTT differs from the single admitted locale cue")
    require(reopened == saved, "Cold reopen changed the saved revision, journal or receipts")
    return {
        **persistence,
        "status": "VERIFIED_PERSISTENCE_AND_SIDECAR",
        "cue_count": 1,
        "sidecar_sha256": hashlib.sha256(vtt).hexdigest(),
    }


def verify_variant_readback(before, blocked, saved, reopened, vtt, audio_sha256):
    persistence = verify_variant_persistence(before, blocked, saved, audio_sha256)
    return verify_variant_output(saved, reopened, vtt, persistence)
