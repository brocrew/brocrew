"""Replay reviewed inputs and verify the exact trees before a focused hosted check."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

EVIDENCE = Path(os.environ["RUNNER_TEMP"]) / "join-evidence"
PLAN = Path("join/private-preview.json")


def git(*args, allowed=(0,), data=None, env=None):
    result = subprocess.run(["git", *args], input=data, capture_output=True, env=env)
    if result.returncode not in allowed:
        raise RuntimeError((result.stderr or result.stdout).decode("utf-8"))
    return result.stdout


def object_id(*args, **kwargs):
    return git(*args, **kwargs).decode("ascii").strip()


def merged_tree(step, current):
    output = git(
        "merge-tree", "--write-tree", "--name-only", "--no-messages",
        f"--merge-base={step['base']}", current, step["source"], allowed=(0, 1),
    ).decode("utf-8")
    tree, *conflicts = output.splitlines()
    if set(conflicts) != set(step["conflicts"]):
        raise RuntimeError(f"Unexpected conflicts on {step['source']}: {conflicts}")
    patch = step.get("resolution")
    fixture = step.get("fixture")
    if not patch and not fixture:
        return tree
    with tempfile.TemporaryDirectory() as temporary:
        index = dict(os.environ, GIT_INDEX_FILE=str(Path(temporary) / "index"))
        git("read-tree", tree, env=index)
        if patch:
            git(
                "-c", "core.autocrlf=false", "apply", "--cached", "--binary",
                data=patch.encode("utf-8"), env=index,
            )
        if fixture:
            content = git("show", f"HEAD:{fixture['source']}")
            blob = object_id("hash-object", "-w", "--stdin", data=content)
            if blob != fixture["blob"]:
                raise RuntimeError(f"Unexpected replacement fixture: {blob}")
            git("update-index", "--cacheinfo", fixture["mode"], blob, fixture["path"], env=index)
        return object_id("write-tree", env=index)


def replay(steps, base, report):
    current = base
    with report.open("w", encoding="utf-8") as receipt:
        for step in steps:
            tree = merged_tree(step, current)
            if tree != step["tree"]:
                raise RuntimeError(f"Unexpected tree from {step['source']}: {tree}")
            current = object_id(
                "hash-object", "-t", "commit", "-w", "--stdin",
                data=step["commit"].encode("utf-8"),
            )
            if current != step["head"]:
                raise RuntimeError(f"Unexpected commit from {step['source']}: {current}")
            git("diff", "--check", f"{current}^", current)
            line = f'{step["source"]} {current} {tree}'
            print(line, flush=True)
            print(line, file=receipt)
    return current


def main():
    EVIDENCE.mkdir(exist_ok=True)
    shutil.copyfile("join/private-preview-check.sh", EVIDENCE / "check.sh")
    shutil.copyfile("join/console-summary.py", EVIDENCE / "console-summary.py")
    plan = json.loads(PLAN.read_text(encoding="utf-8"))
    base = plan["base"]
    recipes = (plan["joined"], *plan["removals"].values())
    pins = {base}
    for steps in recipes:
        for step in steps:
            pins.update((step["base"], step["source"]))
    git("fetch", "--no-tags", "origin", *sorted(pins))
    head = replay(plan["joined"], base, EVIDENCE / "joined.txt")
    for name, steps in plan["removals"].items():
        replay(steps, base, EVIDENCE / f"{name}.txt")
    for name, value in {"head": head, "tree": plan["joined"][-1]["tree"], "base": base}.items():
        (EVIDENCE / f"{name}.txt").write_bytes(f"{value}\n".encode("ascii"))
    git("checkout", "--detach", head)


if __name__ == "__main__":
    main()
