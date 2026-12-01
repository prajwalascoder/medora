"""Download the pinned public evidence PDFs into the local Phase 2 workspace."""
import json
from pathlib import Path
from urllib.request import urlopen
import hashlib

from ingestion.io import atomic_bytes
from ingestion.pdf import file_hash


def main():
    root = Path.cwd() / "data/phase2_sources"
    manifest = Path(__file__).with_name("evidence_sources.json")
    for item in json.loads(manifest.read_text()):
        path = root / item["file"]
        if path.exists():
            if file_hash(path) != item["sha256"]:
                raise ValueError(f"Local evidence digest differs for {path.name}")
            continue
        with urlopen(item["reference"], timeout=35) as response:
            payload = response.read(40 * 1024 * 1024)
        if not payload.startswith(b"%PDF-") or hashlib.sha256(payload).hexdigest() != item["sha256"]:
            raise ValueError(f"Remote evidence digest differs for {path.name}")
        atomic_bytes(path, payload)


if __name__ == "__main__":
    main()
