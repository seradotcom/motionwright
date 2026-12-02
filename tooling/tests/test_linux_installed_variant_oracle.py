import copy
import hashlib
import json
import unittest

from tooling.linux_installed_variant_oracle import verify_variant_persistence, verify_variant_readback


def clock(num, den=1):
    return {"num": str(num), "den": str(den)}


def fixture():
    parent = {
        "id": "parent", "name": "Motion study 640 x 360", "width": 640, "height": 360,
        "language": "en-US", "voice_track_id": "six", "captions": True,
        "caption_format": "web_vtt", "burn_in_captions": False, "parent_profile_id": None,
        "framing_strategy": "replan", "included_scene_ids": [], "source_revision": None,
        "timing_locked": False,
    }
    derived = dict(parent, id="variant", name="Copy", parent_profile_id="parent",
                   source_revision=7, timing_locked=True)
    hashes = {"parent_voice": "a" * 64, "locale_voice": "b" * 64}
    before = {
        "document": {
            "id": "project", "generation": "generation", "title": "Motion study",
            "active_branch": "branch", "revision": 8,
            "deliverables": [parent, derived],
            "scenes": [
                {"id": "first", "name": "Slide in", "start": clock(0), "duration": clock(3)},
                {"id": "second", "name": "Settle", "start": clock(3), "duration": clock(3)},
            ],
            "assets": ["preserve original assets"],
            "audio": {
                "voice_tracks": [{
                    "id": voice, "sample_rate_hz": 48000, "channels": 2,
                    "measured_duration": clock(seconds), "source_sha256": hashes[identity],
                } for voice, seconds, identity in (
                    ("six", 6, "parent_voice"), ("twelve", 12, "locale_voice")
                )],
                "transcript": [
                    {"voice_track_id": track, "start": start, "end": end,
                     "text": text, "alignment": {"kind": "manual"}}
                    for track, start, end, text in (
                        ("six", clock(1, 5), clock(4, 5), "Parent caption"),
                        ("twelve", clock(1, 4), clock(3, 4), "Texto de la variante"),
                        ("twelve", clock(3), clock(13, 4), "Texto fuera del corte"),
                    )
                ],
            },
        },
        "document_sha256": "1" * 64, "events": [(7, "project", 8, "change", "derived")],
        "receipts": [("project", "z", "preserve original receipt")],
    }
    saved = copy.deepcopy(before)
    profile = saved["document"]["deliverables"][1]
    profile.update(name="Square localized cut", width=1080, height=1080,
                   language="es-MX", voice_track_id="twelve",
                   included_scene_ids=["first"], timing_locked=False)
    saved["document"]["revision"] = 9
    saved["document_sha256"] = "2" * 64
    event = json.dumps({"type": "upsert_deliverable", "profile": profile})
    saved["events"].append((8, "project", 9, "change", event))
    request_sha256 = hashlib.sha256(f'["project",{event}]'.encode()).hexdigest()
    outcome = json.dumps({"project": saved["document"], "previous_revision": 8,
                          "request_id": "a", "replayed": False})
    saved["receipts"].insert(0, ("project", "a", request_sha256, outcome, "now", 1, "bound"))
    vtt = b"WEBVTT\n\n00:00:00.250 --> 00:00:00.750\nTexto de la variante\n\n"
    return before, copy.deepcopy(before), saved, copy.deepcopy(saved), vtt, hashes


class VariantReadbackTests(unittest.TestCase):
    def test_exact_positive_keeps_source_parent_and_single_locale_cue(self):
        result = verify_variant_readback(*fixture())
        self.assertEqual(result["saved_revision"], 9)
        self.assertEqual(result["blocked_revision"], 8)
        self.assertEqual(result["profile_id"], "variant")
        self.assertEqual(result["cue_count"], 1)
        self.assertEqual(result["sidecar_sha256"], hashlib.sha256(fixture()[4]).hexdigest())

    def test_persistence_is_exact_before_any_sidecar_or_reopen_read(self):
        before, blocked, saved, _, _, hashes = fixture()
        partial = verify_variant_persistence(before, blocked, saved, hashes)
        self.assertEqual(partial["status"], "VERIFIED_PERSISTENCE")
        self.assertEqual(partial["saved_document_sha256"], saved["document_sha256"])
        self.assertEqual(partial["saved_revision"], 9)
        self.assertNotIn("sidecar_sha256", partial)
        self.assertNotIn("cue_count", partial)
        saved["document"]["deliverables"][1]["timing_locked"] = True
        with self.assertRaisesRegex(ValueError, "explicitly unlocked"):
            verify_variant_persistence(before, blocked, saved, hashes)

    def test_rejects_journal_drift_at_the_refused_save(self):
        check = fixture()
        check[1]["receipts"] = []
        with self.assertRaisesRegex(ValueError, "The locked save changed"):
            verify_variant_readback(*check)

    def test_rejects_parent_and_clock_drift(self):
        check = fixture()
        check[2]["document"]["deliverables"][0]["name"] = "Original replaced"
        with self.assertRaisesRegex(ValueError, "Parent profile changed"):
            verify_variant_readback(*check)
        check = fixture()
        check[0]["document"]["audio"]["voice_tracks"][0]["source_sha256"] = "c" * 64
        check[1]["document"]["audio"]["voice_tracks"][0]["source_sha256"] = "c" * 64
        check[2]["document"]["audio"]["voice_tracks"][0]["source_sha256"] = "c" * 64
        with self.assertRaisesRegex(ValueError, "WAV identity"):
            verify_variant_readback(*check)

    def test_rejects_foreign_receipt_and_a_changed_reopen(self):
        check = fixture()
        receipt = list(check[2]["receipts"][0])
        receipt[2] = "0" * 64
        check[2]["receipts"][0] = tuple(receipt)
        with self.assertRaisesRegex(ValueError, "authored event digest"):
            verify_variant_readback(*check)
        check = fixture()
        check[3]["document"]["generation"] = "foreign"
        with self.assertRaisesRegex(ValueError, "Cold reopen"):
            verify_variant_readback(*check)

    def test_rejects_sidecar_containing_the_excluded_cue(self):
        check = list(fixture())
        check[4] += b"00:00:03.000 --> 00:00:03.250\nTexto fuera del corte\n\n"
        with self.assertRaisesRegex(ValueError, "VTT differs"):
            verify_variant_readback(*check)
