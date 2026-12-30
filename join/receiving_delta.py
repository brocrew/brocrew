"""Compare receiving bundles and apply the owner changes to the checked preview."""
import os
from pathlib import Path

from preview import INPUT, OUT, git, join, log, paths_for

LAST_ROUND = INPUT["main"]
PREVIOUS = "d275e35d32fee45a536b6508c11f2001e889f90a"
LANDED_A = "a5310beb29f020e38d5ed9c44f3e445107a11a67"
LANDED_B = "72f0db9ba590b265c07e8116d6f1bf59fd196d30"
REVIEWED_GROUP_B = "302890377825c285abfd8353318ff942fd26939d"
PREPARED_ASSISTANT = "df44638cb4f6807f8770476e87e83ada155d76f3"
RECEIVING_ASSISTANT = "9312ebd4cafb09db83542f90202d4dcb728855a6"
WEBSITE = "d77568c2d364e084d6127b6842db476a42a0c315"
OLD_ADDRESS = "9976f91fdb8731815f7a2b5a9a04570d3acfa9ab"
DIGEST = "c76b49660801445978918e37a97a3d8096d2f6de"
FOLDERS = "94117dcf1f9e0a586db3053a564d26e67d11d13d"


def ancestor(tip, distance=1):
    return git("rev-parse", f"{tip}~{distance}")[0]


def tree(tip):
    return git("rev-parse", f"{tip}^{{tree}}")[0]


def apply(label, head, source, base):
    paths_for(label, base, source)
    result = join(label, head, source, base)
    if result is None:
        log(f"OMITTED {label}: no reviewed resolution for that overlap")
    return result or head


def main():
    git(
        "fetch", "--no-tags", "origin", LAST_ROUND, LANDED_B, REVIEWED_GROUP_B,
        INPUT["panel_base"], PREPARED_ASSISTANT, RECEIVING_ASSISTANT, WEBSITE,
        OLD_ADDRESS, DIGEST, FOLDERS,
    )
    assert ancestor(LANDED_B) == LANDED_A
    assert ancestor(LANDED_A) == LAST_ROUND
    assert tree(LANDED_B) == tree(REVIEWED_GROUP_B)
    assert ancestor(RECEIVING_ASSISTANT, 7) == REVIEWED_GROUP_B
    assert ancestor(PREPARED_ASSISTANT, 7) == INPUT["panel_base"]
    assert ancestor(WEBSITE, 5) == LANDED_B
    assert ancestor(DIGEST, 2) == INPUT["panel_base"]
    assert git("merge-base", FOLDERS, LANDED_B)[0] == LANDED_A
    bundle = Path(os.environ["RUNNER_TEMP"]) / "previous-join" / "preview.bundle"
    git("bundle", "verify", str(bundle))
    git("fetch", "--no-tags", str(bundle), "refs/heads/integration-preview-result")
    assert git("rev-parse", "FETCH_HEAD")[0] == PREVIOUS

    head = PREVIOUS
    prepared_b = join(
        "prepared-bundles-on-receiving-round", LAST_ROUND, INPUT["panel_base"], INPUT["prepared"]
    )
    if prepared_b is None:
        log("DEFER landed bundle comparison and digest until the prepared bundle overlap is reviewed")
    else:
        head = apply("landed-groups-receiving-delta", head, LANDED_B, prepared_b)
        head = apply("retire-activity-digest", head, DIGEST, INPUT["panel_base"])

    prepared_assistant = join(
        "prepared-assistant-on-landed-bundles", LANDED_B, PREPARED_ASSISTANT, INPUT["panel_base"]
    )
    if prepared_assistant is None:
        log("DEFER assistant comparison until the old stack's receiving overlap is reviewed")
        paths_for("receiving-assistant-scope", REVIEWED_GROUP_B, RECEIVING_ASSISTANT)
    else:
        head = apply("receiving-assistant-delta", head, RECEIVING_ASSISTANT, prepared_assistant)

    address_base = ancestor(WEBSITE)
    old_patch = git("show", "--format=", OLD_ADDRESS)[0]
    carried_patch = git("show", "--format=", address_base)[0]
    assert git("patch-id", "--stable", data=old_patch + "\n")[0] == git(
        "patch-id", "--stable", data=carried_patch + "\n"
    )[0]
    head = apply("website-address-across-navigations", head, WEBSITE, address_base)
    head = apply("server-folder-transfer", head, FOLDERS, LANDED_A)
    paths_for("against-last-trial", PREVIOUS, head)
    paths_for("against-landed-bundles", LANDED_B, head)
    git("update-ref", "refs/heads/integration-preview-result", head)
    git("bundle", "create", str(OUT / "preview.bundle"), "refs/heads/integration-preview-result", f"^{LAST_ROUND}")
    (OUT / "head.txt").write_text(head + "\n")
    log(f"FINAL {head} {tree(head)}")
    git("checkout", "--detach", head)


if __name__ == "__main__":
    main()
