import { describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'

/**
 * A conversation nobody named is called by its first task's title, or else by the person's opening
 * message. An open All conversations page reads its list again on a `conversations` notice, so
 * the write that gives such a conversation its name sends one. Fictional agents, fake providers.
 */
describe.each(['claude', 'codex'] as const)(
  'a %s conversation gets its name',
  (provider: Provider) => {
    const notices: string[] = []
    const world = aToolWatchingWorld({
      prefix: 'name-reaches-lists',
      clockStart: 9_000_000,
      runtime: ToolWatchingResumeRuntime,
      extraDeps: () => ({ announce: (message) => void notices.push(message.what) }),
    })
    const listedAs = async (conversation: string) =>
      (await world.host.listLibrary()).entries.find((entry) => entry.recordId === conversation)
        ?.title
    const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 400))

    async function openConversation(profileId: string): Promise<string> {
      const { sessionId } = await world.host.createSession(
        {
          provider,
          profileId,
          connectionId: `${provider}:sign-in`,
          model: `fake-${provider}-a`,
          approvalMode: 'ask',
          cwd: world.root,
        },
        world.window,
      )
      return sessionId
    }

    async function anOpenUnnamedConversation() {
      const conversation = await openConversation('worker')
      await settle()
      notices.length = 0
      return conversation
    }

    it('says the conversation list moved when a person’s first message names it, and only then', async () => {
      const conversation = await anOpenUnnamedConversation()

      await world.host.send(conversation, 'a fictional opening line', world.window)
      await settle()

      expect(await listedAs(conversation)).toBe('a fictional opening line')
      expect(notices).toContain('conversations')

      await world.unblockUntil(
        conversation,
        () => world.ledger(conversation).some((event) => event.type === 'turn'),
        'the first turn to end',
      )
      await settle()
      notices.length = 0
      await world.host.send(conversation, 'a later fictional line', world.window)
      await settle()
      expect(notices).not.toContain('conversations')
    })

    it.each([
      { type: 'provider_turn' },
      { type: 'user_turn', text: 'a fictional app delivery', attribution: 'app_authored' },
    ] as const)(
      'says it when a person first names a conversation after a $type',
      async (opening) => {
        const conversation = await anOpenUnnamedConversation()
        world.store.append(
          conversation,
          world.store.nextOrdinal(conversation),
          opening,
          world.tick(),
        )
        world.store.append(
          conversation,
          world.store.nextOrdinal(conversation),
          { type: 'turn', state: 'completed' },
          world.tick(),
        )
        await settle()
        const before = await listedAs(conversation)
        notices.length = 0

        await world.host.send(conversation, 'a fictional name from the person', world.window)
        await settle()

        expect(before).not.toBe('a fictional name from the person')
        expect(await listedAs(conversation)).toBe('a fictional name from the person')
        expect(notices).toContain('conversations')
      },
    )

    it('says it when a task given to a busy conversation names it', async () => {
      await openConversation('worker')
      const giver = await openConversation('pm')
      const holder = await anOpenUnnamedConversation()
      await world.host.send(holder, 'a fictional opening line', world.window)
      await settle()
      notices.length = 0

      const given = await world.toolsOf(giver).call('give_work', {
        profile: 'worker',
        to: holder,
        title: 'the fictional index',
        brief: 'index the fictional pages',
        definition_of_done: 'The index is written.',
      })
      await settle()

      expect(given.outcome).toBe('ok')
      expect(await listedAs(holder)).toBe('the fictional index')
      expect(notices).toContain('conversations')
    })

    it('says it when work the conversation takes on for the person names it', async () => {
      const conversation = await anOpenUnnamedConversation()
      await world.host.send(conversation, 'a fictional opening line', world.window)
      await settle()
      notices.length = 0

      const taken = await world.toolsOf(conversation).call('take_on_work', {
        title: 'the fictional glossary',
        brief: 'write the fictional glossary',
        definition_of_done: 'The glossary is written.',
      })
      await settle()

      expect(taken.outcome, JSON.stringify(taken)).toBe('ok')
      expect(await listedAs(conversation)).toBe('the fictional glossary')
      expect(notices).toContain('conversations')
    })
  },
)
