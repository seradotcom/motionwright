"""Admission tests for observing the original macOS candidate without a rebuild."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import macos_retained_first_use as retained


class RetainedFirstUseTests(unittest.TestCase):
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
