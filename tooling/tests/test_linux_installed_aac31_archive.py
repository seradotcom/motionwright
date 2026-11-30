"""Checks for authenticating a retained media archive before any host observes it."""
from hashlib import sha256
import io
import json
import lzma
from pathlib import Path
import sys
import tarfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import linux_installed_aac31_readback as readback


class RetainedArchiveTests(unittest.TestCase):
    def test_authenticates_archive_without_actions_context_or_materializing_files(self):
        run = "431"
        stem = "mw-hybrid-" + "0" * 20
        cas = "00000000-0000-0000-0000-000000000000"
        files = {name: ("fixture " + str(i)).encode()
                 for i, name in enumerate(sorted(readback.original_members(stem, cas)))}
        meta = {
            "schema": "motionwright.aac31.retained-original/1",
            "render_run_id": run,
            "render_source_sha": "a" * 40,
            "render_seal_sha256": "b" * 64,
            "source": {},
            "project_title": "Phase 1 AAC 31-frame qualification fixture",
            "stem": stem,
            "cas": cas,
            "master": {},
            "files": {name: {"bytes": len(data), "sha256": sha256(data).hexdigest()} for name, data in files.items()},
        }
        raw = io.BytesIO()
        with tarfile.open(fileobj=raw, mode="w") as tar:
            for name, data in {**files, "original.json": json.dumps(meta).encode()}.items():
                member = tarfile.TarInfo(name)
                member.size = len(data)
                tar.addfile(member, io.BytesIO(data))
        archive = lzma.compress(raw.getvalue())
        archive_sha = sha256(archive).hexdigest()

        with patch.dict("os.environ", {}, clear=True), patch.object(readback.seal, "new_bytes") as write:
            self.assertEqual(readback.verify_retained_archive(archive, run, archive_sha), (files, meta))
            with self.assertRaisesRegex(readback.installed.ScenarioError, "retained original transport digest"):
                readback.verify_retained_archive(archive, run, "0" * 64)
            with self.assertRaisesRegex(readback.installed.ScenarioError, "invalid retained original identity"):
                readback.verify_retained_archive(archive, "432", archive_sha)
            write.assert_not_called()
