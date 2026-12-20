import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LAST_DRAFT_SAVE_CHANNEL } from '../src/shared/saved-drafts'

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §5 · the wiring nothing mounts
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§5 · the wiring — `main.ts`, `RuntimeScreen` and main’s doors, which no test mounts', () => {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

  it('🔴 main’s doors, the existence question and the start-up keep are wired', () => {
    const index = read('../src/main/index.ts')
    const drafts = read('../src/main/app-drafts.ts')
    expect(index).toContain('appDrafts.register(drafts)')
    expect(drafts).toMatch(
      /ipcMain\.handle\('app:save-drafts', \(event, saved: unknown\) => \{\n\s+const frame = event\.senderFrame\n\s+return writer\.write\(saved, frame && !frame\.isDestroyed\(\) \? frame\.frameToken : undefined\)/,
    )
    expect(index).toMatch(
      /const database = initDatabase\(\)\n\s+const drafts = createSqliteDraftStorage\(database\)\n\s+host = await createRuntimeHost\(database\)\n\s+finishStartupPhase\(\)\n\s+if \(memoryJournal\.closing\) return\n\s+registerIpc\(host, localZone, drafts\)/,
    )
    expect(drafts).toMatch(/const writer = createDraftWriter\(drafts\)\n\s+draftWriter = writer\n/)
    expect(drafts).toMatch(/return restoreSavedDrafts\(drafts\.read\(\), \{\n/)
    expect(drafts).toMatch(
      /reader\.once\('render-process-gone', forget\)\n\s+reader\.once\('destroyed', forget\)/,
    )
    expect(drafts).toContain('draftReaders.set(reader.id, frame.frameToken)')
    expect(drafts).toMatch(/if \(outcome === 'failed'\) throw /)
    expect(drafts).toMatch(
      /exists: \(sessionId\) => draftLookups\?\.exists\(sessionId\) \?\? true,\n\s+openRequests: \(requests\) => draftLookups\?\.openRequests\?\.\(requests\) \?\? null,/,
    )
    const composition = read('../src/main/runtime-host-composition.ts')
    // Nothing at start-up deletes or ages the files a person pasted or sent.
    expect(composition).not.toMatch(/sweepPastedImages|pastedImagesRoot|keepDraftedPastes/)
    expect(composition).toMatch(
      /\n\s+keepDraftLookups\(\{\n\s+exists: \(sessionId\) => databaseClosed\(\) \|\| store\.recordedOne\(sessionId\) !== null,[\s\S]*?windowReader\n\s+\.read\(\{ kind: 'open-requests', requests: \[\.\.\.requests\] \}\)[\s\S]*?return wholeOpenRequests\(\{/,
    )
    expect(index).toMatch(
      /databaseClosed: \(\) => db === null,\n[\s\S]*?\n\s+keepDraftLookups: appDrafts\.keepDraftLookups,/,
    )
    expect(drafts).toMatch(
      /function keepDraftLookups\(lookups: DraftLookups\): void \{\n\s+draftLookups = lookups\n/,
    )
    // ⚑ …and the preload knocks on the two doors main opened, by the same names
    const preload = read('../src/preload/index.ts')
    for (const channel of ['app:saved-drafts', 'app:save-drafts']) {
      expect(drafts).toContain(`ipcMain.handle('${channel}'`)
      expect(preload).toContain(`ipcRenderer.invoke('${channel}'`)
    }
    expect(preload).toMatch(/ipcRenderer\.on\(LAST_DRAFT_SAVE_CHANNEL, forward\)/)
    expect(LAST_DRAFT_SAVE_CHANNEL).toBe('app:last-draft-save')
    // ⚑ …and the screen answers it — the bridge's door handed to the keeper
    expect(read('../src/renderer/src/lib/kept-drafts.ts')).toMatch(
      /onLastSave: bridge\?\.onLastDraftSave,/,
    )
  })
})
