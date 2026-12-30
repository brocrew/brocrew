"""Apply the agreed source ranges to the prior checked preview."""
from pathlib import Path
import os
import tempfile

from preview import ENV, INPUT, OUT, commit, git, join, log, paths_for

REFERENCE = "0eeb5662c9ce7ea764a8395b19473d191a40b5f4"
WEBSITE_CORRECTION = "9976f91fdb8731815f7a2b5a9a04570d3acfa9ab"
FIXTURE = "apps/desktop/test/dom/the-transcript-keeps-its-place.dom.test.ts"


def website_fixture(current):
    content = git("show", f"{current}:{FIXTURE}")[0]
    anchor = (
        "    words: { canOpen: true, fileManager: 'Finder', panel: false },\n"
        "    known: found,\n    ask: vi.fn(),\n    press: async () => null,\n"
    )
    assert content.count(anchor) == 1
    content = content.replace(anchor, anchor + "    beside: () => false,\n")
    with tempfile.TemporaryDirectory() as directory:
        index = dict(ENV, GIT_INDEX_FILE=str(Path(directory) / "index"))
        git("read-tree", current, env=index)
        blob = git("hash-object", "-w", "--stdin", data=content + "\n")[0]
        git("update-index", "--cacheinfo", f"100644,{blob},{FIXTURE}", env=index)
        head = commit(git("write-tree", env=index)[0], current,
                      "Keep the transcript resize fixture compatible with website links")
    log(f"FIXTURE {head} added the panel-disabled website callback")
    return head


def main():
    main = INPUT["main"]
    names = ["memory", "backup_words", "phone_base", "phone", "server_file", "website", "sixth"]
    git("fetch", "--no-tags", "origin", main, WEBSITE_CORRECTION, *(INPUT[name] for name in names))
    bundle = Path(os.environ["RUNNER_TEMP"]) / "previous-join" / "preview.bundle"
    git("bundle", "verify", str(bundle))
    git("fetch", "--no-tags", str(bundle), "refs/heads/integration-preview-result")
    assert git("rev-parse", "FETCH_HEAD")[0] == REFERENCE
    assert git("merge-base", main, REFERENCE)[0] == main
    log(f"INPUT previous {REFERENCE} on landed main {main}")
    log("The provisional previous accounts implementation remains. The five-part refresh is pending.")
    assert git("rev-parse", WEBSITE_CORRECTION + "^")[0] == INPUT["website"]
    current = website_fixture(REFERENCE)
    stages = [
        ("memory", INPUT["memory"], git("rev-parse", INPUT["memory"] + "^")[0]),
        ("backup_words", INPUT["backup_words"], git("rev-parse", INPUT["backup_words"] + "^")[0]),
        ("website address", WEBSITE_CORRECTION, INPUT["website"]),
        ("phone", INPUT["phone"], INPUT["phone_base"]),
        ("server-file", INPUT["server_file"], git("rev-parse", INPUT["server_file"] + "^")[0]),
    ]
    joined_phone = False
    for label, source, base in stages:
        if label == "server-file" and not joined_phone:
            log("OMITTED server-file until its phone prerequisite fits")
            continue
        paths_for(label, base, source)
        joined = join(label, current, source, base)
        if joined is None:
            log(f"OMITTED {label} until its conflicts are resolved")
        else:
            current = joined
            if label == "phone":
                joined_phone = True
    paths_for("against-last-trial", REFERENCE, current)
    paths_for("against-sixth", INPUT["sixth"], current)
    whitespace, status = git("diff", "--check", REFERENCE, current, allow=(0, 2, 3))
    if status:
        log("WHITESPACE diff check flagged the changed files")
        (OUT / "whitespace.txt").write_text(whitespace + "\n")
    git("update-ref", "refs/heads/integration-preview-result", current)
    git("bundle", "create", str(OUT / "preview.bundle"), "refs/heads/integration-preview-result", f"^{main}")
    (OUT / "head.txt").write_text(current + "\n")
    log(f"FINAL {current} {git('rev-parse', current + '^{tree}')[0]}")
    git("checkout", "--detach", current)


if __name__ == "__main__":
    main()
