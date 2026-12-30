"""Join checked and current source snapshots without moving any receiving branch."""
from pathlib import Path
import os
import re
import shutil
import subprocess

OUT = Path(os.environ["RUNNER_TEMP"]) / "join-evidence"
OUT.mkdir(exist_ok=True)
shutil.copyfile("join/check.sh", OUT / "check.sh")

INPUT = {
    "main": "212b0de659ec1fed3a9518320f3f09ccb130f7bb",
    "landing": "f39bea37d833af5ef0bd7ae6607997b72e6dc702",
    "prepared": "df0b8760b7a323317d6e319e251ca6ec34eb081d",
    "previous": "7e0136a28e9c30175c490024b260a1d6f3a574c3",
    "panel_base": "122910a7ce95f2ed800eb09e66b3dd563a03b27c",
    "speech_used_by_assistant": "cb269577261534b6a1e9a53dfacb753b80db1fe3",
    "speech": "d87d42967ba892e2cb516dc8bb7db7ba6f4d7fd8",
    "phone_used": "dec51d74a7c2971875c941c7cecada3162ad9a2c",
    "phone": "d9924ab38a6e52e42a278b80a82281b44c81dee6",
    "server_file": "36338b90fed95e4dc905dcf3bae268bef918056b",
    "website": "7a2279bb5c29f294331a1f2f7503a603d77aab73",
    "reminders_used": "6b03e893196d8d7bce684a05f7d8e4bb2240dd6a",
    "reminders": "3b330a6276f6e68f3f6af722cc0db88ba1882c90",
    "paused": "54bf3333821a50dfb54ad468a6d8f3417d7c529f",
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


def git(*args, allow=(0,), data=None, cwd=None):
    result = subprocess.run(
        ["git", *args], input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, env=ENV, cwd=cwd,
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
        return None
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
    assert git("rev-parse", landing + "^")[0] == base
    assert git("rev-parse", landing + "^{tree}")[0] == "dbe37354b281235818de0410555819ce15783d41"
    landing_on_main = commit(git("rev-parse", landing + "^{tree}")[0], base, "Preview the final landing round")
    previous = INPUT["previous"]
    prepared = INPUT["prepared"]
    paths_for("public-delta", prepared, landing)
    current = join("carried trial and prepared changes", landing_on_main, previous, prepared)
    if current is None:
        # Keep checking the previously integrated branch and expose exact conflicts for the rebase.
        current = previous
        log("PARTIAL Previous trial is the fallback base for checks")
    else:
        log(f"BASE_REFRESHED {base} with last round {landing}")
    approved = [
        ("speech", INPUT["speech"], merge_base(INPUT["speech_used_by_assistant"], INPUT["speech"])),
        ("paused queue wording", INPUT["paused"], prepared),
        ("reminders", INPUT["reminders"], INPUT["reminders_used"]),
        ("website panel", INPUT["website"], merge_base(INPUT["panel_base"], INPUT["website"])),
        ("phone", INPUT["phone"], merge_base(INPUT["server_file"], INPUT["phone"])),
    ]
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
    git("diff", "--check", previous, current)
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
