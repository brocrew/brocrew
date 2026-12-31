"""Reconstruct and verify the reviewed dependency repair on the qualified preview."""

import os
from pathlib import Path
import shutil
import subprocess
import tempfile


LAUNCHER = "5651d5e75689272cde56c0bb6a1be669b5043984"
HEAD = "90c66d629987ace0b67f398bbee5f3850ca236d5"
TREE = "0d3cda4dad9efb9bc70787c996b54f783a4d9b56"
PARENT = "a0c3dd5378a8ba7947bd09083f4cdb2818d3e1fe"
BASE = "8cceba027eede3d9fad049d7b51186f891b5b6fc"
REPAIR_HEAD = "13a18b150784f30a9d9028906c4478abe134d694"
REPAIR_TREE = "47178186a090081a9da1786044d7f7246b067e6b"


def git(*args, env=None, data=None):
    return subprocess.check_output(["git", *args], input=data, env=env).decode("utf-8").strip()


def apply_reviewed_contract():
    with tempfile.TemporaryDirectory() as temporary:
        index = dict(os.environ, GIT_INDEX_FILE=str(Path(temporary) / "index"))
        git("read-tree", HEAD, env=index)
        git(
            "-c", "core.autocrlf=false", "apply", "--cached", "--binary",
            data=subprocess.check_output(["git", "show", "HEAD:join/sign-in-contract.patch"]), env=index,
        )
        tree = git("write-tree", env=index)
    if tree != REPAIR_TREE:
        raise RuntimeError(f"Unexpected dependency repair tree: {tree}")
    head = git(
        "hash-object", "-t", "commit", "-w", "--stdin",
        data=subprocess.check_output(["git", "show", "HEAD:join/sign-in-contract.commit"]),
    )
    if (
        head != REPAIR_HEAD
        or git("rev-parse", f"{head}^") != HEAD
        or git("rev-parse", f"{head}^{{tree}}") != REPAIR_TREE
    ):
        raise RuntimeError("The contract repair does not match its reviewed commit")
    git("diff", "--check", HEAD, head)
    return head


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
    final_head = apply_reviewed_contract()
    for name, value in {"head": final_head, "tree": REPAIR_TREE, "base": BASE}.items():
        (evidence / f"{name}.txt").write_bytes(f"{value}\n".encode("ascii"))
    print(f"Verified private source {final_head} and tree {REPAIR_TREE}", flush=True)
    git("checkout", "--detach", final_head)


if __name__ == "__main__":
    main()
