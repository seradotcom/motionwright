import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import wave

from tooling import observe_installed_variant as observer


class InstalledVariantObserverTests(unittest.TestCase):
    def test_voice_fixture_has_exact_pcm_clock_and_exclusive_path(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            paths = [root / "parent.wav", root / "locale.wav"]
            hashes = [observer.write_wav(path, seconds) for path, seconds in zip(paths, (6, 12), strict=True)]
            for path, seconds, digest in zip(paths, (6, 12), hashes, strict=True):
                with wave.open(str(path), "rb") as wav:
                    self.assertEqual((wav.getframerate(), wav.getnchannels(), wav.getsampwidth(),
                                      wav.getnframes()), (48_000, 2, 2, 48_000 * seconds))
                self.assertEqual(digest, hashlib.sha256(path.read_bytes()).hexdigest())
            self.assertNotEqual(hashes[0], hashes[1])
            with self.assertRaises(FileExistsError):
                observer.write_wav(paths[0], 6)
            with self.assertRaisesRegex(ValueError, "clock is not admitted"):
                observer.write_wav(root / "foreign.wav", 7)
            self.assertFalse((root / "foreign.wav").exists())

    def test_admission_refuses_another_attempt_or_owner_connection(self):
        with tempfile.TemporaryDirectory() as directory:
            env = {"RUNNER_TEMP": directory, "GITHUB_ACTIONS": "true",
                   "RUNNER_ENVIRONMENT": "github-hosted", "GITHUB_RUN_ATTEMPT": "1"}
            with patch.object(observer.sys, "platform", "linux"), patch.dict(os.environ, env, clear=True):
                self.assertEqual(observer.admitted_runner(), Path(directory).resolve())
                with patch.dict(os.environ, {"GITHUB_RUN_ATTEMPT": "2"}):
                    with self.assertRaisesRegex(ValueError, "first isolated"):
                        observer.admitted_runner()
                with patch.dict(os.environ, {"MOTIONWRIGHT_SEMWRIGHT_CONNECTION": "foreign"}):
                    with self.assertRaisesRegex(ValueError, "first isolated"):
                        observer.admitted_runner()

    def test_rejects_foreign_executable_before_creating_scratch(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            app_run = root / "AppRun"
            app_run.write_bytes(b"x" * 340)
            scratch = root / "disposable"
            with patch.object(observer, "admitted_runner", return_value=root):
                with self.assertRaisesRegex(ValueError, "not the exact admitted package"):
                    observer.verify_input(app_run, root / "foreign", scratch)
            self.assertFalse(scratch.exists())

    def test_cli_has_one_closed_synthetic_stage_roster(self):
        self.assertEqual(len(observer.STAGES), len(set(observer.STAGES)))
        self.assertEqual(observer.STAGES[-4:], ("locked-save", "unlocked-save", "sidecar", "reopen"))
        completed = subprocess.run(
            [observer.sys.executable, "-B", str(Path(observer.__file__)), "--worker", "render"],
            capture_output=True, text=True, check=False, timeout=7,
        )
        self.assertEqual(completed.returncode, 2)
        self.assertIn("invalid choice", completed.stderr)


if __name__ == "__main__":
    unittest.main()
