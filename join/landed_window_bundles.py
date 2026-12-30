"""Bring the landed window and plugin bundles into the checked preview."""
import os
from pathlib import Path
import tempfile

from preview import ENV, INPUT, OUT, commit, git, join, log, paths_for
from receiving_delta import LANDED_B
from receiving_resolved import LANDED_THREE
from resolve_owner import MARKERS

PREVIOUS = "6e7cb72989c4c0d151ec394f6a54c5c33da8ee53"
WEBSITE = "f286d4237981ee37637b412dd8ad0e01cae8d99d"
PLUGIN_BUNDLE = "951b5ae4f43061e15075cd6e9f7de6e93de496c4"
EXPECTED_WINDOW_HUNKS = {
    "apps/desktop/src/renderer/src/components/PromptComposer.vue": (
        "const stopKey", "${stopKey}", "Queue sends it after Resume",
    ),
    "apps/desktop/test/dom/the-transcript-keeps-its-place.dom.test.ts": ("beside: () => false",),
    "apps/desktop/test/dom/words-typed-during-a-turn-say-not-sent-yet.dom.test.ts": (
        "RUNNING_HINT = 'Esc stops the agent.'",
    ),
}


def resolve_window_bundle(head):
    raw, status = git(
        "merge-tree", "--write-tree", "--name-only", "--messages",
        f"--merge-base={LANDED_B}", head, LANDED_THREE, allow=(0, 1),
    )
    lines = raw.splitlines()
    tree = lines[0]
    if status == 0:
        return commit(tree, head, "Carry the landed window bundle")
    (OUT / "landed-window-conflicts.txt").write_text(raw + "\n")
    paths = lines[1:lines.index("")] if "" in lines else lines[1:]
    if set(paths) != EXPECTED_WINDOW_HUNKS.keys():
        log(f"DEFER landed window bundle: unexpected conflicting files {paths}")
        return head
    with tempfile.TemporaryDirectory() as directory:
        index = dict(ENV, GIT_INDEX_FILE=str(Path(directory) / "index"))
        git("read-tree", tree, env=index)
        for path in paths:
            blob = git("show", f"{tree}:{path}")[0]
            hunks = MARKERS.findall(blob)
            selected = "\n".join(left for left, _ in hunks)
            markers = EXPECTED_WINDOW_HUNKS[path]
            assert len(hunks) == len(markers) and all(marker in selected for marker in markers), path
            fixed = MARKERS.sub(lambda hunk: hunk.group(1), blob) + "\n"
            assert "<<<<<<<" not in fixed and ">>>>>>>" not in fixed, path
            oid = git("hash-object", "-w", "--stdin", data=fixed)[0]
            git("update-index", "--cacheinfo", f"100644,{oid},{path}", env=index)
        tree = git("write-tree", env=index)[0]
    result = commit(tree, head, "Carry the landed window bundle with the agreed composer wording")
    log(f"RESOLVED landed window bundle: {result} {tree}")
    return result


def main():
    base = INPUT["main"]
    git("fetch", "--no-tags", "origin", base, PLUGIN_BUNDLE)
    assert git("rev-parse", PLUGIN_BUNDLE + "^")[0] == WEBSITE
    assert git("rev-parse", WEBSITE + "^")[0] == LANDED_THREE
    bundle = Path(os.environ["RUNNER_TEMP"]) / "previous-join" / "preview.bundle"
    git("bundle", "verify", str(bundle))
    git("fetch", "--no-tags", str(bundle), "refs/heads/integration-preview-result")
    assert git("rev-parse", "FETCH_HEAD")[0] == PREVIOUS

    head = resolve_window_bundle(PREVIOUS)
    if head == PREVIOUS:
        raise RuntimeError("The landed window bundle did not join")
    for label, source, previous in (
        ("landed-website", WEBSITE, LANDED_THREE),
        ("landed-plugin-bundle", PLUGIN_BUNDLE, WEBSITE),
    ):
        paths_for(label, previous, source)
        joined = join(label, head, source, previous)
        if joined is None:
            raise RuntimeError(f"Unresolved receiving conflict in {label}")
        head = joined
    paths_for("against-last-trial", PREVIOUS, head)
    git("update-ref", "refs/heads/integration-preview-result", head)
    git("bundle", "create", str(OUT / "preview.bundle"), "refs/heads/integration-preview-result", f"^{base}")
    (OUT / "head.txt").write_text(head + "\n")
    tree = git("rev-parse", head + "^{tree}")[0]
    product_changed = tree != git("rev-parse", PREVIOUS + "^{tree}")[0]
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        print(f"product_changed={str(product_changed).lower()}", file=output)
    log(f"FINAL {head} {tree}")
    git("checkout", "--detach", head)


if __name__ == "__main__":
    main()
