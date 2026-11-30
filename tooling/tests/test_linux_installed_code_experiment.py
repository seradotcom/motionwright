"""Readback contracts for the installed saved-scene evaluator."""
from contextlib import closing
from hashlib import sha256
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from linux_cold_start import ColdStartError, ProjectSnapshot
import linux_installed_code_experiment as experiment
from linux_installed_code_experiment import expect_uninstalled


class UninstalledExperimentTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory(
            prefix="mw-installed-evaluator-test-", dir=os.environ.get("MOTIONWRIGHT_EVALUATOR_TEST_TEMP")
        )
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name).resolve()
        self.database = self.root / "motionwright.sqlite3"
        document = '{"title":"evaluation"}'
        self.subject = ProjectSnapshot(
            id="1", generation="2", revision=4, title="evaluation",
            document_sha256=sha256(document.encode()).hexdigest(), schema_version=6, event_count=1,
        )
        with closing(sqlite3.connect(self.database)) as connection:
            connection.executescript("""
                PRAGMA user_version = 6;
                CREATE TABLE projects(id, generation, revision, title, document_json);
                CREATE TABLE events(id);
                CREATE TABLE production_receipts(id);
                CREATE TABLE local_code_installations(id);
                CREATE TABLE local_code_revocations(id);
                INSERT INTO events VALUES (1);
            """)
            connection.execute("INSERT INTO projects VALUES ('1', '2', 4, 'evaluation', ?)", (document,))
            connection.commit()

    def test_observes_an_empty_installation_store_on_the_same_saved_revision(self):
        self.assertEqual(expect_uninstalled(self.root, self.subject), {
            "installed_versions": 0, "revocations": 0, "production_receipts": 0,
            "registry_tables": {"installations": "present", "revocations": "present"},
        })

    def test_fresh_store_has_no_code_registry_until_an_authorized_write(self):
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute("DROP TABLE local_code_revocations")
            connection.execute("DROP TABLE local_code_installations")
        self.assertEqual(expect_uninstalled(self.root, self.subject), {
            "installed_versions": 0, "revocations": 0, "production_receipts": 0,
            "registry_tables": {"installations": "absent", "revocations": "absent"},
        })

    def test_view_is_not_an_absent_or_empty_code_registry(self):
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute("DROP TABLE local_code_installations")
            connection.execute("CREATE VIEW LOCAL_CODE_INSTALLATIONS AS SELECT 1 WHERE 0")
        with self.assertRaisesRegex(ColdStartError, "Unexpected local code registry"):
            expect_uninstalled(self.root, self.subject)

    def test_existing_installation_or_unrelated_store_cannot_prove_cancellation(self):
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute("INSERT INTO local_code_installations VALUES (1)")
        with self.assertRaises(ColdStartError):
            expect_uninstalled(self.root, self.subject)
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute("DELETE FROM local_code_installations")
            connection.execute("UPDATE projects SET revision = 5")
        with self.assertRaises(ColdStartError):
            expect_uninstalled(self.root, self.subject)

    def test_aborts_before_requesting_installation_if_the_experiment_installed_code(self):
        binding = {"pid": 2, "window": "0x2", "start_time": "2"}
        attempted = []

        def observe_stage(evidence, stage, actual_binding, deadline):
            attempted.append(stage)
            self.assertEqual(actual_binding, binding)
            if stage == "observed-experiment":
                with closing(sqlite3.connect(self.database)) as connection, connection:
                    connection.execute("INSERT INTO local_code_installations VALUES (1)")

        evidence = self.root / "installed-observation"
        binary_hash = "a" * 64
        with (patch.object(experiment, "regular_file", return_value={"sha256": binary_hash}),
              patch.object(experiment, "executing_desktop", return_value={"sha256": binary_hash}),
              patch.object(experiment.ui, "x11_identity", return_value=binding),
              patch.object(experiment, "observe_stage", side_effect=observe_stage),
              self.assertRaises(ColdStartError)):
            experiment.observe_declined_installation(
                evidence=evidence, binding=binding, installed_binary=self.root / "AppRun",
                expected_binary_sha=binary_hash, data_root=self.root, subject=self.subject,
                deadline=10, allow_fixture_experiment=True,
            )
        self.assertEqual(attempted[-2:], ["confirm-fixture-run", "observed-experiment"])
        self.assertNotIn("request-install", attempted)
        self.assertFalse((evidence / "negative-result.json").exists())

    def test_scope_without_explicit_fixture_run_rejects_before_launch_binding(self):
        evidence = self.root / "installed-observation"
        with self.assertRaisesRegex(experiment.ui.ProbeError, "FIXTURE_RUN_NOT_ADMITTED"):
            experiment.observe_declined_installation(
                evidence=evidence, binding={}, installed_binary=self.root / "missing",
                expected_binary_sha="a" * 64, data_root=self.root, subject=self.subject,
                deadline=10, allow_fixture_experiment=False,
            )
        self.assertFalse(evidence.exists())

    def test_measurement_requires_the_saved_scene_value_and_rejects_a_conflict(self):
        exact = "New scene " + chr(183) + " 0 nodes " + chr(183) + " 2 fuel used"
        self.assertEqual(experiment.exact_measurement({exact}),
                         {"scene": "New scene", "visible_nodes": 0, "fuel_used": 2})
        self.assertIsNone(experiment.exact_measurement({experiment.REPORT}))
        self.assertIsNone(experiment.exact_measurement({exact.replace("0 nodes", "1 nodes")}))
        self.assertIsNone(experiment.exact_measurement({exact, exact.replace("0 nodes", "1 nodes")}))
        self.assertIsNone(experiment.exact_measurement({exact.replace("New scene", "Another scene")}))


class ExperimentPreparationTests(unittest.TestCase):
    def setUp(self):
        self.bridge = object.__new__(experiment.ExperimentBridge)
        self.panel = experiment.ui.View(object(), "section", "Saved-scene code experiment",
                                        frozenset({"visible"}), frozenset())
        self.bridge.in_main = Mock(return_value=self.panel)
        self.bridge.check_owner = Mock()
        self.bridge.bounded_text = Mock()
        self.ready = experiment.ui.View(object(), "button", "Request experiment run",
                                        frozenset({"visible", "enabled", "sensitive"}), frozenset())
        self.pending = experiment.ui.View(self.ready.node, self.ready.role, self.ready.name,
                                          frozenset({"visible"}), frozenset())

    def observe(self, view, texts):
        self.bridge.bounded_text.return_value = set(texts)
        with (patch.object(experiment.ui, "walk", return_value=[self.panel, view]),
              patch.object(self.bridge, "check_prepared_owner") as owner):
            result = self.bridge.request_run_control()
            owner.assert_called_once_with(self.panel, view)
            return result

    def test_waits_for_exact_preparation_and_an_enabled_button(self):
        with self.assertRaises(experiment.ui.NotReady):
            self.observe(self.pending, [])
        with self.assertRaises(experiment.ui.NotReady):
            self.observe(self.pending, [experiment.SOURCE_SHA])
        with self.assertRaises(experiment.ui.NotReady):
            self.observe(self.ready, [])
        self.assertEqual(self.observe(self.ready, [experiment.SOURCE_SHA]), (self.panel, self.ready))
        self.bridge.check_owner.assert_called_with(self.panel)

    def test_rejects_foreign_digests_and_known_prepare_refusal(self):
        with self.assertRaisesRegex(experiment.ui.ProbeError, "CODE_EXPERIMENT_PREPARED_SOURCE_MISMATCH"):
            self.observe(self.ready, ["a" * 64, experiment.SOURCE_SHA])
        with self.assertRaisesRegex(experiment.ui.ProbeError, "CODE_EXPERIMENT_PREPARE_STALE_PROJECT"):
            self.observe(self.pending, ["The saved project changed. Inspect the current source again."])
        with self.assertRaisesRegex(experiment.ui.ProbeError, "CODE_EXPERIMENT_PREPARE_DESCRIPTOR_MISMATCH"):
            self.observe(self.pending, ["Error: The inspected experiment does not match the saved scene and source."])

    def test_prepared_owner_rechecks_the_tree_edge_in_both_directions(self):
        root, wrapper, leaf, foreign = Mock(), Mock(), Mock(), Mock()
        section = experiment.ui.View(root, self.panel.role, self.panel.name, self.panel.states, frozenset())
        button = experiment.ui.View(leaf, self.ready.role, self.ready.name, self.ready.states, frozenset())
        children = {root: [wrapper], wrapper: [leaf], leaf: []}
        self.bridge.children = Mock(side_effect=children.__getitem__)
        self.bridge.view = Mock(side_effect=lambda node: section if node is root else button)
        self.bridge.call = Mock(side_effect=lambda call, *args: call(*args))
        root.get_child_at_index.return_value = wrapper
        wrapper.get_child_at_index.return_value = leaf
        wrapper.get_index_in_parent.return_value = 0
        leaf.get_index_in_parent.return_value = 0

        self.bridge.check_prepared_owner(section, button)
        self.assertEqual(self.bridge.check_owner.call_count, 2)
        self.bridge.check_owner.assert_called_with(section)
        wrapper.get_child_at_index.assert_called_once_with(0)
        leaf.clear_cache_single.assert_called()

        wrapper.get_child_at_index.return_value = foreign
        with self.assertRaisesRegex(experiment.ui.ProbeError, "CODE_EXPERIMENT_PREPARED_ROUTE_CHANGED"):
            self.bridge.check_prepared_owner(section, button)
        wrapper.get_child_at_index.return_value = leaf
        leaf.get_index_in_parent.return_value = -1
        with self.assertRaisesRegex(experiment.ui.ProbeError, "CODE_EXPERIMENT_PREPARED_ROUTE_CHANGED"):
            self.bridge.check_prepared_owner(section, button)

    def test_preparation_failure_exports_only_fixed_codes(self):
        pending = experiment.ui.NotReady("CODE_EXPERIMENT_PREPARATION_PENDING")
        deadline = experiment.ui.ProbeError("CODE_EXPERIMENT_UI_DEADLINE")
        deadline.__cause__ = pending
        self.assertEqual(experiment.preparation_failure(deadline), "CODE_EXPERIMENT_PREPARATION_PENDING")
        self.assertEqual(experiment.preparation_failure(ValueError("private accessible text")),
                         "CODE_EXPERIMENT_PREPARATION_UNCONFIRMED")


class EvaluatorAdmissionTests(unittest.TestCase):
    def test_requires_exact_verifier_and_single_explicit_fixture_authority(self):
        from linux_installed_code_experiment_ci import admit_run
        sha = "a" * 40
        allowed = {
            "GITHUB_REPOSITORY": "seradotcom/motionwright",
            "GITHUB_REF": "refs/heads/integrate/phase1-final-composition-20261027",
            "GITHUB_EVENT_NAME": "workflow_dispatch",
            "GITHUB_JOB": "linux-evaluator-decline",
            "GITHUB_RUN_ATTEMPT": "1",
            "GITHUB_RUN_ID": "42",
            "GITHUB_SHA": sha,
            "MW_EVALUATOR_VERIFIER_SHA": sha,
            "MW_EVALUATOR_AUTHORITY": "allow-one-experiment-and-decline",
        }
        self.assertEqual(admit_run(allowed), sha)
        for key, value in (
            ("MW_EVALUATOR_AUTHORITY", "deny"),
            ("GITHUB_EVENT_NAME", "push"),
            ("GITHUB_RUN_ATTEMPT", "2"),
            ("MW_EVALUATOR_VERIFIER_SHA", "b" * 40),
            ("GITHUB_JOB", "linux-first-use-installed"),
        ):
            with self.subTest(key=key), self.assertRaises(experiment.ui.ProbeError):
                admit_run({**allowed, key: value})


    @unittest.skipUnless(sys.platform == "linux", "requires Linux process custody")
    def test_observer_supervises_extraction_and_gui(self):
        import linux_installed_code_experiment_ci as ci

        stages = []

        def extract(args):
            self.assertEqual(ci.installed.subreaper(), 1)
            stages.append("extract")
            args.app_run = args.artifact
            args.installed_binary = args.artifact

        def decline(**kwargs):
            self.assertEqual(ci.installed.subreaper(), 1)
            stages.append("observe")
            return {"state": "PASS_NEGATIVE_ONLY"}

        with tempfile.TemporaryDirectory(
            dir=os.environ.get("MOTIONWRIGHT_EVALUATOR_TEST_TEMP")
        ) as scratch:
            root = Path(scratch)
            image = root / "synthetic.AppImage"
            image.write_bytes(b"fixture")
            previous = ci.installed.subreaper()
            with (patch.dict(os.environ, {"GITHUB_RUN_ID": "42", "GH_TOKEN": "", "GITHUB_TOKEN": ""}),
                  patch.object(ci, "extract_archive_inputs", return_value=(image, root / "receipt.json")),
                  patch.object(ci.storage, "admit_checkout", return_value={}),
                  patch.object(ci.installed, "read_json",
                               return_value={"dependencies": {"semwright": {"revision": ci.SDK}}}),
                  patch.object(ci.installed, "extract_installed_bundle", side_effect=extract),
                  patch.object(experiment, "observe_candidate_decline", side_effect=decline)):
                ci.observe(root, "a" * 40, root)
            self.assertEqual(stages, ["extract", "observe"])
            self.assertEqual(ci.installed.subreaper(), previous)

    def test_original_archive_preserves_member_names_and_checks_raw_identity(self):
        import linux_installed_code_experiment_ci as ci

        def identity(data):
            return {"bytes": len(data), "sha256": sha256(data).hexdigest()}

        with tempfile.TemporaryDirectory(
            dir=os.environ.get("MOTIONWRIGHT_EVALUATOR_TEST_TEMP")
        ) as scratch:
            root = Path(scratch)
            image_data = b"synthetic image data"
            receipt_data = b"synthetic receipt"
            archive = root / "candidate.zip"
            with zipfile.ZipFile(archive, "x") as bundle:
                bundle.writestr(ci.IMAGE_MEMBER, image_data)
                bundle.writestr(ci.RECEIPT_MEMBER, receipt_data)
            with patch.object(ci, "ARCHIVE", identity(archive.read_bytes())), (
                patch.object(ci, "RECEIPT", identity(receipt_data))
            ):
                with patch.object(ci, "IMAGE", identity(b"synthetic fake data!")):
                    with self.assertRaisesRegex(experiment.ui.ProbeError, "ORIGINAL_MEMBER_CHANGED"):
                        ci.extract_archive_inputs(root)
                wrong = root / Path(ci.IMAGE_MEMBER).name
                self.assertEqual(wrong.read_bytes(), image_data)
                wrong.unlink()
                self.assertFalse((root / Path(ci.RECEIPT_MEMBER).name).exists())
                with patch.object(ci, "IMAGE", identity(image_data)):
                    image, receipt = ci.extract_archive_inputs(root)
            self.assertEqual(image.name, Path(ci.IMAGE_MEMBER).name)
            self.assertEqual(receipt.name, Path(ci.RECEIPT_MEMBER).name)
            self.assertEqual(image.read_bytes(), image_data)
            self.assertEqual(receipt.read_bytes(), receipt_data)
