"""Rebuild the source-only carry of the pinned public landing on the tested preview."""
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

from preview import ENV, INPUT, OUT, commit, git, log, paths_for

PREVIOUS = "e2788625bcc357bb1e6951525cbcd1935f293e04"
PUBLIC_BASE = "951b5ae4f43061e15075cd6e9f7de6e93de496c4"
LANDING = "e86094e058ad17a5633a036a24850c717b937dc9"
EXPECTED_TREE = "533f445e90b65db1406631518e3146a7104516d3"
ASSETS = "apps/desktop/src/renderer/src/assets/"
COMPONENTS = "apps/desktop/src/renderer/src/components/"
DOM = "apps/desktop/test/dom/"
RUNTIME = "apps/desktop/src/main/runtime/"
HOST = RUNTIME + "host-split/"
CHECKLIST = ASSETS + "checklist.css"

HUNKS = re.compile(r"^<<<<<<<[^\n]*\n(.*?)^=======\n(.*?)^>>>>>>>[^\n]*\n", re.M | re.S)
RESOLVE = {
    "4040feb29": {
        "apps/desktop/src/preload/index.ts": ("ours",),
        "apps/desktop/test/agents-own-folders-go-to-the-trash.test.ts": ("ours",),
        DOM + "storage-page.dom.test.ts": ("theirs",) * 6,
    },
    "c9153cb91": {
        HOST + "scheduled-work.ts": ("reminder sender", "ours"),
        RUNTIME + "runtime-host.ts": ("conversation line",),
    },
    "6afe10615": {
        COMPONENTS + "PromptComposer.vue": ("ours",),
        "apps/desktop/src/renderer/src/composables/useConnectionUsage.ts": ("ours",),
    },
    "95346f201": {
        ASSETS + "base.css": ("checklist rules",),
        COMPONENTS + "MarkdownWords.vue": ("reading directive",),
        DOM + "client-composer.dom.test.ts": ("both tests",),
    },
    "5aceee3a1": {
        HOST + "stop-asks.ts": ("ours",),
        HOST + "wakes-and-restarts.ts": ("ours",),
        COMPONENTS + "PromptComposer.vue": ("ours",),
        DOM + "words-typed-during-a-turn-say-not-sent-yet.dom.test.ts": ("ours",) * 2,
    },
    "2b1f1ad65": {DOM + "the-plumbing-is-louder.dom.test.ts": ("theirs",)},
    "e86094e05": {
        HOST + "queued-deliveries.ts": ("queue classifier",),
        HOST + "send-block.ts": ("turn tracking",),
        HOST + "turn-handover.ts": ("provider paths",),
    },
}


def contents(tree, path):
    return subprocess.check_output(["git", "show", f"{tree}:{path}"], text=True, env=ENV)


def resolved_hunk(rule, ours, theirs):
    if rule == "ours":
        return ours
    if rule == "theirs":
        return theirs
    if rule == "reminder sender":
        return theirs + ours.replace("${this.host.name(row.sender)}", "${sender}")
    if rule == "conversation line":
        return theirs.splitlines(keepends=True)[0] + ours
    if rule == "checklist rules":
        assert not ours and ".md-task-box {" in theirs
        return ours
    if rule == "reading directive":
        return theirs.split("    <p\n", 1)[0] + '    <PathFailure :why="marked.failure.value" />\n'
    if rule == "both tests":
        return ours + "})\n\n" + theirs
    if rule == "queue classifier":
        return "  isPersonRequest,\n"
    if rule == "turn tracking":
        return theirs + "      )\n" + ours.split("\n", 1)[1]
    if rule == "provider paths":
        return "      providerPaths,\n" + theirs
    raise ValueError(f"No resolution for {rule}")


def apply_resolutions(tree, paths, source):
    rules = RESOLVE[source[:9]]
    assert set(paths) == set(rules), (source, paths)
    files = {}
    for path, choices in rules.items():
        old = contents(tree, path)
        matches = list(HUNKS.finditer(old))
        assert len(matches) == len(choices), (source, path, len(matches))
        chunks = []
        end = 0
        for hunk, rule in zip(matches, choices, strict=True):
            chunks.append(old[end:hunk.start()])
            chunks.append(resolved_hunk(rule, hunk[1], hunk[2]))
            end = hunk.end()
            if rule == "checklist rules":
                rules_text = contents(tree, CHECKLIST)
                logical = rules_text.replace("margin-right:", "margin-inline-end:").replace(
                    "margin-left:", "margin-inline-start:"
                )
                assert logical.strip() == hunk[2].strip()
                files[CHECKLIST] = logical
        chunks.append(old[end:])
        files[path] = "".join(chunks)
    with tempfile.TemporaryDirectory() as directory:
        index = dict(ENV, GIT_INDEX_FILE=str(Path(directory) / "index"))
        git("read-tree", tree, env=index)
        for path, text in files.items():
            blob = git("hash-object", "-w", "--stdin", data=text)[0]
            git("update-index", "--add", "--cacheinfo", f"100644,{blob},{path}", env=index)
        return git("write-tree", env=index)[0]


def main():
    clone_floor = INPUT["main"]
    git("fetch", "--no-tags", "origin", LANDING)
    bundle = Path(os.environ["RUNNER_TEMP"]) / "previous-join" / "preview.bundle"
    git("bundle", "verify", str(bundle))
    git("fetch", "--no-tags", str(bundle), "refs/heads/integration-preview-result")
    assert git("rev-parse", "FETCH_HEAD")[0] == PREVIOUS
    head = PREVIOUS
    incoming = git("rev-list", "--first-parent", "--reverse", f"{PUBLIC_BASE}..{LANDING}")[0]
    for source in incoming.splitlines():
        result, status = git(
            "merge-tree", "--write-tree", "--name-only", "--no-messages",
            f"--merge-base={source}^", head, source, allow=(0, 1),
        )
        tree, *conflicts = result.splitlines()
        if status:
            (OUT / f"{source[:9]}-conflicts.txt").write_text(result + "\n")
            tree = apply_resolutions(tree, conflicts, source)
        if tree == git("rev-parse", f"{head}^{{tree}}")[0]:
            log(f"PRESENT {source}")
        else:
            head = commit(tree, head, f"Apply the landed delta {source[:9]} in the preview")
            log(f"JOINED {source} {head} {tree}")

    tree = git("rev-parse", head + "^{tree}")[0]
    assert tree == EXPECTED_TREE, (head, tree)
    paths_for("against-last-trial", PREVIOUS, head)
    log(f"FINAL {head} {tree}")
    if "--verify-only" in sys.argv:
        return
    git("update-ref", "refs/heads/integration-preview-result", head)
    git("bundle", "create", str(OUT / "preview.bundle"), "refs/heads/integration-preview-result", f"^{clone_floor}")
    (OUT / "head.txt").write_text(head + "\n")
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        print("product_changed=true", file=output)
    git("checkout", "--detach", head)


if __name__ == "__main__":
    main()
