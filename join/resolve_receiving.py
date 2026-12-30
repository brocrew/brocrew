"""Preserve the reviewed behavior on both sides of the receiving conflicts."""
from resolve_owner import MARKERS

PRELOAD = "apps/desktop/src/preload/index.ts"
DIGEST_REMOVED = {
    "apps/desktop/src/main/runtime/digest.ts",
    "apps/desktop/test/the-digest-and-its-window.test.ts",
}
NAMED = "apps/desktop/src/main/remote-server/named-files.ts"
LOCATION = "apps/desktop/src/main/runtime/host-split/location-access.ts"
HANDOVER = "apps/desktop/src/main/runtime/host-split/turn-handover.ts"
COMPOSER = "apps/desktop/src/renderer/src/components/PromptComposer.vue"
PATHS = "apps/desktop/src/renderer/src/composables/useMessagePaths.ts"
SERVER_TEST = "apps/desktop/test/a-server-conversations-files-are-not-looked-for-on-this-mac.test.ts"
NAMED_TEST = "apps/desktop/test/remote-server-named-files.test.ts"
EXPECTED = {
    "retire-activity-digest": DIGEST_REMOVED | {PRELOAD},
    "server-folder-transfer": {NAMED, LOCATION, HANDOVER, COMPOSER, PATHS, SERVER_TEST},
}


def replace_one(contents, old, new):
    assert contents.count(old) == 1, old
    return contents.replace(old, new)


def resolve_folder_hunk(path, left, right):
    if path == NAMED:
        if "const LOOK" in left:
            assert "type FoundPath" in right
            code = replace_one(
                left,
                "import { serverFiles, type BroughtFile } from './files'",
                "import { serverFiles, type BroughtFile, type FolderCopy, type FolderLocations } from './files'",
            )
            code = replace_one(
                code,
                'then say; else echo g; fi;',
                'then say; elif [ -d "$p" ]; then echo d; else echo g; fi;',
            )
            return replace_one(
                code,
                "type Found = readonly (Pick<Standing, 'path' | 'bytes'> | null)[]",
                "type NamedFile = Pick<Standing, 'path' | 'bytes'>\n"
                "type FoundPath =\n"
                "  | (NamedFile & { readonly kind: 'file' })\n"
                "  | { readonly path: string; readonly kind: 'folder' }\n"
                "type Found = readonly (FoundPath | null)[]",
            )
        assert "heard(lines[2 * at])" in left and "kind: 'folder'" in right
        return (
            "    const path = lines[2 * at + 1]\n"
            "    if (!path) return null\n"
            "    const first = lines[2 * at]\n"
            "    if (first === 'd') return { path, kind: 'folder' }\n"
            "    const found = heard(first)\n"
            "    return isStanding(found) ? { path, bytes: found.bytes, kind: 'file' } : null\n"
        )
    if path == LOCATION:
        assert "absolute" in left or "files?.named" in left
        assert "const { path:" in right
        return right
    if path == HANDOVER:
        assert "agentsWords" in left and "copyNote" in right
        return replace_one(
            left,
            "    return messageNamingThePiece(\n"
            "      messageNamingItsSender(\n"
            "        messageWithHandedPaths(words, this.asTheProviderReadsThem(session, message.paths)),\n",
            "    const framed = messageWithHandedPaths(words, this.asTheProviderReadsThem(session, message.paths))\n"
            "    const warnings = message.paths.flatMap(({ copyNote }) =>\n"
            "      copyNote === undefined ? [] : [copyNote],\n"
            "    )\n"
            "    return messageNamingThePiece(\n"
            "      messageNamingItsSender(\n"
            "        [framed, ...warnings].join('\\n'),\n",
        )
    if path == COMPOSER:
        if "const recorder = voiceRecorder" in left:
            return replace_one(
                left, "const composer = useClientApi().composer",
                "const client = useClientApi()\nconst composer = client.composer",
            )
        if "await attachedForSend" in left:
            assert "if (preparingFolders.value) return" in right
            return left + "  if (preparingFolders.value) return\n"
        assert "!aside" in left and "preparingFolders ||" in right
        return (
            "          preparingFolders ||\n"
            "          ((props.awaitingSend || blockedWords === null) &&\n"
            "            !aside &&\n"
            "            !onlyKeys &&\n"
            "            !queueHintInPlaceholder)\n"
        )
    if path == PATHS:
        assert "plainLinks" in left and "folderCopy" in right
        return left + right
    assert path == SERVER_TEST
    assert "bytes: files()" in left and "namedEntries:" in right
    return left + replace_one(
        right[right.index("        namedEntries:"):],
        "return path in files() ? { path, kind: 'file' } : null",
        "return path in files() ? { path, bytes: files()[path]!.length, kind: 'file' } : null",
    )


def resolve(path, text):
    if path == PRELOAD:
        def fixed_preload(match):
            left, right = match.groups()
            assert "onAskedOfWindow" in left and "AsksWindow" in left and not right.strip()
            return replace_one(left, "import type { DigestReading } from '../shared/digest'\n", "")
        result, count = MARKERS.subn(fixed_preload, text)
        assert count == 1
        return result + "\n"

    result, count = MARKERS.subn(lambda match: resolve_folder_hunk(path, *match.groups()), text)
    assert count == {NAMED: 2, LOCATION: 2, COMPOSER: 3}.get(path, 1), path
    if path == NAMED:
        result = replace_one(result, "): Promise<readonly (string | null)[]> {", "): Promise<readonly (NamedFile | null)[]> {")
        result = replace_one(result, "named(texts: readonly string[]): Promise<readonly (string | null)[]>", "named(texts: readonly string[]): Promise<readonly (NamedFile | null)[]>")
        result = replace_one(
            result,
            "return (await namedEntries(host, cwd, texts, ssh)).map((entry) =>\n    entry?.kind === 'file' ? entry.path : null,\n  )",
            "return (await namedEntries(host, cwd, texts, ssh)).map((entry) =>\n    entry?.kind === 'file' ? { path: entry.path, bytes: entry.bytes } : null,\n  )",
        )
    if path == LOCATION:
        result = replace_one(
            result,
            "(await files.named(texts)).map((path) =>\n      path === null ? null : { path, kind: 'file' as const },\n    )",
            "(await files.named(texts)).map((entry) =>\n      entry === null ? null : { ...entry, kind: 'file' as const },\n    )",
        )
    return result + "\n"


def adapt_named_test(text):
    return replace_one(
        text,
        "{ path: join(cwd, 'reports/check out.md'), kind: 'file' },",
        "{ path: join(cwd, 'reports/check out.md'), bytes: 4, kind: 'file' },",
    ) + "\n"
