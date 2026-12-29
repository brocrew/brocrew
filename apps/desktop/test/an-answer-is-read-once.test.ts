import { expect, it } from 'vitest'
import { world } from './profile-past-work-search-fixtures'

/** A provider may say its answer again to mark it. A reader of the conversation gets it once. */

const session = 'fictional-conversation'
const at = { messageId: 'message-1' }

it('reads a message and its mark as one, with the marked text, also on a later page', () => {
  const { store, create, append } = world()
  create(session)
  const answer = (turn: number) => `Answer ${String(turn)}: the shelves are up.`
  for (const turn of [1, 2, 3]) {
    const id = { messageId: `answer-${String(turn)}` }
    append(session, { type: 'user_turn', text: `Question ${String(turn)}` })
    append(session, { type: 'assistant_message', text: 'Let me look.', messageId: 'remark' })
    // A message that arrives in parts, with a sub-agent's words between them.
    append(session, { type: 'assistant_message', text: answer(turn).slice(0, 10), ...id })
    append(session, {
      type: 'assistant_message',
      text: 'A sub-agent reports.',
      parentToolCallId: 'call-1',
    })
    append(session, { type: 'assistant_message', text: answer(turn).slice(10), ...id })
    append(session, { type: 'assistant_message', text: answer(turn), phase: 'final', ...id })
  }
  // No mark: every part is read, as before. No id: nothing says two rows are one message.
  append(session, { type: 'user_turn', text: 'Question 4' })
  append(session, { type: 'assistant_message', text: 'First part.', ...at })
  append(session, { type: 'assistant_message', text: 'Second part.', ...at })
  append(session, { type: 'assistant_message', text: 'Done.' })
  append(session, { type: 'assistant_message', text: 'Done.', phase: 'final' })

  const said = (read: Parameters<typeof store.transcript>[1]) =>
    store
      .transcript(session, read)
      .turns.map((turn) => (turn.said !== null && 'text' in turn.said ? turn.said.text : null))
  const each = [1, 2, 3].map((turn) => `Let me look.\n\n${answer(turn)}`)
  const all = [...each, 'First part.\n\nSecond part.\n\nDone.\n\nDone.']

  expect(said({ back: 20, search: null })).toEqual(all)
  expect(said({ back: 2, search: null })).toEqual(all.slice(2))
  const newest = store.transcript(session, { back: 2, search: null }).turns
  expect(said({ back: 2, search: null, before: newest[0]!.at })).toEqual(all.slice(0, 2))
  expect(said({ back: 20, search: 'shelves' })).toEqual(each)
})
