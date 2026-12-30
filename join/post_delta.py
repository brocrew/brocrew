"""Finish the already joined storage wording against a fresh candidate checkout."""
from pathlib import Path
import os
import tempfile

from preview import ENV, OUT, commit, git, log, paths_for

BASE = "fe08adb7a4a8d3cdd4c2a33d5ef293d969c35a92"
PREVIOUS = "3105546a952e778d769eb4731543e2add20a191a"
STORAGE = "apps/desktop/src/renderer/src/components/StorageSection.vue"
TEST = "apps/desktop/test/dom/storage-page.dom.test.ts"


def main():
    git("fetch", "--no-tags", "origin", BASE)
    bundle = Path(os.environ["RUNNER_TEMP"]) / "previous-join" / "preview.bundle"
    git("bundle", "verify", str(bundle))
    git("fetch", "--no-tags", str(bundle), "refs/heads/integration-preview-result")
    assert git("rev-parse", "FETCH_HEAD")[0] == PREVIOUS
    code = git("show", f"{PREVIOUS}:{STORAGE}")[0]
    assert code.count("                Keep the last 2") == 1
    code = code.replace("                Keep the last 2", "                Remove old copies")
    test = git("show", f"{PREVIOUS}:{TEST}")[0]
    test = test.replace("Keep the last 2", "Remove old copies")
    anchor = "  const { m, bridge } = setup({ measure })\n  await settle()\n  const row"
    assert test.count(anchor) == 1
    test = test.replace(
        anchor,
        """  const { m, bridge } = setup({
    measure,
    pruneBackups: vi.fn(async () => ({ ok: true as const, removed: 2 })),
  })
  await settle()
  const row""",
    )
    with tempfile.TemporaryDirectory() as directory:
        index = dict(ENV, GIT_INDEX_FILE=str(Path(directory) / "index"))
        git("read-tree", PREVIOUS, env=index)
        for path, contents in ((STORAGE, code), (TEST, test)):
            blob = git("hash-object", "-w", "--stdin", data=contents + "\n")[0]
            git("update-index", "--cacheinfo", f"100644,{blob},{path}", env=index)
        git("diff", "--cached", "--check", PREVIOUS, env=index)
        tree = git("write-tree", env=index)[0]
    head = commit(tree, PREVIOUS, "Finish the backup copy wording alongside the storage sizing checks")
    paths_for("against-last-trial", PREVIOUS, head)
    git("update-ref", "refs/heads/integration-preview-result", head)
    git("bundle", "create", str(OUT / "preview.bundle"), "refs/heads/integration-preview-result", f"^{BASE}")
    (OUT / "head.txt").write_text(head + "\n")
    log(f"FINAL {head} {tree}")
    git("checkout", "--detach", head)


if __name__ == "__main__":
    main()
