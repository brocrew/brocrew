import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeAutoMemoryDir } from '@brobot2/runtime/claude'
import { codexAdHocNotesDir } from '@brobot2/runtime/codex'
import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { readSavedMethods } from '../src/main/saved-methods'
import { agentHostFolders } from '../src/server/agent-folders'
import { fixtureHostPaths, RecordingSink } from './lib/host-fixture'
import { create, fixture } from './lib/a-server-conversation'

/** A profile's saved methods in this folder, one line each; `lost.md` is listed and not there. */
function save(folder: string, ...titles: string[]): void {
  mkdirSync(folder, { recursive: true })
  const lines = titles.map((title, at) => {
    writeFileSync(join(folder, `${at}.md`), `# ${title}\n`)
    return `- ${title} | weekly | verified 2026-10-12 | ${at}.md`
  })
  lines.push('- A lost method | weekly | verified 2026-10-12 | lost.md')
  writeFileSync(join(folder, 'index.md'), `${lines.join('\n')}\n`)
}

it.each(['claude', 'codex'] as const)(
  '%s on a server is told the saved methods of that server, and nothing of this computer’s folders',
  async (provider) => {
    const root = mkdtempSync(join(realpathSync(tmpdir()), 'fictional-server-'))
    const there = join(root, 'server', 'profiles', 'brobot')
    const here = join(root, 'this-computer')
    save(join(there, 'runbooks'), 'Knead the fictional bread')
    save(here, 'Tie the fictional bouquet')
    const given = fixture(
      'normal',
      [],
      undefined,
      provider,
      () =>
        agentHostFolders(join(root, 'server')).afterStart(provider, {
          providerHome: join(there, provider),
        } as never).savedMethods,
    )
    const homeHere = fixtureHostPaths(() => given.world.folder).providerHomePath
    const memoryHere = [
      claudeAutoMemoryDir(homeHere('claude', 'brobot')),
      codexAdHocNotesDir(homeHere('codex', 'brobot')),
    ]
    for (const folder of memoryHere) mkdirSync(folder, { recursive: true })
    const app = given.host(
      false,
      {},
      {
        readSavedMethodsFor: (_profile, at) => readSavedMethods(here, at),
        readPromptSkills: () => ({
          root: here,
          entries: [{ id: 'shared:guide', name: 'Fictional guide here', revision: '1' }],
        }),
      },
    )
    const sink = new RecordingSink('fictional-window')
    /** The words its program heard for this message. */
    const heard = async (
      kind: 'send' | 'startAndSend',
      sessionId: string,
      text: string,
      program: typeof given.start | typeof given.resume,
    ) => {
      await executeRuntimeCommand(app, sink, { kind, sessionId, text })
      const answered = () =>
        given.world.store
          .events(sessionId)
          .flatMap(({ event }) => (event.type === 'assistant_message' ? [event.text] : []))
          .find((words) => words.includes(text))
      await vi.waitFor(() => expect(answered()).toBeDefined())
      await vi.waitFor(() => expect(given.world.store.theOpenTurn(sessionId)).toBeNull())
      expect(program).toHaveBeenCalledOnce()
      return answered()!
    }
    try {
      const sessionId = await create(app, sink, given.connection.id, undefined, provider)
      const told = await heard('send', sessionId, 'Bake the first loaf.', given.start)
      expect(told).toContain(`Saved methods in ${join(there, 'runbooks')} (observed at `)
      expect(told).toContain('- Knead the fictional bread — weekly — verified 2026-10-12 — 0.md')
      expect(told).toContain(
        'Entries left out of the saved-methods index (1 × missing method file).',
      )
      for (const ours of ['Tie the fictional bouquet', 'Fictional guide here', ...memoryHere])
        expect(told).not.toContain(ours)

      // Saved there since: said once its program has started again, and only what is new.
      save(join(there, 'runbooks'), 'Knead the fictional bread', 'Proof the fictional bread')
      await app.close(sessionId, sink)
      const next = await heard('startAndSend', sessionId, 'Bake the next loaf.', given.resume)
      expect(next).toContain('- Proof the fictional bread — weekly')
      expect(next).not.toContain('Tie the fictional bouquet')
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      given.close()
      await given.world.cleanUp()
      rmSync(root, { recursive: true, force: true })
    }
  },
)
