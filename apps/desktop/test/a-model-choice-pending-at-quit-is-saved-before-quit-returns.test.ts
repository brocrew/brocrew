import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { settleFixtureTurns } from './lib/host-fixture'

/**
 * A person's model or effort pick still on its way when the app quits is saved as they picked it by
 * the time the quit returns, with no provider list waited for, and its change writes nothing after,
 * whether what it waited for answers with the database still open or already closed.
 */

const settle = () => settleFixtureTurns(4, 25)

describe('a pick still on its way when the app quits', () => {
  let world: AServiceWorld
  afterEach(async () => world.cleanUp())

  const waitForHeldList = (provider: Provider) =>
    vi.waitFor(() => expect(world.listedOn).toContain(provider))

  /** A conversation on `fake-claude-a` at `low`, and a wait the test answers when it likes. */
  async function aConversation(runs: 'running' | 'stopped') {
    world = aServiceWorld()
    world.anAgent('helper', 'normal')
    // The quit's own wait for a launch still pending, the list's here, is twice this.
    const host = world.aHost({ closeDrainTimeoutMs: 25 })
    // Naming the effort as well leaves the list unread until the pick.
    const { sessionId: conversation } = await host.createSession(
      {
        provider: 'claude',
        profileId: 'helper',
        cwd: world.folder,
        connectionId: 'claude:sign-in',
        model: 'fake-claude-a',
        reasoningEffort: 'low',
      },
      world.window,
    )
    await host.send(conversation, 'A fictional first message.', world.window)
    await settle()
    if (runs === 'stopped') await host.close(conversation, world.window)
    await settle()
    expect(world.listedOn).toEqual([])
    let answer = (): void => {}
    const held = new Promise<void>((done) => (answer = done))
    return { host, conversation, held, answer: () => answer() }
  }

  const row = (db: AppDatabase, conversation: string) =>
    db.prepare(`SELECT * FROM provider_session WHERE id = ?`).get(conversation) as {
      model: string | null
      reasoning_effort: string | null
      model_or_effort_set_by_a_person_at: number | null
    }
  /** Every row this connection has ever changed, in any table. */
  const changes = () => (world.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n

  /** Quits, then lets the pick's wait answer: with the database still open, or once it is closed. */
  async function quitThenAnswer(
    host: RuntimeHost,
    conversation: string,
    pick: Promise<unknown>,
    answer: () => void,
    database: 'open' | 'closed',
  ) {
    await host.closeAll()
    const atQuit = row(world.db, conversation)
    const changedByThen = changes()
    if (database === 'closed') world.db.close()
    answer()
    await expect(pick).resolves.toMatchObject({ thePick: null })
    await settle()
    if (database === 'open') expect(changes()).toBe(changedByThen)
    const reopened =
      database === 'open' ? world.db : openDatabase(join(world.folder, 'brobot2.sqlite'))
    expect(row(reopened, conversation)).toEqual(atQuit)
    if (reopened !== world.db) reopened.close()
    return atQuit
  }

  const picks = [
    {
      what: 'a model',
      change: { kind: 'model', model: 'fake-claude-b' },
      kept: { model: 'fake-claude-b', reasoning_effort: 'low' },
    },
    {
      what: 'an effort',
      change: { kind: 'reasoningEffort', effort: 'high' },
      kept: { model: 'fake-claude-a', reasoning_effort: 'high' },
    },
    {
      what: 'the default model, which Claude names without a list',
      change: { kind: 'model', model: undefined },
      kept: { model: 'default', reasoning_effort: 'low' },
    },
  ] as const

  describe.each(['running', 'stopped'] as const)('in a %s conversation', (runs) => {
    describe.each(['open', 'closed'] as const)('answered with the database %s', (database) => {
      it.each(picks)('keeps $what as picked and writes nothing after', async ({ change, kept }) => {
        const { host, conversation, held, answer } = await aConversation(runs)
        world.listsWait = held
        const pick = host.setSessionSetting(conversation, change, world.window)
        await waitForHeldList('claude')

        const atQuit = await quitThenAnswer(host, conversation, pick, answer, database)

        expect(atQuit).toMatchObject(kept)
        expect(atQuit.model_or_effort_set_by_a_person_at).not.toBeNull()
      })
    })
  })

  it.each(['open', 'closed'] as const)(
    'saves nothing for an effort only the list could name, with the database %s after',
    async (database) => {
      const { host, conversation, held, answer } = await aConversation('running')
      world.listsWait = held
      const pick = host.setSessionSetting(
        conversation,
        { kind: 'reasoningEffort', effort: undefined },
        world.window,
      )
      await waitForHeldList('claude')

      const atQuit = await quitThenAnswer(host, conversation, pick, answer, database)

      expect(atQuit).toMatchObject({
        model: 'fake-claude-a',
        reasoning_effort: 'low',
        model_or_effort_set_by_a_person_at: null,
      })
    },
  )

  it('saves nothing for Codex’s default model, which only its list names', async () => {
    const { host, held, answer } = await aConversation('running')
    world.anAgent('coder', 'normal', 'codex')
    const { sessionId } = await host.createSession(
      {
        provider: 'codex',
        profileId: 'coder',
        cwd: world.folder,
        connectionId: 'codex:sign-in',
        model: 'fake-codex-a',
        reasoningEffort: 'low',
      },
      world.window,
    )
    await settle()
    expect(world.listedOn).not.toContain('codex')
    world.listsWait = held
    const pick = host.setSessionSetting(
      sessionId,
      { kind: 'model', model: undefined },
      world.window,
    )
    await waitForHeldList('codex')
    const before = row(world.db, sessionId)

    const atQuit = await quitThenAnswer(host, sessionId, pick, answer, 'closed')

    expect(atQuit.model).toBe(before.model)
    expect(atQuit.model_or_effort_set_by_a_person_at).toBeNull()
  })

  describe.each(['running', 'stopped'] as const)(
    'picked in a %s conversation after the quit began',
    (runs) => {
      it.each(picks)('keeps $what as picked and writes nothing after', async ({ change, kept }) => {
        const { host, conversation, held, answer } = await aConversation(runs)
        world.listsWait = held
        host.recordOpenForQuit()
        const pick = host.setSessionSetting(conversation, change, world.window)

        const atQuit = await quitThenAnswer(host, conversation, pick, answer, 'closed')

        expect(atQuit).toMatchObject(kept)
        expect(atQuit.model_or_effort_set_by_a_person_at).not.toBeNull()
      })
    },
  )

  it('keeps the later of two picks of the model', async () => {
    const { host, conversation, held, answer } = await aConversation('running')
    world.listsWait = held
    const first = host.setSessionSetting(
      conversation,
      { kind: 'model', model: 'fake-claude-a' },
      world.window,
    )
    // The replaced press writes nothing; how its answer ends after a quit is not pinned here.
    const replaced = first.catch(() => undefined)
    const later = host.setSessionSetting(
      conversation,
      { kind: 'model', model: 'fake-claude-b' },
      world.window,
    )
    await waitForHeldList('claude')

    const atQuit = await quitThenAnswer(host, conversation, later, answer, 'open')
    await replaced

    expect(atQuit.model).toBe('fake-claude-b')
  })

  it.each([
    { what: 'a model', step: 'setModel', change: { kind: 'model', model: 'fake-claude-b' } },
    {
      what: 'an effort',
      step: 'setReasoningEffort',
      change: { kind: 'reasoningEffort', effort: 'high' },
    },
  ] as const)(
    'keeps $what a running provider has not yet taken, and writes nothing after',
    async ({ step, change }) => {
      const { host, conversation, held, answer } = await aConversation('running')
      const handle = world.handleOf('helper') as unknown as Record<
        typeof step,
        (value: string) => Promise<void>
      >
      let asked = false
      handle[step] = async () => {
        asked = true
        await held
      }
      const pick = host.setSessionSetting(conversation, change, world.window)
      await settle()
      expect(asked).toBe(true)

      const atQuit = await quitThenAnswer(host, conversation, pick, answer, 'closed')

      expect(atQuit).toMatchObject(
        change.kind === 'model' ? { model: change.model } : { reasoning_effort: change.effort },
      )
    },
  )
})
