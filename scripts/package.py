"""Build the student-facing ZIP using only the Python standard library."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
import json

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "extension"
DEST = ROOT / "dist" / "kejian-chrome.zip"


def build():
    manifest = json.loads((SOURCE / "manifest.json").read_text(encoding="utf-8"))
    # Chromium derives the extension ID from this public key. A fresh release
    # installed by dropping its ZIP updates the same extension and local planner.
    manifest["key"] = (ROOT / "scripts" / "chrome-public-key.txt").read_text(encoding="ascii").strip()
    manifest_bytes = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    DEST.parent.mkdir(exist_ok=True)
    tmp = DEST.with_suffix(".tmp")
    with ZipFile(tmp, "w") as archive:
        for file in sorted(SOURCE.rglob("*")):
            relative = file.relative_to(SOURCE)
            if file.is_symlink():
                raise ValueError(f"Unexpected symbolic link: {relative}")
            if not file.is_file() or any(p.startswith(".") for p in relative.parts):
                continue
            entry = ZipInfo(relative.as_posix(), (1980, 1, 1, 0, 0, 0))
            entry.compress_type = ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, manifest_bytes if entry.filename == "manifest.json" else file.read_bytes())
    with ZipFile(tmp) as archive:
        assert archive.testzip() is None
        assert json.loads(archive.read("manifest.json")) == manifest
    tmp.replace(DEST)
    print(f"{DEST.name} · v{manifest['version']} · {DEST.stat().st_size:,} bytes")


if __name__ == "__main__":
    build()
