import argparse
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from contextlib import contextmanager
import hashlib
import json
import logging
from pathlib import Path

import pymupdf
from pydantic import ValidationError

from .extract import digest_json, extract_document
from .inventory import LAYOUT, build_inventory, write_inventory
from .io import atomic_json
from .models import Question
from .pilot import failures, select_pilot
from .reports import json_record, write_results

LOG = logging.getLogger(__name__)


@contextmanager
def run_lock(root):
    """Allow one coordinator to publish reports at a time."""
    import fcntl

    path = root / "data/extracted/run.lock"
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as err:
            raise RuntimeError("Another ingestion run is already writing to this workspace.") from err
        yield


def pipeline_revision():
    root = Path(__file__).resolve().parent
    modules = ("answers.py", "extract.py", "layout.py", "models.py", "pdf.py")
    checksum = hashlib.sha256(f"PyMuPDF {pymupdf.__version__}".encode())
    for module in modules:
        checksum.update((root / module).read_bytes())
    return checksum.hexdigest()


def source_assets(question):
    yield from question.original_question_image_assets
    yield from question.mathematical_expressions
    yield from question.diagram_assets
    if question.worked_solution:
        yield from question.worked_solution.original_assets


def recover_checkpoint(root, path, token):
    if not path.is_file():
        return None
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        if value["token"] != token:
            return None
        questions = [Question.model_validate(item) for item in value["questions"]]
        for question in questions:
            for asset in source_assets(question):
                local = root / asset.path
                if not local.is_file() or local.stat().st_size == 0:
                    return None
        return questions, value["diagnostics"]
    except (OSError, KeyError, TypeError, ValueError, ValidationError) as err:
        LOG.warning("Rebuilding unreadable checkpoint %s: %s", path.name, err)
        return None


def checkpoint_token(source, revision, dpi):
    source_data = json_record(source)
    del source_data["cross_page_questions"]
    return digest_json([revision, dpi, source_data])


def process_source(root, source, revision, dpi, force):
    path = root / "data/extracted" / f"{source.sha256}.json"
    token = checkpoint_token(source, revision, dpi)
    cache = None if force else recover_checkpoint(root, path, token)
    if cache is not None:
        questions, diagnostics = cache
        return {"status": "processed", "questions": questions, "diagnostics": diagnostics, "checkpoint": "hit"}
    questions, diagnostics = extract_document(root, source, dpi)
    atomic_json(path, {
        "token": token, "questions": [json_record(item) for item in questions], "diagnostics": diagnostics,
    }, indent=None)
    return {"status": "processed", "questions": questions, "diagnostics": diagnostics, "checkpoint": "written"}


def record_result(runs, source, get_result):
    try:
        result = get_result()
    except BrokenProcessPool:
        raise
    except Exception as err:
        LOG.exception("Failed to process %s", source.path)
        result = {"status": "failed", "error": f"{type(err).__name__}: {err}"}
    else:
        LOG.info("Processed %s: %d questions (%s checkpoint)", source.path, len(result["questions"]),
                 result["checkpoint"])
    runs[source.sha256] = result
    return result


def compatible(source):
    return source.layout == LAYOUT and all((source.examination, source.year, source.session))


def execute(root, args):
    inventory = build_inventory(root)
    write_inventory(root, inventory)
    state = {"status": "not_run", "source_pdf": None, "failures": []}
    runs = {}
    if args.mode == "inspect":
        LOG.info("Inventoried %d source PDFs", len(inventory))
        return 0
    pilot = select_pilot(inventory)
    revision = pipeline_revision()
    if pilot is None:
        state.update(status="blocked", failures=["Could not locate a unique RE-NEET 2026 pilot."])
    elif not compatible(pilot):
        state.update(status="blocked", source_pdf=pilot.path, failures=["Pilot layout could not be confirmed."])
    else:
        result = record_result(runs, pilot, lambda: process_source(root, pilot, revision, args.dpi, args.force))
        if result["status"] == "failed":
            state.update(status="failed", source_pdf=pilot.path, failures=[result["error"]])
        else:
            problems = failures(pilot, result["questions"], result["diagnostics"])
            state.update(status="failed" if problems else "passed", source_pdf=pilot.path, failures=problems,
                         pages=pilot.pages, questions=len(result["questions"]),
                         answer_key_pages=pilot.answer_key_pages, solutions_start=pilot.solution_pages[0]
                         if pilot.solution_pages else None)
    LOG.info("Pilot structural gate: %s", state["status"])
    if args.mode == "all" and state["status"] == "passed":
        sources = [source for source in inventory if not source.duplicate_of and source.sha256 != pilot.sha256]
        for source in sources:
            if not compatible(source):
                runs[source.sha256] = {"status": "unsupported", "error": "Layout or exam identity is unconfirmed."}
        sources = [source for source in sources if compatible(source)]
        if args.jobs == 1:
            for source in sources:
                record_result(runs, source, lambda: process_source(root, source, revision, args.dpi, args.force))
        else:
            try:
                with ProcessPoolExecutor(max_workers=args.jobs) as pool:
                    jobs = [(source, pool.submit(process_source, root, source, revision, args.dpi, args.force))
                            for source in sources]
                    for source, future in jobs:
                        record_result(runs, source, future.result)
            except BrokenProcessPool:
                LOG.warning("One worker exited early. Resuming outstanding sources sequentially.")
                for source in sources:
                    if source.sha256 not in runs:
                        record_result(runs, source, lambda: process_source(root, source, revision, args.dpi, False))
    if args.mode == "pilot":
        atomic_json(root / "reports/pilot_summary.json", state)
    else:
        for source in inventory:
            result = runs.get(source.sha256, {})
            if result.get("status") == "processed":
                source.cross_page_questions = sorted({
                    question.question_number for question in result["questions"]
                    if len(question.source_page_numbers) > 1
                })
        write_inventory(root, inventory)
        totals = write_results(root, inventory, runs, state, args.mode)
        LOG.info("Published %d questions across %d source PDFs", totals["questions_extracted"],
                 totals["processed_pdf_files"])
    return int(state["status"] != "passed" or any(result["status"] == "failed" for result in runs.values()))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__ or "Inspect and extract local historical exam PDFs")
    parser.add_argument("mode", choices=("inspect", "pilot", "all"), nargs="?", default="all")
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--dpi", type=int, default=300)
    parser.add_argument("--jobs", type=int, default=1, help="Number of local processes for the archive run.")
    parser.add_argument("--force", action="store_true", help="Rebuild JSON checkpoints from the original sources.")
    args = parser.parse_args(argv)
    if args.dpi < 200 or args.jobs < 1:
        parser.error("DPI must be at least 200 and jobs must be positive.")
    root = args.root.resolve()
    reports = root / "reports"
    reports.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s",
                        handlers=[logging.StreamHandler(), logging.FileHandler(reports / "ingestion.log")])
    try:
        with run_lock(root):
            return execute(root, args)
    except RuntimeError as err:
        LOG.error("%s", err)
        return 1

