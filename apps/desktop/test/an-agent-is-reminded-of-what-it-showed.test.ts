import { realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { waitFor } from './helpers/test-timing'
import { CapturingRuntime, RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { whatThisAppAdded } from './lib/what-this-app-adds'

const HEADING = 'Shown to the person here, latest first:'

let clock = 9_000_000
const world = hostsOverAScratchDatabase('brobot2-shown-', { synthetic: true, now: () => clock++ })

it.each(['claude', 'codex'] as const)(
  'a %s agent is reminded when that changes, after a compaction and after two hours',
  async (provider) => {
    const runtime = new CapturingRuntime(provider)
    const host = world.host({ createRuntime: () => runtime })
    const window = new RecordingSink('webContents:1')
    const cwd = realpathSync(world.folder('brobot2-shown-work-'))
    const { sessionId } = await host.createSession(
      { provider, profileId: 'default', approvalMode: 'auto', cwd, model: `fake-${provider}-a` },
      window,
    )
    const ledger = () => world.store.events(sessionId).map((entry) => entry.event)
    /** What each turn handed the agent, as the stand-in says it back once the turn has run. */
    const handed = () =>
      ledger().flatMap((event) => (event.type === 'assistant_message' ? [event.text] : []))
    const ended = () => ledger().filter((event) => event.type === 'turn').length
    const says = async (words: string): Promise<string> => {
      const before = ended()
      await host.send(sessionId, words, window)
      await waitFor(() => ended() > before, 'the turn to end')
      return whatThisAppAdded(handed().at(-1) ?? '')
    }
    const show = (said: { title?: string; about?: string; words?: string }) =>
      host.personDocuments.show(sessionId, 'progress.md', said)

    expect(await says('good morning')).not.toContain(HEADING)
    writeFileSync(join(cwd, 'progress.md'), '# Website progress\n')
    await show({ about: 'what is next' })
    expect(await says('thank you')).toContain(
      `${HEADING}\n- Website progress — what is next — progress.md\n` +
        'If one of these needs a change, change it rather than making another. find_shown lists the rest.',
    )
    expect(await says('and now?')).not.toContain(HEADING)
    await show({ words: 'Step 2 is done' })
    expect(await says('go on')).not.toContain(HEADING)
    await show({ title: 'The new website' })
    expect(await says('go on')).toContain('- The new website — what is next — progress.md')

    runtime.latest().simulateCompaction()
    await waitFor(() => ledger().some((event) => event.type === 'compaction'), 'the compaction')
    expect(await says('where were we?')).toContain(HEADING)
    clock += 2 * 3_600_000 - 60_000
    expect(await says('still there?')).not.toContain(HEADING)
    clock += 120_000
    expect(await says('good evening')).toContain(HEADING)

    // What the person sees of their own message holds none of it.
    const typed = ledger().flatMap((event) => (event.type === 'user_turn' ? [event.text] : []))
    expect(typed.join()).not.toContain(HEADING)
  },
)
