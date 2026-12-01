"""Serve the local image-practice preview with answer data behind submission."""
import argparse
import hashlib
import hmac
import json
import secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


class PracticeData:
    def __init__(self, root):
        self.root = root
        directory = root / "data/phase25"
        self.items = {row["id"]: row for row in json.loads((directory / "image_practice_items.json").read_text())}
        self.solutions = {row["id"]: row for row in json.loads((directory / "image_practice_solutions.json").read_text())}
        self.question_paths = {path for row in self.items.values() for path in row["segment_paths"]}
        self.solution_paths = {asset["path"] for row in self.solutions.values() for asset in row["solution_images"]}
        self.secret = secrets.token_bytes(32)

    def signature(self, path):
        return hmac.new(self.secret, path.encode(), hashlib.sha256).hexdigest()

    def summary(self):
        return [{key: row[key] for key in ("id", "exam", "year", "session", "question_number")}
                for row in self.items.values()]

    def grade(self, qid, selected):
        if qid not in self.items or selected not in {"A", "B", "C", "D"}:
            return None
        solution = self.solutions[qid]
        paths = [asset["path"] for asset in solution["solution_images"]]
        return {"correct": selected in solution["accepted_options"], "accepted_options": solution["accepted_options"],
                "answer_status": solution["answer_status"], "solution_images": [
                    {"path": path, "token": self.signature(path), "page": asset["page"]}
                    for path, asset in zip(paths, solution["solution_images"])
                ]}


def handler_for(data):
    class Handler(BaseHTTPRequestHandler):
        def send_data(self, body, mimetype, status=200):
            self.send_response(status)
            self.send_header("Content-Type", mimetype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def send_json(self, body, status=200):
            self.send_data(json.dumps(body, ensure_ascii=False).encode(), "application/json", status)

        def do_GET(self):
            request = urlsplit(self.path)
            query = parse_qs(request.query)
            path = query.get("path", [""])[0]
            token = query.get("token", [""])[0]
            if request.path == "/":
                self.send_data(Path(__file__).with_name("practice.html").read_bytes(), "text/html; charset=utf-8")
            elif request.path == "/api/items":
                self.send_json(data.summary())
            elif request.path == "/api/item":
                item = data.items.get(query.get("id", [""])[0])
                self.send_json(item, 200 if item else 404)
            elif request.path == "/image" and (
                path in data.question_paths or path in data.solution_paths and hmac.compare_digest(token, data.signature(path))
            ):
                asset = (data.root / path).resolve()
                if (data.root / "data/assets").resolve() not in asset.parents or not asset.is_file():
                    self.send_error(404)
                else:
                    self.send_data(asset.read_bytes(), "image/png")
            else:
                self.send_error(404)

        def do_POST(self):
            try:
                length = int(self.headers.get("Content-Length", 0))
                if self.path != "/api/grade" or not 0 < length <= 1024:
                    return self.send_error(400)
                request = json.loads(self.rfile.read(length))
                result = data.grade(request["id"], request["choice"])
            except (KeyError, TypeError, ValueError):
                return self.send_error(400)
            self.send_json(result, 200 if result else 400)

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    args = parser.parse_args()
    data = PracticeData(args.root.resolve())
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler_for(data)) as server:
        print(f"Image practice is available on http://127.0.0.1:{server.server_port}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
