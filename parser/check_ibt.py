"""Is this .ibt ready for the app? See proctor_parser/check.py.

Usage:
    python -I parser/check_ibt.py "<file.ibt>" [--json out.json]

-I keeps Python from importing anything from the file's own folder; this
script puts the parser package on the path itself. Exit code 1 if any check
FAILs.
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from proctor_parser.check import check  # noqa: E402


def main(argv: list[str]) -> int:
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 2
    rep = check(argv[0])
    print(rep.text())
    if "--json" in argv:
        out = Path(argv[argv.index("--json") + 1])
        out.write_text(json.dumps({
            "path": rep.path,
            "findings": [f.__dict__ for f in rep.findings],
            "facts": rep.facts,
        }, indent=2, default=str))
    return 1 if rep.failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
