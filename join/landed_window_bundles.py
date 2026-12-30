"""Compare the refreshed assistant stack with the tested private preview."""
import os
from pathlib import Path

from preview import INPUT, OUT, git, join, log, paths_for
from resolve_owner import COMPOSER

PREVIOUS = "e2788625bcc357bb1e6951525cbcd1935f293e04"
PLUGIN_BUNDLE = "951b5ae4f43061e15075cd6e9f7de6e93de496c4"
ASSISTANT = "25a42fb93c2f71fce37e181d9f11680fe2fffdba"
ASSISTANT_TRIAL = "24d804b19fa70812e7fffb8692b158ff1de13320"


def main():
    base = INPUT["main"]
    git("fetch", "--no-tags", "origin", base, PLUGIN_BUNDLE, ASSISTANT, ASSISTANT_TRIAL)
    assert git("merge-base", PLUGIN_BUNDLE, ASSISTANT)[0] == PLUGIN_BUNDLE
    assert git("rev-parse", ASSISTANT + "^{tree}")[0] == "cd3ede2c15cc6d69b41ab8dbcccd16c74abdb0bd"
    bundle = Path(os.environ["RUNNER_TEMP"]) / "previous-join" / "preview.bundle"
    git("bundle", "verify", str(bundle))
    git("fetch", "--no-tags", str(bundle), "refs/heads/integration-preview-result")
    assert git("rev-parse", "FETCH_HEAD")[0] == PREVIOUS

    paths_for("assistant-on-landed-main", PLUGIN_BUNDLE, ASSISTANT)
    head = join("assistant-on-landed-main", PREVIOUS, ASSISTANT, PLUGIN_BUNDLE)
    if head is None:
        raise RuntimeError("Unresolved conflict in the refreshed assistant stack")
    paths_for("against-previous-assistant-trial", ASSISTANT_TRIAL, ASSISTANT)
    composer = git("show", f"{head}:{COMPOSER}")[0]
    for required in (
        "key: 'recording-kept'",
        ".filter((block) => !block.brief)",
        "Queue sends it after Resume",
    ):
        assert required in composer, f"Joined composer lost required behavior: {required}"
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
