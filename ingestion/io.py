import csv
import json
import os
import tempfile
from pathlib import Path


def atomic_bytes(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(payload)
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def atomic_json(path, value, indent=2):
    atomic_bytes(path, (json.dumps(value, ensure_ascii=False, indent=indent) + "\n").encode())


def atomic_csv(path, fields, records):
    import io

    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=fields, extrasaction="ignore")
    writer.writeheader()
    for row in records:
        writer.writerow({
            field: json.dumps(value, ensure_ascii=False) if isinstance(value, (dict, list)) else value
            for field, value in row.items()
        })
    atomic_bytes(path, stream.getvalue().encode())
