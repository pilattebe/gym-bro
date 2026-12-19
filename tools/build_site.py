"""Package only public app assets for GitHub Pages."""
from pathlib import Path
import hashlib
import re
import shutil

ROOT = Path(__file__).resolve().parent.parent
ASSETS = (
    "index.html", "styles.css", "app.js", "store.js", "persistence.js", "detector.js", "audio.js",
    "coach.js", "catalog.js", "model-worker.js", "sw.js", "manifest.webmanifest", "icon.svg",
    "icon-192.png", "icon-512.png", "icon-maskable.png", "CNAME", ".nojekyll",
)


def build(destination=None):
    destination = Path(destination) if destination is not None else ROOT / "_site"
    for name in ASSETS:
        source = ROOT / name
        if source.is_symlink() or not source.is_file():
            raise ValueError(f"Missing or unsafe app asset: {name}")
    if destination.is_symlink():
        raise ValueError("The build destination must not be a symbolic link.")
    destination.mkdir(parents=True, exist_ok=True)
    for entry in destination.iterdir():
        if entry.name not in ASSETS or entry.is_symlink() or not entry.is_file():
            raise ValueError(f"Unexpected build output: {entry.name}. Use an empty directory.")
    for name in ASSETS:
        shutil.copyfile(ROOT / name, destination / name)
    digest = hashlib.sha256()
    for name in ASSETS:
        digest.update(name.encode())
        digest.update((ROOT / name).read_bytes())
    worker = destination / "sw.js"
    worker.write_text(re.sub(r'const CACHE = "gym-bro-shell-[^"]+";', f'const CACHE = "gym-bro-shell-{digest.hexdigest()[:16]}";', worker.read_text()))
    return destination


if __name__ == "__main__":
    output = build()
    print(f"Packaged {len(ASSETS)} public app assets in {output}")
