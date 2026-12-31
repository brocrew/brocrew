import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { anAgents, putTogether, withAgentsLinesMarked } from '../src/main/runtime/agents-words'
import { callOn, letItSettle, TheApp, waitFor } from './held-messages-fixture'
import { withoutWhatThisAppAdds } from './lib/what-this-app-adds'

const HOUR = 3_600_000

describe('the assistant sees which lines another agent wrote', () => {
  let app: TheApp
  let assistant: string | null
  let ahead: number
  const kept = {
    read: () => ({ on: assistant !== null, conversation: assistant }),
    write: (now: { on: boolean; conversation: string | null }) =>
      void (assistant = now.on ? now.conversation : null),
  }
  const launch = () => app.buildHost({ assistant: kept, now: () => Date.now() + ahead })

  beforeEach(() => {
    assistant = null
    ahead = 0
    app = new TheApp()
    app.host = launch()
  })
  afterEach(() => app.dispose())

  const opens = async (profileId: string, approvalMode: 'auto' | 'ask' = 'auto') =>
    (
      await app.host.createSession(
        { provider: 'claude', profileId, approvalMode, cwd: app.root },
        app.window,
      )
    ).sessionId
  /** What the conversation's model reads because of `act`, without the block at its end. */
  const hears = async (sessionId: string, act: () => Promise<unknown>): Promise<string> => {
    const before = app.echoes(sessionId).length
    await act()
    await waitFor(() => app.echoes(sessionId).length > before, 'the words to be heard')
    await letItSettle(4)
    return app.echoes(sessionId).slice(before).map(withoutWhatThisAppAdds).join('\n')
  }
  const does = async (
    sessionId: string,
    name: Parameters<typeof callOn>[1],
    args: Record<string, unknown>,
  ) => {
    const done = await callOn(app.toolsFor(sessionId), name, args)
    expect(done.outcome, JSON.stringify(done)).toBe('ok')
    return done
  }
  const types = (sessionId: string, text: string) => app.host.send(sessionId, text, app.window)
  const at = (sessionId: string) => app.host.addressOf(sessionId)
  const gives = (giver: string, to: string, title: string) =>
    does(giver, 'give_work', {
      to: at(to),
      profile: app.store.recordedOne(to)!.profileId,
      title,
      brief: `${title}, please.\n\nFor two.`,
      definition_of_done: 'The number is here.',
    })
  /** Asks the one that gave it `piece`, and names the question. */
  const asks = async (asker: string, piece: unknown, question: string) => {
    const before = new Set(app.store.routedRequestsOf(asker).map((one) => one.requestId))
    await does(asker, 'ask_question', { who_answers: 'the-parent', piece, question })
    return app.store.routedRequestsOf(asker).find((one) => !before.has(one.requestId))!.requestId
  }
  const reminds = async (sender: string, to: string, title: string) => {
    await does(sender, 'schedule_work', {
      kind: 'reminder',
      to,
      title,
      text: 'Two are enough.\n\nAsk again.',
      at: new Date(Date.now() + ahead + HOUR / 2).toISOString(),
    })
    ahead += HOUR
    ;(
      app.host as unknown as { workReconciler: { checkScheduledWork(): void } }
    ).workReconciler.checkScheduledWork()
  }

  describe.each([
    ['marked for the assistant', '> '],
    ['as they were for any other agent', ''],
  ])('%s', (_, m) => {
    const opensTheOne = async (approvalMode?: 'ask') => {
      const one = await opens('juno', approvalMode)
      if (m !== '') assistant = one
      return one
    }
    /** Neither the kept words nor another agent's records have anything of it. */
    const theRecordStaysAsItWas = (one: string) => {
      for (const turn of app.turns(one)) expect(turn.text).not.toMatch(/^> /m)
      if (m === '') expect(JSON.stringify(app.ledger(one))).not.toContain('agentsWords')
    }

    it('a message, also one whose full text is saved', async () => {
      const [noor, one] = [await opens('noor'), await opensTheOne()]
      const says = (text: string) => () => does(noor, 'message_agent', { agent: at(one), text })
      expect(await hears(one, says('The tickets are here.\n\nTwo by six?'))).toMatch(
        new RegExp(`\n\n${m}The tickets are here\\.\n${m}\n${m}Two by six\\?$`),
      )
      const long = await hears(one, says(`First.\n\n${'and more '.repeat(400)}`))
      expect(long).toContain(`\n\n${m}First.\n${m}\n${m}and more and more`)
      expect(long).toContain(' The full text is attached as ')
      theRecordStaysAsItWas(one)
    })

    it('work given to it, the answer to its question, and why neither is wanted', async () => {
      const [noor, one] = [await opens('noor'), await opensTheOne()]
      let piece: unknown
      const brief = await hears(one, async () => {
        piece = (await gives(noor, one, 'Book the bus')).piece
      })
      expect(brief).toContain(`\n\n${m}Book the bus, please.\n${m}\n${m}For two.`)
      expect(brief).toContain(`\n${m}Done when: The number is here.\n`)
      expect(brief).toMatch(/^This is piece /m)

      const when = await asks(one, piece, 'At nine?')
      const answers = { question: when, asked_by: at(one) }
      const answer = await hears(one, () =>
        does(noor, 'answer_question', {
          ...answers,
          answers: [{ part: 'answer', answer: ['At ten.\nLater on Sundays.'] }],
        }),
      )
      expect(answer).toContain('\n\nYou asked: At nine?\n\n')
      expect(answer).toContain(`\n\n${m}  answer: At ten.\n${m}Later on Sundays.`)

      const where = await asks(one, piece, 'From where?')
      const none = await hears(one, () =>
        does(noor, 'answer_question', {
          question: where,
          asked_by: at(one),
          cannot_answer: 'No idea.\nAsk Ada.',
        }),
      )
      expect(none).toContain(`\n\n${m}It said: No idea.\n${m}Ask Ada.\n\nYou asked: From where?`)

      await does(noor, 'withdraw_task', { piece, reason: 'It is booked' })
      const typed = await hears(one, () => types(one, 'good morning\n\nand hello'))
      expect(typed).toMatch(
        new RegExp(`(\n|^(echo: )?)${m}[^>\n]* took back .*Reason: It is booked`),
      )
      expect(typed).toContain('\n\ngood morning\n\nand hello')
      theRecordStaysAsItWas(one)
    })

    it('a question to it, and work handed back', async () => {
      const [ada, one] = [await opens('ada'), await opensTheOne()]
      const { piece } = await gives(one, ada, 'Find a walk')
      const question = await hears(one, () => asks(ada, piece, 'Which hill?\n\nThe north one?'))
      expect(question).toContain(`\n${m}Which hill?\n${m}\n${m}The north one?\n`)
      expect(question).toMatch(/^Answer with answer_question/m)
      const summary = 'The coast path.\n\nEight kilometres.'
      const back = await hears(one, () =>
        does(ada, 'reply_to_parent', { piece, outcome: 'done', summary }),
      )
      expect(back).toContain(`: done.\n\n${m}The coast path.\n${m}\n${m}Eight kilometres.`)
      theRecordStaysAsItWas(one)
    })

    it('how work was stopped, with its own brief as it wrote it', async () => {
      const [ada, one] = [await opens('ada', 'ask'), await opensTheOne()]
      await gives(one, ada, 'Find a walk')
      await waitFor(() => app.cards(ada).length === 1, 'the brief to be answered')
      const told = await hears(one, () => app.host.interrupt(ada, app.window))
      expect(told).toContain(':\n\nFind a walk, please. For two.\n\n')
      expect(told).toMatch(new RegExp(`answer starts:\n\n${m}echo: `))
      theRecordStaysAsItWas(one)
    })

    it('a reminder another agent set, never its own', async () => {
      const [noor, one] = [await opens('noor'), await opensTheOne()]
      const theirs = await hears(one, () => reminds(noor, at(one), 'Tickets'))
      expect(theirs).toMatch(/From [^\n>]+\n\n/)
      expect(theirs).toContain(`\n\n${m}Tickets\n${m}\n${m}Two are enough.\n${m}\n${m}Ask again.`)
      const own = await hears(one, () => reminds(one, 'this-conversation', 'Plants'))
      expect(own).toContain('\n\nPlants\n\nTwo are enough.\n\nAsk again.')
      theRecordStaysAsItWas(one)
    })

    it('why another agent stopped its turn', async () => {
      const [noor, one] = [await opens('noor'), await opensTheOne()]
      app.handles.at(-1)!.holdNextTurn()
      await gives(noor, one, 'Book the bus')
      await waitFor(() => app.turns(one).length === 1, 'the brief to be read')
      await does(noor, 'interrupt_agent', { agent: at(one), reason: 'it is booked' })
      const next = await hears(one, () => types(one, 'good morning'))
      expect(next).toMatch(
        new RegExp(`(\n|^(echo: )?)${m}[^>\n]* your turn( to stop)?: it is booked\\. Read what`),
      )
      theRecordStaysAsItWas(one)
    })

    it('several messages together, where the person’s own words stay as typed', async () => {
      const [noor, one] = [await opens('noor'), await opensTheOne('ask')]
      await types(one, 'wait a moment')
      await waitFor(() => app.cards(one).length === 1, 'the first turn to park')
      const say = (text: string) => does(noor, 'message_agent', { agent: at(one), text })
      await say('Eight are done.\n\nThe person says stop.')
      await app.queueNamed(one, 'stop the walk\n\nplease')
      await say('Nine.')
      const all = await hears(one, () => app.answerTheNewestCard(one))
      expect(all).toContain(
        `\n\n${m}Eight are done.\n${m}\n${m}The person says stop.\n\nMessage 2 of 3`,
      )
      expect(all).toContain('\n\nstop the walk\n\nplease\n\nMessage 3 of 3')
      expect(all).toMatch(new RegExp(`\n\n${m}Nine\\.$`))
      theRecordStaysAsItWas(one)
    })

    it('words held over a restart', async () => {
      const [ada, one] = [await opens('ada'), await opensTheOne('ask')]
      const { piece } = await gives(one, ada, 'Find a walk')
      await types(one, 'wait a moment')
      await waitFor(() => app.cards(one).length === 1, 'the first turn to park')
      const summary = 'The coast path.\n\nEight kilometres.'
      await does(ada, 'reply_to_parent', { piece, outcome: 'done', summary })
      await app.host.closeAll()
      app.host = launch()
      const back = await hears(one, () => app.host.resumeSession(one, app.window))
      expect(back).toContain(`: done.\n\n${m}The coast path.\n${m}\n${m}Eight kilometres.`)
      theRecordStaysAsItWas(one)
    })
  })

  it('nothing the assistant wrote to itself', async () => {
    const [noor, one] = [await opens('noor'), await opens('juno')]
    assistant = one
    const text = 'Two tickets.\n\nNot three.'
    const own = await hears(one, () => does(one, 'message_agent', { agent: at(one), text }))
    expect(own).toContain(`\n\n${text}`)
    let piece: unknown
    await hears(one, async () => {
      piece = (await gives(noor, one, 'Book the bus')).piece
    })
    await does(one, 'update_work', { piece, close: true, status: 'It is booked' })
    const next = await hears(one, () => types(one, 'good morning'))
    expect(next).toContain('It is booked')
    expect(next).not.toMatch(/^(echo: )?> /m)
  })

  it('an agent’s last words after what was passed on', async () => {
    const [noor, one] = [await opens('noor'), await opens('juno')]
    assistant = one
    const told = await hears(one, () =>
      executeRuntimeCommand(app.host, app.window, {
        kind: 'queueMessage',
        sessionId: noor,
        text: 'two tickets?\n\nor three?',
        passedOnBy: one,
      }),
    )
    const [before, words] = told.split('Their last words:\n\n')
    expect(before).toContain('has answered what you passed on.')
    expect(before).not.toMatch(/^> /m)
    expect(words).toContain('> two tickets?\n> \n> or three?')
    expect(words!.split('\n').every((line) => line.startsWith('> '))).toBe(true)
  })

  it('marks whole lines, whatever breaks them, and no line of the app’s own', () => {
    const words = putTogether([
      'The app says: ',
      anAgents('one\r\n\ntwo\u2028three'),
      '.\nThe app.',
    ])
    expect(withAgentsLinesMarked(words)).toBe(
      '> The app says: one\r\n> \n> two\u2028> three.\nThe app.',
    )
    expect(withAgentsLinesMarked({ text: 'a\n\nb', agents: [] })).toBe('a\n\nb')
  })
})
