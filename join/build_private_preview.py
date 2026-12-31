"""Retrieve the reviewed product from its completed qualification run."""

import os
from pathlib import Path
import shutil
import subprocess


LAUNCHER = "5651d5e75689272cde56c0bb6a1be669b5043984"
HEAD = "90c66d629987ace0b67f398bbee5f3850ca236d5"
TREE = "0d3cda4dad9efb9bc70787c996b54f783a4d9b56"
PARENT = "a0c3dd5378a8ba7947bd09083f4cdb2818d3e1fe"
BASE = "8cceba027eede3d9fad049d7b51186f891b5b6fc"


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def main():
    evidence = Path(os.environ["RUNNER_TEMP"]) / "join-evidence"
    evidence.mkdir(exist_ok=True)
    shutil.copyfile("join/private-preview-check.sh", evidence / "check.sh")
    shutil.copyfile("join/console-summary.py", evidence / "console-summary.py")
    git("fetch", "--no-tags", "origin", LAUNCHER)
    if (
        git("rev-parse", f"{LAUNCHER}^") != HEAD
        or git("rev-parse", f"{HEAD}^{{tree}}") != TREE
        or git("rev-parse", f"{HEAD}^") != PARENT
    ):
        raise RuntimeError("The qualification run does not match the pinned product")
    git("merge-base", "--is-ancestor", BASE, HEAD)
    for name, value in {"head": HEAD, "tree": TREE, "base": BASE}.items():
        (evidence / f"{name}.txt").write_bytes(f"{value}\n".encode("ascii"))
    print(f"Verified private source {HEAD} and tree {TREE}", flush=True)
    git("-c", "core.autocrlf=false", "checkout", "--detach", HEAD)


if __name__ == "__main__":
    main()
