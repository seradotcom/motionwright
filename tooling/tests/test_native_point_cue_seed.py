import copy
import io
from pathlib import Path
import sys
import tempfile
import unittest
import uuid
import wave
from unittest.mock import Mock

TOOLING = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLING))
import native_point_cue_seed as seed


class PointCueSeedTests(unittest.TestCase):
    def test_tone_has_exact_manual_anchor_at_sample_6000(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "cue.wav"
            seed.write_tone(path)
            with wave.open(io.BytesIO(path.read_bytes()), "rb") as movie:
                self.assertEqual((movie.getnchannels(), movie.getframerate(), movie.getnframes()),
                                 (2, 48000, 96000))
                voice = movie.readframes(96000)
            self.assertEqual(voice[:6000 * 4], bytes(6000 * 4))
            self.assertNotEqual(voice[6000 * 4:6001 * 4], bytes(4))
            self.assertEqual(voice[6480 * 4:], bytes((96000 - 6480) * 4))
            with self.assertRaises(FileExistsError):
                seed.write_tone(path)

    def test_only_a_single_manual_film_point_is_admitted(self):
        cue = {"id": "audio-cue-test",
               "anchor": {"kind": "absolute", "time": {"num": "1", "den": "8"}},
               "duration": {"num": "0", "den": "1"}, "method": "motionwright-manual-cue"}
        seed.verify_film({"cues": {"version": 1, "cues": [cue]}}, cue["id"])
        for rows in ([], [cue, cue], [dict(cue, duration={"num": "1", "den": "8"})],
                     [dict(cue, anchor={"kind": "absolute", "time": {"num": "4", "den": "30"}})]):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                seed.verify_film({"cues": {"version": 1, "cues": rows}}, cue["id"])

    def test_exact_candidate_lock_and_closed_effect_boundary(self):
        checkout = TOOLING.parent
        self.assertEqual(seed.locked_sdk(checkout), seed.SDK)
        session = Mock()
        with self.assertRaises(ValueError):
            seed.effect_token(session, {}, "render_local", "not a fixture edit")
        session.assert_not_called()
        with self.assertRaises(ValueError):
            seed.call_source("unavailable-executable", "render", checkout)

    def test_delivery_recipe_contains_the_full_closed_service_wire(self):
        self.assertEqual(seed.cue_delivery_recipe(), {
            "schema": "motionwright.delivery-recipe/1",
            "scene_intents": [],
            "original_mix": None,
            "motion_canvas_audio_cues": "preserve_authored_time",
        })

    def test_seed_protocol_persists_and_reopens_exact_revision(self):
        project_id = "48ef209c-411d-42b7-ba7e-70e04749f2ed"
        generation = "3d6dace9-449d-4329-a912-4d71dd11ae87"
        tone_sha = "a" * 64
        project = {
            "id": project_id, "generation": generation, "revision": 5,
            "scenes": [{"id": "scene", "start": {"num": "0", "den": "1"},
                        "duration": {"num": "2", "den": "1"}}],
            "deliverables": [
                {"id": "profile", "name": "Master 16:9", "width": 1920, "height": 1080,
                 "frame_rate": {"num": "30", "den": "1"}, "burn_in_captions": False},
                {"id": "vertical", "name": "Vertical 9:16", "burn_in_captions": False},
                {"id": "square", "name": "Square 1:1", "burn_in_captions": False},
            ],
            "audio": {"voice_tracks": [], "cues": []},
        }
        operations = []

        with tempfile.TemporaryDirectory() as directory:
            voice = Path(directory).resolve() / "synthetic-cue.wav"
            seed.write_tone(voice)

            def call(command, request):
                operations.append(command)
                if command == "list_projects":
                    return {"items": [{"id": project_id, "generation": generation, "revision": "5"}],
                            "truncated": False}
                if command == "bootstrap":
                    return {"native_sdk": {"pinned_revision": seed.SDK}, "project": copy.deepcopy(project)}
                if command == "reopen":
                    self.assertEqual(request, {"project_id": project_id})
                    return copy.deepcopy(project)
                scope = seed.stamp(project)
                self.assertEqual({k: request[k] for k in scope}, scope)
                if command == "prepare_file_import":
                    self.assertEqual(request["path"], str(voice))
                    return dict(scope, path=str(voice), intent={"kind": "voice"})
                if command == "issue_effect_grant":
                    self.assertIn(request["effect"], {"project_edit", "import_local"})
                    return dict(scope, effect=request["effect"], one_time=True,
                                token="55bd1bad-a368-4539-b4c8-9eb442093433")
                project["revision"] += 1
                if command == "import_voice_file":
                    request_id = uuid.UUID(request["request_id"])
                    self.assertEqual(request["request_id"], str(request_id))
                    self.assertNotEqual(request_id.int, 0)
                    project["audio"]["voice_tracks"].append({
                        "id": "track", "source_sha256": tone_sha, "sample_rate_hz": 48000,
                        "channels": 2, "measured_duration": {"num": "2", "den": "1"}})
                    return {"request_id": request["request_id"], "replayed": False,
                            "project": copy.deepcopy(project)}
                self.assertEqual(command, "apply_change")
                change = request["change"]
                match change["type"]:
                    case "upsert_deliverable":
                        project["deliverables"][0] = change["profile"]
                    case "upsert_audio_cue":
                        project["audio"]["cues"] = [change["cue"]]
                    case "set_delivery_recipe":
                        self.assertEqual(change["recipe"], seed.cue_delivery_recipe())
                    case _:
                        self.fail("unexpected change")
                return copy.deepcopy(project)

            saved, profile, scene, cue_id = seed.save_manual_cue(Mock(call=call), voice, tone_sha)

        self.assertEqual(saved["revision"], 9)
        self.assertEqual([item["id"] for item in saved["deliverables"]],
                         ["profile", "vertical", "square"])
        self.assertEqual(profile["voice_track_id"], "track")
        self.assertEqual(scene["id"], "scene")
        self.assertEqual(saved["audio"]["cues"][0]["id"], str(cue_id))
        self.assertEqual(operations, [
            "list_projects", "bootstrap", "prepare_file_import", "issue_effect_grant",
            "import_voice_file", "issue_effect_grant", "apply_change", "issue_effect_grant",
            "apply_change", "issue_effect_grant", "apply_change", "reopen",
        ])


if __name__ == "__main__":
    unittest.main()
