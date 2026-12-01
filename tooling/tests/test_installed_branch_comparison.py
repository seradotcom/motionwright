import copy
import hashlib
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import UUID

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from observe_installed_branch_comparison import (
    BRANCH, COUNT_LABEL, LOCK_SUMMARY, MARKER_SUMMARY, authored_inputs,
    comparison_predicates, fresh_create_button, sqlite_state,
)


class ComparisonReadback(unittest.TestCase):
    def setUp(self):
        self.inputs = dict(active_base_revision=0, observed_revision=4, alternative_base_revision=1,
                           alternative_head_revision=1, marker_id=str(UUID(int=1)), lock_id=str(UUID(int=2)))
        self.labels = {"Compare editable alternatives", "Active base/head: r0/r4",
                       "Alternative base/head: r1/r1", COUNT_LABEL}
        self.marker = "marker:" + self.inputs["marker_id"]
        self.lock = "lock:" + self.inputs["lock_id"]
        self.articles = [{"Markers", MARKER_SUMMARY}, {"Locks", LOCK_SUMMARY}]
        self.body = "\n".join(("Markers", MARKER_SUMMARY, self.marker, "Locks",
                               LOCK_SUMMARY, self.lock, COUNT_LABEL, "", ""))

    def test_full_text_projection_keeps_sibling_article_identity(self):
        self.assertTrue(all(comparison_predicates(self.labels, self.body, self.articles, self.inputs).values()))

    def test_crossed_ids_do_not_match_their_articles(self):
        crossed = self.body.replace(self.marker, "{marker}").replace(self.lock, self.marker).replace("{marker}", self.lock)
        checks = comparison_predicates(self.labels, crossed, self.articles, self.inputs)
        self.assertFalse(checks["marker_row"])
        self.assertFalse(checks["lock_row"])

    def test_exact_text_from_another_article_has_no_authority(self):
        checks = comparison_predicates(self.labels, self.body, self.articles[::-1], self.inputs)
        self.assertFalse(checks["marker_row"])
        self.assertFalse(checks["lock_row"])

    def test_full_rows_do_not_excuse_a_stale_revision(self):
        checks = comparison_predicates(self.labels, self.body, self.articles,
                                       dict(self.inputs, observed_revision=5))
        self.assertFalse(checks["active_head"])


class BranchCreateControl(unittest.TestCase):
    def setUp(self):
        self.label = "Create from r1"
        self.cached = SimpleNamespace(node=object(), name=self.label, role="button", states={"visible"})
        self.bridge = Mock()

    def test_stale_disabled_cache_does_not_hide_a_fresh_enabled_control(self):
        fresh = SimpleNamespace(node=self.cached.node, name=self.label, role="button",
                                states={"visible", "enabled", "sensitive"})
        self.bridge.refresh_view.return_value = fresh
        self.assertIs(fresh_create_button(self.bridge, self.cached, self.label), fresh)
        self.bridge.refresh_view.assert_called_once_with(self.cached.node)

    def test_fresh_disabled_control_cannot_be_invoked(self):
        self.bridge.refresh_view.return_value = self.cached
        self.assertIsNone(fresh_create_button(self.bridge, self.cached, self.label))
        self.bridge.invoke.assert_not_called()

    def test_fresh_state_from_another_revision_is_rejected(self):
        self.bridge.refresh_view.return_value = SimpleNamespace(
            node=self.cached.node, name="Create from r2", role="button",
            states={"visible", "enabled", "sensitive"},
        )
        with self.assertRaisesRegex(ValueError, "create control changed"):
            fresh_create_button(self.bridge, self.cached, self.label)


class BranchComparisonInputs(unittest.TestCase):
    def setUp(self):
        path = self.enterContext(tempfile.TemporaryDirectory())
        self.database = Path(path) / "project.sqlite"
        self.writer = sqlite3.connect(self.database)
        self.addCleanup(self.writer.close)
        self.writer.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE projects(id, generation, revision, document_json);
            CREATE TABLE events(event_id, project_id, revision, kind, payload_json, created_at);
            CREATE TABLE receipts(project_id, request_id, request_sha256, result_json, created_at,
                                  apply_binding_version, apply_binding_json,
                                  PRIMARY KEY(project_id, request_id));
            CREATE TABLE production_receipts(receipt_id);
        """)
        project, generation, active, branch, marker, lock = [str(UUID(int=i)) for i in range(1, 7)]
        self.initial = dict(id=project, generation=generation, active_branch=active, revision=0)
        self.writer.execute("INSERT INTO projects VALUES (?, ?, 0, ?)",
                            (project, generation, json.dumps(self.initial)))
        self.writer.execute(
            "INSERT INTO receipts VALUES (?, ?, ?, ?, 'synthetic', 0, NULL)",
            (project, "project-create/1:" + str(UUID(int=10)), "0" * 64, '{"format":"v1"}'),
        )
        self.writer.commit()
        self.start = sqlite_state(self.database)
        scene = {"name": "Scene 1"}
        marker_time = {"num": "0", "den": "1"}
        self.changes = [
            {"type": "add_scene"},
            {"type": "create_branch", "name": BRANCH},
            {"type": "set_lock", "kind": "style", "resource": "project:" + project},
            {"type": "add_marker", "at": marker_time, "label": "Marker 1"},
        ]
        self.current = dict(
            self.initial, revision=4, scenes=[scene],
            branches=[{"id": active, "base_revision": 0, "head_revision": 4},
                      {"id": branch, "name": BRANCH, "parent_branch": active,
                                      "base_revision": 1, "head_revision": 1}],
            branch_workspaces=[{"branch_id": branch, "current_state": {"scenes": [scene], "markers": [], "locks": []}}],
            markers=[{"id": marker, "label": "Marker 1", "at": marker_time}],
            locks=[{"id": lock, "kind": "style", "resource": "project:" + project}],
        )
        self.writer.execute("UPDATE projects SET revision=4, document_json=?", (json.dumps(self.current),))
        self.writer.executemany(
            "INSERT INTO events VALUES(?, ?, ?, 'change', ?, 'synthetic')",
            [(rev, project, rev, json.dumps(change)) for rev, change in enumerate(self.changes, 1)],
        )
        for revision, change in enumerate(self.changes, 1):
            request_id = str(UUID(int=20 + revision))
            result = {
                "request_id": request_id, "replayed": False, "previous_revision": revision - 1,
                "project": dict(self.current, revision=revision),
            }
            event = json.dumps(change)
            request_sha = hashlib.sha256(f'["{project}",{event}]'.encode()).hexdigest()
            self.writer.execute(
                "INSERT INTO receipts VALUES (?, ?, ?, ?, 'synthetic', 1, '{}')",
                (project, request_id, request_sha, json.dumps(result)),
            )
        self.writer.commit()

    def test_live_wal_and_closed_readback_identify_the_same_edit(self):
        before = sqlite_state(self.database)
        self.assertEqual(before["receipts"][-1], self.start["receipts"][0])
        self.assertEqual(authored_inputs(self.start, before)["observed_revision"], 4)
        self.assertEqual(authored_inputs(self.start, before)["authored_receipt_revisions"], [1, 2, 3, 4])
        self.assertEqual(authored_inputs(self.start, before)["marker_id"], self.current["markers"][0]["id"])
        self.assertEqual(authored_inputs(self.start, before)["lock_id"], self.current["locks"][0]["id"])
        self.writer.close()
        self.assertEqual(sqlite_state(self.database), before)

    def test_alternative_with_the_same_marker_is_rejected(self):
        altered = copy.deepcopy(sqlite_state(self.database))
        altered["document"]["branch_workspaces"][0]["current_state"]["markers"] = self.current["markers"]
        with self.assertRaisesRegex(ValueError, "same scene and neither"):
            authored_inputs(self.start, altered)

    def test_journal_must_identify_the_same_authored_inputs(self):
        self.changes[2]["resource"] = "project:" + str(UUID(int=8))
        event = json.dumps(self.changes[2])
        self.writer.execute("UPDATE events SET payload_json=? WHERE revision=3", (event,))
        project = self.initial["id"]
        request_sha = hashlib.sha256(f'["{project}",{event}]'.encode()).hexdigest()
        self.writer.execute("UPDATE receipts SET request_sha256=? WHERE request_id=?",
                            (request_sha, str(UUID(int=23))))
        self.writer.commit()
        with self.assertRaisesRegex(ValueError, "style lock disagrees"):
            authored_inputs(self.start, sqlite_state(self.database))

    def test_same_count_receipts_with_a_different_event_digest_are_rejected(self):
        self.writer.execute("UPDATE receipts SET request_sha256=? WHERE request_id=?",
                            ("f" * 64, str(UUID(int=21))))
        self.writer.commit()
        with self.assertRaisesRegex(ValueError, "receipt does not match its authored event"):
            authored_inputs(self.start, sqlite_state(self.database))

    def test_creation_receipt_bytes_must_be_preserved(self):
        prior_key = self.start["receipts"][0][1]
        self.writer.execute("UPDATE receipts SET result_json=? WHERE request_id=?", ('{}', prior_key))
        self.writer.commit()
        with self.assertRaisesRegex(ValueError, "Original receipt identity or bytes changed"):
            authored_inputs(self.start, sqlite_state(self.database))

    def test_unexpected_native_receipt_is_rejected(self):
        self.writer.execute("INSERT INTO production_receipts VALUES ('unexpected')")
        self.writer.commit()
        with self.assertRaisesRegex(ValueError, "production receipt"):
            sqlite_state(self.database)


if __name__ == "__main__":
    unittest.main()
