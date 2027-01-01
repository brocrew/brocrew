import type { AppDatabase } from '../../src/main/db/connection'
import { createSessionStore } from '../../src/main/db/session-store'
import type { UserTurnEvent } from '../../src/shared/human-answer-contracts'
import { theFirstFreeName } from '../lib/the-first-free-name'

/** Fictional history with the reported event/turn/conversation proportions. */
export function seedWindowWorkspace(
  db: AppDatabase,
  directory: string,
  size: { conversations?: number; turnsPerConversation?: number; givenPieces?: number } = {},
) {
  const conversations = size.conversations ?? 1960
  const turnsPerConversation = size.turnsPerConversation ?? 59
  const eventsPerTurn = 89
  const roots = 8
  const piecesPerConversation = (size.givenPieces ?? 7840) / conversations
  const words =
    'This fictional conversation checks a recorded implementation and explains the next change. '.repeat(
      20,
    )
  const store = createSessionStore(db, () => 1000, undefined, theFirstFreeName)
  const insert = db.prepare(
    'INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES (?, ?, 0, ?, ?, ?, ?)',
  )
  const turn = db.prepare(
    "INSERT INTO turn (id, session_id, generation, ordinal, prompt, opened_at, closed_at, end_reason) VALUES (?, ?, 0, ?, ?, ?, ?, 'completed')",
  )
  const delta = JSON.stringify({ type: 'assistant_delta', text: words })
  const ids = Array.from({ length: conversations }, (_, n) => `fictional-scale-${n}`)
  db.transaction(() => {
    for (const [owner, id] of ids.entries()) {
      store.create({
        id,
        provider: 'codex',
        profileId: 'brobot',
        cwd: directory,
        approvalMode: 'ask',
        ...(owner < roots ? {} : { parentSessionId: ids[owner % roots] }),
      })
    }
  })()
  const seedOwner = db.transaction((owner: number) => {
    const id = ids[owner]!
    const giver = ids[owner < roots ? (owner + 1) % roots : owner % roots]!
    const root = store.rootOf(giver)!
    const pieces: string[] = []
    for (let n = 0; n < piecesPerConversation; n += 1) {
      const piece = `fictional-work-${owner}-${n}`
      const number = store.numberUnder(root.piece)
      const work = {
        piece,
        parent: root.piece,
        givenBy: giver,
        title: `Fictional startup task ${piece}`,
        brief: 'Measure a synthetic task.',
      }
      store.recordGive(
        { ...work, number, owner: id, folder: null, inputs: [] },
        store.nextOrdinal(id),
        { ...work, type: 'work_given', label: `${root.label}.${number}` },
        1000,
      )
      pieces.push(piece)
    }
    let ordinal = store.nextOrdinal(id)
    const row = (type: string, payload: object | string) => {
      insert.run(
        `${id}-${ordinal}`,
        id,
        ordinal,
        type,
        typeof payload === 'string' ? payload : JSON.stringify(payload),
        1000 + ordinal,
      )
      ordinal++
    }
    for (const piece of pieces.slice(1)) {
      row('work_replied', { type: 'work_replied', piece, outcome: 'done', summary: 'Done.', resources: [] })
    }
    for (let n = 0; n < turnsPerConversation; n++) {
      const requestId = `question-${n}`
      const messageId = `message-${n}`
      turn.run(`${id}-turn-${n}`, id, n, words, 1000 + ordinal, 1000 + ordinal + eventsPerTurn - 1)
      row('launched', { type: 'launched' })
      row('message_queued', { type: 'message_queued', messageId, text: words, kind: 'work' })
      row('message_unqueued', { type: 'message_unqueued', messageId, reason: 'sent' })
      const userTurn: UserTurnEvent = { type: 'user_turn', text: words, sent: words }
      row('user_turn', userTurn)
      for (let j = 0; j < 80; j++) row('assistant_delta', delta)
      row('question_asked', {
        type: 'question_asked',
        requestId,
        prompt: words,
        context: words,
        questions: [
          { id: 'choice', prompt: 'Which fictional option?', options: ['Keep', 'Change'] },
        ],
      })
      row('request_routed', { type: 'request_routed', requestId, to: 'a-person', parent: null })
      row('request_resolved', { type: 'request_resolved', id: requestId })
      row('turn', { type: 'turn', state: 'completed' })
      row('thinking', { type: 'thinking', phase: 'complete', text: 'Fictional turn complete.' })
    }
    // Real pending cards in older ledgers. The questions and the instruction approvals survive a quit.
    const distance = conversations - owner
    if (distance === 4 || distance === 3) {
      const requestId = 'fictional-pending-question-' + distance
      row('question_asked', {
        type: 'question_asked', requestId, prompt: 'Choose the next fictional step ' + distance,
        questions: [{ id: 'choice', prompt: 'Which step?', options: ['Keep', 'Change'] }],
      })
      row('request_routed', { type: 'request_routed', requestId, to: 'a-person', parent: null })
    }
    if (distance === 2 || distance === 1) {
      row('instruction_proposed', {
        type: 'instruction_proposed', askId: 'fictional-instruction-' + distance, ask: 'propose',
        about: 'fictional-worker', proposedBy: 'fictional-proposer',
        text: 'Use the fictional procedure ' + distance, why: 'For the next fictional task',
      })
    }

  })
  for (let owner = 0; owner < conversations; owner++) {
    seedOwner(owner)
    if (owner % 250 === 249) console.log('Fictional workspace seeded owners', owner + 1)
  }
  db.pragma('wal_checkpoint(TRUNCATE)')
  return {
    conversations,
    roots,
    pieces: piecesPerConversation * conversations,
    initiallyOpenPieces: piecesPerConversation === 0 ? 0 : conversations,
    turns: conversations * turnsPerConversation,
    events: conversations * turnsPerConversation * eventsPerTurn,
    eventsPerTurn,
    textCharacters: words.length,
  }
}
