"""Join checked and current source snapshots without moving any receiving branch."""
from pathlib import Path
import os
import re
import shutil
import subprocess
import tempfile

import resolve_paused
import resolve_owner

OUT = Path(os.environ["RUNNER_TEMP"]) / "join-evidence"
OUT.mkdir(exist_ok=True)
shutil.copyfile("join/check.sh", OUT / "check.sh")

INPUT = {
    "main": "fe08adb7a4a8d3cdd4c2a33d5ef293d969c35a92",
    "landing": "f39bea37d833af5ef0bd7ae6607997b72e6dc702",
    "prepared": "df0b8760b7a323317d6e319e251ca6ec34eb081d",
    "previous": "7e0136a28e9c30175c490024b260a1d6f3a574c3",
    "previous_before_phone": "e8b2da4debd6dde4e950b6052c3d50e555524a01",
    "panel_base": "122910a7ce95f2ed800eb09e66b3dd563a03b27c",
    "speech_used_by_assistant": "cb269577261534b6a1e9a53dfacb753b80db1fe3",
    "speech": "d87d42967ba892e2cb516dc8bb7db7ba6f4d7fd8",
    "phone_base": "ac37034074a8b78f6e66691dc2b9c9920da7d9d3",
    "phone": "79b847bec0e0bfe9c82f83c52ad80348def937ef",
    "server_file": "36338b90fed95e4dc905dcf3bae268bef918056b",
    "website": "7a2279bb5c29f294331a1f2f7503a603d77aab73",
    "reminders_used": "6b03e893196d8d7bce684a05f7d8e4bb2240dd6a",
    "paused": "54bf3333821a50dfb54ad468a6d8f3417d7c529f",
    "memory": "e72dc05df6744d15fcb3b7d87654310d98b85648",
    "backup_words": "a6722f67aa3eb29bb4aaaadd4dd4e6b773639fdb",
    "retire_hand_run": "fd55bb3e176d2578d3672b0968696a71e3eb4ec9",
    "plugin_files": "369afcd6f89da0ed7184c5815d82a1d0d2057927",
    "retire_plugin_gate": "f9507a32c5acfd00b3ec7671051b221952fff9ea",
    "clear_out": "678e35f5b5f7089aeef107e3542d7f4548a0ff41",
    "developer_docs": "a96532b1f7fdc898c03a92ba699f3142eaec6f3b",
    "sixth": "b1d2866259355ca93d17685bc4e86381f8e0a6fd",
    "assistant_marks": "18bde3716feb831e9f0813225c784401dca9e8f5",
    "assistant_endings": "605c112d36c1d4a6ced9a0f2bf4d86d715104ac4",
    "assistant_window": "0f33ad79498af616d28068face66caf05eb07eee",
    "accounts": "5d2d16a526681c0f5a1d93666b4483bf4a360659",
}
ENV = dict(
    os.environ,
    GIT_AUTHOR_NAME="BroCrew",
    GIT_AUTHOR_EMAIL="343827643+brocrew@users.noreply.github.com",
    GIT_COMMITTER_NAME="BroCrew",
    GIT_COMMITTER_EMAIL="343827643+brocrew@users.noreply.github.com",
)
RECEIPT = OUT / "receipt.txt"


def git(*args, allow=(0,), data=None, cwd=None, env=None):
    result = subprocess.run(
        ["git", *args], input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, env=env or ENV, cwd=cwd,
    )
    if result.returncode not in allow:
        raise RuntimeError(f"git {args[0]}: {result.stderr or result.stdout}")
    return result.stdout.strip(), result.returncode


def log(message):
    print(message, flush=True)
    with RECEIPT.open("a") as receipt:
        receipt.write(message + "\n")


def merge_base(left, right):
    return git("merge-base", left, right)[0]


def commit(tree, parent, subject):
    return git("-c", "commit.gpgsign=false", "commit-tree", tree, "-p", parent, "-m", subject)[0]



def fix_paused_wording(tree, paths, current, source):
    supported = {resolve_paused.COMPOSER, resolve_paused.FOOT_TEST}
    if set(paths) - supported:
        return None
    try:
        files = {}
        if resolve_paused.COMPOSER in paths:
            contents = git("show", f"{current}:{resolve_paused.COMPOSER}")[0]
            files[resolve_paused.COMPOSER] = resolve_paused.composer(contents)
        contents = git("show", f"{source}:{resolve_paused.FOOT_TEST}")[0]
        files[resolve_paused.FOOT_TEST] = resolve_paused.test(contents)
    except ValueError as error:
        log(f"UNRESOLVED paused queue wording: {error}")
        return None
    with tempfile.TemporaryDirectory() as directory:
        index = dict(ENV, GIT_INDEX_FILE=str(Path(directory) / "index"))
        git("read-tree", tree, env=index)
        for path, contents in files.items():
            blob = git("hash-object", "-w", "--stdin", data=contents + "\n")[0]
            git("update-index", "--add", "--cacheinfo", f"100644,{blob},{path}", env=index)
        return git("write-tree", env=index)[0]



def fix_owner_hunks(label, tree, paths):
    if label not in resolve_owner.EXPECTED or set(paths) != resolve_owner.EXPECTED[label]:
        return None
    try:
        files = {path: resolve_owner.resolve(path, git("show", f"{tree}:{path}")[0])
                 for path in paths}
    except (AssertionError, ValueError) as error:
        log(f"UNRESOLVED {label}: {error}")
        return None
    with tempfile.TemporaryDirectory() as directory:
        index = dict(ENV, GIT_INDEX_FILE=str(Path(directory) / "index"))
        git("read-tree", tree, env=index)
        for path, contents in files.items():
            blob = git("hash-object", "-w", "--stdin", data=contents)[0]
            git("update-index", "--add", "--cacheinfo", f"100644,{blob},{path}", env=index)
        return git("write-tree", env=index)[0]


def join(label, current, source, base, parent=None):
    output, status = git(
        "merge-tree", "--write-tree", "--name-only", "--messages",
        f"--merge-base={base}", current, source, allow=(0, 1),
    )
    lines = output.splitlines()
    tree = lines[0]
    if status:
        (OUT / f"{label}-conflicts.txt").write_text(output + "\n")
        paths = lines[1:lines.index("")] if "" in lines else lines[1:]
        log(f"CONFLICT {label} base={base} source={source}: {', '.join(paths)}")
        report_paths = [path for path in paths if git("cat-file", "-e", f"{tree}:{path}", allow=(0, 128))[1] == 0]
        for index, path in enumerate(report_paths, 1):
            blob = git("show", f"{tree}:{path}")[0]
            contexts = re.findall(r"<<<<<<< .*?>>>>>>> [^\n]*", blob, re.S)
            (OUT / f"{label}-hunk-{index}.txt").write_text(path + "\n\n" + "\n\n".join(contexts))
        resolved = fix_paused_wording(tree, paths, current, source) if label == "paused-queue-wording" else None
        if resolved is None:
            resolved = fix_owner_hunks(label, tree, paths)
        if resolved is None:
            return None
        tree = resolved
        log(f"RESOLVED {label} using the agreed integration hunks")
    if tree == git("rev-parse", f"{current}^{{tree}}")[0] and parent is None:
        log(f"PRESENT {label} base={base} source={source}")
        return current
    merged = commit(tree, parent or current, f"Integration preview: {label}")
    log(f"JOINED {label} base={base} source={source} head={merged} tree={tree}")
    return merged


def paths_for(label, base, tip):
    paths = git("diff", "--name-status", base, tip)[0]
    (OUT / f"{label}-paths.tsv").write_text(paths + "\n")


def main():
    for label, sha in INPUT.items():
        log(f"INPUT {label} {sha}")
    git("fetch", "--no-tags", "origin", *dict.fromkeys(INPUT.values()))
    base = INPUT["main"]
    landing = INPUT["landing"]
    assert git("rev-parse", base + "^{tree}")[0] == git("rev-parse", landing + "^{tree}")[0]
    previous = INPUT["previous"]
    prepared = INPUT["prepared"]
    paths_for("public-delta", prepared, landing)
    current = join("carried trial and prepared changes", base, INPUT["previous_before_phone"], prepared)
    if current is None:
        raise RuntimeError("The trial before the obsolete phone range did not join onto landed main")
    log(f"BASE_REFRESHED {base}, with the same tree as the last-round preview {landing}")
    # The already prepared reminders carry remains in the trial.
    log(f"PRESENT reminders prepared carry {INPUT['reminders_used']}")
    approved = [
        *[
            (label, INPUT[label], git("rev-parse", INPUT[label] + "^")[0])
            for label in ("memory", "backup_words", "retire_hand_run", "plugin_files",
                          "retire_plugin_gate", "clear_out", "developer_docs")
        ],
        ("speech", INPUT["speech"], merge_base(INPUT["speech_used_by_assistant"], INPUT["speech"])),
        ("paused queue wording", INPUT["paused"], prepared),
        ("website panel", INPUT["website"], merge_base(INPUT["panel_base"], INPUT["website"])),
        ("phone", INPUT["phone"], INPUT["phone_base"]),
        ("server-file", INPUT["server_file"], git("rev-parse", INPUT["server_file"] + "^")[0]),
    ]
    assert git("rev-list", "--count", INPUT["phone_base"] + ".." + INPUT["phone"])[0] == "9"
    for label, source, ancestor in approved:
        file_label = label.replace(" ", "-")
        paths_for(file_label, ancestor, source)
        patched = join(file_label, current, source, ancestor)
        if patched is None:
            log(f"OMITTED {file_label} until its conflicts are resolved")
        else:
            current = patched
    paths_for("against-last-trial", previous, current)
    paths_for("against-sixth", INPUT["sixth"], current)
    whitespace, status = git("diff", "--check", previous, current, allow=(0, 2, 3))
    if status:
        (OUT / "whitespace.txt").write_text(whitespace + "\n")
        log(f"WHITESPACE diff check reported exit {status}")
    git("update-ref", "refs/heads/integration-preview-result", current)
    if git("merge-base", "--is-ancestor", base, current, allow=(0, 1))[1] == 0:
        git("bundle", "create", str(OUT / "preview.bundle"), "refs/heads/integration-preview-result", f"^{base}")
    else:
        git("bundle", "create", str(OUT / "preview.bundle"), "refs/heads/integration-preview-result", f"^{previous}")
    (OUT / "head.txt").write_text(current + "\n")
    log(f"FINAL {current} {git('rev-parse', current + '^{tree}')[0]}")
    git("checkout", "--detach", current)


if __name__ == "__main__":
    main()
