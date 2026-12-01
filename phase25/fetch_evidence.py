"""Fetch the digest-pinned, public 2023 NTA booklet and final answer key."""
import hashlib
from pathlib import Path
from urllib.request import urlopen

from ingestion.io import atomic_bytes
from ingestion.pdf import file_hash

from .official import BOOKLET_SHA256, BOOKLET_URL, EVIDENCE_DIRECTORY, KEY_SHA256, KEY_URL

SOURCES = (
    ("nta-2023-final.pdf", KEY_URL, KEY_SHA256),
    ("nta-2023-english.pdf", BOOKLET_URL, BOOKLET_SHA256),
)


def main():
    folder = Path.cwd() / EVIDENCE_DIRECTORY
    for name, url, digest in SOURCES:
        target = folder / name
        if target.exists():
            if file_hash(target) != digest:
                raise ValueError(f"Local source digest differs for {name}")
            continue
        with urlopen(url, timeout=35) as response:
            pdf = response.read(20 * 1024 * 1024 + 1)
        if not pdf.startswith(b"%PDF-") or hashlib.sha256(pdf).hexdigest() != digest:
            raise ValueError(f"Remote source digest differs for {name}")
        atomic_bytes(target, pdf)


if __name__ == "__main__":
    main()
