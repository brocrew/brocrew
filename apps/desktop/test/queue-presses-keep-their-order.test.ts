import type { TranscriptEvent } from '../src/shared/conversation-events'
import { pollUntil } from './helpers/test-timing'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type AgentRuntime } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { RuntimeHost, THE_APP_ITSELF } from '../src/main/runtime/runtime-host'
import { sinkOwnerId } from '../src/main/runtime/window-caller'
import { RecordingSink } from './lib/host-fixture'
import { aQueueHost, fakeWithHandles } from './lib/queue-host'
import { aPressStamp, mailboxOf } from '../src/shared/mailbox'

/** A person's Queue presses for one conversation are held in the order they were pressed. */

const waitFor = (predicate: () => boolean, what: string, timeoutMs = 2000) =>
  pollUntil(predicate, what, { timeoutMs, intervalMs: 5 })

describe('Queue presses keep the order they were pressed in', () => {
  let userData: string
  let sink: RecordingSink
  let sessions = 0

  const buildHost = (createRuntime: (provider: Provider) => AgentRuntime): RuntimeHost =>
    aQueueHost(userData, () => `sess_${++sessions}`, createRuntime)

  const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

  const eventsOfType = <T extends TranscriptEvent['type']>(
    type: T,
  ): Extract<TranscriptEvent, { type: T }>[] =>
    sink
      .events()
      .filter((event): event is Extract<TranscriptEvent, { type: T }> => event.type === type)

  /** The held list, in the order it goes. */
  const heldTexts = (runtime: RuntimeHost, id: string): string[] =>
    (
      (
        runtime as unknown as {
          slots: Map<string, { session: { mailbox: { text: string }[] } | null }>
        }
      ).slots.get(id)?.session?.mailbox ?? []
    ).map(({ text }) => text)

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-queue-order-'))
    sink = new RecordingSink(sinkOwnerId({ id: 1 }))
  })

  afterEach(() => {
    rmSync(userData, { recursive: true, force: true })
  })

  it('keeps the first Queue press ahead when its check takes longer', async () => {
    let arm = false
    let arrived!: () => void
    let finishCheck!: () => void
    const firstAtCheck = new Promise<void>((resolve) => {
      arrived = resolve
    })
    const firstMayPass = new Promise<void>((resolve) => {
      finishCheck = resolve
    })
    const runtime = buildHost(
      fakeWithHandles((_handle, prop) => {
        if (prop !== 'checkSignIn') return undefined
        return async () => {
          if (arm) {
            arm = false
            arrived()
            await firstMayPass
          }
          return false
        }
      }),
    )

    try {
      const created = await runtime.createSession({ provider: 'claude' }, sink)
      const id = created.sessionId
      await runtime.send(id, 'the running turn', sink)
      await waitFor(() => sink.types().includes('permission_request'), 'the parked turn')

      arm = true
      const first = runtime.queueMessage(id, 'first queue request', sink)
      await firstAtCheck
      const second = runtime.queueMessage(id, 'second queue request', sink)
      await settled()
      finishCheck()

      const outcomes = await Promise.all([first, second])
      expect(outcomes.map(({ outcome }) => outcome)).toEqual(['queued', 'queued'])
      expect(heldTexts(runtime, id)).toEqual(['first queue request', 'second queue request'])
      // The transcript keeps each row where it was written: when it was held.
      expect(eventsOfType('message_queued').map(({ text }) => text)).toEqual([
        'second queue request',
        'first queue request',
      ])
    } finally {
      finishCheck()
      await runtime.closeAll()
    }
  })

  it('holds the second Queue press while the first one, sent, waits for its provider to take it', async () => {
    let arm = false
    let handedOver!: () => void
    let letItTake!: () => void
    const firstHandedOver = new Promise<void>((resolve) => {
      handedOver = resolve
    })
    const providerTakesIt = new Promise<void>((resolve) => {
      letItTake = resolve
    })
    const runtime = buildHost(
      fakeWithHandles((handle, prop) => {
        if (prop !== 'send' || !arm) return undefined
        return (...args: Parameters<typeof handle.send>) => {
          arm = false
          const taken = handle.send(...args)
          handedOver()
          return providerTakesIt.then(() => taken)
        }
      }),
    )

    try {
      const created = await runtime.createSession({ provider: 'claude' }, sink)
      const id = created.sessionId
      arm = true
      const first = runtime.queueMessage(id, 'first queue request', sink)
      await firstHandedOver
      const second = runtime.queueMessage(id, 'second queue request', sink)
      await waitFor(
        () => eventsOfType('message_queued').some(({ text }) => text === 'second queue request'),
        'the second press held while the first waits for its provider',
      )
      letItTake()

      const outcomes = await Promise.all([first, second])
      expect(outcomes.map(({ outcome }) => outcome)).toEqual(['sent', 'queued'])
    } finally {
      letItTake()
      await runtime.closeAll()
    }
  })
  it('keeps the first press ahead when it is sent, loses the turn to a Send, and is held again', async () => {
    let calls = 0
    let parked!: () => void
    let letItGo!: () => void
    const firstParks = new Promise<void>((resolve) => {
      parked = resolve
    })
    const firstMayGo = new Promise<void>((resolve) => {
      letItGo = resolve
    })
    let counting = false
    const runtime = buildHost(
      fakeWithHandles((_handle, prop) => {
        if (prop !== 'checkSignIn') return undefined
        return async () => {
          if (counting && ++calls === 2) {
            parked()
            await firstMayGo
          }
          return false
        }
      }),
    )

    try {
      const created = await runtime.createSession({ provider: 'claude' }, sink)
      const id = created.sessionId
      counting = true
      const first = runtime.queueMessage(id, 'first queue request', sink)
      await firstParks
      const second = runtime.queueMessage(id, 'second queue request', sink)
      await waitFor(
        () => eventsOfType('message_queued').some(({ text }) => text === 'second queue request'),
        'the second press held behind the first',
      )
      await runtime.send(id, 'a plain send', sink)
      letItGo()

      const outcomes = await Promise.all([first, second])
      expect(outcomes.map(({ outcome }) => outcome)).toEqual(['queued', 'queued'])
      expect(heldTexts(runtime, id)).toEqual(['first queue request', 'second queue request'])
    } finally {
      letItGo()
      await runtime.closeAll()
    }
  })

  /** A host whose next sign-in check, once armed, waits until released. */
  const aHostWhoseNextCheckParks = () => {
    let armed = false
    let parked!: () => void
    let release!: () => void
    const atTheCheck = new Promise<void>((resolve) => {
      parked = resolve
    })
    const mayPass = new Promise<void>((resolve) => {
      release = resolve
    })
    const runtime = buildHost(
      fakeWithHandles((_handle, prop) => {
        if (prop !== 'checkSignIn') return undefined
        return async () => {
          if (armed) {
            armed = false
            parked()
            await mayPass
          }
          return false
        }
      }),
    )
    return {
      runtime,
      atTheCheck,
      arm: () => {
        armed = true
      },
      release: () => release(),
    }
  }

  const aBusyConversation = async (runtime: RuntimeHost): Promise<string> => {
    const { sessionId } = await runtime.createSession({ provider: 'claude' }, sink)
    await runtime.send(sessionId, 'the running turn', sink)
    await waitFor(() => sink.types().includes('permission_request'), 'the parked turn')
    return sessionId
  }

  const turnTexts = (): string[] => eventsOfType('user_turn').map(({ text }) => text)

  const heldAs = (text: string) => () =>
    eventsOfType('message_queued').some((event) => event.text === text)

  it('delivers the first press first when the turn ends while it still checks', async () => {
    const world = aHostWhoseNextCheckParks()
    try {
      const id = await aBusyConversation(world.runtime)
      world.arm()
      const first = world.runtime.queueMessage(id, 'first queue request', sink)
      await world.atTheCheck
      const second = world.runtime.queueMessage(id, 'second queue request', sink)
      await waitFor(heldAs('second queue request'), 'the second press held')
      const turnsBefore = turnTexts().length
      await world.runtime.interrupt(id, sink)
      await settled()
      expect(turnTexts().slice(turnsBefore).join('\n')).not.toContain('second queue request')

      world.release()
      await Promise.all([first, second])
      await waitFor(() => turnTexts().length > turnsBefore, 'the next turn')
      const next = turnTexts()[turnsBefore]!
      expect(next).toContain('first queue request')
      const secondAt = next.indexOf('second queue request')
      if (secondAt >= 0) {
        expect(next.indexOf('first queue request')).toBeLessThan(secondAt)
      }
    } finally {
      world.release()
      await world.runtime.closeAll()
    }
  })

  it("lets this app's words go while a person's earlier press still checks", async () => {
    const world = aHostWhoseNextCheckParks()
    try {
      const id = await aBusyConversation(world.runtime)
      world.arm()
      const first = world.runtime.queueMessage(id, 'first queue request', sink)
      await world.atTheCheck
      await world.runtime.queueMessage(id, 'a note from the app', THE_APP_ITSELF)
      await world.runtime.interrupt(id, sink)
      await waitFor(
        () => turnTexts().some((text) => text.includes('a note from the app')),
        "the app's words delivered while the press still checks",
      )
      world.release()
      await first
    } finally {
      world.release()
      await world.runtime.closeAll()
    }
  })

  it('lets the second press go once a refused first press settles', async () => {
    const world = aHostWhoseNextCheckParks()
    try {
      const id = await aBusyConversation(world.runtime)
      world.arm()
      const gone = { path: join(userData, 'gone.md'), kind: 'file' as const, outsideCwd: false }
      const first = world.runtime.queueMessage(id, 'first queue request', sink, [gone])
      const refused = first.then(
        () => 'held',
        () => 'refused',
      )
      await world.atTheCheck
      const second = world.runtime.queueMessage(id, 'second queue request', sink)
      await waitFor(heldAs('second queue request'), 'the second press held')
      const turnsBefore = turnTexts().length
      await world.runtime.interrupt(id, sink)
      world.release()
      expect(await refused).toBe('refused')
      await second
      await waitFor(
        () =>
          turnTexts()
            .slice(turnsBefore)
            .some((text) => text.includes('second queue request')),
        'the second press delivered after the first was refused',
      )
    } finally {
      world.release()
      await world.runtime.closeAll()
    }
  })

  it('orders held rows by press, keeps unstamped rows in ledger order, and ignores a bad stamp', () => {
    const queued = (id: string, at: number, pressed?: unknown) => ({
      ordinal: at,
      at,
      event: {
        type: 'message_queued' as const,
        messageId: id,
        text: id,
        ...(pressed === undefined ? {} : { pressed }),
      },
    })
    const rows = mailboxOf([
      queued('older note', 10),
      queued('second press', 20, { at: 15, n: 2 }),
      queued('first press', 30, { at: 12, n: 1 }),
      queued('bad stamp', 40, { at: 'soon', n: 3 }),
      queued('newer note', 50),
    ] as never)
    expect(rows.map((row) => row.messageId)).toEqual([
      'older note',
      'first press',
      'second press',
      'bad stamp',
      'newer note',
    ])
    expect(aPressStamp({ at: 1, n: 0 })).toBeUndefined()
  })
})
