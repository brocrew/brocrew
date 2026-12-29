import { describe, expect, it } from 'vitest'
import type { RuntimeEvent, SessionRef } from '../src/index'
import { normalizeNotification } from '../src/codex/normalize'
import { SessionMachine } from '../src/internal/session-machine'
import { StallWatchdog } from '../src/internal/stall-watchdog'

const REF: SessionRef = { provider: 'claude', sessionId: 'sess_1', cwd: '/tmp/x', rotation: 0 }
const tool: RuntimeEvent = { type: 'tool_call', id: 'tool', name: 'speak', summary: '' }
const said = (text: string, messageId?: string): RuntimeEvent => ({
  type: 'assistant_message',
  text,
  ...(messageId === undefined ? {} : { messageId }),
})

/** A session whose provider says things and whose own events are delivered as an adapter's are. */
function session() {
  const events: RuntimeEvent[] = []
  const watchdog = new StallWatchdog(() => {})
  const hear = (...heard: RuntimeEvent[]) => {
    for (const event of heard) {
      machine.noteDelivered(event, watchdog)
      events.push(event)
    }
  }
  const machine: SessionMachine = new SessionMachine((event) => hear(event))
  machine.markStarting()
  machine.sessionStarted(REF, 'started')
  const answers = () =>
    events.flatMap((event) =>
      event.type === 'assistant_message' && event.phase === 'final' ? [event.text] : [],
    )
  return { machine, events, hear, answers }
}

describe('a turn that ends without words that end it', () => {
  it('names what the agent said last as the answer, just before the ending', () => {
    const { machine, events, hear } = session()
    machine.beginTurn()
    hear(said('Looking.', 'm1'), tool, said('Two are here.', 'm2'), tool)
    machine.completeTurn('completed')
    const ending = events.findIndex((event) => event.type === 'turn')
    expect(events[ending - 1]).toEqual({
      type: 'assistant_message',
      text: 'Two are here.',
      phase: 'final',
      messageId: 'm2',
    })
    expect(machine.hasProviderWork).toBe(false)
  })

  it('says nothing again when the answer was marked', () => {
    const { machine, hear, answers } = session()
    machine.beginTurn()
    hear(said('Two are here.', 'm1'), {
      type: 'assistant_message',
      text: 'Two are here.',
      phase: 'final',
      messageId: 'm1',
    })
    hear(tool)
    machine.completeTurn('completed')
    expect(answers()).toEqual(['Two are here.'])
  })

  it('lets newer words follow a marked answer, but no remark on the work', () => {
    for (const phase of [undefined, 'commentary'] as const) {
      const { machine, hear, answers } = session()
      machine.beginTurn()
      hear({ type: 'assistant_message', text: 'Two are here.', phase: 'final' })
      hear({ ...said('Three by now.', 'm2'), ...(phase && { phase }) } as RuntimeEvent, tool)
      machine.completeTurn('completed')
      expect(answers()).toEqual(['Two are here.', ...(phase ? [] : ['Three by now.'])])
    }
  })

  it('says a message of several parts whole', () => {
    const { machine, hear, answers } = session()
    machine.beginTurn()
    hear(said('Two are here: ', 'm1'), said('Ada and Birch.', 'm1'), tool)
    machine.completeTurn('completed')
    expect(answers()).toEqual(['Two are here: Ada and Birch.'])
  })

  it('keeps silent for a stopped or failed turn, and carries nothing into the next', () => {
    for (const outcome of ['interrupted', 'failed'] as const) {
      const { machine, hear, answers } = session()
      machine.beginTurn()
      hear(said('Two are here.', 'm1'), tool)
      machine.completeTurn(outcome)
      machine.beginTurn()
      hear(tool)
      machine.completeTurn('completed')
      expect(answers()).toEqual([])
    }
  })

  it('takes no words from before the message that joined the work', () => {
    const { machine, hear, answers } = session()
    hear(said('The build is done.', 'm1'))
    machine.beginTurn()
    hear(tool)
    machine.completeTurn('completed')
    expect(answers()).toEqual([])
  })

  it('leaves work the provider began by itself alone', () => {
    const { machine, hear, answers } = session()
    hear(said('The build is done.', 'm1'), tool)
    machine.completeTurn('completed')
    expect(answers()).toEqual([])
  })

  it('waits for its own ending, and leaves the words of another to that one', () => {
    const { machine, hear, answers } = session()
    machine.beginTurn()
    hear(said('The build is done.', 'm1'))
    expect(machine.completeTurn('completed', undefined, undefined, 'not-the-open-turn')).toBe(false)
    expect(answers()).toEqual([])
    hear(said('Two are here.', 'm2'), tool)
    machine.completeTurn('completed', undefined, undefined, 'the-open-turn')
    expect(answers()).toEqual(['Two are here.'])
  })

  it('takes neither a helper’s words nor older ones for words it cannot name', () => {
    const { machine, hear, answers } = session()
    machine.beginTurn()
    hear(said('Two are here.', 'm1'), {
      type: 'assistant_message',
      text: 'From a helper',
      messageId: 'm2',
      parentToolCallId: 'tool',
    })
    machine.completeTurn('completed')
    expect(answers()).toEqual(['Two are here.'])
    machine.beginTurn()
    hear(said('Looking.', 'm3'), said('Three are here.'), tool)
    machine.completeTurn('completed')
    expect(answers()).toEqual(['Two are here.'])
  })

  it('can name the words of a Codex model that does not say which is the answer', () => {
    const { machine, hear, answers } = session()
    machine.beginTurn()
    hear(
      ...normalizeNotification('item/completed', {
        threadId: 't',
        turnId: 'u',
        item: { type: 'agentMessage', id: 'm', text: 'Two are here.' },
      }),
    )
    machine.completeTurn('completed')
    expect(answers()).toEqual(['Two are here.'])
  })
})
