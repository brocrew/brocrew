import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { aGiverAndHelper } from './helpers/a-service-world'
import { callOn } from './helpers/call-tool'
import { F093World, waitFor } from './lib/f093-host'
import { whatThisAppAdded } from './lib/what-this-app-adds'

/**
 * Card 960: a conversation reused for a new job is retitled in the same give, a give that names no
 * title keeps the old one, any title may be replaced (a person's too), and an agent's turn says
 * what its conversation's title is and whether the person set it.
 */
describe('a give to an existing conversation can retitle it', () => {
  let setup: Awaited<ReturnType<typeof aGiverAndHelper>>

  beforeEach(async () => {
    setup = await aGiverAndHelper()
  })
  afterEach(async () => {
    await setup.world.cleanUp()
  })

  /** The conversation a first give started, titled for its first job. */
  async function aConversationForTheFirstStep() {
    const { world, host, giver } = setup
    const first = await world.gives(host, giver, 'helper', { conversation_title: 'Room booking' })
    if (!first.ok) throw new Error(first.refusal.reason)
    return first
  }
  /** A later give to that conversation: the job is now the whole venue, and it says so. */
  async function theJobGrows(label: string) {
    const { world, host, giver } = setup
    const second = await world.gives(host, giver, 'helper', {
      title: 'Book the whole venue',
      to: label,
      conversation_title: 'Venue booking, March',
    })
    expect(second.ok).toBe(true)
  }
  const titlesOf = (conversation: string) =>
    setup.world
      .ledger(conversation)
      .flatMap((event) => (event.type === 'titled' ? [event.title] : []))

  it('retitles an existing conversation in the same give, as the giver', async () => {
    const { world, giver } = setup
    const first = await aConversationForTheFirstStep()
    await theJobGrows(first.label)
    expect(world.store.conversationTitle(first.owner)).toMatchObject({
      title: 'Venue booking, March',
      author: { kind: 'agent', conversation: giver },
    })
    expect(titlesOf(first.owner)).toEqual(['Room booking', 'Venue booking, March'])
  })

  it('keeps the old title when the give names none', async () => {
    const { world, host, giver } = setup
    const first = await aConversationForTheFirstStep()
    const second = await world.gives(host, giver, 'helper', {
      title: 'Book the catering',
      to: first.label,
    })
    expect(second.ok).toBe(true)
    expect(world.store.conversationTitle(first.owner)?.title).toBe('Room booking')
    expect(titlesOf(first.owner)).toEqual(['Room booking'])
  })

  it('replaces a title the person set, with nothing asked of the giver', async () => {
    const { world, giver } = setup
    const first = await aConversationForTheFirstStep()
    world.store.titleConversation(
      first.owner,
      world.store.nextOrdinal(first.owner),
      { type: 'titled', title: 'My venue job', author: { kind: 'person' } },
      world.clock,
    )
    await theJobGrows(first.label)
    expect(world.store.conversationTitle(first.owner)).toMatchObject({
      title: 'Venue booking, March',
      author: { kind: 'agent', conversation: giver },
    })
    expect(titlesOf(first.owner)).toEqual(['Room booking', 'My venue job', 'Venue booking, March'])
  })
})

describe("an agent's turn says whether the person set its conversation's title", () => {
  let world: F093World
  beforeEach(() => {
    world = new F093World()
  })
  afterEach(async () => {
    await world.dispose()
  })

  async function footerOf(host: ReturnType<F093World['buildHost']>, conversation: string) {
    const handed = world.turnsOf(conversation).length
    const ended = world.countOf(conversation, 'turn')
    await host.send(conversation, 'Next.', world.window)
    await waitFor(() => world.turnsOf(conversation).length > handed, 'the handover')
    await waitFor(() => world.countOf(conversation, 'turn') > ended, 'the end of the turn')
    return whatThisAppAdded(world.turnsOf(conversation).at(-1)!.sent ?? '')
  }
  const currentLine = (footer: string) =>
    footer.split('\n').find((line) => line.startsWith('Your current work: task '))

  it('names the title and that the person set it, until an agent changes it', async () => {
    const host = world.buildHost(true)
    const me = await world.open(host, 'claude', 'lark')
    await host.renameConversation({ conversation: me, title: 'Shelf' }, { kind: 'person' })
    expect(currentLine(await footerOf(host, me))).toContain('Shelf (title set by the person)')

    await callOn(agentToolsFor(host, me), 'rename_conversation', {
      conversation: me,
      title: 'Shelving the whole garage',
    })
    const after = currentLine(await footerOf(host, me))
    expect(after).toContain('Shelving the whole garage')
    expect(after).not.toContain('set by the person')
  })
})
