import { describe, expect, it } from 'vitest'
import { agentCallerId, agentToolsFor } from '../src/main/runtime/agent-tools'
import { archivedConversationsIn } from '../src/main/archived-file'
import { aMoveRequestFixture } from './helpers/move-request-world'
import { callOn } from './helpers/call-tool'

describe('a conversation that is started while it is archived is out of the archive', () => {
  const move = aMoveRequestFixture()
  const out = { archivedInMemory: false, archivedInStore: false }

  /** Archives the source conversation, starts it the way `reaches` does, and reads where it is. */
  async function archivedThen(reaches: (fixture: ReturnType<typeof move>) => Promise<unknown>) {
    const fixture = move()
    const { world, host, source } = fixture
    expect((await host.archiveConversation(source)).done).toBe(true)
    await reaches(fixture)
    await expect
      .poll(() => world.sent.some((one) => one.as === 'source' && one.words.includes('Monday')))
      .toBe(true)
    return {
      archivedInMemory: host.whenItWasArchived(source) !== null,
      archivedInStore: archivedConversationsIn(world.db).has(source),
    }
  }

  it('a person answers its question', async () => {
    const { host, source, world } = move()
    const asked = await host.raiseAQuestion(
      {
        piece: null,
        question: 'Which fictional date?',
        options: ['Monday', 'Tuesday'],
        who: 'a-person',
        agent: null,
      },
      { ownerId: agentCallerId(source) },
    )
    if (!asked.ok) throw new Error(asked.refusal.reason)
    const answered = await archivedThen(async () => {
      const answer = await host.respondUserInput(
        source,
        asked.question,
        { kind: 'answer', answers: { answer: 'Monday' } },
        world.window,
      )
      expect(answer.outcome).toBe('taken')
    })
    expect(answered).toEqual(out)
  })

  it('an agent messages it', async () => {
    const messaged = await archivedThen(async ({ host, source, target }) => {
      const said = await callOn(agentToolsFor(host, target), 'message_agent', {
        agent: source,
        text: 'Monday',
        kind: 'follow-up',
      })
      expect(said.outcome, JSON.stringify(said)).toBe('ok')
    })
    expect(messaged).toEqual(out)
  })

  it('a person types into it', async () => {
    const typed = await archivedThen(async ({ host, source, world }) => {
      await host.startAndSend(source, 'Monday', world.window)
    })
    expect(typed).toEqual(out)
  })
})
