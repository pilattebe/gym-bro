"""Check the Pages artifact boundary without third-party dependencies."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("build_site", ROOT / "tools/build_site.py")
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class BuildTests(unittest.TestCase):
    def test_only_public_assets_are_packaged(self):
        with tempfile.TemporaryDirectory(dir=ROOT) as directory:
            output = builder.build(Path(directory) / "site")
            self.assertTrue((output / "index.html").is_file())
            self.assertTrue((output / "manifest.webmanifest").is_file())
            self.assertTrue((output / "sw.js").is_file())
            self.assertFalse((output / ".tools").exists())
            self.assertFalse((output / "tests").exists())
            self.assertFalse((output / "draft.md").exists())
            self.assertFalse((output / "serve.py").exists())

    def test_unexpected_output_is_preserved_and_rejected(self):
        with tempfile.TemporaryDirectory(dir=ROOT) as directory:
            output = Path(directory)
            private = output / "private-backup.json"
            private.write_text('{"private":true}')
            with self.assertRaisesRegex(ValueError, "Unexpected build output"):
                builder.build(output)
            self.assertEqual(private.read_text(), '{"private":true}')
            self.assertFalse((output / "index.html").exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
