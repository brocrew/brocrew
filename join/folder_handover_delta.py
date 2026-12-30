"""Retest the folder join using the incoming provider-facing attachments."""
import os
from pathlib import Path
import tempfile

from preview import ENV, INPUT, OUT, commit, git, log, paths_for
from resolve_receiving import HANDOVER, replace_one

PREVIOUS_GREEN = "11dfe9a0be232dcf05fb7fb1a8220ce272a6087e"
PREVIOUS = "13d52259ddb37c39300cd94e16506f988853e43b"


def main():
    base = INPUT["main"]
    git("fetch", "--no-tags", "origin", base)
    bundle = Path(os.environ["RUNNER_TEMP"]) / "previous-join" / "preview.bundle"
    git("bundle", "verify", str(bundle))
    git("fetch", "--no-tags", str(bundle), "refs/heads/integration-preview-result")
    assert git("rev-parse", "FETCH_HEAD")[0] == PREVIOUS
    original = git("show", f"{PREVIOUS}:{HANDOVER}")[0]
    assert "readonly providerPaths?" in original
    assert "providerPaths: handed.providerPaths" in original
    assert "message.paths.flatMap(({ copyNote })" in original
    updated = replace_one(
        original,
        "messageWithHandedPaths(words, this.asTheProviderReadsThem(session, message.paths))",
        "messageWithHandedPaths(words, message.providerPaths ?? message.paths)",
    )
    with tempfile.TemporaryDirectory() as directory:
        index = dict(ENV, GIT_INDEX_FILE=str(Path(directory) / "index"))
        git("read-tree", PREVIOUS, env=index)
        blob = git("hash-object", "-w", "--stdin", data=updated + "\n")[0]
        git("update-index", "--cacheinfo", f"100644,{blob},{HANDOVER}", env=index)
        git("diff", "--cached", "--check", PREVIOUS, env=index)
        tree = git("write-tree", env=index)[0]
    head = commit(tree, PREVIOUS, "Use the supplied provider paths when framing folder attachments")
    paths_for("handover-correction", PREVIOUS, head)
    paths_for("against-last-trial", PREVIOUS_GREEN, head)
    git("update-ref", "refs/heads/integration-preview-result", head)
    git("bundle", "create", str(OUT / "preview.bundle"), "refs/heads/integration-preview-result", f"^{base}")
    (OUT / "head.txt").write_text(head + "\n")
    log(f"FINAL {head} {tree}")
    git("checkout", "--detach", head)


if __name__ == "__main__":
    main()
