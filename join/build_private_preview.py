"""Reconstruct the qualified preview and its landed repairs."""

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

CARRIES = (
    (
        "16db6ebc8f553a3fbd48104426ffba90023974ba",
        "e91f4f23418669ee6d0a6cdc1bcae5088b82a154",
        "15f5a94531ac85a662442ede19bf1327ffa74082",
    ),
    (
        "d9c0408bd6d68c4d85f6a8600ecaa25cdc11691e",
        "9bea56f24a0043f7affec0777d3edc7ccb98392f",
        "58665cef9ae2b6c8cd8dfe1cd517cc738a492f33",
    ),
    (
        "0da4b4ace9460dfb2ae1401a0d833bfca200b300",
        "61dbb884e96e9cafe89b01b56252fffdeeae7b95",
        "b89dbb9e1c25bc517c040e8ad50267bfcbb776a9",
    ),
)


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


def apply_landed_carries(parent):
    git("fetch", "--no-tags", "origin", CARRIES[-1][0])
    for landed, expected_head, expected_tree in CARRIES:
        patch = subprocess.check_output(["git", "diff", "--binary", f"{landed}^", landed])
        with tempfile.TemporaryDirectory() as temporary:
            index = dict(os.environ, GIT_INDEX_FILE=str(Path(temporary) / "index"))
            git("read-tree", parent, env=index)
            git("-c", "core.autocrlf=false", "apply", "--cached", "--binary", env=index, data=patch)
            tree = git("write-tree", env=index)
        if tree != expected_tree:
            raise RuntimeError(f"Unexpected receiving tree for {landed}: {tree}")
        metadata = subprocess.check_output(["git", "show", f"HEAD:join/{landed}.commit"])
        head = git("hash-object", "-t", "commit", "-w", "--stdin", data=metadata)
        if (
            head != expected_head
            or git("rev-parse", f"{head}^") != parent
            or git("rev-parse", f"{head}^{{tree}}") != expected_tree
        ):
            raise RuntimeError(f"The carry of {landed} does not match its pinned commit")
        git("diff", "--check", parent, head)
        parent = head
    return parent, CARRIES[-1][2]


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
    final_head, final_tree = apply_landed_carries(apply_reviewed_contract())
    for name, value in {"head": final_head, "tree": final_tree, "base": BASE}.items():
        (evidence / f"{name}.txt").write_bytes(f"{value}\n".encode("ascii"))
    print(f"Verified private source {final_head} and tree {final_tree}", flush=True)
    git("checkout", "--detach", final_head)


if __name__ == "__main__":
    main()
