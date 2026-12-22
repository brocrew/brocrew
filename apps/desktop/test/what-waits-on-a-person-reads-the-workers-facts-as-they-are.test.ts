import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import type { WindowReadResult } from '../src/main/database/window-read-protocol'
import { keep } from '../src/shared/answer-repeats'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { limitsWriterSampler } from '../src/main/db/fresh-limits-snapshot'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import { resourcesRoot } from '../src/main/resources/resources'
import { PERSONS_ROW_KEY } from '../src/shared/persons-published'
import { RecordingSink, settleFixtureTurns } from './lib/host-fixture'
import { hostsOverAScratchDatabase, syntheticHomesUnder } from './lib/hosts-over-a-scratch-database'
import { openGiverAndGivePages, giveToConversation } from './lib/give-fixture'
import { waitFor } from './lib/f093-host'
import { pollUntil } from './helpers/test-timing'
import { ProviderDouble } from './lib/provider-double'
import { aLibraryHost } from './helpers/files-library-fixture'
import { callOn } from './helpers/call-tool'

// Card 1660: what waits on a person is composed from the window worker's facts as they arrive,
// with no copy of each one. Through every state a person sees, the worker's answer is the one
// main composes from the store, read after read.

const settle = (): Promise<void> => settleFixtureTurns(2, 30)

describe('what waits on a person, from the worker', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-waits-on-a-person-', { now: () => clock++ })
  let clock: number
  let host: RuntimeHost
  let counter: number
  let told: number[]
  const handles: FakeSessionHandle[] = []

  beforeEach(() => {
    clock = 1_800_000_000_000
    counter = 0
    handles.length = 0
    told = []
    const engine = new WindowReadEngine(join(scratch.dir, 'brobot2.sqlite'))
    scratch.track({ closeAll: async () => engine.close() })
    const issued = new FakeProviderSessions()
    host = scratch.host({
      resourcesRoot: () => resourcesRoot(scratch.dir),
      createRuntime: (provider: Provider) => new ProviderDouble(provider, handles, issued),
      ...syntheticHomesUnder(() => scratch.dir),
      newSessionId: () => `sess_${++counter}`,
      now: () => clock++,
      statesMoved: () => undefined,
      waitingCountMoved: (count) => told.push(count),
      // Kept as the real worker's answers are, so a reader that wrote to one would throw.
      windowReader: {
        read: async (query) => keep(engine.read(query)) as WindowReadResult,
        close: async () => {},
      },
      windowWriterStamp: windowWriterSampler(scratch.db, () => true),
      limitsWriterStamp: limitsWriterSampler(scratch.db, () => true),
    })
  })

  /** The questions and decisions a person's queue lists, by the keys a window holds them by. */
  const listed = async (reading: RuntimeHost) => {
    const queue = await reading.personsQueue()
    if ('refused' in queue) throw new Error(queue.refused)
    return {
      questions: (queue.questions?.rows ?? []).map(PERSONS_ROW_KEY.questions),
      decisions: (queue.decisions?.rows ?? []).map(PERSONS_ROW_KEY.decisions),
    }
  }
  /** What a host with no worker composes on main, from the same store. */
  const onMain = async () => {
    const plain = aLibraryHost(scratch.dir, { store: scratch.store })
    try {
      return { count: plain.waitingOnAPerson(), ...(await listed(plain)) }
    } finally {
      await plain.closeAll()
    }
  }
  /** The worker's count and queue, read twice, agree with main's. */
  const theSameTwiceAndAsMain = async () => {
    await settle()
    const main = await onMain()
    host.tellTheWaitingCount()
    await pollUntil(
      () => told.at(-1) === main.count,
      () => `the count ${main.count}, told ${told}`,
    )
    const first = await listed(host)
    expect(await listed(host)).toEqual(first)
    expect({ count: told.at(-1), ...first }).toEqual(main)
    return first
  }

  it('a question, a to-do, answered, withdrawn and an ended piece', async () => {
    const window = new RecordingSink('webContents:1')
    const { ada } = await openGiverAndGivePages(
      { host, root: scratch.folder('brobot2-waits-root-'), window },
      settle,
      async (giver, title, to) => {
        await callOn(agentToolsFor(host, giver), 'create_agent', { profile_slug: 'worker' })
        const given = await callOn(
          agentToolsFor(host, giver),
          'give_work',
          giveToConversation(to, 'worker', title, title.toLowerCase()),
        )
        const piece = given.piece as string
        const worker = given.agent as string
        await waitFor(
          () => scratch.store.piecesOwnedBy(worker).some((one) => one.piece === piece),
          'the piece to be given',
        )
        return { ada: worker, piece }
      },
    )
    const ask = async (tool: ToolName, args: Record<string, unknown>) => {
      const answer = await callOn(agentToolsFor(host, ada), tool, { piece: 'W1.1', ...args })
      expect(answer, JSON.stringify(answer)).toMatchObject({ outcome: 'ok' })
      return answer.question as string
    }
    const asked = (id: string) => `${ada}:${id}`

    const question = await ask('ask_question', {
      question: 'Which fictional pages first?',
      who_answers: 'a-person',
    })
    expect((await theSameTwiceAndAsMain()).questions).toContain(asked(question))

    const toDo = await ask('request_action', { action: 'Press Allow on the fictional app.' })
    const both = await theSameTwiceAndAsMain()
    expect(both.questions).toEqual(expect.arrayContaining([asked(question), asked(toDo)]))

    expect(await host.answerAction(ada, toDo, true, null, window)).toMatchObject({
      outcome: 'taken',
    })
    const answered = await theSameTwiceAndAsMain()
    expect(answered.questions).toContain(asked(question))
    expect(answered.questions).not.toContain(asked(toDo))

    const withdrawn = await callOn(agentToolsFor(host, ada), 'withdraw_question', { question })
    expect(withdrawn, JSON.stringify(withdrawn)).toMatchObject({ outcome: 'ok' })
    expect((await theSameTwiceAndAsMain()).questions).not.toContain(asked(question))

    const last = await ask('ask_question', {
      question: 'Which fictional colour?',
      who_answers: 'a-person',
    })
    expect((await theSameTwiceAndAsMain()).questions).toContain(asked(last))
    const replied = await callOn(agentToolsFor(host, ada), 'reply_to_parent', {
      piece: 'W1.1',
      outcome: 'done',
      summary: 'Finished another way.',
    })
    expect(replied, JSON.stringify(replied)).toMatchObject({ outcome: 'ok' })
    expect((await theSameTwiceAndAsMain()).questions).not.toContain(asked(last))
  })
})
