import { waitFor } from './lib/f093-host'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { sinkOwnerId } from '../src/main/runtime/window-caller'
import { RecordingSink, neutralHostDeps } from './lib/host-fixture'
import { whatThisAppAdded } from './lib/what-this-app-adds'

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../src/main/db/migrations')

/**
 * # 🔴 670 M2 · a second send racing the conversation's OWN start is HELD, not rejected
 *
 * ⛔ **`RuntimeHost.send` on a conversation that is not running yet** (closed, or never opened)
 * does not call {@link RuntimeHost['sendAs']} straight away — it goes through
 * `deliverWhenItRuns`, which serialises every delivery for one session id behind an `arrivals`
 * chain, starting the conversation first. ⚑ **Two `send()` calls fired at a conversation before it
 * is running both enter that same chain.** The first one starts it and hands its words to the
 * provider; the second is delivered right after, against a session that is now running — but the
 * FIRST turn is still open, so the second's own handover meets it and loses, exactly the race
 * `657`/`670` made every other door (`queueMessage`, the plan go-ahead, interrupt-and-send) HOLD
 * rather than reject.
 *
 * ⚑ **`RuntimeHost.send`'s own deferred branch is where that hold is written**: the closure it
 * hands to `deliverWhenItRuns` calls `sendAs(..., { facts, ifItLosesTheRace: 'hold-it' })`, the one
 * line every person's send goes through once the conversation itself needs to start. This pins
 * that the hold is actually reached there, not merely written.
 */

const RESUMED_HOME = 'the-second-send-races-the-first-start'

/** Card 103 · what the model reads before a person's words, today. */
const A_PERSONS_LEAD =
  'Sent by a person, typed into this app.\n\nYou are answering a person. For a question about a ' +
  "piece another conversation gave you, use the-parent unless that piece's brief says otherwise. " +
  "If no conversation gave you work, use a-person when you need the person's decision. " +
  'ask_question takes who_answers and there is no default.\n\n'

describe("670 M2 · a second send is held behind the conversation's own start", () => {
  let userData: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let window: RecordingSink
  let sessions: FakeProviderSessions

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-670-m2-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    store = createSessionStore(db, Date.now)
    sessions = new FakeProviderSessions()
    let counter = 0
    host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) => new FakeRuntime(provider, { sessions }),
      prepareProviderHome: (provider: Provider) => {
        const home = join(userData, 'provider-homes', RESUMED_HOME, provider)
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (provider: Provider) =>
        join(userData, 'provider-homes', RESUMED_HOME, provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      newSessionId: () => `sess_${String(++counter)}`,
      readProviderConfig: (provider, home) => ({
        home,
        homeEnv: 'CODEX_HOME',
        model: 'm',
        authNote: null,
        files: [],
      }),
    })
    window = new RecordingSink(sinkOwnerId({ id: 1 }))
  })

  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(userData, { recursive: true, force: true })
  })

  const eventsOf = (): TranscriptEvent[] => window.messages.map((message) => message.event)
  /** Card 103 · the turns since the conversation's last start. */
  const turnsOfTheLastStart = (events: readonly TranscriptEvent[]) => {
    const reopened = events.map((event) => event.type).lastIndexOf('reopened')
    expect(reopened).toBeGreaterThan(-1)
    return events.slice(reopened).flatMap((event) => (event.type === 'user_turn' ? [event] : []))
  }
  const cardIds = (): string[] =>
    eventsOf()
      .filter((event) => event.type === 'permission_request')
      .map((event) => (event.type === 'permission_request' ? event.id : ''))
  const answerCard = async (sessionId: string, id: string): Promise<void> => {
    await host.respondPermission(sessionId, id, { outcome: 'allow' }, window)
  }

  it('🔴 the second send loses the race to the first start, is HELD (not rejected), and flushes once the first turn ends', async () => {
    const { sessionId } = await host.createSession(
      { provider: 'codex', approvalMode: 'ask' },
      window,
    )
    await host.close(sessionId, window)
    expect(cardIds()).toHaveLength(0)

    // ⛔ **Neither is awaited before the other fires** — both must enter `send`'s deferred branch
    // while the conversation is still closed, exactly as two doors racing a conversation's own
    // start would.
    const first = host.send(sessionId, 'the first words', window)
    const second = host.send(sessionId, 'the second words', window)

    // 🔴 **The first reaches the provider and opens a turn** — its card is up.
    await expect(first).resolves.toBeUndefined()
    expect(cardIds()).toHaveLength(1)
    expect(
      eventsOf().some((event) => event.type === 'user_turn' && event.text === 'the first words'),
    ).toBe(true)

    // 🔴 **The second LOST that race — the first turn was still open when its own handover
    // reached the provider — and this must resolve as `held`, never reject with the adapter's
    // sentence.** A person composing while their own first message is still starting the
    // conversation must see a queued message, not an error.
    await expect(second).resolves.toBeUndefined()
    expect(
      eventsOf().filter(
        (event) => event.type === 'message_queued' && event.text === 'the second words',
      ),
    ).toHaveLength(1)
    expect(
      eventsOf().some((event) => event.type === 'user_turn' && event.text === 'the second words'),
    ).toBe(false)

    // Release the first turn; the held second one flushes as its own turn, unqueued as `sent`.
    await answerCard(sessionId, cardIds()[0]!)
    await waitFor(() => cardIds().length === 2, 'the held message to flush as its own turn')
    await answerCard(sessionId, cardIds()[1]!)
    await waitFor(
      () =>
        eventsOf().some((event) => event.type === 'user_turn' && event.text === 'the second words'),
      'the held message to be recorded as a turn',
    )
    expect(
      eventsOf().filter((event) => event.type === 'message_unqueued' && event.reason === 'sent'),
    ).toHaveLength(1)
  })

  it('⚑ control: alone, a send that must start the conversation is sent directly, with no hold at all', async () => {
    const { sessionId } = await host.createSession(
      { provider: 'codex', approvalMode: 'ask' },
      window,
    )
    await host.close(sessionId, window)

    // ⛔ **Nothing races it** — the same "conversation must start" shape as above, but only one
    // sender, so there is no lost race and nothing should ever be held.
    await expect(host.send(sessionId, 'nothing in the way', window)).resolves.toBeUndefined()

    expect(cardIds()).toHaveLength(1)
    expect(
      eventsOf().some((event) => event.type === 'user_turn' && event.text === 'nothing in the way'),
    ).toBe(true)
    expect(eventsOf().filter((event) => event.type === 'message_queued')).toHaveLength(0)
  })

  it('card 103 · a person whose words start a stopped conversation with nothing waiting is read as one turn, in these exact words', async () => {
    const { sessionId } = await host.createSession(
      { provider: 'codex', approvalMode: 'ask' },
      window,
    )
    await host.close(sessionId, window)
    const words = 'the person wakes it'
    await expect(host.send(sessionId, words, window)).resolves.toBeUndefined()
    const turns = turnsOfTheLastStart(eventsOf())
    // ⚑ The start's first and only turn is the person's words.
    expect(turns).toHaveLength(1)
    expect(turns[0]?.text).toBe(words)
    // ⚑ What the model reads: the person's lead, their words, then this app's block.
    const sent = String(turns[0]?.sent)
    expect(sent.startsWith(`${A_PERSONS_LEAD}${words}\n\n—\n`)).toBe(true)
    expect(whatThisAppAdded(sent)).toMatch(
      /^—\nThis app adds what follows; the message above comes first\.\nIt is [^\n]+\.\nNothing of yours is waiting on the person\.\nYour current work: task W1 · untitled, in conversation W1 · BroBot\.\nUpdate outdated work with update_work\.$/,
    )
  })
})
