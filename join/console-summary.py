"""Export only counts and repository test-file names, never assertion messages."""

from pathlib import Path
import re
import sys


path = Path(sys.argv[1])
if not path.exists():
    print("No command output was recorded.")
    sys.exit(0)

counts = re.compile(
    r"\b(Test Files|Tests)\s+"
    r"((?:[0-9]+ (?:passed|failed|skipped|todo)(?:\s*\|\s*|\s*))+)"
)
test_path = re.compile(
    r"^(?:FAIL|❯|×)\s+(?:\|[a-zA-Z_-]+\|\s+)?"
    r"((?:apps|packages|plugins|scripts|test)/[a-zA-Z0-9_./-]+\.(?:test|spec)\.(?:[cm]?[jt]sx?))"
    r"(?:\s|$)"
)
escapes = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
notices = {
    "ELIFECYCLE": "A package script returned an error.",
    "ERR_PNPM_": "pnpm reported a package-manager error.",
    "AssertionError": "An assertion failed.",
    "TimeoutError": "An operation timed out.",
    "exceeded timeout": "A test exceeded its timeout.",
    "error TS": "TypeScript reported a diagnostic.",
}
reported = set()
with path.open(encoding="utf-8", errors="replace") as output:
    for raw in output:
        line = escapes.sub("", raw)
        if match := counts.search(line):
            print(" ".join(part.strip() for part in match.groups()))
        if match := test_path.match(line):
            reported.add("Reported test file: " + match[1])
        for pattern, notice in notices.items():
            if pattern in line:
                reported.add(notice)
for entry in sorted(reported):
    print(entry, flush=True)
