import hashlib
from pathlib import Path
import json
from contextlib import closing
import sqlite3
import tempfile
import unittest
from uuid import UUID

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from synthetic_editorial_audio_sqlite import check_closed_project

TEST_ROOT = Path(__file__).resolve().parent
PROJECT = UUID("1cba2ae2-e35f-4f5a-a68d-c2a64cfed10c")
GENERATION = UUID("5049ce79-e6e0-41aa-a143-c014c169a432")
SCRIPT = "This is an authored script without a recorded take."
SCRIPT_SHA256 = hashlib.sha256(SCRIPT.encode()).hexdigest()


class ClosedProjectTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory(dir=TEST_ROOT)
        self.addCleanup(scratch.cleanup)
        self.db = Path(scratch.name) / "studio.sqlite3"
        self.project = {
            "id": str(PROJECT), "generation": str(GENERATION), "revision": 3,
            "narrative": {"editing": {"script": {"text": SCRIPT, "sha256": SCRIPT_SHA256}}},
            "audio": {"voice_tracks": [], "transcript": [], "cues": [], "active_voice_track_id": None},
            "assets": [],
        }
        with closing(sqlite3.connect(self.db)) as connection:
            connection.executescript(
                "CREATE TABLE projects (id, generation, revision, document_json);"
                "CREATE TABLE production_receipts (id);"
            )

    def write(self):
        with closing(sqlite3.connect(self.db)) as connection, connection:
            connection.execute("INSERT INTO projects VALUES (?, ?, ?, ?)", (
                str(PROJECT), str(GENERATION), 3, json.dumps(self.project),
            ))

    def observe(self):
        return check_closed_project(
            self.db, project_id=PROJECT, generation=GENERATION, revision=3,
        )

    def test_reads_exact_script_without_modifying_the_closed_database(self):
        self.write()
        before = self.db.read_bytes()
        report = self.observe()
        self.assertEqual(report["editorial_script_sha256"], SCRIPT_SHA256)
        self.assertEqual(report["database_sha256"], hashlib.sha256(before).hexdigest())
        self.assertEqual(self.db.read_bytes(), before)
        self.assertEqual(report["native_receipts"], 0)

    def test_refuses_fabricated_timing_even_with_no_voice_track(self):
        self.project["audio"]["cues"] = [{"at": {"n": 0, "d": 1}}]
        self.write()
        with self.assertRaisesRegex(ValueError, "voice tracks, transcript or cues"):
            self.observe()

    def test_refuses_a_foreign_document_generation(self):
        self.project["generation"] = str(PROJECT)
        self.write()
        with self.assertRaisesRegex(ValueError, "project identity"):
            self.observe()

    def test_refuses_a_native_receipt(self):
        self.write()
        with closing(sqlite3.connect(self.db)) as connection, connection:
            connection.execute("INSERT INTO production_receipts VALUES ('unexpected')")
        with self.assertRaisesRegex(ValueError, "Native receipt"):
            self.observe()

    def test_refuses_a_live_wal(self):
        self.write()
        self.db.with_name(self.db.name + "-wal").write_bytes(b"still open")
        with self.assertRaisesRegex(ValueError, "WAL"):
            self.observe()


if __name__ == "__main__":
    unittest.main()
