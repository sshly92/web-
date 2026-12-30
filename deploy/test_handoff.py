"""Local handoff checks. Run python deploy/test_handoff.py from the project root."""
import hashlib
import io
import os
from pathlib import Path
import re
import shutil
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile
from email.message import Message

import package
import prepare
import verify


class HandoffTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name).resolve()

    def test_init_does_not_overwrite_secrets(self):
        shutil.copy(package.ROOT / ".env.example", self.root)
        prepare.init(self.root)
        path = self.root / ".env"
        original = path.read_bytes()
        if os.name == "posix":
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        values = re.findall(rb"(?m)^(?:POSTGRES_PASSWORD|JWT_SECRET)=([0-9a-f]{64})$", original)
        self.assertEqual(len(set(values)), 2)
        with self.assertRaises(prepare.CheckError):
            prepare.init(self.root)
        self.assertEqual(original, path.read_bytes())

    def test_archive_contains_only_delivery_files(self):
        path = self.root / "handoff.zip"
        package.package(path)
        with zipfile.ZipFile(path) as z:
            prefix = "MockMate-deploy/"
            hashes = z.read(prefix + "SHA256SUMS").decode().splitlines()
            self.assertEqual(len(hashes), 5)
            for line in hashes:
                checksum, name = line.split("  ")
                self.assertEqual(checksum, hashlib.sha256(z.read(prefix + name)).hexdigest())
            data = z.read(prefix + "mockmate.tar.gz")
        with tarfile.open(fileobj=io.BytesIO(data)) as tar:
            for member in tar:
                parts = set(Path(member.name).parts)
                self.assertTrue(member.isfile() and not member.name.startswith("/"))
                self.assertFalse(parts & {"..", ".env", "node_modules", ".git", "data", "dist"})
            self.assertIn("web/src/app/pages/jobs/job-guides.ts", tar.getnames())
            self.assertIn("server/drizzle/meta/_journal.json", tar.getnames())
            self.assertIn("server/drizzle/0006_official_banks.sql", tar.getnames())
            self.assertIn("server/src/official/catalog.ts", tar.getnames())
            self.assertIn("server/src/official/seed.ts", tar.getnames())
            self.assertIn("server/drizzle/0007_question_study.sql", tar.getnames())
            self.assertIn("server/src/official/study-index.ts", tar.getnames())
            self.assertEqual(len([name for name in tar.getnames() if name.startswith("server/src/official/study/")]), 10)
            self.assertIn("web/src/app/pages/banks/question-study.ts", tar.getnames())
        with self.assertRaises(FileExistsError):
            package.package(path)

    def test_secret_filter(self):
        file = self.root / "sample.txt"
        file.write_text("AI_API_KEY=test-only\n")
        with self.assertRaises(ValueError):
            package.read_file(file)

    def test_preflight_blocks_exposed_services_and_admin_bootstrap(self):
        api = {"environment": {"JWT_SECRET": "a" * 64, "AI_DAILY_QUOTA": "120",
                               "SESSION_TIMEOUT_MINUTES": "60", "ADVANCE_RATE_LIMIT": "20"}}
        db = {"environment": {"POSTGRES_PASSWORD": "b" * 64}}
        port = {"host_ip": "127.0.0.1", "target": 80, "published": "8080"}
        config = {"services": {"api": api, "postgres": db, "nginx": {"ports": [port]}}}
        prepare.validate(config, False, False)
        for item, change in [(api, {"ports": [3000]}), (db, {"ports": [5432]}),
                             (api["environment"], {"ADMIN_EMAILS": "demo@example.com"}),
                             (api["environment"], {"AI_API_KEY": "unexpected"}),
                             (port, {"host_ip": "0.0.0.0"})]:
            with self.subTest(change=change), patch.dict(item, change), self.assertRaises(prepare.CheckError):
                prepare.validate(config, False, False)

    @patch("verify.fetch")
    def test_rejects_lost_query(self, fetch):
        fetch.return_value = ({"Location": "https://demo.example.com/jobs"}, b"")
        with self.assertRaises(ValueError):
            verify.verify("https://demo.example.com")

    @patch("verify.fetch")
    def test_rejects_html_in_place_of_javascript(self, fetch):
        html = Message()
        html["Content-Type"] = "text/html"
        fetch.side_effect = [({}, b'{"status":"ok","ai":"mock"}'),
                             (html, b'<app-root></app-root><script src="main-test.js"></script>'),
                             (html, b"<app-root></app-root>")]
        with self.assertRaisesRegex(ValueError, "主脚本"):
            verify.verify("http://127.0.0.1:8080")


if __name__ == "__main__":
    unittest.main()
