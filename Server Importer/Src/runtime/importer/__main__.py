import os
import sys

from .console import emit_result
from .job import run_import
from .remote import run_probe


def main():
    op = os.environ.get("IMPORTER_OP", "import")
    if op in ("test", "browse"):
        run_probe(op)
        return 0
    if op == "import":
        run_import()
        return 0
    emit_result({"ok": False, "error": "Unknown operation"})
    return 0


if __name__ == "__main__":
    sys.exit(main())
