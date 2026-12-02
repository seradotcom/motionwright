"""Admission tests for observing the original macOS candidate without a rebuild."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import macos_retained_first_use as retained


class RetainedFirstUseTests(unittest.TestCase):
    def test_window_capture_is_bound_to_the_cold_pid_and_requires_a_png(self):
        import json
        import subprocess
        import tempfile
        from unittest.mock import Mock, patch

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            probe, image = root / "probe", root / "cold-window.png"
            probe.write_bytes(b"probe fixture")
            guard = Mock()

            def capture(argv, **kwargs):
                pending = root / "cold-window.unverified.png"
                self.assertEqual(argv, [str(probe), "12", str(pending)])
                pending.write_bytes(bytes.fromhex("89504e470d0a1a0a0000000d49484452")
                                    + (700).to_bytes(4, "big") + (500).to_bytes(4, "big"))
                return subprocess.CompletedProcess(argv, 0, json.dumps({
                    "pid": 12, "window_id": 4, "width": 700, "height": 500,
                }).encode(), b"")

            with patch.object(retained.subprocess, "run", side_effect=capture):
                receipt = retained.capture_window(probe, root, 12, guard)
            self.assertEqual(receipt["pid"], 12)
            self.assertEqual(receipt["window_id"], 4)
            self.assertEqual(guard.call_count, 2)
            self.assertEqual(receipt["image"]["bytes"], len(image.read_bytes()))

            image.unlink()
            def foreign_capture(argv, **kwargs):
                outcome = capture(argv, **kwargs)
                foreign = json.loads(outcome.stdout)
                foreign["pid"] = 13
                return subprocess.CompletedProcess(argv, 0, json.dumps(foreign).encode(), b"")

            with patch.object(retained.subprocess, "run", side_effect=foreign_capture):
                with self.assertRaisesRegex(ValueError, "window_identity"):
                    retained.capture_window(probe, root, 12, guard)
            self.assertFalse(image.exists())

    def test_window_probe_reports_selection_failure_without_publishing_an_image(self):
        import subprocess
        import tempfile
        from unittest.mock import Mock, patch

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            with patch.object(retained.subprocess, "run", return_value=subprocess.CompletedProcess(
                ["probe"], 3, b"", b"",
            )):
                with self.assertRaisesRegex(ValueError, "macos_retained_visible_window_unavailable"):
                    retained.capture_window(root / "probe", root, 12, Mock())
            self.assertFalse((root / "cold-window.png").exists())

    def test_admits_only_first_attempt_in_the_retained_hosted_job(self):
        sha = "1" * 40
        env = {
            "GITHUB_ACTIONS": "true", "GITHUB_EVENT_NAME": "workflow_dispatch",
            "GITHUB_REPOSITORY": retained.REPOSITORY, "GITHUB_REF": retained.REF,
            "GITHUB_RUN_ATTEMPT": "1", "RUNNER_ENVIRONMENT": "github-hosted",
            "GITHUB_WORKFLOW_REF": f"{retained.REPOSITORY}/{retained.WORKFLOW}@{retained.REF}",
            "GITHUB_JOB": "macos-retained-first-use", "MW_MAC_METADATA_SCOPE": "retained_first_use",
            "GITHUB_SHA": sha, "GITHUB_WORKFLOW_SHA": sha, "GITHUB_RUN_ID": "2",
        }
        self.assertEqual(retained.admit_runner(env, "Darwin", "arm64"), (sha, "2"))
        for key in env:
            with self.subTest(key=key), self.assertRaises(ValueError):
                retained.admit_runner({**env, key: "foreign"}, "Darwin", "arm64")

    def test_requires_exact_artifact_and_a_known_pre_gesture_failure(self):
        artifact = {
            "id": retained.ARTIFACT, "name": "motionwright-macos-candidate",
            "digest": "sha256:" + retained.ZIP_SHA, "size_in_bytes": retained.ZIP_BYTES,
            "expired": False,
            "workflow_run": {"id": retained.PRODUCER_RUN, "head_sha": retained.PRODUCT_SOURCE,
                             "head_branch": retained.REF.removeprefix("refs/heads/"),
                             "repository_id": retained.REPOSITORY_ID,
                             "head_repository_id": retained.REPOSITORY_ID},
        }
        run = {
            "id": retained.PRODUCER_RUN, "run_attempt": 1, "status": "completed",
            "conclusion": "failure", "event": "workflow_dispatch",
            "head_sha": retained.PRODUCT_SOURCE, "head_branch": retained.REF.removeprefix("refs/heads/"),
            "path": ".github/workflows/package-candidate.yml",
            "repository": {"id": retained.REPOSITORY_ID, "full_name": retained.REPOSITORY},
        }
        job = {
            "id": retained.PRODUCER_JOB, "run_id": retained.PRODUCER_RUN, "run_attempt": 1,
            "head_sha": retained.PRODUCT_SOURCE, "name": "macos",
            "status": "completed", "conclusion": "failure",
            "steps": [
                {"name": "Verify the copied DMG executable against the original Cargo capture",
                 "conclusion": "success"},
                {"name": "Observe installed macOS first use and cold reopen", "conclusion": "failure"},
            ],
        }
        outcome = {
            "source_sha": retained.PRODUCT_SOURCE, "run_id": str(retained.PRODUCER_RUN),
            "run_attempt": 1, "status": "NOT_VERIFIED",
            "failed_stage": "observe_reopened_project", "cold_phase": "find_entry",
            "error_kind": "TimeoutError",
        }
        retained.verify_producer(artifact, run, job, outcome)
        for index, changes in (
            (0, {"digest": "sha256:" + "0" * 64}),
            (1, {"run_attempt": 2}),
            (2, {"steps": job["steps"] + [{"name": "Other step", "conclusion": "failure"}]}),
            (3, {"cold_phase": "select_saved_project"}),
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                rows = [artifact, run, job, outcome]
                rows[index] = {**rows[index], **changes}
                retained.verify_producer(*rows)
