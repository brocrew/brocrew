"""Compare the landed reminder update with the last tested private tree."""
import os
from pathlib import Path

from preview import INPUT, OUT, git, join, log, paths_for

PREVIOUS = "e2788625bcc357bb1e6951525cbcd1935f293e04"
LANDING_BASE = "951b5ae4f43061e15075cd6e9f7de6e93de496c4"
REMINDERS = "04d12faa03ca9268ebe699c9514317db2bf386f7"


def main():
    base = INPUT["main"]
    git("fetch", "--no-tags", "origin", base, REMINDERS)
    assert git("rev-parse", REMINDERS + "^")[0] == LANDING_BASE
    bundle = Path(os.environ["RUNNER_TEMP"]) / "previous-join" / "preview.bundle"
    git("bundle", "verify", str(bundle))
    git("fetch", "--no-tags", str(bundle), "refs/heads/integration-preview-result")
    assert git("rev-parse", "FETCH_HEAD")[0] == PREVIOUS

    paths_for("landed-reminders", LANDING_BASE, REMINDERS)
    head = join("landed-reminders", PREVIOUS, REMINDERS, LANDING_BASE)
    if head is None:
        raise RuntimeError("Unresolved conflict in the landed reminder change")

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
