from hashlib import sha256
import json
import os
from pathlib import Path
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import linux_installed_runtime_compatibility_ci as ci
import linux_installed_runtime_compatibility_inputs as inputs


class InstalledRuntimeCompatibilityTests(unittest.TestCase):
    def environment(self):
        revision = "a" * 40
        return {"GITHUB_ACTIONS": "true", "GITHUB_REPOSITORY": inputs.REPO,
                "GITHUB_REF": ci.REF, "GITHUB_JOB": ci.JOB, "GITHUB_EVENT_NAME": "workflow_dispatch",
                "GITHUB_RUN_ATTEMPT": "1", "GITHUB_RUN_ID": "123", "GITHUB_SHA": revision,
                "EXPECTED_VERIFIER_SHA": revision}

    def test_selector_refuses_other_workflows_and_attempts(self):
        env = self.environment()
        with patch.object(ci.sys, "platform", "linux"):
            self.assertEqual(ci.admitted_run(env), env["GITHUB_SHA"])
            for key in ("GITHUB_JOB", "GITHUB_RUN_ATTEMPT", "EXPECTED_VERIFIER_SHA"):
                with self.assertRaisesRegex(ValueError, "INSTALLED_RUNTIME_COMPATIBILITY_SCOPE"):
                    ci.admitted_run({**env, key: "other"})

    def test_artifact_identity_is_bound_to_its_successful_producer(self):
        original = inputs.CLI
        run = {"id": original.run, "head_sha": original.source, "status": "completed",
               "conclusion": "success", "run_attempt": 1}
        artifact = {"id": original.artifact, "name": original.name, "expired": False,
                    "workflow_run": {"id": original.run, "head_sha": original.source},
                    "size_in_bytes": original.bytes, "digest": "sha256:" + original.sha256}
        inputs.check_origin(original, run, artifact)
        with self.assertRaisesRegex(ValueError, "RUNTIME_PROBE_PRODUCER_MISMATCH"):
            inputs.check_origin(original, {**run, "head_sha": "9" * 40}, artifact)
        for change in ({"expired": True}, {"digest": "sha256:" + "3" * 64},
                       {"workflow_run": {"id": original.run + 1, "head_sha": original.source}}):
            with self.assertRaisesRegex(ValueError, "RUNTIME_PROBE_ARTIFACT_MISMATCH"):
                inputs.check_origin(original, run, {**artifact, **change})

    def test_member_must_be_original_and_materialization_is_create_only(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        archive = root / "binary.zip"
        with ZipFile(archive, "w") as output:
            output.writestr("semwright", b"binary fixture")
            link = ZipInfo("alias")
            link.create_system = 3
            link.external_attr = 0o120777 << 16
            output.writestr(link, b"semwright")
        with ZipFile(archive) as bundle:
            path = root / "semwright"
            digest = sha256(b"binary fixture").hexdigest()
            inputs.copy_member(bundle, "semwright", path, digest, 64, expected_bytes=14)
            self.assertEqual(path.read_bytes(), b"binary fixture")
            with self.assertRaises(FileExistsError):
                inputs.copy_member(bundle, "semwright", path, digest, 64)
            with self.assertRaisesRegex(ValueError, "RUNTIME_PROBE_MEMBER_BOUNDARY"):
                inputs.copy_member(bundle, "alias", root / "alias", digest, 64)
            with self.assertRaisesRegex(ValueError, "RUNTIME_PROBE_MEMBER_CHANGED"):
                inputs.copy_member(bundle, "semwright", root / "wrong", "0" * 64, 64)

    @unittest.skipUnless(os.name == "posix", "uses the Linux no-follow journal writer")
    def test_incompatible_fixture_has_no_broker_or_session_authority(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        connection, digest = ci.prepare_case(root / "negative", None, SimpleNamespace(id="project"))
        record = ci.installed.read_json(connection)
        self.assertEqual(record["resource"], "project:project")
        self.assertEqual(digest, sha256(ci.VERSION_ONLY).hexdigest())
        self.assertEqual(Path(record["executable"]).read_bytes(), ci.VERSION_ONLY)
        self.assertTrue(Path(record["socket"]).is_file())
        self.assertEqual(Path(record["socket"]).stat().st_size, 0)

    def test_window_uses_three_fresh_workers_for_the_same_owned_window(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        binding = {"window": "0x41", "pid": 401, "start_time": "513"}
        stages = []

        def run(argv, *, stdout, **_options):
            stage = argv[argv.index("--stage") + 1]
            self.assertEqual(json.loads(argv[argv.index("--binding") + 1]), binding)
            stages.append(stage)
            stdout.write(json.dumps({"phase": stage, "binding": binding, "observation": {"ok": True}}).encode())
            return SimpleNamespace(returncode=0)

        with patch.object(ci.subprocess, "run", side_effect=run), patch.object(ci.installed, "publish") as publish:
            self.assertEqual(ci.observe_window(root, {"project_title": "Fixture"}, binding, time.monotonic() + 15),
                             {"ok": True})
        self.assertEqual(stages, ["open", "navigate", "version"])
        self.assertEqual([call.args[0].name for call in publish.call_args_list],
                         ["open-terminal.json", "navigate-terminal.json", "version-terminal.json"])

    def test_failure_report_keeps_only_known_codes_and_source_locations(self):
        error_message = "The installed runtime panel belongs to another project"
        try:
            raise ValueError(error_message)
        except ValueError as error:
            report = ci.worker_failure(error)
        self.assertEqual(report["code"], "CLI_RESOURCE_MISMATCH")
        self.assertEqual(report["frames"][0]["module"], Path(__file__).name)
        self.assertNotIn(error_message, json.dumps(report))
        self.assertNotIn("untrusted text", json.dumps(ci.worker_failure(ValueError("untrusted text"))))

    def test_worker_failure_preserves_only_the_cli_observation_diagnostic(self):
        from linux_installed_runtime_cli import RuntimeCliMismatch

        diagnostic = {"badges": ["UNAVAILABLE"], "badge_matches": False, "exact_row_matches": False}
        report = ci.worker_failure(RuntimeCliMismatch(diagnostic))
        self.assertEqual(report["code"], "CLI_ROW_MISMATCH")
        self.assertEqual(report["observation"], diagnostic)
        self.assertEqual(set(report), {"code", "type", "frames", "observation"})

    def test_selector_runs_only_one_linux_job(self):
        workflow = (Path(__file__).resolve().parents[2] / ci.WORKFLOW).read_text()
        self.assertEqual(workflow.count("  linux-runtime-compatibility:\n"), 1)
        self.assertIn("inputs.verification_scope == 'installed-cli-compatibility'", workflow)
        self.assertEqual(workflow.count("inputs.verification_scope != 'installed-cli-compatibility'"), 2)
        self.assertIn("source_sha || github.sha", workflow)
        self.assertIn(f"ref: {inputs.PRODUCT}\n", workflow.split("  linux-runtime-compatibility:\n")[1])
        self.assertIn("tooling/linux_installed_runtime_compatibility_ci.py observe --product-checkout ../p", workflow)
