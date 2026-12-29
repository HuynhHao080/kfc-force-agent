"""Synthetic tamper/path tests for the handoff verifier; no runtime data."""
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location("verify_submission", Path(__file__).with_name("verify-submission.py"))
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)


class G11PackagingTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix="kfc-g11-pack-")
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.script = self.root / "scripts" / "package-submission.py"
        self.script.parent.mkdir()
        shutil.copyfile(Path(__file__).with_name(self.script.name), self.script)
        (self.root / "package.json").write_text('{"version": "test"}', encoding="utf-8")

    def pack(self):
        return subprocess.run(
            [sys.executable, "-X", "utf8", str(self.script)], cwd=self.root, capture_output=True,
            text=True, encoding="utf-8",
        )

    def test_only_g11_html_is_packaged_with_no_participant_exports(self):
        tool = "tools/g11-order-timing.html"
        html = "<title>Đo thời gian</title>".encode()
        (self.root / "tools").mkdir()
        (self.root / tool).write_bytes(html)
        (self.root / "docs").mkdir()
        (self.root / "docs/menu.json").write_text("{}", encoding="utf-8")
        private = [
            "tools/g11-A.json", "tools/g11-ABC.csv", "tools/other.html",
            "tools/nested/notes.txt", "docs/g11-B (1).json", "docs/G11-ABC.CSV",
        ]
        for name in private:
            path = self.root / name
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(b"synthetic participant data")

        result = self.pack()
        self.assertEqual(result.returncode, 0, result.stderr)
        archive = Path(json.loads(result.stdout)["archive"])
        _, _, contents = verifier.inspect_archive(archive)
        self.assertEqual(contents.get(tool), html)
        self.assertIn("docs/menu.json", contents)
        for name in private:
            self.assertNotIn(name, contents)

    def test_missing_g11_tool_stops_packaging_before_writing_a_zip(self):
        result = self.pack()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("tools/g11-order-timing.html", result.stderr)
        self.assertFalse(list(self.root.rglob("*.zip")))


class SubmissionTests(unittest.TestCase):
    def make_archive(self, directory, actual=b"safe source", extra=None):
        archive = Path(directory) / "synthetic-source.zip"
        source = b"safe source"
        manifest = {"files": [{"path": "README.md", "bytes": len(source), "sha256": hashlib.sha256(source).hexdigest()}]}
        with zipfile.ZipFile(archive, "w") as zipped:
            zipped.writestr("README.md", actual)
            zipped.writestr("submission-manifest.json", json.dumps(manifest))
            if extra:
                zipped.writestr(extra, b"synthetic")
        archive.with_suffix(".sha256").write_text(f"{hashlib.sha256(archive.read_bytes()).hexdigest()}  {archive.name}", encoding="utf-8")
        return archive

    def test_valid_and_individual_file_tampering(self):
        with tempfile.TemporaryDirectory(prefix="kfc-submission-test-") as directory:
            verifier.inspect_archive(self.make_archive(directory))
            with self.assertRaisesRegex(ValueError, "digest/size mismatch"):
                verifier.inspect_archive(self.make_archive(directory, actual=b"tampered"))

    def test_private_traversal_and_unlisted_files(self):
        with tempfile.TemporaryDirectory(prefix="kfc-submission-test-") as directory:
            for name in ["../outside", "C:/outside", "src/../outside", ".local/store.json", "src/.env.local", "extra.txt"]:
                with self.subTest(name=name), self.assertRaises(ValueError):
                    verifier.inspect_archive(self.make_archive(directory, extra=name))

    def test_outer_checksum_and_failed_evidence(self):
        with tempfile.TemporaryDirectory(prefix="kfc-submission-test-") as directory:
            archive = self.make_archive(directory)
            archive.with_suffix(".sha256").write_text("wrong", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "sidecar mismatch"):
                verifier.inspect_archive(archive)
        with self.assertRaises(ValueError):
            verifier.inspect_evidence({"evidence/check.log": b"FAIL: no tests ran"})


if __name__ == "__main__":
    unittest.main()
