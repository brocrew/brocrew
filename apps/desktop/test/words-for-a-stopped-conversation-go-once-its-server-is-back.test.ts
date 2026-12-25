import { AuthUnavailableError, type AuthState } from '@brobot2/runtime'
import { FakeProcessExit, FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { afterEach, expect, it, vi } from 'vitest'
import { transcriptMessageForDisplay } from '../src/main/error-presentation'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import { THE_APP_ITSELF } from '../src/main/runtime/conversation-caller'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import { create, fixture } from './lib/a-server-conversation'
import { stoppedWhileOutOfReach } from './lib/a-server-conversation-stopped-while-out-of-reach'
import { RecordingSink } from './lib/host-fixture'

afterEach(() => {
  vi.restoreAllMocks()
})

const SAYS_IT_STARTS =
  /it could not start: its server cannot be reached just now\..* BroCrew starts it( and delivers this)? once the server can be reached.* so don't (send|give) it again\./

const GO_ONCE_BACK = 'Server away. Sends when it’s back.'
const GO_WITH_THE_NEXT = 'Couldn’t start. Write to try again.'
const SIGN_IN_THERE = 'Sign in on its server, then check again.'

/** The lines a window that opens the conversation now shows about it, the app opened then. */
function linesShown(f: OutOfReach, openedAt = 0, id = f.id): string[] {
  const shown = createTranscript()
  for (const row of f.made.world.store.events(id))
    applyEvent(shown, transcriptMessageForDisplay(row, 'codex', openedAt).event)
  return shown.items.flatMap((item) =>
    item.kind === 'notice' && /[Ss]erver|start\./.test(item.text) ? [item.text] : [],
  )
}

async function callAs(
  app: RuntimeHost,
  conversation: string,
  name: ToolName,
  args: Record<string, unknown>,
): Promise<{ readonly text: string; readonly structured: Record<string, unknown> }> {
  const tool = agentToolsFor(app, conversation).tools.find((one) => one.name === name)!
  const { text, structured } = await tool.call(args)
  return { text, structured: structured as Record<string, unknown> }
}

/** The clock the app checks its schedules by, moved along by hand. */
const checkSchedules = (app: RuntimeHost) =>
  (
    app as unknown as { workReconciler: { checkScheduledWork(): void } }
  ).workReconciler.checkScheduledWork()

type OutOfReach = Awaited<ReturnType<typeof stoppedWhileOutOfReach>>

/** A helper on this Mac beside the stopped conversation: what it was asked, and its own id. */
interface Beside {
  readonly helper: string
  readonly asked: string
}

/**
 * The stopped conversation of {@link stoppedWhileOutOfReach}, and a helper that runs on this Mac
 * and can write to it. `before` runs while its server can still be reached.
 */
async function besideAHelper(
  before?: (
    app: RuntimeHost,
    stopped: string,
    helper: string,
    program: FakeSessionHandle,
  ) => Promise<string>,
): Promise<OutOfReach & Beside> {
  let helper = ''
  let asked = ''
  const f = await stoppedWhileOutOfReach(false, {
    watching: async (app, sink, id, made) => {
      const program = (await made.start.mock.results[0]!.value) as FakeSessionHandle
      const started = vi.spyOn(FakeRuntime.prototype, 'start')
      helper = await create(app, sink, 'codex:sign-in')
      const handle = await started.mock.results[0]!.value
      started.mockRestore()
      // Kept in a turn, it is not stopped for being idle.
      handle.holdNextTurn()
      asked = (await before?.(app, id, helper, program)) ?? ''
      if (handle.status() === 'idle')
        await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: helper, text: 'Work.' })
      await vi.waitFor(() => expect(handle.status()).toBe('working'))
    },
  })
  expect(f.app.sessionIds).toEqual([helper])
  return { ...f, helper, asked }
}

/** The person's Stop of a turn, the last thing they did in the conversation. */
const aPersonStopsIt: NonNullable<Parameters<typeof besideAHelper>[0]> = async (
  app,
  stopped,
  _helper,
  program,
) => {
  const window = new RecordingSink('webContents:1')
  program.holdNextTurn()
  await executeRuntimeCommand(app, window, { kind: 'send', sessionId: stopped, text: 'Go on.' })
  await executeRuntimeCommand(app, window, { kind: 'interrupt', sessionId: stopped })
  return ''
}

const userTurns = (made: OutOfReach['made'], id: string) =>
  made.world.store.events(id).filter(({ event }) => event.type === 'user_turn')

const turnsWith = (f: Pick<OutOfReach, 'turns'>, words: string) =>
  f.turns().filter(({ event }) => event.type === 'user_turn' && event.text.includes(words)).length

/** What reaches the stopped conversation while its server is away, and what its sender is told. */
const WAYS: Record<
  string,
  {
    readonly before?: Parameters<typeof besideAHelper>[0]
    readonly write: (f: OutOfReach & Beside) => Promise<string | null>
  }
> = {
  'an agent’s message': {
    write: async ({ app, id, helper }) =>
      (await callAs(app, helper, 'message_agent', { agent: id, text: 'The words.' })).text,
  },
  'an agent’s question': {
    write: async ({ app, id, helper }) =>
      (
        await callAs(app, helper, 'ask_question', {
          who_answers: 'an-agent',
          agent: id,
          question: 'The words.',
        })
      ).text,
  },
  'new work': {
    write: async ({ app, id, helper }) =>
      (
        await callAs(app, helper, 'give_work', {
          to: id,
          profile: 'brobot',
          title: 'Read the clock',
          brief: 'The words.',
          definition_of_done: 'The time is reported.',
        })
      ).text,
  },
  'an agent’s answer to its question': {
    before: async (app, stopped, helper) => {
      const asked = await callAs(app, stopped, 'ask_question', {
        who_answers: 'an-agent',
        agent: helper,
        question: 'Which clock?',
      })
      return String(asked.structured['question'])
    },
    write: async ({ app, helper, asked }) =>
      (
        await callAs(app, helper, 'answer_question', {
          question: asked,
          answers: [{ part: 'answer', answer: ['The words.'] }],
        })
      ).text,
  },
  'the person’s answer to its question': {
    before: async (app, stopped) => {
      const asked = await callAs(app, stopped, 'ask_question', {
        who_answers: 'a-person',
        question: 'Which clock?',
      })
      return String(asked.structured['question'])
    },
    write: async ({ app, sink, id, asked }) =>
      JSON.stringify(
        await executeRuntimeCommand(app, sink, {
          kind: 'respondUserInput',
          sessionId: id,
          requestId: asked,
          response: { kind: 'answer', answers: { answer: ['The words.'] } },
        }),
      ),
  },
  'a helper’s finished work': {
    before: async (app, stopped, helper) => {
      const given = await callAs(app, stopped, 'give_work', {
        to: helper,
        profile: 'brobot',
        title: 'Read the clock',
        brief: 'Say what time it is.',
        definition_of_done: 'The time is reported.',
      })
      return /W[\d.]*\d/.exec(given.text)![0]
    },
    write: async ({ app, helper, asked }) => {
      const replied = await callAs(app, helper, 'reply_to_parent', {
        piece: asked,
        outcome: 'done',
        summary: 'The words.',
      })
      expect(replied.structured, replied.text).toMatchObject({ outcome: 'ok' })
      return null
    },
  },
  'a scheduled reminder': { write: (f) => scheduled(f, 'reminder') },
  'scheduled work': { write: (f) => scheduled(f, 'work') },
}

async function scheduled(f: OutOfReach & Beside, kind: 'reminder' | 'work'): Promise<null> {
  const due = Date.now() + 1_100
  const { structured } = await callAs(f.app, f.helper, 'schedule_work', {
    kind,
    to: f.id,
    title: 'Read the clock',
    text: 'The words.',
    at: new Date(due).toISOString(),
  })
  expect(structured).toMatchObject({ outcome: 'ok' })
  await vi.waitFor(
    () => {
      checkSchedules(f.app)
      expect(f.made.world.store.messagesWaitingIn(f.id)).toHaveLength(1)
    },
    { timeout: 5_000 },
  )
  // Its first start has failed before anything else is asked.
  await vi.waitFor(() => expect(linesShown(f)).not.toEqual([]))
  return null
}

it.each(Object.entries(WAYS))(
  '%s, sent while its server is out of reach, arrives once by itself when the server is back',
  async (_way, { before, write }) => {
    const f = await besideAHelper(before)
    try {
      const said = await write(f)
      if (said !== null) expect(said).toMatch(SAYS_IT_STARTS)
      for (let check = 0; check < 3; check += 1) await f.app.recheckDisconnectedServers()
      expect(turnsWith(f, 'The words.')).toBe(0)
      expect(f.steps).toEqual(['program 1 runs', 'program 1 exits'])
      expect(linesShown(f)).toEqual([GO_ONCE_BACK])

      f.made.nextLink()
      await f.app.recheckDisconnectedServers()
      await vi.waitFor(() => expect(turnsWith(f, 'The words.')).toBe(1))
      expect(f.made.world.store.messagesWaitingIn(f.id)).toEqual([])
      await f.app.recheckDisconnectedServers()
      await f.app.recheckDisconnectedServers()
      expect(turnsWith(f, 'The words.')).toBe(1)
      expect(f.steps).toEqual(['program 1 runs', 'program 1 exits', 'program 2 runs'])
    } finally {
      await f.done()
    }
  },
  30_000,
)

it.each([false, true])(
  'everything that waited goes together, once and in order, the app restarted meanwhile: %s',
  async (restarted) => {
    const f = await besideAHelper()
    let again: RuntimeHost | undefined
    try {
      for (const text of ['First words.', 'Second words.'])
        await callAs(f.app, f.helper, 'message_agent', { agent: f.id, text })
      await f.app.recheckDisconnectedServers()
      expect(linesShown(f)).toEqual([GO_ONCE_BACK])
      // Opened again later, the app no longer promises to send them by itself.
      expect(linesShown(f, Date.now() + 1)).toEqual([GO_WITH_THE_NEXT])
      if (restarted) {
        await f.app.recordOpenForQuit()
        await f.app.closeAll()
        again = f.made.host(false, { closeDrainTimeoutMs: 200, startGapMs: 10 })
      }
      const app = again ?? f.app
      f.made.nextLink()
      for (let check = 0; check < 3; check += 1) await app.recheckDisconnectedServers()
      if (restarted) {
        // Kept, and nothing starts by itself: the next message brings them in.
        expect(f.made.resume).not.toHaveBeenCalled()
        expect(f.made.world.store.messagesWaitingIn(f.id)).toHaveLength(2)
        const window = new RecordingSink('webContents:2')
        await executeRuntimeCommand(app, window, { kind: 'send', sessionId: f.id, text: 'Next.' })
      }
      const said = () =>
        f
          .turns()
          .map(({ event }) => (event.type === 'user_turn' ? event.text : ''))
          .join('\n')
          .match(/(First|Second) words\.|Next\./g)
      const all = ['First words.', 'Second words.', ...(restarted ? ['Next.'] : [])]
      await vi.waitFor(() => expect(said()).toEqual(all))
      await app.recheckDisconnectedServers()
      expect(said()).toEqual(all)
      expect(f.steps).toEqual(['program 1 runs', 'program 1 exits', 'program 2 runs'])
    } finally {
      await again?.recordOpenForQuit()
      await again?.closeAll()
      await f.done()
    }
  },
  30_000,
)

it.each([
  [new Error('The fictional folder is gone.'), GO_WITH_THE_NEXT],
  [new AuthUnavailableError('codex', 'This fictional profile has no sign-in.'), SIGN_IN_THERE],
])(
  'a start refused once its server is back is not tried again: %s',
  async (refusal, says) => {
    const f = await besideAHelper()
    try {
      await callAs(f.app, f.helper, 'message_agent', { agent: f.id, text: 'The words.' })
      f.made.resume.mockRejectedValue(refusal)
      f.made.nextLink()
      for (let check = 0; check < 3; check += 1) await f.app.recheckDisconnectedServers()
      expect(f.made.resume).toHaveBeenCalledOnce()
      expect(f.made.world.store.messagesWaitingIn(f.id)).toHaveLength(1)
      expect(linesShown(f)).toEqual([GO_ONCE_BACK, says])
      const refused = await callAs(f.app, f.helper, 'message_agent', {
        agent: f.id,
        text: 'More words.',
      })
      expect(refused.text).not.toMatch(SAYS_IT_STARTS)
      expect(refused.text).toContain('to try starting it again')
    } finally {
      await f.done()
    }
  },
  30_000,
)

const signedOut = () =>
  new AuthUnavailableError('codex', 'This fictional profile has no sign-in on its server.')

/** Its server is back with nobody signed in, so the first start for what waits is refused. */
async function backSignedOut(f: OutOfReach & Beside): Promise<void> {
  await callAs(f.app, f.helper, 'message_agent', { agent: f.id, text: 'The words.' })
  f.made.resume.mockRejectedValueOnce(signedOut())
  f.made.nextLink()
  await f.app.recheckDisconnectedServers()
  await vi.waitFor(() => expect(linesShown(f).at(-1)).toMatch(/^Sign in on its server/))
  expect(f.made.resume).toHaveBeenCalledOnce()
}

/** What the person's Check again asks, answered by the server as given. */
async function checkAgain(f: OutOfReach, answer: AuthState): Promise<void> {
  vi.spyOn(f.made.door, 'ownStanding').mockReturnValue(
    Promise.resolve({ offered: answer.state === 'usable', auth: answer }),
  )
  expect(await f.app.checkProviderAuth('codex', 'brobot', true, f.made.connection.id)).toEqual(
    answer,
  )
}

const READY = { state: 'usable', login: 'account', expiresAt: null } as const
const STILL_OUT = {
  state: 'absent',
  reason: 'Not signed in on the server.',
  server: 'not-signed-in',
} as const

it('words that waited as nobody was signed in on the server go once a check finds it ready', async () => {
  const f = await besideAHelper()
  try {
    await backSignedOut(f)
    await checkAgain(f, STILL_OUT)
    await f.app.recheckDisconnectedServers()
    expect(f.made.resume).toHaveBeenCalledOnce()

    await checkAgain(f, READY)
    await vi.waitFor(() => expect(turnsWith(f, 'The words.')).toBe(1))
    expect(f.made.world.store.messagesWaitingIn(f.id)).toEqual([])
    await checkAgain(f, READY)
    await f.app.recheckDisconnectedServers()
    expect(turnsWith(f, 'The words.')).toBe(1)
    expect(f.made.resume).toHaveBeenCalledTimes(2)
  } finally {
    await f.done()
  }
}, 30_000)

it('words that waited for a sign-in on the server stay while everything is paused', async () => {
  const f = await besideAHelper()
  try {
    await backSignedOut(f)
    await f.app.pause('pause', f.sink)
    await checkAgain(f, READY)
    expect(f.made.resume).toHaveBeenCalledOnce()
    await f.app.pause('resume', f.sink)
    await checkAgain(f, READY)
    await vi.waitFor(() => expect(turnsWith(f, 'The words.')).toBe(1))
  } finally {
    await f.done()
  }
}, 30_000)

it.each(['taken back', 'answered with the next message'] as const)(
  'words that waited for a sign-in on the server and were %s start nothing at the next check',
  async (what) => {
    const f = await besideAHelper()
    try {
      await backSignedOut(f)
      const person = new RecordingSink('webContents:1')
      if (what === 'taken back') {
        const [waiting] = f.made.world.store.messagesWaitingIn(f.id)
        await executeRuntimeCommand(f.app, person, {
          kind: 'cancelQueuedMessage',
          sessionId: f.id,
          messageId: waiting!.messageId,
        })
      } else {
        await executeRuntimeCommand(f.app, person, {
          kind: 'startAndSend',
          sessionId: f.id,
          text: 'Next.',
        })
        await vi.waitFor(() => expect(turnsWith(f, 'Next.')).toBe(1))
        await vi.waitFor(() => expect(f.made.world.store.theOpenTurn(f.id)).toBeNull())
        await f.app.close(f.id, THE_APP_ITSELF)
      }
      expect(f.made.world.store.messagesWaitingIn(f.id)).toEqual([])
      const starts = f.made.resume.mock.calls.length
      await checkAgain(f, READY)
      // A start would come within the pause between two starts, 10 ms here.
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(f.made.resume).toHaveBeenCalledTimes(starts)
      expect(f.app.sessionIds).not.toContain(f.id)
    } finally {
      await f.done()
    }
  },
  30_000,
)

it('a start refused again although the server read ready waits for the next check', async () => {
  const f = await besideAHelper()
  try {
    await backSignedOut(f)
    f.made.resume.mockRejectedValueOnce(signedOut())
    await checkAgain(f, READY)
    await vi.waitFor(() => expect(f.made.resume).toHaveBeenCalledTimes(2))
    for (let check = 0; check < 3; check += 1) await f.app.recheckDisconnectedServers()
    expect(f.made.resume).toHaveBeenCalledTimes(2)
    // Said once: a second row would have the open page ask the server again, and so on.
    expect(linesShown(f)).toEqual([GO_ONCE_BACK, SIGN_IN_THERE])
    await checkAgain(f, READY)
    await vi.waitFor(() => expect(turnsWith(f, 'The words.')).toBe(1))
  } finally {
    await f.done()
  }
}, 30_000)

it.each(['archived it', 'deleted it'] as const)(
  'words that waited for a sign-in on the server do not start a conversation when the person %s',
  async (act) => {
    const f = await besideAHelper()
    try {
      await backSignedOut(f)
      if (act === 'archived it') await f.app.archiveConversation(f.id)
      else await f.app.deleteConversation(f.id, ['records'], f.sink)
      await checkAgain(f, READY)
      await f.app.recheckDisconnectedServers()
      expect(f.made.resume).toHaveBeenCalledOnce()
    } finally {
      await f.done()
    }
  },
  30_000,
)

// The row shows the box that says how to sign in there; opened later, it promises nothing.
it('the line about the missing sign-in brings up the way to sign in on the server', async () => {
  const f = await besideAHelper()
  try {
    await backSignedOut(f)
    const shown = createTranscript()
    for (const row of f.made.world.store.events(f.id))
      applyEvent(shown, transcriptMessageForDisplay(row, 'codex', 0).event)
    expect(shown.items.at(-1)).toMatchObject({ text: SIGN_IN_THERE, signInRefused: true })
    expect(linesShown(f, Date.now() + 1).at(-1)).toBe('Sign in on its server, then write.')
  } finally {
    await f.done()
  }
}, 30_000)

// A program keeps the sign-in it was started on, so it would go on being refused on a new one.
it.each([
  ['was refused', true],
  ['was answered', false],
] as const)(
  'a conversation on a server that %s starts afresh for the next message: %s',
  async (how, afresh) => {
    const made = fixture('normal')
    const app = made.host(false, { closeDrainTimeoutMs: 200, startGapMs: 10 })
    const sink = new RecordingSink('webContents:1')
    const lastTurn = () => made.world.store.newestOfType?.(id, 'turn')?.event
    let id = ''
    try {
      id = await create(app, sink, made.connection.id)
      const handle = (await made.start.mock.results[0]!.value) as FakeSessionHandle
      const send = (text: string) =>
        executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text })
      if (afresh) await handle.runTurnRefusedOnItsLogin('Before.')
      else await send('Before.')
      await vi.waitFor(() =>
        expect(lastTurn()).toMatchObject({ state: afresh ? 'failed' : 'completed' }),
      )
      await vi.waitFor(() => expect(app.sessionIds).toEqual(afresh ? [] : [id]))

      await send('After.')
      await vi.waitFor(() =>
        expect(turnsWith({ turns: () => userTurns(made, id) }, 'After.')).toBe(1),
      )
      await vi.waitFor(() => expect(lastTurn()).toMatchObject({ state: 'completed' }))
      expect(made.resume).toHaveBeenCalledTimes(afresh ? 1 : 0)
      expect(app.sessionIds).toEqual([id])
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      made.close()
      await made.world.cleanUp()
    }
  },
  30_000,
)

// Work for a conversation that never ran starts it by the same check, with the same limits.
it.each(['arrives once by itself', 'is tried once when that start is refused'] as const)(
  'work given to a new conversation while its server is out of reach %s when the server is back',
  async (then) => {
    const f = await besideAHelper()
    try {
      const { text, structured } = await callAs(f.app, f.helper, 'give_work', {
        profile: 'brobot',
        to: 'new',
        conversation_title: 'Clock check',
        title: 'Read the clock',
        brief: 'The words.',
        definition_of_done: 'The time is reported.',
        connectionId: f.made.connection.id,
        model: 'fake-codex-a',
      })
      expect(text).toMatch(SAYS_IT_STARTS)
      const id = String(structured['agent'])
      const words = () =>
        f.made.world.store
          .events(id)
          .filter(({ event }) => event.type === 'user_turn' && event.text.includes('The words.'))
      const started = f.made.start.mock.calls.length
      for (let check = 0; check < 3; check += 1) await f.app.recheckDisconnectedServers()
      expect(f.made.start).toHaveBeenCalledTimes(started)

      if (then !== 'arrives once by itself')
        f.made.start.mockRejectedValueOnce(new Error('The fictional sign-in is refused.'))
      f.made.nextLink()
      await f.app.recheckDisconnectedServers()
      if (then === 'arrives once by itself') await vi.waitFor(() => expect(words()).toHaveLength(1))
      for (let check = 0; check < 2; check += 1) await f.app.recheckDisconnectedServers()
      expect(f.made.start).toHaveBeenCalledTimes(started + 1)
      expect(words()).toHaveLength(then === 'arrives once by itself' ? 1 : 0)
    } finally {
      await f.done()
    }
  },
  30_000,
)

// The server is back, and before the app's own check somebody else's start is refused for another
// reason: the check does not try it once more, and nobody is told that it will.
it.each(['another message', 'the person’s Send'] as const)(
  'a start for %s, refused once its server is back, ends the wait',
  async (who) => {
    const f = await besideAHelper()
    try {
      const kept = await callAs(f.app, f.helper, 'message_agent', {
        agent: f.id,
        text: 'The words.',
      })
      expect(kept.text).toMatch(SAYS_IT_STARTS)
      f.made.nextLink()
      f.made.resume.mockRejectedValueOnce(new Error('The fictional sign-in is refused.'))
      if (who === 'another message') {
        const { text } = await callAs(f.app, f.helper, 'message_agent', {
          agent: f.id,
          text: 'More words.',
        })
        expect(text).not.toMatch(SAYS_IT_STARTS)
        expect(text).toContain('to try starting it again')
      } else {
        const window = new RecordingSink('webContents:1')
        expect(
          await executeRuntimeCommand(f.app, window, {
            kind: 'startAndSend',
            sessionId: f.id,
            text: 'More words.',
          }),
        ).toMatchObject({ notSent: { refusedBy: 'the-start' } })
      }
      expect(f.made.resume).toHaveBeenCalledOnce()
      for (let check = 0; check < 3; check += 1) await f.app.recheckDisconnectedServers()
      expect(f.made.resume).toHaveBeenCalledOnce()
      expect(turnsWith(f, 'words.')).toBe(0)

      // The words are kept, and the next message still brings them in, once.
      await callAs(f.app, f.helper, 'message_agent', { agent: f.id, text: 'Next.' })
      await vi.waitFor(() => expect(turnsWith(f, 'The words.')).toBe(1))
      expect(f.made.resume).toHaveBeenCalledTimes(2)
    } finally {
      await f.done()
    }
  },
  30_000,
)

it('a person’s refused Send, whose words go back in the box, writes no line', async () => {
  const f = await besideAHelper()
  try {
    expect(
      await executeRuntimeCommand(f.app, new RecordingSink('webContents:1'), {
        kind: 'startAndSend',
        sessionId: f.id,
        text: 'The words.',
      }),
    ).toMatchObject({ notSent: { refusedBy: 'the-start' } })
    expect(f.made.world.store.messagesWaitingIn(f.id)).toEqual([])
    expect(linesShown(f)).toEqual([])
  } finally {
    await f.done()
  }
}, 30_000)

it.each(['stopped it', 'archived it', 'deleted it', 'paused everything'] as const)(
  'words do not start a conversation when the person %s',
  async (act) => {
    const f = await besideAHelper(act === 'stopped it' ? aPersonStopsIt : undefined)
    try {
      await callAs(f.app, f.helper, 'message_agent', { agent: f.id, text: 'The words.' })
      if (act === 'archived it') await f.app.archiveConversation(f.id)
      if (act === 'deleted it') await f.app.deleteConversation(f.id, ['records'], f.sink)
      if (act === 'paused everything') await f.app.pause('pause', f.sink)
      f.made.nextLink()
      for (let check = 0; check < 3; check += 1) await f.app.recheckDisconnectedServers()
      expect(f.made.resume).not.toHaveBeenCalled()
      if (act !== 'paused everything') return
      await f.app.pause('resume', f.sink)
      await f.app.recheckDisconnectedServers()
      await vi.waitFor(() => expect(turnsWith(f, 'The words.')).toBe(1))
    } finally {
      await f.done()
    }
  },
  30_000,
)

// Words sent to an archived conversation bring it back, so it does start.
it.each([
  ['stopped it', false],
  ['paused everything', false],
  ['archived it', true],
] as const)(
  'a sender is told it starts by itself only when it will, once the person %s',
  async (act, starts) => {
    const f = await besideAHelper(act === 'stopped it' ? aPersonStopsIt : undefined)
    try {
      if (act === 'archived it') await f.app.archiveConversation(f.id)
      if (act === 'paused everything') await f.app.pause('pause', f.sink)
      const { text } = await callAs(f.app, f.helper, 'message_agent', {
        agent: f.id,
        text: 'The words.',
      })
      f.made.nextLink()
      for (let check = 0; check < 3; check += 1) await f.app.recheckDisconnectedServers()
      expect(f.made.resume).toHaveBeenCalledTimes(starts ? 1 : 0)
      expect(SAYS_IT_STARTS.test(text), text).toBe(starts)
      expect(linesShown(f)).toEqual([starts ? GO_ONCE_BACK : GO_WITH_THE_NEXT])
      if (starts) await vi.waitFor(() => expect(turnsWith(f, 'The words.')).toBe(1))
    } finally {
      await f.done()
    }
  },
  30_000,
)

it.each([false, true])(
  'conversations that waited for one server start one after another, paused after the first: %s',
  async (pauses) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const made = fixture('normal')
    const app = made.host(false, { closeDrainTimeoutMs: 200, startGapMs: 100 })
    const sink = new RecordingSink('webContents:1')
    try {
      const waiting: string[] = []
      for (let n = 0; n < 3; n += 1) waiting.push(await create(app, sink, made.connection.id))
      for (const id of waiting) {
        await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'Before.' })
        await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).toBeNull())
        await app.close(id, THE_APP_ITSELF)
      }
      made.close()
      for (const id of waiting)
        await executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text: 'The words.' })
      const starts: number[] = []
      const resume = made.resume.getMockImplementation() ?? FakeRuntime.prototype.resume
      made.resume.mockImplementation((ref, options) => {
        starts.push(performance.now())
        if (pauses && starts.length === 1) void app.pause('pause', sink)
        return resume.call(made.fake, ref, options)
      })
      made.nextLink()
      await app.recheckDisconnectedServers()
      if (pauses) {
        await app.recheckDisconnectedServers()
        expect(starts).toHaveLength(1)
        await app.pause('resume', sink)
        await app.recheckDisconnectedServers()
      }
      await vi.waitFor(() => expect(starts).toHaveLength(3))
      // Resume sends what every conversation holds at once.
      if (!pauses) {
        expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(100)
        expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(100)
      }
      for (const id of waiting)
        await vi.waitFor(() => expect(made.world.store.messagesWaitingIn(id)).toEqual([]))
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      made.close()
      await made.world.cleanUp()
    }
  },
  30_000,
)

// Words wait behind a turn on a server when the conversation is stopped. A stop starts it again
// for them, as one on this Mac does: at once, or once its server is back. After a quit they wait
// for its next start, as they do on this Mac.
it.each(['in reach', 'out of reach', 'out of reach until after a quit'] as const)(
  'words held when a conversation is stopped with its server %s',
  async (server) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const made = fixture('drop')
    const start = made.start.getMockImplementation()!
    made.start.mockImplementation(async (options) => {
      const handle = await start(options)
      const exit = new FakeProcessExit()
      const close = handle.close.bind(handle)
      handle.close = async (...args) => {
        await close(...args)
        exit.confirm()
      }
      handle.awaitProcessExit = () => exit.exited
      return handle
    })
    let app = made.host(false, { closeDrainTimeoutMs: 200, startGapMs: 10 })
    const sink = new RecordingSink('fictional-window')
    const turns = (id: string) =>
      made.world.store
        .events(id)
        .flatMap(({ event }) => (event.type === 'user_turn' ? [event.text] : []))
    try {
      const id = await create(app, sink, made.connection.id)
      const send = (text: string) =>
        executeRuntimeCommand(app, sink, { kind: 'send', sessionId: id, text })
      await send('Keep working.')
      await vi.waitFor(() => expect(made.world.store.theOpenTurn(id)).not.toBeNull())
      await send('Next.')
      if (server !== 'in reach') {
        made.loseTheLinkUnnoticed()
        await vi.waitFor(() => expect(sink.liveness.at(-1)?.state).toBe('disconnected'))
      }
      await app.close(id, THE_APP_ITSELF)
      if (server === 'out of reach') {
        await app.recheckDisconnectedServers()
        expect(turns(id)).toEqual(['Keep working.'])
        made.nextLink()
        await app.recheckDisconnectedServers()
      }
      if (server === 'out of reach until after a quit') {
        await app.recordOpenForQuit()
        await app.closeAll()
        app = made.host(false, { closeDrainTimeoutMs: 200, startGapMs: 10 })
        made.nextLink()
        for (let check = 0; check < 3; check += 1) await app.recheckDisconnectedServers()
        expect(made.resume).not.toHaveBeenCalled()
        expect(made.world.store.messagesWaitingIn(id)).toHaveLength(1)
        return
      }
      await vi.waitFor(() => expect(turns(id)).toEqual(['Keep working.', 'Next.']))
      expect(made.resume).toHaveBeenCalledOnce()
    } finally {
      await app.recordOpenForQuit()
      await app.closeAll()
      made.close()
      await made.world.cleanUp()
    }
  },
  30_000,
)
