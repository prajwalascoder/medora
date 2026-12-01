"""Generate local word coordinates for an official image-only booklet."""
import argparse
import json
import subprocess
import tempfile
from pathlib import Path

import pymupdf

from ingestion.io import atomic_json
from ingestion.pdf import file_hash


def extract_words(source, output):
    swift = Path(__file__).with_name("apple_vision.swift")
    with tempfile.TemporaryDirectory(prefix="neet-booklet-") as temporary:
        folder = Path(temporary)
        binary = folder / "vision"
        subprocess.run(["swiftc", str(swift), "-O", "-o", str(binary)], check=True)
        images = []
        boxes = []
        with pymupdf.open(source) as document:
            for page in document:
                path = folder / f"{page.number + 1:03d}.png"
                page.get_pixmap(dpi=180, colorspace=pymupdf.csRGB, alpha=False).save(path)
                boxes.append((page.rect.width, page.rect.height))
                images.append(str(path))
        run = subprocess.run([str(binary), *images], check=True, capture_output=True, text=True)
        content = [json.loads(line) for line in run.stdout.splitlines()]
    if len(content) != len(boxes):
        raise ValueError("OCR did not emit one result per booklet page")
    atomic_json(output, {
        "pdf_sha256": file_hash(source), "method": "Apple Vision accurate, 180 dpi, English",
        "pages": [{"width": width, "height": height, "words": words}
                  for (width, height), words in zip(boxes, content)],
    }, indent=None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    args = parser.parse_args()
    extract_words(args.pdf, args.pdf.with_suffix(".ocr.json"))


if __name__ == "__main__":
    main()
