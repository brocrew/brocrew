"""Apply the receiving resolutions and compare the latest bounded phone range."""
import os
from pathlib import Path
import tempfile

from preview import ENV, INPUT, OUT, commit, git, join, log, paths_for
from receiving_delta import DIGEST, FOLDERS, LANDED_A, LANDED_B
from resolve_receiving import DIGEST_REMOVED, EXPECTED, NAMED_TEST, adapt_named_test, resolve

PREVIOUS = "11dfe9a0be232dcf05fb7fb1a8220ce272a6087e"
LANDED_THREE = "fb6e4b329822807e52b95c1ad17e23dbb36c0726"
PHONE = "d24d1c1dd5b1bc54b776821c4a582c136898ef9b"


def resolve_join(label, current, source, base):
    raw, status = git(
        "merge-tree", "--write-tree", "--name-only", "--messages",
        f"--merge-base={base}", current, source, allow=(0, 1),
    )
    lines = raw.splitlines()
    tree = lines[0]
    paths = lines[1:lines.index("")] if "" in lines else lines[1:]
    (OUT / f"{label}-conflicts.txt").write_text(raw + "\n")
    if status != 1 or set(paths) != EXPECTED[label]:
        log(f"DEFER {label}: unexpected merge status {status} or paths {paths}")
        return current

    try:
        removed = DIGEST_REMOVED if label == "retire-activity-digest" else set()
        files = {path: resolve(path, git("show", f"{tree}:{path}")[0])
                 for path in paths if path not in removed}
        if label == "server-folder-transfer":
            files[NAMED_TEST] = adapt_named_test(git("show", f"{tree}:{NAMED_TEST}")[0])
        with tempfile.TemporaryDirectory() as directory:
            index = dict(ENV, GIT_INDEX_FILE=str(Path(directory) / "index"))
            git("read-tree", tree, env=index)
            for path in removed:
                git("update-index", "--force-remove", path, env=index)
            for path, content in files.items():
                assert "<<<<<<<" not in content and ">>>>>>>" not in content, path
                blob = git("hash-object", "-w", "--stdin", data=content)[0]
                git("update-index", "--cacheinfo", f"100644,{blob},{path}", env=index)
            result = git("write-tree", env=index)[0]
    except (AssertionError, ValueError) as error:
        log(f"DEFER {label}: resolution did not match {error}")
        return current

    if label == "retire-activity-digest":
        dangling, status = git(
            "grep", "-n", "-E", "(DigestReading|readActivityDigest|readDigest|/runtime/digest|/shared/digest)",
            result, "--", "apps/desktop/src", allow=(0, 1),
        )
        if status == 0:
            (OUT / "remaining-digest-references.txt").write_text(dangling + "\n")
            log("DEFER retired digest: a surviving source reference needs review")
            return current
    head = commit(result, current, f"Keep the reviewed behavior while joining {label}")
    log(f"RESOLVED {label}: {head} {result}")
    paths_for(label, current, head)
    return head


def keep_join(label, head, source, base):
    updated = join(label, head, source, base)
    if updated is None:
        log(f"DEFER {label}: receiving source overlaps the private preview")
    return updated or head


def main():
    git(
        "fetch", "--no-tags", "origin", INPUT["main"], LANDED_THREE, DIGEST, FOLDERS, PHONE,
        INPUT["phone"], INPUT["phone_base"], INPUT["panel_base"],
    )
    assert git("rev-parse", LANDED_THREE + "^")[0] == LANDED_B
    assert git("rev-parse", PHONE + "~9")[0] == LANDED_THREE
    bundle = Path(os.environ["RUNNER_TEMP"]) / "previous-join" / "preview.bundle"
    git("bundle", "verify", str(bundle))
    git("fetch", "--no-tags", str(bundle), "refs/heads/integration-preview-result")
    assert git("rev-parse", "FETCH_HEAD")[0] == PREVIOUS

    head = resolve_join("retire-activity-digest", PREVIOUS, DIGEST, INPUT["panel_base"])
    head = resolve_join("server-folder-transfer", head, FOLDERS, LANDED_A)
    head = keep_join("landed-bundle-three", head, LANDED_THREE, LANDED_B)
    old_phone_on_base = join(
        "old-phone-on-landed-bundle-three", LANDED_THREE, INPUT["phone"], INPUT["phone_base"]
    )
    if old_phone_on_base is not None:
        paths_for("receiving-phone-delta", old_phone_on_base, PHONE)
        head = keep_join("receiving-phone-delta", head, PHONE, old_phone_on_base)
    else:
        paths_for("receiving-phone-scope", LANDED_THREE, PHONE)
        log("DEFER receiving phone delta: see the old range comparison")

    paths_for("against-last-trial", PREVIOUS, head)
    git("update-ref", "refs/heads/integration-preview-result", head)
    git("bundle", "create", str(OUT / "preview.bundle"), "refs/heads/integration-preview-result", f"^{INPUT['main']}")
    (OUT / "head.txt").write_text(head + "\n")
    log(f"FINAL {head} {git('rev-parse', head + '^{tree}')[0]}")
    git("checkout", "--detach", head)


if __name__ == "__main__":
    main()
