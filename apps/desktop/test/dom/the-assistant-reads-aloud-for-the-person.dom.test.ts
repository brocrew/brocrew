import { runtime, sessions } from './runtime-screen-fixture'
import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { SpeakingState } from '../../src/shared/speaking'
import { askedConversation, askedScreen, control, withDoors } from './asked-screen.fixture'
import { META, type Mounted } from './harness'
import { microphone, nobody, ownVoice, plugins, settled, VOICE } from './who-speaks.fixture'

vi.mock('../../src/renderer/src/lib/this-computer', async (actual) => ({
  ...(await actual<typeof import('../../src/renderer/src/lib/this-computer')>()),
  platformHere: () => 'MacIntel',
  thisComputer: () => 'This Mac',
}))

withDoors({})
afterEach(() => {
  runtime.look.mockReset()
  vi.unstubAllGlobals()
})

const HARBOUR = 'fictional-harbour'
const chosen: SpeakingState = { chosen: VOICE, plugins: [VOICE], decided: true }
const ANSWERED = [
  { type: 'user_turn', text: 'When does it leave?', humanInitiated: true },
  { type: 'assistant_message', text: 'I look it up.' },
  { type: 'assistant_message', text: 'The ferry leaves at nine.\n\n```\ncode\n```' },
  { type: 'turn', state: 'completed' },
  { type: 'user_turn', text: 'And back?', humanInitiated: true },
  { type: 'assistant_message', text: 'I look again.' },
] as TranscriptEvent[]
const pageOf = (events: readonly TranscriptEvent[]) => ({
  entries: events.map((event, ordinal) => ({ ordinal, at: 1 + ordinal, event })),
  from: 0,
  hasOlder: false,
  turnAligned: true,
})

/** The window, and a conversation that is not open in it. */
async function harbour(state = nobody, events: readonly TranscriptEvent[] = ANSWERED) {
  const p = plugins(state)
  const m = await askedConversation(HARBOUR, 'Harbour log')
  runtime.look.mockImplementation(async ({ sessionId }) => ({
    ...META,
    profileId: 'baker',
    sessionId,
    handover: 'recorded',
    history: pageOf(events) as never,
  }))
  return { m, ...p }
}
const read = () => control({ kind: 'read-aloud', target: 'W3' })
const stop = () => control({ kind: 'stop-reading', target: '' })
const choose = (target: string) => control({ kind: 'who-reads', target })
const done = (says: string) => ({ done: true, says })
const not = (says: string) => ({ done: false, says })

it('reads the last finished answer aloud, says so once it sounds, and keeps nothing open', async () => {
  const own = ownVoice()
  await harbour()
  let says: unknown
  const asked = read().then((did) => (says = did))
  await expect.poll(() => own.said.map(({ text }) => text)).toEqual(['The ferry leaves at nine.'])
  expect(says).toBeUndefined()
  await expect(read(), 'asked for twice before it sounds').resolves.toEqual(
    not('The last answer of Harbour log was asked for already, and nothing is heard yet.'),
  )
  own.said[0]!.onstart!()
  await asked
  expect(says).toEqual(done('The last answer of Harbour log is being read aloud now.'))
  expect(sessions.get(HARBOUR)).toBeNull()

  // Asked again, it goes on: a press on the button would end it.
  await expect(read()).resolves.toEqual(done('The last answer of Harbour log is being read.'))
  expect(own.said).toHaveLength(1)
  own.cancel.mockClear()
  await expect(stop()).resolves.toEqual(done('The reading has stopped.'))
  expect(own.cancel).toHaveBeenCalledOnce()
  await expect(stop()).resolves.toEqual(not('Nothing is being read aloud in this window.'))
})

it('reads through the chosen plugin in the agent’s name, and says when it waits for one that speaks', async () => {
  const { readings, phase } = await harbour(chosen)
  const asked = read()
  await expect.poll(() => readings.length).toBe(1)
  expect(readings[0]).toMatchObject({
    text: 'The ferry leaves at nine.',
    agent: { slug: 'baker' },
  })
  phase(readings[0]!.id, 'waiting')
  const waits = done('An agent is still speaking. The answer is next in line after that.')
  await expect(asked).resolves.toEqual(waits)
  await expect(read()).resolves.toEqual(waits)
  expect(readings).toHaveLength(1)
  readings[0]!.end({ ok: true })
  await settled()
  const again = read()
  await expect.poll(() => readings.length).toBe(2)
  phase(readings[1]!.id, 'playing')
  await expect(again).resolves.toEqual(
    done('The last answer of Harbour log is being read aloud now.'),
  )
  await stop()
})

it('leaves the choice to the person where nobody has made it, and says who there is', async () => {
  const own = ownVoice()
  const { client, readings, phase, quietlyTo } = await harbour()
  // A plugin that speaks came meanwhile, and nobody tells this window of it.
  quietlyTo({ chosen: null, plugins: [VOICE], decided: false })
  const who = [
    'Nobody has chosen yet who reads aloud, so nothing was read. Ask the person who it shall be, then set that with who-reads and read it aloud:',
    '- This Mac: Your Mac’s own voice, for Read aloud only. Agents can’t speak. In every workspace, the assistant too.',
    '- Fictional Voice: Text goes to a service.',
  ].join('\n')
  await expect(read()).resolves.toEqual(not(who))
  await expect(read()).resolves.toEqual(not(who))
  expect(client.choose).not.toHaveBeenCalled()
  expect(client.speak).not.toHaveBeenCalled()
  expect(own.said).toEqual([])
  await expect(stop()).resolves.toEqual(not('Nothing is being read aloud in this window.'))

  await expect(choose('Fictional Voice')).resolves.toMatchObject({ done: true })
  const asked = read()
  await expect.poll(() => readings.length).toBe(1)
  phase(readings[0]!.id, 'playing')
  await expect(asked).resolves.toMatchObject({ done: true })
  await stop()
})

it('says why nothing was read', async () => {
  const { readings } = await harbour(chosen)
  const asked = read()
  await expect.poll(() => readings.length).toBe(1)
  readings[0]!.end({ ok: false, error: 'The fictional credits are used up.' })
  await expect(asked).resolves.toEqual(not('The fictional credits are used up.'))
  const stopped = read()
  await expect.poll(() => readings.length).toBe(2)
  await stop()
  await expect(stopped).resolves.toEqual(not('The reading was stopped.'))
})

it('says that there is no answer to read, or nobody who could', async () => {
  ownVoice()
  const { client } = await harbour(nobody, ANSWERED.slice(0, 2))
  await expect(read()).resolves.toEqual(
    not('No finished answer is among the latest messages of Harbour log.'),
  )
  expect(client.speak).not.toHaveBeenCalled()
})

it('does not read an older answer where the last one is only code', async () => {
  const own = ownVoice()
  const onlyCode = { type: 'assistant_message', text: '```\ncode\n```' } as TranscriptEvent
  await harbour(nobody, [...ANSWERED.slice(0, 5), onlyCode, ANSWERED[3]!])
  await expect(read()).resolves.toEqual(
    not('The last answer of Harbour log has no words to read aloud.'),
  )
  expect(own.said).toEqual([])
})

it('does not say that it was read where another window’s text took the voice', async () => {
  const own = ownVoice()
  await harbour()
  const asked = read()
  await expect.poll(() => own.said.length).toBe(1)
  own.said[0]!.onerror!({ error: 'canceled' })
  await expect(asked).resolves.toEqual(not('The reading was stopped.'))
  await expect(stop()).resolves.toEqual(not('Nothing is being read aloud in this window.'))
})

it('says that nothing here can read aloud', async () => {
  vi.stubGlobal('speechSynthesis', undefined)
  await harbour()
  const nothing = not('This computer has no voice of its own, and no plugin here reads aloud.')
  await expect(read()).resolves.toEqual(nothing)
  await expect(choose('This Mac')).resolves.toEqual(nothing)
})

it('offers only ready plugins when the computer cannot read, and checks again before choosing', async () => {
  vi.stubGlobal('speechSynthesis', undefined)
  const unavailable = { ...VOICE, unavailable: 'Finish the fictional setup.' }
  const { client, quietlyTo } = await harbour({ ...nobody, plugins: [unavailable] })
  await expect(read()).resolves.toEqual(
    not('This computer has no voice of its own, and no plugin here reads aloud.'),
  )

  quietlyTo({ ...nobody, plugins: [VOICE] })
  await expect(read()).resolves.toEqual(
    not(
      'Nobody has chosen yet who reads aloud, so nothing was read. Ask the person who it shall be, then set that with who-reads and read it aloud:\n- Fictional Voice: Text goes to a service.',
    ),
  )
  await expect(choose('This Mac')).resolves.toEqual(
    not('This Mac can’t read aloud here. It can be: Fictional Voice.'),
  )
  expect(client.read).toHaveBeenCalledWith(true)
  expect(client.choose).not.toHaveBeenCalled()
  expect(client.speak).not.toHaveBeenCalled()
})

it('lets the saved plugin read or give its own error even when it needs setup', async () => {
  const own = ownVoice()
  const voice = { ...VOICE, unavailable: 'Finish the fictional setup.' }
  const { client, readings } = await harbour({ chosen: voice, plugins: [voice], decided: true })

  const asked = read()
  await expect.poll(() => readings.length).toBe(1)
  readings[0]!.end({ ok: true })
  await expect(asked).resolves.toEqual(done('The last answer of Harbour log has been read aloud.'))

  const again = read()
  await expect.poll(() => readings.length).toBe(2)
  readings[1]!.end({ ok: false, error: 'Set up the voice for this agent.' })
  await expect(again).resolves.toEqual(not('Set up the voice for this agent.'))
  expect(client.choose).not.toHaveBeenCalled()
  expect(own.said).toEqual([])
})

it('reads nothing while the person speaks, and falls silent when they begin', async () => {
  const own = ownVoice()
  await harbour()
  const asked = read()
  await expect.poll(() => own.said.length).toBe(1)
  own.said[0]!.onstart!()
  await asked
  const mic = microphone()
  void mic.voice.start()
  await settled()
  await expect(stop()).resolves.toEqual(not('Nothing is being read aloud in this window.'))
  await expect(read()).resolves.toEqual(
    not('The microphone is open, and nothing is read aloud meanwhile. Try again after it.'),
  )
  expect(own.said).toHaveLength(1)
  mic.voice.cancel()
})

it('chooses who reads by name, and says what that one says of itself', async () => {
  ownVoice()
  const { client } = await harbour({ chosen: null, plugins: [VOICE], decided: false })
  await expect(choose('fictional voice')).resolves.toEqual(
    done(
      'Fictional Voice reads aloud from now on, on this whole computer. Text goes to a service.',
    ),
  )
  expect(client.choose.mock.calls).toEqual([[VOICE.id]])
  await expect(choose('this mac')).resolves.toMatchObject({
    done: true,
    says: expect.stringContaining('Agents can’t speak.'),
  })
  expect(client.choose.mock.calls).toEqual([[VOICE.id], [null]])
  await expect(choose('the parrot')).resolves.toEqual(
    not('the parrot can’t read aloud here. It can be: This Mac, Fictional Voice.'),
  )
  client.choose.mockRejectedValue(new Error('a fictional refusal'))
  await expect(choose('Fictional Voice')).resolves.toEqual(not('Fictional Voice was not chosen.'))
  expect(client.choose).toHaveBeenCalledTimes(3)
})

it('is the same reading as that of the button beside the answer', async () => {
  const own = ownVoice()
  plugins(nobody)
  await page.viewport(1200, 800)
  runtime.attachOpen.mockResolvedValueOnce([
    { ...META, sessionId: HARBOUR, handover: 'attached', history: pageOf(ANSWERED) } as never,
  ])
  await sessions.attachOpen()
  const m: Mounted = await askedScreen()
  runtime.resolveLink.mockResolvedValue({
    state: 'available',
    kind: 'conversation',
    title: 'Harbour log',
    status: 'Idle',
    opens: { sessionId: HARBOUR },
  })
  const button = () => m.q('read-aloud').textContent?.trim()
  await expect.poll(button).toBe('Read aloud')
  const asked = read()
  await expect.poll(() => own.said.length).toBe(1)
  own.said[0]!.onstart!()
  await asked
  await expect.poll(button).toBe('Stop')
  m.q('read-aloud').click()
  await expect.poll(button).toBe('Read aloud')
  await expect(stop()).resolves.toEqual(not('Nothing is being read aloud in this window.'))
})
