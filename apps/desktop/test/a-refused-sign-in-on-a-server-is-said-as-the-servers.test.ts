import type { RuntimeEvent } from '@brobot2/runtime'
import { expect, it, vi } from 'vitest'
import { transcriptMessageForDisplay } from '../src/main/error-presentation'
import { applyEvent, createTranscript, type NoticeItem } from '../src/renderer/src/lib/transcript'
import { create, fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

const REFUSED_THERE =
  'The sign-in on this server was refused. Settings → Providers shows how to sign in again.'

const SAID = {
  codex: { message: 'Fictional: 401 Unauthorized', fatal: false, cause: 'auth' },
  claude: {
    message: 'Fictional: OAuth token has been revoked.',
    fatal: true,
    cause: 'auth_stale',
  },
} as const

/** What the conversation on a server shows of `events`, as its host recorded them. */
async function shown(provider: 'claude' | 'codex', events: readonly RuntimeEvent[]) {
  const { host, start, connection, world, close } = fixture('normal', [], undefined, provider)
  const app = host()
  try {
    const sessionId = await create(
      app,
      new RecordingSink('fictional'),
      connection.id,
      undefined,
      provider,
    )
    const handle = (await start.mock.results[0]!.value) as unknown as {
      push(event: RuntimeEvent): void
    }
    for (const event of events) handle.push(event)
    const rows = await vi.waitFor(() => {
      const errors = world.store.events(sessionId).filter(({ event }) => event.type === 'error')
      if (errors.length < events.length) throw new Error('Not all of them are recorded yet.')
      return errors
    })
    const state = createTranscript()
    for (const row of rows) applyEvent(state, transcriptMessageForDisplay(row, provider).event)
    return state.items
      .filter((item): item is NoticeItem => item.kind === 'notice')
      .map(({ text, detail }) => (detail === undefined ? text : `${text} / Details: ${detail}`))
  } finally {
    await app.recordOpenForQuit()
    await app.closeAll()
    await (await start.mock.results[0]?.value)?.close()
    close()
    await world.cleanUp()
  }
}

it.each(['claude', 'codex'] as const)(
  '%s: one line for the sign-in there, once',
  async (provider) => {
    const refused: RuntimeEvent = { type: 'error', ...SAID[provider], fatal: false }
    expect(await shown(provider, [refused, refused])).toEqual([REFUSED_THERE])
  },
)

it('claude: its own words where the agent host kept them, since no account was refused', async () => {
  const message = 'Fictional: Invalid API key'
  const said: RuntimeEvent = {
    type: 'error',
    message,
    fatal: false,
    cause: 'auth_stale',
    presentation: { message, providersWords: true },
  }
  expect(await shown('claude', [said])).toEqual([message])
})

it.each(['auth', 'auth_stale'] as const)(
  'claude, %s: a refused key says what to do on the server, with Claude’s words under Details',
  async (cause) => {
    const message = 'Fictional: Invalid API key · Fix external API key'
    const said: RuntimeEvent = {
      type: 'error',
      message,
      fatal: false,
      cause,
      presentation: {
        message: 'Key refused. Replace it on the server.',
        details: message,
        level: 'error',
        repeat: 'same-message-once',
      },
    }
    expect(await shown('claude', [said, said])).toEqual([
      `Key refused. Replace it on the server. / Details: ${message}`,
    ])
  },
)
