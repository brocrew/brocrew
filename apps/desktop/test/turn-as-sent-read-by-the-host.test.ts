import { closeHostFixture, fixtureHostPaths, fixtureProviderConfig } from './lib/host-fixture'
import { createHash } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { userProviderHomePath } from '../src/main/adopt/user-homes'
import { nativeTranscriptPath } from '../src/main/archive/native-file'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { NO_DISCOVERY } from '../src/main/adopt/discover-sessions'
import { RuntimeHost, type RuntimeEventSink } from '../src/main/runtime/runtime-host'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { FIRST, NOTE, lines, rewritten, sentIn } from './lib/turn-as-sent-fixture'

/**
 * W4.164 · F093 R1 §4 and §5: the host reads a ledger message from the provider's file, and reading a
 * conversation from a person's own `~/.codex` writes nothing there. Split from `turn-as-sent.test.ts` with every test name unchanged.
 */

const here = dirname(fileURLToPath(import.meta.url))

describe('§4 · the host: a ledger message, read from the provider’s file', () => {
  const migrationsDir = join(here, '../src/main/db/migrations')
  let userData: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let nativeFile: string | null
  /** Whose file `nativeFile` is — a provider conversation — or null for every one. */
  let fileLife: string | null
  let clock = 1_000
  const tick = (): number => clock++
  const window: RuntimeEventSink = {
    ownerId: 'webContents:1',
    alive: true,
    aPersonIsBehindIt: true,
    send: () => {},
    sendLiveness: () => {},
  } as RuntimeEventSink

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-turn-as-sent-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsDir)
    store = createSessionStore(db, tick)
    nativeFile = null
    fileLife = null
    host = new RuntimeHost({
      store,
      ...fixtureHostPaths(() => userData),
      nativeTranscriptPath: (_provider, _home, ref) =>
        fileLife === null || ref.sessionId === fileLife ? nativeFile : null,
      createRuntime: (provider: Provider) => new FakeRuntime(provider),
      newSessionId: () => `sess_turn_${String(tick())}`,
      now: tick,
      readProviderConfig: fixtureProviderConfig,
    })
  })

  afterEach(() => closeHostFixture(host, db, userData))

  /** A conversation that sent `words` in turn, and the ledger place of each. */
  async function conversation(provider: Provider, words: readonly string[], title?: string) {
    // ⚑ Unattended, so the double ends each turn by itself, and each message is its own turn.
    const { sessionId } = await host.createSession({ provider, approvalMode: 'auto' }, window)
    if (title !== undefined) {
      expect(
        await host.renameConversation({ conversation: sessionId, title }, { kind: 'person' }),
      ).toMatchObject({ ok: true, title })
    }
    const ended = (): number =>
      store.events(sessionId).filter((entry) => entry.event.type === 'turn').length
    for (const [index, one] of words.entries()) {
      await host.send(sessionId, one, window)
      for (let waited = 0; ended() <= index && waited < 2_000; waited += 10) {
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    }
    const places = store
      .events(sessionId)
      .filter((entry) => entry.event.type === 'user_turn')
      .map((entry) => entry.ordinal)
    return { sessionId, places, life: store.find(sessionId)?.ref.sessionId ?? '' }
  }

  /** The text the host handed over for the message at `ordinal`, as the ledger keeps it. */
  const handedOver = (sessionId: string, ordinal: number | undefined): string => {
    const event = store.events(sessionId).find((entry) => entry.ordinal === ordinal)?.event
    if (event?.type !== 'user_turn' || typeof event.sent !== 'string') {
      throw new Error(`no text kept for the message at ${String(ordinal)}`)
    }
    return event.sent
  }

  /** A fixture's lines as this conversation's provider record: its provider id made this one's. */
  function asThisLife(name: string, life: string): string[] {
    const all = lines(name)
    const theirs = name.startsWith('claude')
      ? /"sessionId":"([^"]+)"/.exec(all.join('\n'))?.[1]
      : /"id":"([^"]+)"/.exec(all[0] ?? '')?.[1]
    return all.map((line) => line.split(theirs ?? '\u0000').join(life))
  }

  const CLAUDE_FIRST = sentIn('claude', lines('claude-transcript.jsonl'), FIRST)

  /** The provider conversation `sessionId`, in the planted conversations' folder. */
  const lifeRef = (provider: Provider, sessionId: string) => ({
    provider,
    sessionId,
    cwd: join(userData, 'w'),
    rotation: 0,
  })

  /** A conversation planted in the ledger, its launch named `life-b`, holding these rows. */
  function plantedRows(id: string, provider: Provider, rows: readonly object[]): void {
    store.create({
      id,
      provider,
      cwd: join(userData, 'w'),
      approvalMode: 'ask',
      profileId: 'planted',
      launchedAs: 'life-b',
    })
    expect(store.nameItsLaunch(id, lifeRef(provider, 'life-b'))).toBe(true)
    for (const [index, event] of rows.entries()) {
      store.append(id, index + 1, event as Parameters<SessionStore['append']>[2], tick())
    }
  }

  /** The same, with the launch row first. */
  function planted(id: string, provider: Provider, rows: readonly object[]): void {
    plantedRows(id, provider, [{ type: 'launched' }, ...rows])
  }

  it('🔴 the provider’s own file, found as an import finds it', async () => {
    const { sessionId, places, life } = await conversation('claude', [FIRST, NOTE])
    const first = handedOver(sessionId, places[0])
    const note = handedOver(sessionId, places[1])
    expect(first).toContain('in conversation W1 · BroBot.')
    expect(note).toContain(`in conversation W1 · ${FIRST}\n`)
    nativeFile = join(userData, 'provider-homes', 'claude', 'projects', 'p', 'transcript.jsonl')
    mkdirSync(dirname(nativeFile), { recursive: true })
    const file = rewritten(
      'claude',
      rewritten('claude', asThisLife('claude-transcript.jsonl', life), FIRST, () => first),
      NOTE,
      () => note,
    )
    writeFileSync(nativeFile, `${file.join('\n')}\n`)
    const one = await host.turnAsSent(sessionId, places[0] ?? -1)
    expect(one.found && one.message).toBe(first)
    const two = await host.turnAsSent(sessionId, places[1] ?? -1)
    expect(two.found && two.message).toBe(note)
  })

  it('⚑ the same text twice: the second message is the file’s second', async () => {
    // The warm-up takes the first-turn reminder before the byte-identical pair.
    const words = ['Warm up.', FIRST, FIRST]
    const { sessionId, places, life } = await conversation('claude', words, 'Release plan')
    const sent = handedOver(sessionId, places[1])
    expect(handedOver(sessionId, places[2])).toBe(sent)
    nativeFile = join(userData, 'provider-homes', 'claude', 'projects', 'p', 'transcript.jsonl')
    mkdirSync(dirname(nativeFile), { recursive: true })
    const claude = rewritten(
      'claude',
      asThisLife('claude-transcript.jsonl', life),
      FIRST,
      () => sent,
    )
    const message = claude.find((line) => line.includes(FIRST) && line.includes('"type":"user"'))
    // The first message again, as a second turn of its own, after the first's answer.
    const again = (message ?? '').replace(/"uuid":"[^"]+"/, '"uuid":"again"')
    const answered = claude.findIndex((line) => line.includes('"type":"assistant"'))
    const file = [...claude.slice(0, answered + 1), again, ...claude.slice(answered + 1)]
    writeFileSync(nativeFile, `${file.join('\n')}\n`)
    const second = await host.turnAsSent(sessionId, places[2] ?? -1)
    if (!second.found) throw new Error(second.why)
    // ⚑ The second one's turn: only what followed it.
    expect(second.parts.map((part) => part.author)).toEqual(['the-message'])
  })

  it('🔴 each turn in the provider conversation Claude names after it: a /clear starts the count again', async () => {
    // ⚑ Claude names a conversation after its first turn is handed over: the turn, then the
    // `session` (or `conversation_reset`) its init raises, then the turn's end.
    const id = 'sess_planted'
    plantedRows(id, 'claude', [
      { type: 'user_turn', text: FIRST, sent: CLAUDE_FIRST },
      { type: 'session', state: 'started', ref: lifeRef('claude', 'life-a') },
      { type: 'turn', state: 'completed' },
      { type: 'user_turn', text: FIRST, sent: CLAUDE_FIRST },
      { type: 'conversation_reset', ref: lifeRef('claude', 'life-b'), source: 'planted' },
      { type: 'turn', state: 'completed' },
      { type: 'user_turn', text: FIRST, sent: `${CLAUDE_FIRST}\n\nAGAIN` },
      { type: 'turn', state: 'completed' },
    ])
    // ⚑ The current conversation's file holds the first message, and a later one with more; the
    // first conversation's file is gone.
    fileLife = 'life-b'
    nativeFile = join(userData, 'provider-homes', 'claude', 'projects', 'p', 'transcript.jsonl')
    mkdirSync(dirname(nativeFile), { recursive: true })
    const claude = asThisLife('claude-transcript.jsonl', 'life-b')
    const message = claude.find((line) => line.includes(FIRST) && line.includes('"type":"user"'))
    const answered = claude.findIndex((line) => line.includes('"type":"assistant"'))
    // ⚑ Inside the line's JSON, a blank line is written escaped.
    const again = (message ?? '').replace(FIRST, `${FIRST}\\n\\nAGAIN`)
    writeFileSync(
      nativeFile,
      `${[...claude.slice(0, answered + 1), again, ...claude.slice(answered + 1)].join('\n')}\n`,
    )
    // The first life's turn: its own file is gone, and nothing else holds a copy.
    expect(await host.turnAsSent(id, 1)).toEqual({
      found: false,
      why: 'The provider’s own record of this message is gone, and the app kept no copy of it.',
    })
    // ⚑ The first turn after the /clear is the new conversation's first, though the same text was
    // handed over before it, in the conversation before.
    const first = await host.turnAsSent(id, 4)
    expect(first.found && first.message).toBe(CLAUDE_FIRST)
    const second = await host.turnAsSent(id, 7)
    expect(second.found && second.message.endsWith('AGAIN')).toBe(true)
  })

  it('⛔ a send that reached no provider conversation, and a turn a quit left open', async () => {
    const id = 'sess_planted_two'
    planted(id, 'claude', [
      { type: 'user_turn', text: FIRST, sent: CLAUDE_FIRST },
      { type: 'turn', state: 'failed' },
      { type: 'user_turn', text: FIRST, sent: CLAUDE_FIRST },
      { type: 'session', state: 'started', ref: lifeRef('claude', 'life-a') },
      { type: 'user_turn', text: FIRST, sent: CLAUDE_FIRST },
      // The app quit inside that turn; the next launch is a new conversation.
      { type: 'launched' },
      { type: 'user_turn', text: FIRST, sent: CLAUDE_FIRST },
      { type: 'session', state: 'started', ref: lifeRef('claude', 'life-b') },
      { type: 'turn', state: 'completed' },
    ])
    nativeFile = join(userData, 'provider-homes', 'claude', 'projects', 'p', 'transcript.jsonl')
    mkdirSync(dirname(nativeFile), { recursive: true })
    writeFileSync(nativeFile, `${asThisLife('claude-transcript.jsonl', 'life-b').join('\n')}\n`)
    // The failed send: in no conversation's file.
    expect(await host.turnAsSent(id, 2)).toEqual({
      found: false,
      why: 'This message reached no provider conversation.',
    })
    // The turn the quit left open is the first conversation's, never read in the second's file.
    expect((await host.turnAsSent(id, 6)).found).toBe(false)
    // The second conversation's own first message is its file's.
    const own = await host.turnAsSent(id, 8)
    expect(own.found && own.message).toBe(CLAUDE_FIRST)
  })

  it('⛔ a message whose text this app did not keep: said so, never found by its words', async () => {
    const id = 'sess_planted_three'
    planted(id, 'claude', [{ type: 'user_turn', text: FIRST }])
    nativeFile = join(userData, 'provider-homes', 'claude', 'projects', 'p', 'transcript.jsonl')
    mkdirSync(dirname(nativeFile), { recursive: true })
    writeFileSync(nativeFile, `${asThisLife('claude-transcript.jsonl', 'life-b').join('\n')}\n`)
    expect(await host.turnAsSent(id, 2)).toEqual({
      found: false,
      why: 'This app kept no copy of the text it handed over for this message — it was sent before this app kept one, or keeping it failed — so it cannot be matched exactly in the provider’s own record.',
    })
  })

  it('🔴 a turn read from the provider’s own record: found by the text its importer took from it', async () => {
    // ⚑ The Claude importer's turn is the record's string content, as it is.
    planted('sess_imported', 'claude', [
      { type: 'user_turn', text: CLAUDE_FIRST, attribution: 'provider_transcript' },
      { type: 'turn', state: 'completed' },
    ])
    nativeFile = join(userData, 'provider-homes', 'claude', 'projects', 'p', 'transcript.jsonl')
    mkdirSync(dirname(nativeFile), { recursive: true })
    writeFileSync(nativeFile, `${asThisLife('claude-transcript.jsonl', 'life-b').join('\n')}\n`)
    const turn = await host.turnAsSent('sess_imported', 2)
    expect(turn.found && turn.message).toBe(CLAUDE_FIRST)
    // ⛔ …exactly: its words alone are not it.
    planted('sess_imported_words', 'claude', [
      { type: 'user_turn', text: FIRST, attribution: 'provider_transcript' },
    ])
    expect(await host.turnAsSent('sess_imported_words', 2)).toEqual({
      found: false,
      why: 'No message in Claude Code’s own record of the conversation has the text this app read from it.',
    })
  })

  it('⛔ a person’s compaction on Codex: said so', async () => {
    planted('sess_compact', 'codex', [{ type: 'user_turn', text: '/compact' }])
    expect(await host.turnAsSent('sess_compact', 2)).toEqual({
      found: false,
      why: 'This was a command for Codex’s own compaction. No words reached the model.',
    })
  })

  it('⛔ an earlier message with the same words and nothing to match it by: which one cannot be told', async () => {
    planted('sess_two_alike', 'claude', [
      { type: 'user_turn', text: FIRST },
      { type: 'turn', state: 'completed' },
      { type: 'user_turn', text: FIRST, sent: CLAUDE_FIRST },
      { type: 'turn', state: 'completed' },
    ])
    nativeFile = join(userData, 'provider-homes', 'claude', 'projects', 'p', 'transcript.jsonl')
    mkdirSync(dirname(nativeFile), { recursive: true })
    writeFileSync(nativeFile, `${asThisLife('claude-transcript.jsonl', 'life-b').join('\n')}\n`)
    expect(await host.turnAsSent('sess_two_alike', 4)).toEqual({
      found: false,
      why: 'An earlier message of this conversation had the same words and no copy of what was handed over with it, so which of the two this one is cannot be told.',
    })
    // ⚑ The control: an earlier message with other words does not stand in its way.
    planted('sess_two_unalike', 'claude', [
      { type: 'user_turn', text: 'something else' },
      { type: 'turn', state: 'completed' },
      { type: 'user_turn', text: FIRST, sent: CLAUDE_FIRST },
      { type: 'turn', state: 'completed' },
    ])
    const turn = await host.turnAsSent('sess_two_unalike', 4)
    expect(turn.found && turn.message).toBe(CLAUDE_FIRST)
  })

  it.each([['same text'], ['different text']] as const)(
    'an imported turn followed by a handed-over turn: %s',
    async (earlier) => {
      const sent = 'Please check the release notes.'
      const imported = earlier === 'same text' ? sent : 'Please check the installation guide.'
      const reminder = '<system-reminder>\nOnly the imported turn.\n</system-reminder>'
      const id = 'sess_imported_then_handed'
      planted(id, 'claude', [
        { type: 'user_turn', text: imported, attribution: 'provider_transcript' },
        { type: 'turn', state: 'completed' },
        { type: 'user_turn', text: sent, sent },
        { type: 'turn', state: 'completed' },
      ])
      const user = (text: string): object => ({
        type: 'user',
        sessionId: 'life-b',
        message: { role: 'user', content: text },
      })
      const assistant = {
        type: 'assistant',
        sessionId: 'life-b',
        message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
      }
      const frames = [
        user(imported),
        {
          type: 'attachment',
          attachment: { type: 'a_new_reminder' },
          rendered: [{ content: reminder }],
          renderedRole: 'system',
        },
        assistant,
        user(sent),
        assistant,
      ].map((record) => JSON.stringify(record))
      nativeFile = join(userData, 'provider-homes', 'claude', 'projects', 'p', 'transcript.jsonl')
      mkdirSync(dirname(nativeFile), { recursive: true })
      writeFileSync(nativeFile, `${frames.join('\n')}\n`)

      const second = await host.turnAsSent(id, 4)
      if (!second.found) throw new Error(second.why)
      expect(second.message).toBe(sent)
      expect(second.parts.map((part) => [part.author, part.text])).toEqual([['the-message', sent]])

      const first = await host.turnAsSent(id, 2)
      if (!first.found) throw new Error(first.why)
      expect(first.message).toBe(imported)
      expect(first.parts.map((part) => [part.author, part.text])).toEqual([
        ['the-message', imported],
        ['the-provider', reminder],
      ])
    },
  )

  /**
   * A conversation adopted from one of this app's profile homes, then reopened here, as the ledger
   * really holds it: the rows read from the provider's record, with no conversation named; then the
   * reopen, the message this app handed over, and the provider naming the conversation it resumed
   * (Codex names it before the message, Claude after).
   */
  function adoptedThenReopened(
    id: string,
    provider: Provider,
    read: readonly object[],
    live: readonly object[],
  ): void {
    plantedRows(id, provider, [...read, { type: 'reopened' }, { type: 'launched' }, ...live])
  }
  const resumed = (provider: Provider): object => ({
    type: 'session',
    state: 'resumed',
    ref: lifeRef(provider, 'life-b'),
  })

  /**
   * 🔴 **W4.204 · a message handed over after one read from the record, with the same text.** The
   * file cannot say which of its records this app handed over, so the earlier turn takes its own
   * record first, by its own rule, and the message handed over is the next one.
   */
  it('🔴 a handed-over message after a read one with the same text: each finds its own record', async () => {
    const T = 'W4204-SAME Please check the release notes.'
    adoptedThenReopened(
      'sess_read_then_handed',
      'claude',
      [
        { type: 'user_turn', text: T, attribution: 'provider_transcript' },
        { type: 'assistant_message', text: 'ok' },
      ],
      [
        { type: 'user_turn', text: T, sent: T },
        resumed('claude'),
        { type: 'turn', state: 'completed' },
      ],
    )
    const user = JSON.stringify({
      type: 'user',
      sessionId: 'life-b',
      message: { role: 'user', content: T },
    })
    const assistant = JSON.stringify({
      type: 'assistant',
      sessionId: 'life-b',
      message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
    })
    const attachment = JSON.stringify({
      type: 'attachment',
      attachment: { type: 'a_new_reminder' },
      rendered: [{ content: '<system-reminder>\nThe first turn’s.\n</system-reminder>' }],
      renderedRole: 'system',
    })
    nativeFile = join(userData, 'provider-homes', 'claude', 'projects', 'p', 'transcript.jsonl')
    mkdirSync(dirname(nativeFile), { recursive: true })
    writeFileSync(nativeFile, `${[user, attachment, assistant, user, assistant].join('\n')}\n`)
    const handed = await host.turnAsSent('sess_read_then_handed', 5)
    if (!handed.found) throw new Error(handed.why)
    expect(handed.parts.map((part) => part.text)).toEqual([T])
    // ⚑ The control: the turn read from the record is the first one, its reminder with it — in the
    // conversation the reopen named, not "no conversation".
    const read = await host.turnAsSent('sess_read_then_handed', 1)
    if (!read.found) throw new Error(read.why)
    expect(read.parts.map((part) => part.text)).toEqual([
      T,
      '<system-reminder>\nThe first turn’s.\n</system-reminder>',
    ])
  })

  it('🔴 …and on Codex, where the record read has no wrapper around its words', async () => {
    const T = 'W4204-SAME Please check the release notes.'
    adoptedThenReopened(
      'sess_read_then_handed_codex',
      'codex',
      [
        { type: 'user_turn', text: T, attribution: 'provider_transcript' },
        { type: 'assistant_message', text: 'ok' },
      ],
      [
        resumed('codex'),
        { type: 'user_turn', text: T, sent: T },
        { type: 'turn', state: 'completed' },
      ],
    )
    const item = (role: string, text: string): string =>
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'message', role, content: [{ type: 'input_text', text }] },
      })
    const event = (kind: string): string =>
      JSON.stringify({ type: 'event_msg', payload: { type: kind } })
    nativeFile = join(userData, 'provider-homes', 'codex', 'sessions', 'rollout-x-life-b.jsonl')
    mkdirSync(dirname(nativeFile), { recursive: true })
    writeFileSync(
      nativeFile,
      `${[
        JSON.stringify({ type: 'session_meta', payload: { id: 'life-b' } }),
        event('task_started'),
        item('user', '<environment_context>\n  <cwd>/w</cwd>\n</environment_context>'),
        item('user', T),
        item('assistant', 'ok'),
        event('task_complete'),
        event('task_started'),
        item('user', T),
        item('assistant', 'ok'),
        event('task_complete'),
      ].join('\n')}\n`,
    )
    const handed = await host.turnAsSent('sess_read_then_handed_codex', 6)
    if (!handed.found) throw new Error(handed.why)
    expect(handed.parts.map((part) => part.text)).toEqual([T])
    // ⚑ The control: the turn read from the record is the first one, in the conversation named.
    const read = await host.turnAsSent('sess_read_then_handed_codex', 1)
    if (!read.found) throw new Error(read.why)
    expect(read.message).toBe(T)
    expect(read.parts.map((part) => part.text)).toContain(
      '<environment_context>\n  <cwd>/w</cwd>\n</environment_context>',
    )
  })

  it('⛔ a file that is not the provider’s record of a conversation is never read', async () => {
    const { sessionId, places, life } = await conversation('claude', [FIRST])
    const sent = handedOver(sessionId, places[0])
    // ⚑ Where the provider's database could name anything: outside its `projects/`.
    nativeFile = join(userData, 'provider-homes', 'claude', 'elsewhere.jsonl')
    mkdirSync(dirname(nativeFile), { recursive: true })
    const file = rewritten('claude', asThisLife('claude-transcript.jsonl', life), FIRST, () => sent)
    writeFileSync(nativeFile, `${file.join('\n')}\n`)
    expect(await host.turnAsSent(sessionId, places[0] ?? -1)).toEqual({
      found: false,
      why: 'The provider’s own record of this message is gone, and the app kept no copy of it.',
    })
  })

  it('⛔ a place that holds no message, and a conversation the app does not hold: said so', async () => {
    const { sessionId } = await conversation('claude', [FIRST])
    expect(await host.turnAsSent(sessionId, 0)).toEqual({
      found: false,
      why: 'There is no message at that place.',
    })
    expect(await host.turnAsSent('sess_nobody', 3)).toEqual({
      found: false,
      why: 'This conversation has no record with its provider yet, or is not in this app.',
    })
    // ⚑ The provider's file gone, and nothing else holds a copy.
    const gone = await conversation('claude', [FIRST])
    expect(await host.turnAsSent(gone.sessionId, gone.places[0] ?? -1)).toEqual({
      found: false,
      why: 'The provider’s own record of this message is gone, and the app kept no copy of it.',
    })
  })
})

/**
 * Every file and folder under `root`, `root` among them: a file's size, mtime and fingerprint, a
 * folder's mtime — which moves when anything is made or removed in it, so a write that cleans up
 * after itself is seen too.
 */
function treeOf(root: string): Record<string, string> {
  const out: Record<string, string> = { './': `dir:${String(lstatSync(root).mtimeMs)}` }
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      const rel = relative(root, path)
      if (entry.isDirectory()) {
        out[`${rel}/`] = `dir:${String(lstatSync(path).mtimeMs)}`
        walk(path)
        continue
      }
      const stat = lstatSync(path)
      const sha = createHash('sha256').update(readFileSync(path)).digest('hex')
      out[rel] = `${String(stat.size)}:${String(stat.mtimeMs)}:${sha}`
    }
  }
  walk(root)
  return out
}

const ENV_KEYS = ['HOME', 'USERPROFILE', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR'] as const

describe.sequential(
  '§5 · ⛔ a conversation from a person’s own ~/.codex: read, and nothing written there',
  () => {
    const migrationsDir = join(here, '../src/main/db/migrations')
    let userData: string
    /** The throwaway "home" the person's own `.codex` sits in. */
    let theirs: string
    let db: AppDatabase
    let store: SessionStore
    let host: RuntimeHost
    let saved: Record<(typeof ENV_KEYS)[number], string | undefined>

    beforeEach(() => {
      userData = mkdtempSync(join(tmpdir(), 'brobot2-turn-as-sent-theirs-'))
      theirs = mkdtempSync(join(tmpdir(), 'brobot2-their-home-'))
      saved = {
        HOME: process.env['HOME'],
        USERPROFILE: process.env['USERPROFILE'],
        CODEX_HOME: process.env['CODEX_HOME'],
        CLAUDE_CONFIG_DIR: process.env['CLAUDE_CONFIG_DIR'],
      }
      process.env['HOME'] = theirs
      process.env['USERPROFILE'] = theirs
      process.env['CODEX_HOME'] = join(theirs, '.codex')
      process.env['CLAUDE_CONFIG_DIR'] = join(theirs, '.claude')
      db = openDatabase(join(userData, 'brobot2.sqlite'))
      applyMigrations(db, migrationsDir)
      store = createSessionStore(db)
      host = new RuntimeHost({
        store,
        discoverSessions: NO_DISCOVERY,
        // ⚑ The real lookup: Codex's own state database names the rollout.
        nativeTranscriptPath,
        exportDirectory: () => join(userData, 'exports'),
        createRuntime: (provider: Provider) => new FakeRuntime(provider),
        prepareProviderHome: (provider: Provider, profileId?: string) => {
          const home = join(userData, 'provider-homes', profileId ?? 'default', provider)
          mkdirSync(home, { recursive: true })
          return home
        },
        providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
        resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
        newSessionId: () => 'sess_unused',
        readProviderConfig: (_provider, home) => ({
          home,
          homeEnv: 'CODEX_HOME',
          model: 'm',
          authNote: null,
          files: [],
        }),
      })
    })

    afterEach(async () => {
      for (const key of ENV_KEYS) {
        const value = saved[key]
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      await host.closeAll()
      db.close()
      rmSync(userData, { recursive: true, force: true })
      rmSync(theirs, { recursive: true, force: true })
    })

    /**
     * ⛔ **SAFETY — the person's Codex folder, only when it is the throwaway one.** Throws before
     * anything is written or read when it resolves anywhere else.
     */
    const theirCodex = (): string => {
      const home = userProviderHomePath('codex')
      if (!home.startsWith(`${theirs}${sep}`) || homedir() !== theirs) {
        throw new Error(`refusing to run: the codex home resolves to ${home}, outside ${theirs}`)
      }
      return home
    }

    it('⛔ its state database is read through a copy: no -shm, no -wal, nothing new or changed', async () => {
      const codexHome = theirCodex()
      const thread = '01a1097a-21e1-7d90-a4ad-84b011603090'
      const rollout = join(
        codexHome,
        'sessions',
        '2026',
        '10',
        '05',
        `rollout-2026-10-05-${thread}.jsonl`,
      )
      mkdirSync(dirname(rollout), { recursive: true })
      const codex = lines('codex-rollout.jsonl')
      // ⚑ The turn as the Codex importer took it from the rollout: Codex's message text, split from
      // what Codex put around it — the row a conversation adopted from a
      // person's own folder carries, with no text handed over.
      const said = sentIn('codex', codex, NOTE)
      writeFileSync(rollout, `${codex.join('\n')}\n`)
      // ⚑ Codex's state database in WAL mode, closed: no `-shm` beside it — the hazard
      // `readProviderDatabase` exists for (`native-file.ts`).
      const state = new Database(join(codexHome, 'state_5.sqlite'))
      state.pragma('journal_mode = WAL')
      state.exec('CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT)')
      state.prepare('INSERT INTO threads (id, rollout_path) VALUES (?, ?)').run(thread, rollout)
      state.close()
      writeFileSync(join(codexHome, 'config.toml'), 'model = "theirs"\n')
      // ⚑ A conversation found in the person's own folder: adopted, with no profile.
      store.adopt({
        id: 'sess_theirs',
        provider: 'codex',
        sessionId: thread,
        cwd: join(userData, 'project'),
        profileId: null,
        createdAt: 1_000,
        updatedAt: 2_000,
      })
      store.append(
        'sess_theirs',
        1,
        { type: 'user_turn', text: said, attribution: 'provider_transcript' },
        3_000,
      )
      const before = treeOf(theirs)
      expect(Object.keys(before).some((path) => path.endsWith('-shm'))).toBe(false)

      const turn = await host.turnAsSent('sess_theirs', 1)
      // ⚑ The premise: it really was read from the rollout the database names.
      expect(turn.found && turn.message).toBe(said)

      expect(treeOf(theirs)).toEqual(before)
    })
  },
)
