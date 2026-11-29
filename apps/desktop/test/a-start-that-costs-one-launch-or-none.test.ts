import { aToolWatchingWorld } from './lib/tool-watching-world'
import { personOpener } from './helpers/person-opens-session'
import { waitFor } from './lib/f093-host'
import { theMessagesOf } from '../src/shared/runtime-ipc'
import { beforeEach, describe, expect, it } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { anOpenGate, ProviderDouble, type ResumeGate } from './lib/provider-double'
import { callOn } from './helpers/call-tool'

/**
 * 🔴 **D-017 · a start that costs one launch or none** — the recipe every delivery to a stopped
 * conversation shares now (`RuntimeHost`'s `ensureRunning`/`afterWhatArrivedFirst`).
 *
 * ⚑ **Two agents' messages arriving while nothing is running share ONE start, in the order they
 * arrived** — `afterWhatArrivedFirst` chains every delivery to one conversation behind whatever
 * arrived before it, so a second caller never launches a resume of its own; it rides the first's.
 *
 * ⚑ **One host, a real Close, real messages — the only double is the provider**, held at its own
 * door with {@link ResumeGate} so a test can watch a resume arrive and count it.
 */

describe('D-017 · a start that costs one launch or none', () => {
  let gate: ResumeGate
  beforeEach(() => {
    gate = anOpenGate()
  })
  const world = aToolWatchingWorld({
    prefix: 'd017-launch',
    clockStart: 17_000_000,
    makeRuntime: (provider, { handles, issued }) =>
      new ProviderDouble(provider, handles, issued, gate),
  })

  const personOpens = personOpener(() => world, 'auto')

  const events = world.ledger

  const deliveredWordsIn = (sessionId: string): string[] =>
    events(sessionId).flatMap((event) =>
      event.type === 'user_turn' ? theMessagesOf(event).map((part) => part.text) : [],
    )

  /** ⚑ A real macrotask pause, so a negative is measured after whatever was queued has run. */
  const letItSettle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50))

  it('two agents’ messages that arrive while nothing is running: one start, and delivery in the order they arrived', async () => {
    const ada = await personOpens('ada')
    const bo = await personOpens('bo')
    await world.host.close(bo, world.window)

    let release: () => void = () => {}
    gate.held = new Promise<void>((resolve) => {
      release = resolve
    })
    const handlesBefore = world.handles.length

    // ⚑ Fired without awaiting — Ada's first message finds Bo stopped and starts it. ⚠️ **D-016 ·
    // a note**: a follow-up names a piece its sender gave, and Ada gave Bo none.
    const first = callOn(agentToolsFor(world.host, ada), 'message_agent', {
      agent: bo,
      text: 'first',
      kind: 'note',
    })
    await waitFor(() => gate.entered > 0, 'the first delivery to reach the provider')
    // ⚑ **The resume is blocked before `super.resume` returns**, so no handle exists for it yet.
    expect(gate.entered).toBe(1)
    expect(world.handles.length).toBe(handlesBefore)

    // ⚑ Fired without awaiting too — it must NOT launch a second resume of its own.
    const second = callOn(agentToolsFor(world.host, ada), 'message_agent', {
      agent: bo,
      text: 'second',
      kind: 'note',
    })
    await letItSettle()
    // 🔴 **The property this file exists to pin**: however many deliveries are waiting on the same
    // stopped conversation, only ONE resume is ever attempted.
    expect(gate.entered).toBe(1)

    release()
    const [firstAnswer, secondAnswer] = await Promise.all([first, second])

    expect(firstAnswer).toMatchObject({ outcome: 'ok', agent: bo })
    expect(secondAnswer).toMatchObject({ outcome: 'ok', agent: bo })
    // ⚑ **Still exactly one resume** for the whole test, after both deliveries have landed.
    expect(gate.entered).toBe(1)
    await waitFor(() => deliveredWordsIn(bo).includes('second'), 'both messages to be delivered')
    expect(deliveredWordsIn(bo)).toEqual(['first', 'second'])
  })
})
