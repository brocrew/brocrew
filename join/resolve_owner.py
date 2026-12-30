"""Keep the agreed pieces of the two sides of the known integration hunks."""
import re

COMPOSER = "apps/desktop/src/renderer/src/components/PromptComposer.vue"
USAGE = "apps/desktop/src/renderer/src/composables/useConnectionUsage.ts"
STORAGE = "apps/desktop/src/renderer/src/components/StorageSection.vue"
STORAGE_TEST = "apps/desktop/test/dom/storage-page.dom.test.ts"
PATHS = "apps/desktop/src/renderer/src/lib/the-paths-a-message-names.ts"
PHONE = "apps/desktop/src/renderer/src/phone/PhoneBrowser.vue"
EXPECTED = {
    "memory": {COMPOSER, USAGE},
    "backup_words": {STORAGE, STORAGE_TEST},
    "phone": {PATHS, PHONE},
    "landed-website": {PATHS},
}
MARKERS = re.compile(r"^<<<<<<< [^\n]+\n(.*?)^=======\n(.*?)^>>>>>>> [^\n]+(?:\n|$)", re.M | re.S)


def resolve(path, blob):
    def hunk(match):
        left, right = match.groups()
        if path == COMPOSER:
            assert "key: 'recording-kept'" in left and ".filter((block) => !block.brief)" in right
            return left[:left.index("  ...props.blocked.map(")] + right
        if path == USAGE:
            assert "onThePreviousAccount" in left and "noUsage ? atItsLimit" in right
            return left[:left.index("              ...(atItsLimit")] + right
        if path == STORAGE:
            assert not left.strip() and "permanently deletes" in right
            return right
        if path == STORAGE_TEST:
            assert "storage-prune-backups" in left and "expect(size?.textContent).toBe('3.0 GiB')" in right
            return right
        if path == PATHS:
            phone_links = (
                "  const web = words.plainLinks ? marked : markWebLinksIn(marked, words)\n"
                "  return withAmpersandsBack(shownAs(markLocalLinksIn(web, links, known, words)))\n"
            )
            if left == phone_links:
                assert right == (
                    "  return withAmpersandsBack(\n"
                    "    shownAs(markLocalLinksIn(markWebLinksIn(marked, words), links, known, words)),\n"
                    "  )\n"
                )
            else:
                assert "markWebLinksIn(marked, words)" in left and "words.plainLinks" in right
            return phone_links
        if path == PHONE:
            assert "restoreDrafts" in left and "sendPastTheBox" in right
            return "import { createDraftBook, draftSlot, joiningTheBox } from '../lib/drafts'\n"
        raise ValueError(f"Unknown conflict path {path}")

    text, count = MARKERS.subn(hunk, blob)
    assert count == 1 and "<<<<<<<" not in text, path
    if path == PHONE:
        text = re.sub(
            r"await sendPastTheBox\(\s*drafts,\s*draftSlot\(id\),\s*text,\s*",
            "await drafts.sendPastTheBox(draftSlot(id), text, ",
            text,
        )
        assert "keepTheWords(drafts, persons, wire," in text, path
        assert text.count("await drafts.sendPastTheBox(draftSlot(id), text,") == 1, path
    return text.rstrip() + "\n"
