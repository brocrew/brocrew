import { describe, expect, it } from 'vitest'
import type { RuntimeEvent } from '@brobot2/runtime'
import { OFFERED_PROVIDERS } from '@brobot2/shared/providers'
import { providerDescriptor, type Provider } from '@brobot2/shared'
import { transcriptMessageForDisplay } from '../src/main/error-presentation'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { applyEvent, createTranscript, THE_APPS_OWN_WORD } from '../src/renderer/src/lib/transcript'

/**
 * A provider's own words say what went wrong, not what a person can do in this app. The line under
 * them does, and reads the same for every provider.
 */

/** The rows a person reads, live and from the record. */
const rowsOf = (provider: Provider, events: readonly TranscriptEvent[]): string[] =>
  noticesOf(provider, events).map(({ text }) => text)

function noticesOf(provider: Provider, events: readonly TranscriptEvent[]) {
  const state = createTranscript()
  for (const event of events) {
    const recorded = JSON.parse(JSON.stringify(event)) as TranscriptEvent
    const row = transcriptMessageForDisplay({ event: recorded }, provider)
    applyEvent(
      state,
      row.event,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      row.errorFacts,
    )
  }
  return state.items.filter((item) => item.kind === 'notice')
}

const refused = (
  said: string,
  over: Extract<RuntimeEvent, { type: 'turn' }>['refusedOver'],
  more: object = {},
): RuntimeEvent[] => [
  { type: 'error', message: said, fatal: false },
  { type: 'error', message: `turn failed: ${said}`, fatal: false },
  { type: 'turn', state: 'failed', ...(over && { refusedOver: over }), ...more },
]

const failed = (more: object = {}): RuntimeEvent => ({ type: 'turn', state: 'failed', ...more })

describe.each(OFFERED_PROVIDERS)('%s', (provider) => {
  it.each([
    ['refused by the provider', {}],
    ['refused before it was sent', { wordOf: 'this-app' }],
  ])('a model %s: its words, then the next step, and nothing else', (_, more) => {
    const said = 'The fictional model does not exist.'
    expect(rowsOf(provider, refused(said, 'model', more))).toEqual([
      said,
      'Choose another model, then send your message again.',
    ])
  })

  const theirs: TranscriptEvent = { type: 'user_turn', text: 'Count the oats.' }
  const anAgents: TranscriptEvent = {
    ...theirs,
    attribution: 'app_authored',
    appNotice: 'a-work-wait-needs-attention',
  }
  const anAnswer: TranscriptEvent = { ...anAgents, appNotice: 'an-answer-to-a-question' }
  const itself: TranscriptEvent = { type: 'provider_turn' }
  const signedOut: TranscriptEvent = {
    type: 'error',
    message: 'Fictional sign-in refused.',
    fatal: false,
    signIn: { state: 'refused' },
  }
  it.each<[string, TranscriptEvent[], string]>([
    ['a person', [theirs], 'your message again.'],
    ['a person, beside an agent', [theirs, anAgents], 'your message again.'],
    ['an agent, then a person joins', [anAgents, theirs], 'your message again.'],
    ['an agent', [anAgents], 'a message to carry on.'],
    ["a person's answer, carried on by the app", [anAnswer], 'a message to carry on.'],
    ['the provider itself', [itself], 'a message to carry on.'],
    ['a person, after a turn of an agent', [anAgents, failed(), theirs], 'your message again.'],
    [
      "an agent, after a person's turn that ended over the sign-in",
      [theirs, signedOut, failed(), anAgents],
      'a message to carry on.',
    ],
  ])('a model refused in a turn sent by %s', (_, began, send) => {
    const rows = rowsOf(provider, [...began, ...refused('Fictional model gone.', 'model')])
    expect(rows.at(-1)).toBe(`Choose another model, then send ${send}`)
  })

  it('a program too old for the model, in a turn nobody sent', () => {
    const old = refused('Fictional model too new.', 'version', { outdated: 'Codex' })
    expect(rowsOf(provider, [anAgents, ...old]).at(-1)).toBe(
      'Choose another model or update Codex, then send a message to carry on.',
    )
  })

  it('a conversation that is full: its words, then the next step', () => {
    const said = 'The fictional prompt is too long.'
    expect(rowsOf(provider, refused(said, 'length'))).toEqual([
      said,
      'This conversation is full. Start a new one.',
    ])
  })

  it.each([
    ['BroCrew', 'The fictional model requires a newer version of Codex.'],
    ['Claude Code', 'fictional-fern needs newer Claude Code.'],
  ])('a model too new for %s: its words, then the next step', (outdated, said) => {
    expect(rowsOf(provider, refused(said, 'version', { outdated }))).toEqual([
      said,
      `Choose another model or update ${outdated}, then send again.`,
    ])
  })

  it.each([
    ['Claude Code', "Choose another model or update the server's Claude Code."],
    ['BroCrew', 'Choose another model or update BroCrew, then send again.'],
  ])('on a server, a model too new for %s says where the update goes', (outdated, step) => {
    const said = 'The fictional model is too new.'
    expect(rowsOf(provider, refused(said, 'version', { outdated, onAServer: true }))).toEqual([
      said,
      step,
    ])
  })

  it.each([[{}], [{ wordOf: 'this-app' }]])(
    'a failure with no such step says why, and not again that it failed: %j',
    (more) => {
      expect(rowsOf(provider, refused('The fictional service is busy.', undefined, more))).toEqual([
        'The fictional service is busy.',
      ])
    },
  )

  const tried = (attempt: number): RuntimeEvent => ({
    type: 'error',
    message: `fictional failure; retrying (attempt ${attempt}/10)`,
    fatal: false,
    unanswered: { attempt, of: 10 },
  })
  const name = providerDescriptor(provider).displayName

  const error = (message: string, more: object = {}): RuntimeEvent => ({
    type: 'error',
    message,
    fatal: false,
    ...more,
  })
  const ours = { wordOf: 'this-app' }

  it('a failure of this app’s own says why once, whether it ends the turn or the conversation', () => {
    const why = 'The fictional settings could not be applied.'
    expect(rowsOf(provider, [error(why), failed(ours)])).toEqual([why])
    expect(rowsOf(provider, [error(why, { fatal: true }), failed(ours)])).toEqual([why])
  })

  // How OpenCode records it: the error in its own words, and the message again on the ending.
  const FULL = 'The fictional request exceeds the context length.'
  const PLAIN = 'This fictional model has too little context.'
  it.each<[string, RuntimeEvent[], string]>([
    [
      'the ending carries the same message',
      [
        error('Fictional model gone.'),
        failed({ providerFailure: { message: 'Fictional model gone.' } }),
      ],
      'Fictional model gone.',
    ],
    [
      'the row and the ending say it in plainer words than the error',
      [
        error(FULL, { presentation: { message: PLAIN, level: 'error' } }),
        failed({ providerFailure: { message: PLAIN } }),
      ],
      PLAIN,
    ],
    [
      'the key is refused, which only the ending is marked with',
      [error('Fictional authentication required.'), failed({ loginRefused: true, onAKey: true })],
      'Fictional authentication required.',
    ],
  ])('says why once when %s', (_, events, why) => {
    expect(rowsOf(provider, events)).toEqual([why])
  })

  const STILL = 'still working — no activity for 120s. The fictional turn can be interrupted.'
  const GONE = { providerFailure: { message: 'The fictional host no longer has this turn.' } }
  const WARNING = 'A fictional warning about the network.'
  it.each<[string, RuntimeEvent[], string[]]>([
    ['nothing was said', [], []],
    ['it was still working, then failed', [error(STILL, { stall: true })], [STILL]],
    ['a warning came before', [error(WARNING)], [WARNING]],
    ['the ending gives no reason', [error(WARNING), error('turn failed')], [WARNING]],
    ['the reason is "unknown"', [error('turn failed: unknown')], ['unknown']],
    [
      'the ending repeats what only counted up',
      [tried(1), error('turn failed: fictional failure; retrying (attempt 1/10)')],
      [`No answer from ${name} yet. Trying again (1 of 10).`],
    ],
    ['the reason is a code', [error('turn failed: error_max_turns')], ['error_max_turns']],
    [
      'the agent went on after the reason',
      [error('turn failed: A fictional end.'), { type: 'assistant_message', text: 'Going on.' }],
      ['A fictional end.'],
    ],
    [
      'it only counts up',
      [tried(1), tried(2)],
      [`No answer from ${name} yet. Trying again (2 of 10).`],
    ],
  ])('still says that the turn failed when %s', (_, before, rows) => {
    expect(rowsOf(provider, [...before, failed()])).toEqual([...rows, 'turn failed'])
  })

  it('still says that the turn failed when the ending is about something else than the warning', () => {
    const other = failed({ providerFailure: { message: 'A fictional other reason.' } })
    expect(rowsOf(provider, [error(WARNING), other])).toEqual([WARNING, 'turn failed'])
  })

  it.each<[string, RuntimeEvent[], string[]]>([
    ['nothing else', [], []],
    ['a turn that was still working', [error(STILL, { stall: true })], [STILL]],
    ['a warning', [error(WARNING)], [WARNING]],
  ])('a server that lost the turn, after %s, still says that it failed', (_, before, rows) => {
    const said = rowsOf(provider, [...before, failed({ ...ours, ...GONE })])
    expect(said).toEqual([...rows, `turn failed — ${THE_APPS_OWN_WORD}`])
  })

  it('a provider that is not answering is one line that counts up', () => {
    expect(rowsOf(provider, [tried(1), tried(2), tried(3)])).toEqual([
      `No answer from ${name} yet. Trying again (3 of 10).`,
    ])
  })

  it('a provider that is overloaded is one line that counts up, and says so', () => {
    const busy = (attempt: number) =>
      ({ ...tried(attempt), unanswered: { attempt, of: 10, overloaded: true } }) as RuntimeEvent
    expect(rowsOf(provider, [busy(1), busy(2), busy(3)])).toEqual([
      `${name} is overloaded. Trying again (3 of 10).`,
    ])
  })

  it('once an overloaded provider gives up, that one line says what to do', () => {
    const busy = { attempt: 10, of: 10, overloaded: true } as const
    const SAID = 'API Error: 529 Overloaded. A fictional long explanation.'
    const rows = rowsOf(provider, [
      { ...tried(10), unanswered: busy } as RuntimeEvent,
      error(SAID, { unanswered: { overloaded: true, gaveUp: true } }),
      error(`turn failed: ${SAID}`),
      failed({ providerFailure: { message: SAID } }),
    ])
    expect(rows).toEqual([`${name} is overloaded. Try again in a few minutes.`])
  })

  it.each<[string, object, string]>([
    ['no answer came', {}, `No answer from ${name}. Try again in a few minutes.`],
    [
      'the service failed',
      { failed: true },
      `${name} has a problem on its side. Try again in a few minutes.`,
    ],
    [
      'the model is overloaded',
      { overloaded: true, anotherModelHelps: true },
      `${name} is overloaded. Try again in a few minutes, or choose another model.`,
    ],
    [
      'a named service did not answer',
      { from: 'models.example.com' },
      'No answer from models.example.com. Try again in a few minutes.',
    ],
  ])('once every try was in vain, one line says what to do: %s', (_, how, says) => {
    const SAID = 'stream disconnected before completion: a fictional reason'
    // What a provider reports in passing is kept, and not drawn: the line stays the last one.
    const inPassing: RuntimeEvent = {
      type: 'unknown',
      provider,
      category: 'lifecycle',
      label: 'a/fictional-report',
      raw: {},
    }
    const again = (attempt: number) =>
      ({ ...tried(attempt), unanswered: { attempt, of: 5, ...how } }) as RuntimeEvent
    const rows = noticesOf(provider, [
      again(4),
      inPassing,
      again(5),
      inPassing,
      error(SAID, { unanswered: { ...how, gaveUp: true } }),
      inPassing,
      error(`turn failed: ${SAID}`),
      failed({ providerFailure: { message: SAID } }),
    ])
    expect(rows.map(({ text, detail }) => [text, detail])).toEqual([[says, SAID]])
  })

  it('a second outage in the same turn, after the agent went on, is a line of its own', () => {
    const wentOn: RuntimeEvent = { type: 'assistant_message', text: 'Fictional progress.' }
    expect(rowsOf(provider, [tried(1), tried(2), wentOn, tried(1)])).toEqual([
      `No answer from ${name} yet. Trying again (2 of 10).`,
      `No answer from ${name} yet. Trying again (1 of 10).`,
    ])
  })

  it('without a count it is one line all the same, and the failure that ends it is its own', () => {
    const waiting: RuntimeEvent = { ...tried(1), unanswered: {} } as RuntimeEvent
    expect(
      rowsOf(provider, [waiting, waiting, ...refused('Fictional connection lost.', undefined)]),
    ).toEqual([`No answer from ${name} yet. Trying again.`, 'Fictional connection lost.'])
  })
})
