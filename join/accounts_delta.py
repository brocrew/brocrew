"""Apply the fifth accounts part without replaying the source-equivalent first four."""
from pathlib import Path
import os

from preview import OUT, git, join, log, paths_for

MAIN = "fe08adb7a4a8d3cdd4c2a33d5ef293d969c35a92"
PREVIOUS = "792f53908194d723b75af9c2fdae6f0dd7759a59"
PART_FOUR = "b4ac643e2692f0f2134bdb26a59598f0cc193340"
PART_FIVE = "d3a95b6bd274493e02bfe4b3c0ccbed10b251c50"
REPORTED_FOUR_TREES = (
    "60128c85ea35019122578b1eed9e9bb2b7a27eaf",
    "44d7fad226a444a1f018ad5da8596aad2a221412",
    "097b4da88d32e5681a072deb57f39939a6b717ad",
    "d0499986583188993bb1fd9b72916dbb2201ad73",
)


def main():
    git("fetch", "--no-tags", "origin", MAIN, PART_FIVE)
    assert git("rev-parse", PART_FIVE + "^")[0] == PART_FOUR
    assert git("rev-parse", PART_FOUR + "~4")[0] == MAIN
    trees = tuple(
        git("rev-parse", f"{PART_FOUR}~{offset}^{{tree}}")[0] for offset in (3, 2, 1, 0)
    )
    assert trees == REPORTED_FOUR_TREES
    log("The first four source trees match the owner receipt on the equivalent landed base.")
    bundle = Path(os.environ["RUNNER_TEMP"]) / "previous-join" / "preview.bundle"
    git("bundle", "verify", str(bundle))
    git("fetch", "--no-tags", str(bundle), "refs/heads/integration-preview-result")
    assert git("rev-parse", "FETCH_HEAD")[0] == PREVIOUS
    joined = join("sign-in instructions", PREVIOUS, PART_FIVE, PART_FOUR)
    if joined is None:
        log("OMITTED part five pending its join conflict. The checks are on the preceding preview.")
    head = joined or PREVIOUS
    paths_for("accounts-instructions", PART_FOUR, PART_FIVE)
    paths_for("against-last-trial", PREVIOUS, head)
    git("update-ref", "refs/heads/integration-preview-result", head)
    git("bundle", "create", str(OUT / "preview.bundle"), "refs/heads/integration-preview-result", f"^{MAIN}")
    (OUT / "head.txt").write_text(head + "\n")
    log(f"FINAL {head} {git('rev-parse', head + '^{tree}')[0]}")
    git("checkout", "--detach", head)


if __name__ == "__main__":
    main()
