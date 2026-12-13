import { answerOn, callOn } from './helpers/call-tool'
import { navigationReply } from './helpers/navigation-reply'
import { aServiceWorld } from './helpers/a-service-world'
import {
  closeHostFixture,
  neutralHostDeps,
  syntheticProviderHome,
  waitFor,
  RecordingSink as PersonSink,
  fixtureLaunches,
} from './lib/host-fixture'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResumeError } from '@brobot2/runtime'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import type { ModelLinkReader, UnrecordedLaunch } from '../src/main/database/session-models'
import { modelLinkReaderIn } from '../src/main/db/session-model-reader'
import { aFakeLinkWorker, LINK_WORKER_FAILURES } from './helpers/a-fake-link-worker'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost, doorOver, type CallerIdentity, type TestHostDeps } from './helpers/test-host'
import { agentCallerId, agentToolsFor } from '../src/main/runtime/agent-tools'
import { resourcesRoot } from '../src/main/resources/resources'

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe('give_work goes to the conversation the giver names', () => {
  let userData: string
  let work: string
  let db: AppDatabase
  let host: RuntimeHost
  let store: SessionStore
  let counter: number
  let clock: number
  let beforeProviderRuns: (() => void) | null
  let providerSessionFileMissing: boolean
  let launchesTheLinkReads: Promise<UnrecordedLaunch[]>
  let theLinkReader: ModelLinkReader
  const window = new PersonSink('webContents:1')

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brocrew-give-to-'))
    work = mkdtempSync(join(tmpdir(), 'brocrew-give-to-work-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    clock = 3_000_000
    store = createSessionStore(db, () => clock++)
    counter = 0
    beforeProviderRuns = null
    providerSessionFileMissing = false
    launchesTheLinkReads = Promise.resolve([])
    theLinkReader = { read: () => launchesTheLinkReads, close: () => {} }
    const sessions = new FakeProviderSessions()
    const deps = {
      store,
      modelLinkReader: { read: () => theLinkReader.read(), close: () => theLinkReader.close() },
      modelLinkDeadlineMs: 150,
      ...neutralHostDeps(() => userData),
      resourcesRoot: () => resourcesRoot(userData),
      createRuntime: (provider: Provider) => {
        const runtime = new FakeRuntime(provider, { sessions })
        const start = runtime.start.bind(runtime)
        vi.spyOn(runtime, 'start').mockImplementation(async (options) => {
          beforeProviderRuns?.()
          return start(options)
        })
        const resume = runtime.resume.bind(runtime)
        vi.spyOn(runtime, 'resume').mockImplementation(async (ref, options) => {
          beforeProviderRuns?.()
          if (providerSessionFileMissing) {
            throw new ResumeError(ref, 'the fictional session file is gone', {
              noSuchSession: true,
            })
          }
          return resume(ref, options)
        })
        return runtime
      },
      prepareProviderHome: syntheticProviderHome(() => userData),
      ...fixtureLaunches(() => userData),
      newSessionId: () => `sess_${++counter}`,
      now: () => clock++,
    } satisfies TestHostDeps
    const door = doorOver(deps)
    host = new RuntimeHost({
      ...deps,
      door: {
        ...door,
        connections: {
          ...door.connections,
          list: () => [
            {
              id: 'claude:sign-in',
              provider: 'claude',
              kind: 'sign-in',
              name: 'Fictional sign-in',
              status: { state: 'usable', expiresAt: null },
            },
          ],
        },
      },
    })
  })

  afterEach(() => closeHostFixture(host, db, userData, work))

  const personOpens = async (
    profileId: string,
    approvalMode: 'ask' | 'auto' = 'ask',
  ): Promise<string> =>
    (await host.createSession({ provider: 'claude', profileId, cwd: work, approvalMode }, window))
      .sessionId
  const speakingAs = (sessionId: string): CallerIdentity => ({ ownerId: agentCallerId(sessionId) })
  const task = (title: string) => ({
    profile: 'pm',
    title,
    brief: `${title}, in a sentence`,
    definition_of_done: `${title} is done.`,
  })
  const anAgentCalledPm = async (): Promise<void> => {
    const id = await personOpens('pm')
    await host.close(id, window)
  }

  it('starts a new conversation titled after the job, and its title reads back at once', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead')
    const given = await host.giveWork(
      { ...task('Book the hotel'), to: 'new', conversation_title: 'Lisbon trip, March' },
      speakingAs(lead),
    )
    expect(given.ok).toBe(true)
    if (!given.ok) return
    expect(given.runsOn.how).toBe('started')
    expect(store.conversationTitle(given.owner)).toMatchObject({
      title: 'Lisbon trip, March',
      author: { kind: 'agent', conversation: lead },
    })
    await waitFor(
      () => store.events(given.owner).some((row) => row.event.type === 'user_turn'),
      'the first brief to reach the provider',
    )
    const turn = store.events(given.owner).find((row) => row.event.type === 'user_turn')?.event
    if (turn?.type !== 'user_turn') throw new Error('the provider did not receive the brief')
    const text = turn.sent ?? turn.text
    expect(text).toContain('Book the hotel, in a sentence')
    expect(store.piecesOwnedBy(given.owner)).toContainEqual(
      expect.objectContaining({ piece: given.piece, title: 'Book the hotel', giver: lead }),
    )
  })

  it('continues the conversation an address names, by its first or a later task label', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead')
    const first = await host.giveWork(
      { ...task('Book the hotel'), to: 'new', conversation_title: 'Lisbon trip' },
      speakingAs(lead),
    )
    if (!first.ok) throw new Error(first.refusal.reason)
    const second = await host.giveWork(
      { ...task('Book the flights'), to: first.label },
      speakingAs(lead),
    )
    if (!second.ok) throw new Error(second.refusal.reason)
    const third = await host.giveWork(
      { ...task('Book a museum'), to: second.label },
      speakingAs(lead),
    )
    if (!third.ok) throw new Error(third.refusal.reason)
    expect(second.owner).toBe(first.owner)
    expect(third.owner).toBe(first.owner)
    expect(second.runsOn.how).not.toBe('started')
    expect(store.workById(second.piece)?.owner).toBe(first.owner)
  })

  it.each(['give_work', 'message_agent'] as const)(
    '%s requires a named pair before starting a conversation with no model',
    async (tool) => {
      const lead = await personOpens('lead', 'auto')
      const target = await personOpens('pm', 'auto')
      const address = host.addressOf(target)
      await host.close(target, window)
      store.setModel(target, null)
      store.setReportedModel(target, null, null)
      const tools = agentToolsFor(host, lead)
      const message =
        tool === 'give_work'
          ? { ...task('Review the fictional note'), to: address }
          : { agent: address, text: 'Review the fictional note.' }

      const before = store.events(target)
      const refused = await callOn(tools, tool, message)
      expect(refused).toMatchObject({ outcome: 'refused', rail: 'name-the-connection-and-model' })
      expect(refused.reason).toContain('Connections:')
      expect(refused.reason).toContain('Models, as last read:')
      expect(store.events(target)).toEqual(before)
      expect(store.whatItRunsOn(target)?.model).toBeNull()

      expect(
        await callOn(tools, tool, {
          ...message,
          connectionId: 'claude:sign-in',
          model: 'fake-claude-b',
        }),
      ).toMatchObject({ outcome: 'ok' })
      expect(store.whatItRunsOn(target)?.model).toBe('fake-claude-b')
    },
  )

  it.each(['give_work', 'message_agent'] as const)(
    '%s waits for the startup link to name a conversation with no model, then runs on that model',
    async (tool) => {
      const lead = await personOpens('lead', 'auto')
      const target = await personOpens('pm', 'auto')
      const address = host.addressOf(target)
      await host.close(target, window)
      store.setModel(target, null)
      store.setReportedModel(target, null, null)
      let reads!: (launches: UnrecordedLaunch[]) => void
      launchesTheLinkReads = new Promise((resolve) => (reads = resolve))
      const linking = host.linkOlderConversations()
      const message =
        tool === 'give_work'
          ? { ...task('Review the fictional note'), to: address }
          : { agent: address, text: 'Review the fictional note.' }

      let answered = false
      const sent = callOn(agentToolsFor(host, lead), tool, message).then((answer) => {
        answered = true
        return answer
      })
      await new Promise((resolve) => setTimeout(resolve, 25))
      expect(answered).toBe(false)
      expect(store.whatItRunsOn(target)?.model).toBeNull()

      reads([{ id: target, provider: 'claude', model: 'fake-claude-b', settings: null }])
      await linking

      const delivered = await sent
      expect(delivered).toMatchObject({ outcome: 'ok' })
      expect(store.whatItRunsOn(target)?.model).toBe('fake-claude-b')
      // The work itself reached the conversation, on the model the link recorded.
      await waitFor(
        () => store.events(target).some((row) => row.event.type === 'user_turn'),
        'the work to reach the conversation after the link',
      )
      const turn = store.events(target).find((row) => row.event.type === 'user_turn')?.event
      if (turn?.type !== 'user_turn') throw new Error('the provider did not receive the work')
      expect(turn.sent ?? turn.text).toContain('Review the fictional note')
      if (tool === 'give_work') {
        expect(store.piecesOwnedBy(target)).toContainEqual(
          expect.objectContaining({ title: 'Review the fictional note', giver: lead }),
        )
      }
    },
  )

  it.each(
    (['give_work', 'message_agent'] as const).flatMap((tool) =>
      LINK_WORKER_FAILURES.map((how) => [tool, how] as const),
    ),
  )(
    '%s asks for a pair, listing choices, when the link worker %s',
    async (tool, how) => {
      const lead = await personOpens('lead', 'auto')
      const target = await personOpens('pm', 'auto')
      const address = host.addressOf(target)
      await host.close(target, window)
      store.setModel(target, null)
      store.setReportedModel(target, null, null)
      const fake = aFakeLinkWorker(how)
      theLinkReader = modelLinkReaderIn(() => fake.worker)
      const failed = expect(host.linkOlderConversations()).rejects.toThrow()
      const tools = agentToolsFor(host, lead)
      const message =
        tool === 'give_work'
          ? { ...task('Review the fictional note'), to: address }
          : { agent: address, text: 'Review the fictional note.' }
      const before = store.events(target)

      const refused = await callOn(tools, tool, message)

      expect(refused).toMatchObject({ outcome: 'refused', rail: 'name-the-connection-and-model' })
      expect(refused.reason).toContain('Connections:')
      await failed
      if (how === 'never answers') expect(fake.terminate).toHaveBeenCalled()
      expect(store.events(target)).toEqual(before)
      expect(store.whatItRunsOn(target)?.model).toBeNull()
      expect(db.pragma('user_version', { simple: true })).toBe(0)

      expect(
        await callOn(tools, tool, {
          ...message,
          connectionId: 'claude:sign-in',
          model: 'fake-claude-b',
        }),
      ).toMatchObject({ outcome: 'ok' })
      expect(store.whatItRunsOn(target)?.model).toBe('fake-claude-b')
    },
    10_000,
  )

  it('records live and stopped Gives to a conversation from another caller', async () => {
    const lead = await personOpens('lead', 'auto')
    const target = await personOpens('pm', 'auto')
    const address = host.addressOf(target)
    const live = await host.giveWork({ ...task('Live'), to: address }, speakingAs(lead))
    expect(live).toMatchObject({ ok: true, owner: target })
    if (!live.ok) throw new Error(live.refusal.reason)
    expect(store.workById(live.piece)).toMatchObject({ givenBy: lead, owner: target })
    await host.close(target, window)

    const recordedAtResume = vi.fn(() =>
      store.piecesGivenBy(lead).find((piece) => piece.title === 'Stopped'),
    )
    beforeProviderRuns = recordedAtResume
    const stopped = await host.giveWork({ ...task('Stopped'), to: address }, speakingAs(lead))
    expect(stopped).toMatchObject({ ok: true, owner: target })
    if (!stopped.ok) throw new Error(stopped.refusal.reason)
    expect(recordedAtResume).toHaveReturnedWith(
      expect.objectContaining({ piece: stopped.piece, owner: target }),
    )
  })

  it('records a Give to its own conversation', async () => {
    const me = await personOpens('pm', 'auto')
    const result = await host.giveWork(
      { ...task('For myself'), to: host.addressOf(me) },
      speakingAs(me),
    )
    expect(result).toMatchObject({ ok: true, owner: me })
    if (!result.ok) throw new Error(result.refusal.reason)
    expect(store.workById(result.piece)).toMatchObject({ givenBy: me, owner: me })
  })

  it('keeps the first task title when an existing conversation with an untitled root gets a Give', async () => {
    const target = await personOpens('pm')
    const lead = await personOpens('lead', 'auto')
    await host.send(target, 'Please review the itinerary.', window)
    const took = await host.takeOnWork(
      {
        title: 'Review the itinerary',
        brief: 'Check the proposed dates.',
        definition_of_done: 'The dates are confirmed.',
      },
      speakingAs(target),
    )
    expect(took.ok).toBe(true)
    const root = store.rootOf(target)!
    expect(root.title).toBeNull()
    const name = `conversation ${root.label} · Review the itinerary`
    expect(host.nameByItsWork(target)).toBe(name)

    const given = await answerOn(agentToolsFor(host, lead), 'give_work', {
      ...task('Book the hotel'),
      to: root.label,
    })
    expect(given.structured).toMatchObject({
      outcome: 'ok',
      agent: target,
      receipt: { recipient: { id: target, address: root.label, title: 'Review the itinerary' } },
    })
    expect(host.nameByItsWork(target)).toBe(name)
    expect(store.conversationTitle(target)).toBeNull()
  })

  it('uses the first incoming Give as the fallback for a conversation with only an untitled root', async () => {
    const target = await personOpens('pm')
    const lead = await personOpens('lead')
    const root = store.rootOf(target)!
    expect(root.title).toBeNull()
    expect(store.setAgentDisplayName('pm', 'Trip planner')).toBe(true)
    expect(host.nameByItsWork(target)).toBe(`conversation ${root.label} · Trip planner`)
    const tools = agentToolsFor(host, lead)
    const firstName = `conversation ${root.label} · Book the hotel`

    for (const title of ['Book the hotel', 'Book the flights']) {
      const given = await answerOn(tools, 'give_work', { ...task(title), to: root.label })
      expect(given.structured).toMatchObject({ outcome: 'ok', agent: target })
      expect(host.nameByItsWork(target)).toBe(firstName)
      expect(store.conversationTitle(target)).toBeNull()
    }
  })

  it('a committed give restores the addressed child alone', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead', 'auto')
    const sender = await personOpens('sender', 'auto')
    const child = async (title: string) => {
      const given = await host.giveWork(
        { ...task(title), to: 'new', conversation_title: title },
        speakingAs(lead),
      )
      if (!given.ok) throw new Error(given.refusal.reason)
      return given
    }
    const addressed = await child('Addressed child')
    const sibling = await child('Other child')
    expect(await host.archiveConversation(lead)).toMatchObject({ done: true })
    const originalMarks = [lead, sibling.owner].map((id) => host.whenItWasArchived(id))
    expect(originalMarks).toEqual([expect.any(Number), expect.any(Number)])
    expect(host.whenItWasArchived(addressed.owner)).toEqual(expect.any(Number))

    const continued = await host.giveWork(
      { ...task('New work'), to: addressed.label },
      speakingAs(sender),
    )
    expect(continued).toMatchObject({ ok: true, owner: addressed.owner })
    expect(host.whenItWasArchived(addressed.owner)).toBeNull()
    expect([lead, sibling.owner].map((id) => host.whenItWasArchived(id))).toEqual(originalMarks)
  })

  it('brings an archived conversation back for a message, a question and a committed give, never a refused one', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead', 'auto')
    const first = await host.giveWork(
      { ...task('Book the hotel'), to: 'new', conversation_title: 'Lisbon trip' },
      speakingAs(lead),
    )
    if (!first.ok) throw new Error(first.refusal.reason)
    const to = first.owner
    const tools = agentToolsFor(host, lead).tools
    const give = tools.find((tool) => tool.name === 'give_work')!
    const message = tools.find((tool) => tool.name === 'message_agent')!
    const ask = tools.find((tool) => tool.name === 'ask_question')!
    const archive = async () => {
      expect(await host.archiveConversation(to)).toMatchObject({ done: true })
      const archivedAt = host.whenItWasArchived(to)
      expect(archivedAt).toEqual(expect.any(Number))
      return archivedAt
    }
    await archive()

    const waitForEcho = (words: string) =>
      waitFor(
        () =>
          store
            .events(to)
            .some(
              (row) => row.event.type === 'assistant_message' && row.event.text.includes(words),
            ),
        `the provider to receive ${words}`,
      )
    const said = await message.call({
      agent: first.owner,
      kind: 'note',
      text: 'Check whether the hotel is open',
    })
    expect(said.structured).toMatchObject({ outcome: 'ok' })
    await waitForEcho('Check whether the hotel is open')
    expect(host.whenItWasArchived(to)).toBeNull()
    await archive()

    const asked = await ask.call({
      who_answers: 'an-agent',
      agent: first.owner,
      question: 'What are the hotel opening hours?',
    })
    expect(asked.structured).toMatchObject({ outcome: 'ok' })
    const question = asked.structured?.question
    if (typeof question !== 'string') throw new Error('the question has no id')
    await waitForEcho('What are the hotel opening hours?')
    expect(host.whenItWasArchived(to)).toBeNull()

    host.claimSession(to, window)
    await host.close(to, window)
    const archivedAt = await archive()
    providerSessionFileMissing = true
    db.exec(`
      CREATE TEMP TRIGGER reject_archived_task BEFORE INSERT ON events
      WHEN NEW.type = 'work_given'
      BEGIN SELECT RAISE(ABORT, 'fixture refused the archived task'); END
    `)
    const input = { ...task('Book the flights'), to: first.label }
    const refused = await give.call(input)
    expect(refused.structured).toMatchObject({ outcome: 'refused' })
    expect(refused.structured).not.toHaveProperty('receipt')
    expect(host.whenItWasArchived(to)).toBe(archivedAt)
    db.exec('DROP TRIGGER reject_archived_task')

    const recorded = await give.call(input)
    const piece = recorded.structured?.piece
    if (typeof piece !== 'string') throw new Error('the give did not record a task')
    expect(store.workById(piece)?.owner).toBe(to)
    expect(recorded.structured).toMatchObject({
      outcome: 'ok',
      receipt: {
        recorded: { kind: 'task', id: piece },
        recipient: {
          id: to,
          state: { kind: 'cannot-run', cause: { code: 'provider-file-missing' } },
        },
      },
    })
    expect(host.whenItWasArchived(to)).toBeNull()
    expect(store.replacements()).toEqual([])
  })

  it('rolls back the queued brief when a busy conversation cannot record its task', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead')
    const first = await host.giveWork(
      { ...task('Book the hotel'), to: 'new', conversation_title: 'Lisbon trip' },
      speakingAs(lead),
    )
    if (!first.ok) throw new Error(first.refusal.reason)
    await waitFor(
      () => store.events(first.owner).some((row) => row.event.type === 'permission_request'),
      'the first task to keep the recipient busy',
    )
    const before = store.messagesWaitingIn(first.owner)
    db.exec(`
      CREATE TEMP TRIGGER reject_queued_task BEFORE INSERT ON events
      WHEN NEW.type = 'work_given'
      BEGIN SELECT RAISE(ABORT, 'fixture refused the queued task'); END
    `)

    await expect(
      host.giveWork({ ...task('Book the flights'), to: first.label }, speakingAs(lead)),
    ).rejects.toThrow('fixture refused the queued task')

    expect(store.messagesWaitingIn(first.owner)).toEqual(before)
    expect(store.piecesOwnedBy(first.owner).map((one) => one.piece)).toEqual([first.piece])
  })

  it('two gives to "new" start two conversations of the same agent', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead')
    const one = await host.giveWork(
      { ...task('Read the contract'), to: 'new', conversation_title: 'DEV-1' },
      speakingAs(lead),
    )
    const two = await host.giveWork(
      { ...task('Read the invoice'), to: 'new', conversation_title: 'DEV-2' },
      speakingAs(lead),
    )
    if (!one.ok || !two.ok) throw new Error('both gives should be admitted')
    expect(one.owner).not.toBe(two.owner)
    expect(store.conversationTitle(one.owner)?.title).toBe('DEV-1')
    expect(store.conversationTitle(two.owner)?.title).toBe('DEV-2')
  })

  it('keeps an addressed Give and its model and effort on the named conversation', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead', 'auto')
    const give = (args: Record<string, unknown>) =>
      answerOn(agentToolsFor(host, lead), 'give_work', args)
    const make = async (job: string) => {
      const given = await give({
        ...task(job),
        to: 'new',
        conversation_title: job,
        model: 'fake-claude-b',
      })
      const { agent, label } = given.structured ?? {}
      if (typeof agent !== 'string' || typeof label !== 'string') {
        throw new Error(given.text)
      }
      return { agent, label }
    }
    const named = await make('Lisbon trip')
    const newer = await make('Berlin trip')
    expect(named.agent).not.toBe(newer.agent)
    const otherBefore = store.whatItRunsOn(newer.agent)

    host.claimSession(named.agent, window)
    await host.close(named.agent, window)
    // Five minutes pass after the conversation's last activity; the receipt says so, not the give's own time.
    clock += 5 * 60_000
    const result = await give({
      ...task('Book the named hotel'),
      to: named.label,
      model: 'fake-claude-a',
      effort: 'high',
    })
    const { piece, label, delivery } = result.structured ?? {}
    if (typeof piece !== 'string' || typeof label !== 'string') throw new Error(result.text)
    expect(result.structured).toMatchObject({
      outcome: 'ok',
      agent: named.agent,
      runs_on: { model: 'fake-claude-a', effort: 'high' },
      receipt: { recipient: { id: named.agent, address: named.label, title: 'Lisbon trip' } },
    })
    expect(store.workById(piece)?.owner).toBe(named.agent)
    expect(store.findLive(named.agent)).toMatchObject({
      model: 'fake-claude-a',
      reasoningEffort: 'high',
    })
    expect(store.whatItRunsOn(newer.agent)).toEqual(otherBefore)
    expect(delivery === 'sent' || delivery === 'held').toBe(true)
    const action = delivery === 'sent' ? 'sent to' : 'held for'
    expect(navigationReply(result.text).prose).toBe(
      `Task ${label} ${action} pm in the existing conversation ${named.label} · Lisbon trip, last active 5 minutes ago. Context: no current reading.`,
    )
  })

  it('records a Give to a replaced address on its successor before resuming it', async () => {
    const world = aServiceWorld()
    const hosts: RuntimeHost[] = []
    try {
      world.anAgent('pm', 'normal')
      const firstHost = world.aHost()
      hosts.push(firstHost)
      const lead = await world.aPersonOpens(firstHost, 'lead')
      const original = await world.gives(firstHost, lead, 'pm', {
        conversation_title: 'Lisbon trip',
        model: 'fake-claude-b',
      })
      if (!original.ok) throw new Error(original.refusal.reason)
      await firstHost.closeAll()

      const successor = world.seedHistoricalSuccessor(original.owner, 'sess_continued_lisbon')
      const title = 'Continued Lisbon trip'
      const { store } = world
      store.titleConversation(
        successor,
        store.nextOrdinal(successor),
        { type: 'titled', title, author: { kind: 'person' } },
        world.clock++,
      )
      const nextHost = world.aHost()
      hosts.push(nextHost)
      await nextHost.reopenForAPerson(lead, world.window, null)
      expect(nextHost.tookItsPlace(original.owner)).toBe(successor)
      expect(await nextHost.archiveConversation(original.owner)).toMatchObject({ done: true })
      expect(await nextHost.archiveConversation(successor)).toMatchObject({ done: true })
      const successorArchive = nextHost.whenItWasArchived(successor)
      const originalModel = store.whatItRunsOn(original.owner)
      const successorModel = store.whatItRunsOn(successor)
      const workBefore = store.piecesGivenBy(lead).map((one) => one.piece)
      const originalLedger = world.ledger(original.owner)
      const successorLedger = world.ledger(successor)
      const resumes = world.resumesAsked
      const nextTask = task('Book the flights for Lisbon')
      const give = () =>
        answerOn(agentToolsFor(nextHost, lead), 'give_work', {
          ...nextTask,
          to: original.label,
          model: 'fake-claude-a',
          effort: 'high',
        })

      world.db.exec(`
        CREATE TEMP TRIGGER reject_replacement_give BEFORE INSERT ON events
        WHEN NEW.type = 'work_given'
        BEGIN SELECT RAISE(ABORT, 'fixture refused the replacement task'); END
      `)
      const refused = await give()
      expect(refused.structured).toMatchObject({ outcome: 'refused' })
      expect(refused.structured).not.toHaveProperty('receipt')
      expect(world.resumesAsked).toBe(resumes)
      expect(store.piecesGivenBy(lead).map((one) => one.piece)).toEqual(workBefore)
      expect(world.ledger(original.owner)).toEqual(originalLedger)
      expect(world.ledger(successor)).toEqual(successorLedger)
      expect(store.whatItRunsOn(successor)).toEqual(successorModel)
      expect(nextHost.whenItWasArchived(successor)).toBe(successorArchive)
      world.db.exec('DROP TRIGGER reject_replacement_give')

      let allowResume!: () => void
      world.resumesWait = new Promise<void>((resolve) => {
        allowResume = resolve
      })
      const pending = give()
      try {
        await waitFor(() => world.resumesAsked > resumes, 'the replacement provider to resume')
        const recorded = store.piecesOwnedBy(successor).find((one) => one.title === nextTask.title)
        if (recorded === undefined) throw new Error('the task was absent at provider resume')
        expect(store.messagesWaitingIn(successor)).toContainEqual(
          expect.objectContaining({ piece: recorded.piece, text: nextTask.brief }),
        )
        expect(nextHost.whenItWasArchived(successor)).toBeNull()
        allowResume()

        const result = await pending
        expect(result.structured).toMatchObject({
          outcome: 'ok',
          agent: successor,
          piece: recorded.piece,
          runs_on: { model: 'fake-claude-a', effort: 'high' },
          receipt: { recipient: { id: successor, address: recorded.label, title } },
        })
        expect(world.ledger(original.owner)).toEqual(originalLedger)
        expect(store.whatItRunsOn(original.owner)).toEqual(originalModel)
        expect(world.resumesAsked).toBe(resumes + 1)
        // The listing follows the replacement; Restore addresses the archived record itself.
        expect(nextHost.restoreConversation(original.owner)).toEqual({
          done: true,
          conversations: [original.owner],
        })
      } finally {
        allowResume()
        await Promise.allSettled([pending])
      }
    } finally {
      await closeHostFixture(hosts, world.db, world.folder)
    }
  })

  it('a give that names no conversation records nothing and lists the recent ones', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead')
    const first = await host.giveWork(
      { ...task('Book the hotel'), to: 'new', conversation_title: 'Lisbon trip' },
      speakingAs(lead),
    )
    if (!first.ok) throw new Error(first.refusal.reason)
    const before = store.recorded().length
    const refused = await host.giveWork(task('Book the flights'), speakingAs(lead))
    expect(refused).toMatchObject({ ok: false, refusal: { rail: 'name-the-conversation' } })
    if (refused.ok) return
    expect(refused.refusal.reason).toMatch(/^Not sent: /)
    expect(refused.refusal.reason).toContain(first.label)
    expect(refused.refusal.reason).toContain('Lisbon trip')
    expect(refused.refusal.reason).not.toContain('Book the hotel')
    expect(store.recorded()).toHaveLength(before)
  })

  it('keeps a completion condition of 2,000 characters inline', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead')
    const condition = 'a'.repeat(2_000)
    const given = await host.giveWork(
      {
        ...task('Read the report'),
        to: 'new',
        conversation_title: 'Report check',
        definition_of_done: condition,
      },
      speakingAs(lead),
    )
    if (!given.ok) throw new Error(given.refusal.reason)
    expect(store.resourcesOf(given.piece)).toEqual([])
    expect(store.events(given.owner).map((row) => row.event)).toContainEqual(
      expect.objectContaining({ type: 'work_given', definitionOfDone: condition }),
    )
  })

  it('keeps the complete brief and completion condition as readable task inputs', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead')
    const brief = `${'a'.repeat(1_999)}🚲 complete brief`
    const condition = `${' '.repeat(2_000)}${'b'.repeat(2_000)} complete condition`
    const give = agentToolsFor(host, lead).tools.find((tool) => tool.name === 'give_work')!
    const result = await give.call({
      ...task('Read the report'),
      to: 'new',
      conversation_title: 'Report check',
      brief,
      definition_of_done: condition,
    })
    expect(result.structured).toMatchObject({ outcome: 'ok' })
    const piece = result.structured?.piece
    if (typeof piece !== 'string') throw new Error('the give did not record a task')
    expect(store.workById(piece)?.brief).toBe('a'.repeat(1_999))
    const files = store.resourcesOf(piece)
    expect(files.map((file) => file.role)).toEqual(['input', 'input'])
    const originals = new Map([
      ['brief.txt', brief],
      ['definition-of-done.txt', condition],
    ])
    for (const file of files) {
      const read = host.readResource(file.resource)
      if (!read.ok || read.content.as !== 'file') throw new Error('the attachment cannot be read')
      expect(readFileSync(read.content.path, 'utf8')).toBe(originals.get(file.name))
      expect(result.text).toContain(`the full text is attached as ${file.name} (${file.resource})`)
    }
  })

  it('a refused give to "new" leaves no titled conversation behind', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead')
    const before = store.recorded().length
    const refused = await host.giveWork(
      { ...task('Book the hotel'), to: 'new', conversation_title: 'one\ntwo' },
      speakingAs(lead),
    )
    expect(refused).toMatchObject({ ok: false, refusal: { rail: 'conversation-title-needed' } })
    expect(store.recorded()).toHaveLength(before)
  })

  it('rolls back the job title when the first task fails to save', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead')
    const before = new Set(store.recorded().map((one) => one.sessionId))
    const opening = `sess_${counter + 1}`
    const start = vi.fn()
    beforeProviderRuns = start
    db.exec(`
      CREATE TEMP TRIGGER reject_first_task_after_title BEFORE INSERT ON events
      WHEN NEW.type = 'work_given' AND EXISTS (
        SELECT 1 FROM events
        WHERE session_id = NEW.session_id AND generation = NEW.generation AND type = 'titled'
      )
      BEGIN SELECT RAISE(ABORT, 'fixture refused the task after the title'); END
    `)

    await expect(
      host.giveWork(
        { ...task('Book the hotel'), to: 'new', conversation_title: 'Lisbon trip' },
        speakingAs(lead),
      ),
    ).rejects.toThrow('fixture refused the task after the title')

    const give = agentToolsFor(host, lead).tools.find((tool) => tool.name === 'give_work')!
    const refused = await give.call({
      ...task('Book the hotel'),
      to: 'new',
      conversation_title: 'Lisbon trip',
    })
    expect(refused.structured).toMatchObject({
      outcome: 'refused',
      reason: 'Not sent: This conversation could not save the change.',
    })
    expect(refused.text).toContain('Not sent: This conversation could not save the change.')
    expect(refused.structured).not.toHaveProperty('receipt')

    expect(start).not.toHaveBeenCalled()
    expect(store.recorded().filter((one) => !before.has(one.sessionId))).toEqual([])
    expect(store.conversationTitle(opening)).toBeNull()
    expect(store.piecesGivenBy(lead)).toEqual([])
    expect(store.events(opening).map((row) => row.event.type)).not.toContain('work_given')
  })

  it('keeps a valid give when its first launch fails and starts that same conversation later', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead', 'auto')
    const tools = agentToolsFor(host, lead).tools
    const give = tools.find((tool) => tool.name === 'give_work')!
    const message = tools.find((tool) => tool.name === 'message_agent')!
    const before = store.recorded().length
    const opening = `sess_${counter + 1}`
    const seenAtStart = vi.fn(() => ({
      owner: store.piecesGivenBy(lead)[0]?.owner,
      title: store.conversationTitle(opening)?.title,
    }))
    beforeProviderRuns = () => {
      seenAtStart()
      throw new Error('fixture provider could not start')
    }

    const failure = await give
      .call({ ...task('Book the hotel'), to: 'new', conversation_title: 'Lisbon trip' })
      .then(
        (receipt) => ({ receipt }),
        (error: unknown) => ({ error }),
      )
    expect(seenAtStart.mock.results[0]?.value).toEqual({ owner: opening, title: 'Lisbon trip' })
    const [recorded] = store.piecesGivenBy(lead)
    if (recorded === undefined) throw new Error('the valid give was lost')
    expect(recorded.owner).toBe(opening)
    expect(store.messagesWaitingIn(opening)).toContainEqual(
      expect.objectContaining({ piece: recorded.piece, text: 'Book the hotel, in a sentence' }),
    )
    expect(store.recorded()).toHaveLength(before + 1)
    expect(store.recordedOne(opening)?.neverStarted).toBe(true)
    if ('error' in failure) throw failure.error
    expect(failure.receipt.structured).toMatchObject({
      outcome: 'ok',
      receipt: {
        recorded: { kind: 'task', id: recorded.piece, taskLabel: recorded.label },
        recipient: {
          id: opening,
          address: recorded.label,
          title: 'Lisbon trip',
          state: { kind: 'cannot-run', cause: { code: 'could-not-start' } },
        },
      },
    })
    expect(failure.receipt.text).toContain(
      `Task ${recorded.label} is recorded in a new conversation ${recorded.label} · Lisbon trip, but it could not start`,
    )

    const retry = vi.fn()
    beforeProviderRuns = retry
    const sent = await message.call({
      agent: recorded.owner,
      kind: 'note',
      text: 'Please continue the same job.',
    })
    expect(sent.structured).toMatchObject({ outcome: 'ok' })
    expect(retry).toHaveBeenCalledOnce()
    expect(store.recorded()).toHaveLength(before + 1)
    expect(store.recordedOne(opening)?.neverStarted).toBe(false)
    await vi.waitFor(() => {
      const events = store.events(opening).map((row) => row.event)
      const turns = events.filter((event) => event.type === 'user_turn')
      expect(turns.some((turn) => turn.text.includes('Book the hotel, in a sentence'))).toBe(true)
      expect(turns.some((turn) => turn.text.includes('Please continue the same job.'))).toBe(true)
      expect(events.filter((event) => event.type === 'work_given')).toHaveLength(1)
      expect(events.some((event) => event.type === 'replaced_by')).toBe(false)
    })
  })

  it('keeps an unconfirmed brief on its original task while a later new give delivers after restart', async () => {
    const world = aServiceWorld()
    const hosts: RuntimeHost[] = []
    try {
      world.anAgent('pm', 'normal')
      const firstHost = world.aHost()
      hosts.push(firstHost)
      const lead = await world.aPersonOpens(firstHost, 'lead')
      const give = (at: RuntimeHost, title: string) =>
        answerOn(agentToolsFor(at, lead), 'give_work', {
          ...task(title),
          to: 'new',
          conversation_title: title,
        })

      const firstTitle = 'Check the opening hours'
      const nextTitle = 'Book the hotel'
      world.sendReturnsError = true
      const first = await give(firstHost, firstTitle)
      const { agent: owner, piece, label } = first.structured ?? {}
      if (typeof owner !== 'string' || typeof piece !== 'string' || typeof label !== 'string') {
        throw new Error('the first give lost its recorded identity')
      }
      expect(first.structured).toMatchObject({
        outcome: 'ok',
        delivery: 'held',
        receipt: { recorded: { kind: 'task', id: piece, taskLabel: label } },
      })
      const held = world.store.messagesWaitingIn(owner).find((message) => message.piece === piece)
      if (held === undefined) throw new Error('the first brief was lost')
      const expectFirstBriefKept = () => {
        expect(world.store.workById(piece)).toMatchObject({ owner, label, givenBy: lead })
        expect(world.store.messagesWaitingIn(owner)).toContainEqual(
          expect.objectContaining({
            messageId: held.messageId,
            piece,
            label,
            text: task(firstTitle).brief,
          }),
        )
        expect(
          world
            .ledger(owner)
            .filter(
              (event) => event.type === 'message_unqueued' && event.messageId === held.messageId,
            ),
        ).toEqual([])
      }
      const inputs = () =>
        world.sent.filter((entry) => entry.as === 'pm').map((entry) => entry.words)
      const firstInput = expect.stringContaining(task(firstTitle).brief)
      expect(inputs()).toEqual([firstInput])
      expectFirstBriefKept()

      await firstHost.closeAll()
      world.sendReturnsError = false
      const nextHost = world.aHost()
      hosts.push(nextHost)
      await nextHost.reopenForAPerson(lead, world.window, null)
      expect(inputs()).toEqual([firstInput])
      expectFirstBriefKept()

      const later = await give(nextHost, nextTitle)
      const { agent: nextOwner, piece: nextPiece } = later.structured ?? {}
      if (typeof nextOwner !== 'string' || typeof nextPiece !== 'string') {
        throw new Error('the later give did not record work')
      }
      expect(nextOwner).not.toBe(owner)
      expect(nextPiece).not.toBe(piece)
      expect(later.structured).toMatchObject({ outcome: 'ok', delivery: 'sent' })
      expect(inputs()).toEqual([firstInput, expect.stringContaining(task(nextTitle).brief)])
      expectFirstBriefKept()
    } finally {
      await closeHostFixture(hosts, world.db, world.folder)
    }
  })

  it('records an addressed Give even when an imported conversation cannot reopen', async () => {
    const lead = await personOpens('lead', 'auto')
    const target = await personOpens('pm', 'auto')
    const address = host.addressOf(target)
    await host.close(target, window)
    db.prepare('UPDATE provider_session SET restored_at = ? WHERE id = ?').run(clock++, target)
    expect(store.recordedOne(target)).toMatchObject({
      restoredFromBundle: true,
      unresumableReason: expect.stringContaining('restored from a bundle'),
    })

    const result = await answerOn(agentToolsFor(host, lead), 'give_work', {
      ...task('Follow up on the imported work'),
      to: address,
    })
    const [recorded] = store.piecesGivenBy(lead)
    expect(recorded?.owner).toBe(target)
    expect(result.structured).toMatchObject({
      outcome: 'ok',
      receipt: {
        recorded: { kind: 'task', id: recorded?.piece, taskLabel: recorded?.label },
        recipient: { id: target, address, state: { kind: 'cannot-run' } },
      },
    })
    expect(result.text).not.toContain('Not sent:')
  })

  it('keeps a Give on the addressed conversation when its provider session file is gone', async () => {
    await anAgentCalledPm()
    const lead = await personOpens('lead', 'auto')
    const first = await host.giveWork(
      { ...task('Book the hotel'), to: 'new', conversation_title: 'Lisbon trip' },
      speakingAs(lead),
    )
    if (!first.ok) throw new Error(first.refusal.reason)
    await vi.waitFor(() => {
      expect(store.resumable().some((row) => row.sessionId === first.owner)).toBe(true)
    })
    host.claimSession(first.owner, window)
    await host.close(first.owner, window)
    providerSessionFileMissing = true
    const before = store.recorded().length
    const recipient = {
      id: first.owner,
      address: first.label,
      title: 'Lisbon trip',
      state: { kind: 'cannot-run', cause: { code: 'provider-file-missing' } },
    }
    const tools = agentToolsFor(host, lead).tools
    const give = tools.find((tool) => tool.name === 'give_work')!
    const result = await give.call({ ...task('Book the flights'), to: first.label })
    const recorded = store.piecesGivenBy(lead).find((piece) => piece.piece !== first.piece)
    if (recorded === undefined) throw new Error('the valid give was lost')
    expect(result.structured).toMatchObject({
      outcome: 'ok',
      receipt: {
        recorded: { kind: 'task', id: recorded.piece, taskLabel: recorded.label },
        recipient,
      },
    })
    expect(navigationReply(result.text).prose).toBe(
      `Task ${recorded.label} is recorded in the existing conversation ${recipient.address} · ${recipient.title}, last active just now, but that conversation can't run: its session file is missing. Its record is still readable with read_transcript. To have the work done, give it with to: "new" and a brief pointing at ${recipient.address}, then close task ${recorded.label}. Context: no current reading.`,
    )
    expect(store.recorded()).toHaveLength(before)
    expect(host.tookItsPlace(first.owner)).toBeNull()
    expect(store.events(first.owner).some((row) => row.event.type === 'replaced_by')).toBe(false)
    expect(store.messagesWaitingIn(first.owner)).toContainEqual(
      expect.objectContaining({ piece: recorded.piece, text: 'Book the flights, in a sentence' }),
    )
  })
})
