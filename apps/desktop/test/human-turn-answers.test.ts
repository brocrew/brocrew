import type { TranscriptEvent } from '../src/shared/conversation-events'
import { describe, expect, it } from 'vitest'

import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import { carryForward, foldWindow } from '../src/renderer/src/lib/transcript-window'
import {
  acceptEvent,
  createSessionRecord,
  openWindow,
  prependOlder,
  reopenAtLatest,
} from '../src/renderer/src/lib/session-record'

const human = (text: string): Extract<TranscriptEvent, { type: 'user_turn' }> => ({
  type: 'user_turn',
  text,
  humanInitiated: true,
})
const app = (text: string): Extract<TranscriptEvent, { type: 'user_turn' }> => ({
  type: 'user_turn',
  text,
  attribution: 'app_authored',
})
const final = (text: string): Extract<TranscriptEvent, { type: 'assistant_message' }> => ({
  type: 'assistant_message',
  text,
  phase: 'final',
})
const ended: TranscriptEvent = { type: 'turn', state: 'completed' }
function fold(events: TranscriptEvent[]) {
  const state = createTranscript()
  events.forEach((event, ordinal) => applyEvent(state, event, ordinal + 1000, ordinal))
  return state
}

describe('human turns keep their own final answers', () => {
  it('pins a human final across app, agent and provider turns while keeping all history', () => {
    const state = fold([
      human('First question'),
      { type: 'assistant_message', text: 'Working', phase: 'commentary' },
      final('**First answer**'),
      ended,
      app('App notification'),
      final('App answer'),
      ended,
      {
        type: 'user_turn',
        text: 'Agent question',
        attribution: 'app_authored',
        relayedFrom: 'sess_other',
      },
      final('Agent answer'),
      ended,
      { type: 'provider_turn' },
      final('Background answer'),
      ended,
    ])
    expect(state.humanAnswers.latest?.final?.text).toBe('**First answer**')
    expect(state.humanAnswers.latest?.prompt).toBe('First question')
    expect(
      state.items
        .filter((item) => item.kind === 'assistant')
        .filter((item) => item.humanFinal)
        .map((item) => item.text),
    ).toEqual(['**First answer**'])
    expect(state.items.filter((item) => item.kind === 'assistant')).toHaveLength(5)
  })

  it('changes to each new human turn; pending/interrupted without final uses the existing response', () => {
    const state = fold([
      human('Q1'),
      final('A1'),
      ended,
      human('Q2'),
      { type: 'assistant_message', text: 'Q2 progress', phase: 'commentary' },
      { type: 'turn', state: 'interrupted' },
      app('Later app'),
      final('Latest response'),
      ended,
    ])
    expect(state.humanAnswers.latest).toMatchObject({ prompt: 'Q2', final: null })
    expect(state.items).toContainEqual(
      expect.objectContaining({ kind: 'assistant', text: 'Latest response' }),
    )
    applyEvent(state, human('Q3'), 1010, 10)
    applyEvent(state, final('A3'), 1011, 11)
    expect(state.humanAnswers.latest?.final?.text).toBe('A3')
    expect(state.humanAnswers.latest?.prompt).toBe('Q3')
    expect(
      state.items
        .filter((item) => item.kind === 'assistant')
        .filter((item) => item.humanFinal)
        .map((item) => item.text),
    ).toEqual(['A1', 'A3'])
  })

  it('does not invent finality or human authorship for legacy, imported or child messages', () => {
    const state = fold([
      { type: 'user_turn', text: 'Old unmarked words' },
      final('Legacy final'),
      ended,
      { ...human('Imported'), attribution: 'provider_transcript' },
      final('Imported answer'),
      ended,
      human('Current'),
      { type: 'assistant_message', text: 'A completed block' },
      { ...final('Child answer'), parentToolCallId: 'child-tool' },
      ended,
      app('Notification'),
      final('Late message'),
    ])
    expect(state.humanAnswers.latest).toMatchObject({ prompt: 'Current', final: null })
    expect(state.items).toContainEqual(
      expect.objectContaining({ kind: 'assistant', text: 'Late message' }),
    )
    expect(state.items.some((item) => item.kind === 'assistant' && item.humanFinal)).toBe(false)
  })

  it('does not fall back to an older verified human final across a later unproven legacy prompt', () => {
    const state = fold([
      human('Known question'),
      final('Known answer'),
      ended,
      { type: 'user_turn', text: 'Legacy prompt without observation' },
      final('Latest legacy response'),
    ])
    expect(state.humanAnswers.latest).toBeNull()
    expect(state.items).toContainEqual(
      expect.objectContaining({ kind: 'assistant', text: 'Latest legacy response' }),
    )
  })

  it('pairs only the human parts of a batched turn, retaining exact Markdown', () => {
    const state = fold([
      {
        type: 'user_turn',
        text: 'joined transport',
        humanInitiated: true,
        parts: [
          { text: 'App words', attribution: 'app_authored' },
          { text: 'My **question**', humanInitiated: true },
          { text: 'Agent words', attribution: 'app_authored', relayedFrom: 'sess_other' },
          { text: 'More `detail`', humanInitiated: true },
        ],
      },
      final('## Answer\n\n```js\nconst ok = true\n```'),
    ])
    expect(state.humanAnswers.latest?.prompt).toBe('My **question**\n\nMore `detail`')
    expect(state.humanAnswers.latest?.final?.text).toContain('```js')
  })

  it('reconciles streamed final text into the same highlighted item', () => {
    const state = fold([
      human('Q'),
      { type: 'assistant_delta', text: 'partial' },
      final('Whole answer'),
    ])
    expect(state.items.filter((item) => item.kind === 'assistant')).toEqual([
      expect.objectContaining({ text: 'Whole answer', streaming: false, humanFinal: true }),
    ])
  })

  it('selects one nonblank final per human turn when the provider sends more than one', () => {
    const state = fold([
      human('Question'),
      final('First final'),
      final('Selected final'),
      final('\n\t\u00a0\uFEFF'),
    ])
    expect(
      state.items
        .filter((item) => item.kind === 'assistant')
        .filter((item) => item.humanFinal)
        .map((item) => item.text),
    ).toEqual(['Selected final'])
    expect(state.humanAnswers.latest?.final?.text).toBe('Selected final')
  })

  it('reconciles an explicit provider-message final confirmation without duplicating its text blocks', () => {
    const state = fold([
      human('Question'),
      { type: 'assistant_message', text: 'First ', messageId: 'confirmed-message' },
      { type: 'assistant_message', text: '**answer**', messageId: 'confirmed-message' },
      {
        type: 'assistant_message',
        text: 'First **answer**',
        messageId: 'confirmed-message',
        phase: 'final',
      },
    ])
    expect(state.items.filter((item) => item.kind === 'assistant')).toEqual([
      expect.objectContaining({ text: 'First **answer**', humanFinal: true }),
    ])
    expect(state.humanAnswers.latest?.final).toMatchObject({ text: 'First **answer**', ordinal: 3 })
  })

  it('keeps the pair when a bounded window drops its opening and through a cold history reload', () => {
    const initial = fold([human('Q outside page'), final('A outside page'), ended])
    const messages = [app('Later app'), final('App response'), ended].map((event, i) => ({
      sessionId: 's',
      event,
      ordinal: i + 40,
      at: i + 2000,
    }))
    const carried = foldWindow(messages, null, carryForward(initial, messages))
    expect(carried.humanAnswers.latest?.final?.text).toBe('A outside page')
    const record = createSessionRecord('s')
    const page = {
      entries: messages,
      from: 40,
      hasOlder: true,
      turnAligned: true,
      humanAnswers: initial.humanAnswers,
    }
    openWindow(record, page)
    messages.forEach((message) => acceptEvent(record, message))
    expect(record.control.humanAnswers.latest?.final?.text).toBe('A outside page')
    reopenAtLatest(record, page)
    expect(record.control.humanAnswers.latest?.prompt).toBe('Q outside page')
    expect(record.control.humanAnswers.latest?.final?.text).toBe('A outside page')
  })

  it('keeps the last final answer while later questions wait for theirs', () => {
    const answered = fold([human('Q1'), final('A1'), ended, human('Q2')])
    expect(answered.humanAnswers.latest).toMatchObject({ prompt: 'Q2', final: null })
    expect(answered.humanAnswers.lastFinal).toMatchObject({ prompt: 'Q1', final: { text: 'A1' } })
    // A turn whose author isn't known takes no answer, and leaves the one there is.
    applyEvent(answered, { type: 'user_turn', text: 'Who asks?' }, 2000, 4)
    applyEvent(answered, final('Not for the person'), 2001, 5)
    expect(answered.humanAnswers.latest).toBeNull()
    expect(answered.humanAnswers.lastFinal).toMatchObject({ prompt: 'Q1', final: { text: 'A1' } })
    applyEvent(answered, human('Q3'), 2002, 6)
    applyEvent(answered, final('A3'), 2003, 7)
    expect(answered.humanAnswers.lastFinal).toMatchObject({ prompt: 'Q3', final: { text: 'A3' } })
  })

  it('keeps it when a page that says only the waiting question is read, not for another history', () => {
    const entries = [human('Q1'), final('A1'), ended, human('Q2')].map((event, ordinal) => ({
      event,
      ordinal,
      at: 2000 + ordinal,
      sessionId: 's',
    }))
    const waiting = { promptOrdinal: 3, prompt: 'Q2' }
    const humanAnswers = { latest: { ...waiting, final: null }, active: waiting }
    const page = { from: 3, hasOlder: true, turnAligned: true, humanAnswers }
    const record = createSessionRecord('s')
    openWindow(record, { ...page, from: 0, entries })
    entries.forEach((row) => acceptEvent(record, row))
    expect(record.control.humanAnswers.lastFinal?.final?.text).toBe('A1')
    reopenAtLatest(record, { ...page, entries: entries.slice(3) })
    expect(record.control.humanAnswers.lastFinal?.final?.text).toBe('A1')
    openWindow(record, { ...page, entries: entries.slice(3) })
    expect(record.control.humanAnswers.lastFinal).toBeNull()

    // A page may name the pair only at its row, and a reading that says there is none is believed.
    const named = entries.map((row) =>
      row.ordinal === 1 ? { ...row, humanFinal: { promptOrdinal: 0, prompt: 'Q1' } } : row,
    )
    reopenAtLatest(record, { ...page, from: 1, entries: named.slice(1) })
    expect(record.control.humanAnswers.lastFinal).toMatchObject({
      prompt: 'Q1',
      final: { text: 'A1' },
    })
    const older = { promptOrdinal: -2, prompt: 'Q0', final: { ordinal: 0, text: 'A0', at: null } }
    reopenAtLatest(record, {
      ...page,
      entries: entries.slice(3),
      humanAnswers: { latest: older, active: null },
    })
    expect(record.control.humanAnswers.lastFinal?.final?.text).toBe('A1')
  })

  it('keeps an answer it heard but that was never saved, while the conversation is live', () => {
    const entries = [human('Q1'), final('A1'), ended, human('Q2')].map((event, ordinal) => ({
      event,
      ordinal: ordinal + 5,
      at: 2000 + ordinal,
      sessionId: 's',
    }))
    const waiting = { promptOrdinal: 8, prompt: 'Q2' }
    const older = { promptOrdinal: 0, prompt: 'Q0', final: { ordinal: 1, text: 'A0', at: null } }
    const page = (lastFinal: typeof older | null, from = entries.slice(3)) => ({
      entries: from,
      from: from[0]!.ordinal,
      hasOlder: true,
      turnAligned: true,
      humanAnswers: { latest: { ...waiting, final: null }, active: waiting, lastFinal },
    })
    const heard = () => {
      const record = createSessionRecord('s')
      openWindow(record, page(null, entries))
      entries.forEach((row) => acceptEvent(record, row))
      return record
    }
    // The history names none, where A1 was the first answer, or the one before it.
    for (const saved of [null, older]) {
      const live = heard()
      reopenAtLatest(live, page(saved))
      expect(live.control.humanAnswers.lastFinal).toMatchObject({
        prompt: 'Q1',
        final: { text: 'A1' },
      })

      const recorded = heard()
      recorded.phase = 'recorded'
      reopenAtLatest(recorded, page(saved))
      expect(recorded.control.humanAnswers.lastFinal).toEqual(saved)

      // Rows held from before the page was asked for are not news to a recorded conversation.
      for (const event of [ended, final('A2')]) {
        const held = heard()
        held.window.atTail = false
        acceptEvent(held, { ...entries[2]!, event, ordinal: 9 })
        held.phase = 'recorded'
        expect(held.tail?.entries).toHaveLength(1)
        expect(held.control.humanAnswers.lastFinal).not.toEqual(saved)
        reopenAtLatest(held, page(saved))
        expect(held.control.humanAnswers.lastFinal).toEqual(saved)
        // Nor do they come back as somebody reads further up.
        prependOlder(held, { ...page(saved, entries.slice(2, 3)), hasOlder: false })
        expect(held.window.entries.map((row) => row.ordinal)).toEqual([7, 8])
        expect(held.control.humanAnswers.lastFinal).toEqual(saved)
      }

      // An answer that came while the page was on its way is.
      const answered = heard()
      const asked = answered.nextOrdinal
      answered.window.atTail = false
      acceptEvent(answered, { ...entries[1]!, event: final('A2'), ordinal: 9 })
      answered.phase = 'recorded'
      reopenAtLatest(answered, page(saved), asked)
      const arrived = { prompt: 'Q2', final: { text: 'A2' } }
      expect(answered.control.humanAnswers.lastFinal).toMatchObject(arrived)
      prependOlder(answered, { ...page(saved, entries.slice(2, 3)), hasOlder: false })
      expect(answered.control.humanAnswers.lastFinal).toMatchObject(arrived)

      const opened = heard()
      openWindow(opened, page(saved))
      expect(opened.control.humanAnswers.lastFinal).toEqual(saved)
    }
  })

  it('does not pair a page-leading old final with a later human prompt from the context', () => {
    const record = createSessionRecord('s')
    const entries = [final('Old app final'), ended, human('New pending')].map((event, n) => ({
      event,
      ordinal: n + 20,
      at: 2000 + n,
      sessionId: 's',
    }))
    openWindow(record, {
      entries,
      from: 20,
      hasOlder: true,
      turnAligned: false,
      humanAnswers: {
        latest: { promptOrdinal: 22, prompt: 'New pending', final: null },
        active: { promptOrdinal: 22, prompt: 'New pending' },
      },
    })
    entries.forEach((row) => acceptEvent(record, row))
    expect(record.control.humanAnswers.latest?.final).toBeNull()
    expect(record.control.items.some((item) => item.kind === 'assistant' && item.humanFinal)).toBe(
      false,
    )
  })
})
