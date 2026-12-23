import type { RuntimeEvent } from '@brobot2/runtime'
import { expect, it, vi } from 'vitest'
import { transcriptMessageForDisplay } from '../src/main/error-presentation'
import { RecordingSink } from './lib/host-fixture'
import { create, fixture } from './lib/a-server-conversation'

/** A key saved in this app doesn't reach a server, so an agent there isn't told to save one. */

const REFUSED: RuntimeEvent = {
  type: 'error',
  message: 'Fictional: no credit left.',
  fatal: false,
  billingRefused: true,
}
const CHECK_THE_PLAN =
  'Check its plan and billing, then send this conversation a message to carry on.'

it.each(['claude', 'codex'] as const)(
  '%s on a server: the bill, and no key to save',
  async (provider) => {
    const { host, start, connection, world, close } = fixture('normal', [], undefined, provider)
    const app = host()
    const sink = new RecordingSink('fictional-window')
    try {
      const sessionId = await create(app, sink, connection.id, undefined, provider)
      const handle = await start.mock.results[0]!.value
      ;(handle as unknown as { push(event: RuntimeEvent): void }).push(REFUSED)
      const recorded = await vi.waitFor(() => {
        const row = world.store.events(sessionId).find(({ event }) => event.type === 'error')
        if (row === undefined) throw new Error('The refusal is not recorded yet.')
        return row
      })
      const shown = transcriptMessageForDisplay(recorded, provider).event
      const said = shown.type === 'error' ? shown.presentation?.message : undefined
      expect(said).toContain(CHECK_THE_PLAN)
      expect(said).not.toContain('API key')
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      await (await start.mock.results[0]?.value)?.close()
      close()
      await world.cleanUp()
    }
  },
)

it.each(['claude', 'codex'] as const)(
  '%s on this computer: a key is still a way out',
  (provider) => {
    const shown = transcriptMessageForDisplay({ event: REFUSED }, provider).event
    const said = shown.type === 'error' ? shown.presentation?.message : undefined
    expect(said).toContain(CHECK_THE_PLAN)
    expect(said).toContain('Or save an API key')
  },
)
