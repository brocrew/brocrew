import type { TranscriptEvent } from '../src/shared/conversation-events'
import { wholeReply } from './lib/full-reply'
import { chainAbove } from './helpers/conversation-ancestry'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { textOfTheKeptFile } from './lib/kept-file-named'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions } from '@brobot2/runtime/testing'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import { resourcesRoot } from '../src/main/resources/resources'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { clockTime } from '../src/shared/clock'
import { ProviderDouble, anOpenGate, type ResumeGate } from './lib/provider-double'
import {
  fixtureProviderConfig,
  RecordingSink,
  syntheticProviderHome,
  neutralHostDeps,
} from './lib/host-fixture'

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../src/main/db/migrations')

type Answered = { structured: Record<string, unknown>; text: string }

describe('D-024 · a profile reads across its own conversations', () => {
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let handles: FakeSessionHandle[]
  let issued: FakeProviderSessions
  let counter: number
  let clock: number
  let window: RecordingSink
  let gate: ResumeGate
  const tick = (): number => clock++
  const shaOf = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex')

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-d024-reads-'))
    root = mkdtempSync(join(tmpdir(), 'brobot2-d024-reads-root-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    clock = 9_160_000
    store = createSessionStore(db, tick)
    counter = 0
    handles = []
    issued = new FakeProviderSessions()
    gate = anOpenGate()
    window = new RecordingSink('webContents:1')
    host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) => new ProviderDouble(provider, handles, issued, gate),
      prepareProviderHome: syntheticProviderHome(() => userData),
      providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      resourcesRoot: () => resourcesRoot(userData),
      newSessionId: () => `sess_${++counter}`,
      now: tick,
      readProviderConfig: fixtureProviderConfig,
    })
  })

  afterEach(async () => {
    await host.closeAll()
    db.close()
    for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
  })

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // The rig
  // ───────────────────────────────────────────────────────────────────────────────────────────

  const events = (sessionId: string): TranscriptEvent[] =>
    store.events(sessionId).map((entry) => entry.event)

  const waitFor = async (predicate: () => boolean, what: string): Promise<void> => {
    for (let attempt = 0; attempt < 400; attempt++) {
      if (predicate()) return
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error(`timed out waiting for ${what}`)
  }

  /**
   * A conversation a person opened. ⚑ Every one is opened `auto`, so a given child's brief turn ends
   * instead of parking on a card, and a conversation is idle when the test reads it.
   */
  const personOpens = async (
    profileId: string,
    approvalMode: 'ask' | 'auto' = 'auto',
  ): Promise<string> => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId, approvalMode, cwd: root },
      window,
    )
    return sessionId
  }

  /** An identity a give can name: opened by a person, then closed. */
  const bringIdentityIntoBeing = async (profileId: string): Promise<void> => {
    await host.close(await personOpens(profileId), window)
  }

  const callFull = async (
    caller: string,
    name: ToolName,
    args: Record<string, unknown> = {},
  ): Promise<Answered> => {
    const tool = agentToolsFor(host, caller).tools.find((one) => one.name === name)
    if (tool === undefined) throw new Error(`no such tool: ${name}`)
    const result = await tool.call(args)
    return { structured: result.structured as Record<string, unknown>, text: result.text }
  }

  const callOn = async (
    caller: string,
    name: ToolName,
    args: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> => (await callFull(caller, name, args)).structured

  const isIdle = (id: string): boolean => {
    const last = events(id)
      .filter((event) => event.type === 'status')
      .at(-1) as { state?: string } | undefined
    return last?.state === 'idle'
  }

  /** What the PROVIDER was handed: the Fake echoes each send as an assistant message. */
  const saidToProvider = (id: string): string[] =>
    events(id)
      .filter((event) => event.type === 'assistant_message')
      .map((event) => (event as { text: string }).text)
      .filter((text) => text.startsWith('echo: '))
      .map((text) => text.slice('echo: '.length))

  /** A person says something to a conversation, and the provider has been handed it. */
  const aPersonSays = async (id: string, words: string): Promise<void> => {
    await host.send(id, words, window)
    await waitFor(
      () => saidToProvider(id).some((said) => said.includes(words)),
      `the provider to be handed ${JSON.stringify(words)}`,
    )
    await waitFor(() => isIdle(id), `${id} to go idle`)
  }

  /** A give, answered `ok`, and the child it started idle. */
  const aGive = async (
    giver: string,
    profile: string,
    title: string,
    brief: string,
  ): Promise<{ agent: string; piece: string; label: string }> => {
    const answer = await callOn(giver, 'give_work', {
      to: 'new',
      conversation_title: title,
      definition_of_done: 'The requested result and its checks are recorded.',
      profile,
      title,
      brief,
    })
    expect(answer.outcome, JSON.stringify(answer)).toBe('ok')
    const agent = answer.agent as string
    // ⚑ The brief reached the provider AND the turn ended: an `idle` the Fake publishes when the
    // conversation starts is not the end of the first turn.
    await waitFor(
      () => saidToProvider(agent).some((said) => said.includes(brief)),
      `${agent} to be handed its brief`,
    )
    await waitFor(() => isIdle(agent), `${agent} to go idle on its first piece`)
    return { agent, piece: answer.piece as string, label: answer.label as string }
  }

  const rootLabelOf = (conversation: string): string => {
    const found = store.rootOf(conversation)
    if (found === null) throw new Error(`${conversation} owns no root`)
    return found.label
  }

  /** A conversation this app can name no profile for: found in the person's own provider home. */
  const aStranger = (id: string): string => {
    store.adopt({
      id,
      provider: 'claude',
      sessionId: `ext_${id}`,
      cwd: root,
      profileId: null,
      createdAt: 9_000_000,
      updatedAt: 9_000_000,
    })
    return id
  }

  const wrote = (name: string, content: Buffer | string): string => {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
    return path
  }

  /** One file kept by ONE `update_work` call, its own timestamp, answered `ok`. */
  const keeps = async (
    caller: string,
    piece: string,
    name: string,
    content: string,
    extra: Record<string, unknown> = {},
  ): Promise<string> => {
    const kept = await callOn(caller, 'update_work', {
      piece,
      resources: [wrote(name, content)],
      ...extra,
    })
    expect(kept.outcome, JSON.stringify(kept)).toBe('ok')
    const files = kept.resources as { resource: string; name: string }[]
    expect(files.map((one) => one.name)).toEqual([name])
    return files[0]?.resource as string
  }

  const namesOf = (made: unknown): string[] => (made as { name: string }[]).map((one) => one.name)

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §1 · read_transcript
  // ───────────────────────────────────────────────────────────────────────────────────────────

  it('a conversation reads any profile, itself and recorded conversations without an identity', async () => {
    const ali1 = await personOpens('ali')
    const ali2 = await personOpens('ali')
    const bob = await personOpens('bob')
    const pm = await personOpens('pm')
    const peerTitle = 'Release planning'
    await aPersonSays(ali1, 'draft the release note')
    expect(
      await host.renameConversation({ conversation: ali1, title: peerTitle }, { kind: 'person' }),
    ).toMatchObject({ ok: true, title: peerTitle })
    await aPersonSays(ali2, 'check the invoices')
    await aPersonSays(bob, 'plan the offsite')
    // ⚑ The third Ali is a CHILD of the PM: it holds a piece the PM gave it.
    const given = await aGive(pm, 'ali', 'the index', 'index it')
    const ali3 = given.agent
    const strayA = aStranger('sess_stray_a')
    const strayB = aStranger('sess_stray_b')

    // ⚠️ The premise, read off the ledger: Ali's three conversations are of one identity, and no
    // spawn chain links the two a person opened.
    expect([ali1, ali2, ali3].map((one) => store.identityOf(one)?.profileSlug)).toEqual([
      'ali',
      'ali',
      'ali',
    ])
    expect(chainAbove(store, ali1)).toEqual([])
    expect(chainAbove(store, ali2)).toEqual([])
    expect(chainAbove(store, ali3)).toEqual([pm])
    expect(store.identityOf(strayA)).toBeNull()
    expect(store.identityOf(strayB)).toBeNull()

    // (a) ⚑ By id: ali2 reads ali1, in full, and nothing of its own words leaks in.
    const byId = await callFull(ali2, 'read_transcript', { agent: ali1 })
    expect(byId.structured, byId.text).toMatchObject({
      outcome: 'ok',
      agent: ali1,
      name: host.whatToCallTheConversation(ali1),
    })
    expect(byId.text).toContain('draft the release note')
    expect(byId.text).not.toContain('check the invoices')

    // (b) ⚑ By the label of the piece the conversation owns: ali1's ROOT, and the PM's piece owned
    // by ali3 — each reads as the same conversation read by its id.
    const byRootLabel = await callFull(ali2, 'read_transcript', { agent: rootLabelOf(ali1) })
    expect(byRootLabel.structured, byRootLabel.text).toEqual(byId.structured)
    expect(wholeReply(byRootLabel.text)).toBe(wholeReply(byId.text))
    const byGivenLabel = await callFull(ali2, 'read_transcript', { agent: given.label })
    expect(byGivenLabel.structured, byGivenLabel.text).toMatchObject({ outcome: 'ok', agent: ali3 })

    // (c) ⚑ Symmetry: ali1 reads ali2, and its words are ali2's.
    const symmetric = await callFull(ali1, 'read_transcript', { agent: ali2 })
    expect(symmetric.structured, symmetric.text).toMatchObject({ outcome: 'ok', agent: ali2 })
    expect(symmetric.text).toContain('check the invoices')
    const peerLine = wholeReply(symmetric.text)
      .split('\n')
      .find((line) => line.startsWith('  - conversation ') && line.includes(peerTitle))
    expect(peerLine).toContain(' — last active ')
    expect(symmetric.text).not.toContain('draft the release note')

    // ⚑ The chain arm survives the widening: the PM still reads the child it gave work to.
    const chain = await callFull(pm, 'read_transcript', { agent: ali3 })
    expect(chain.structured, chain.text).toMatchObject({ outcome: 'ok', agent: ali3 })

    // Foreign, self and unattributed conversations are read without starting them.
    const before = [ali1, ali2, bob, strayA, strayB].map((id) => store.events(id))
    const ali2EventsBefore = store.events(ali2)
    for (const [caller, agent, target, words] of [
      [ali2, bob, bob, 'plan the offsite'],
      [ali2, rootLabelOf(bob), bob, 'plan the offsite'],
      [ali2, ali2, ali2, 'check the invoices'],
      [strayA, strayB, strayB, null],
      [strayA, ali1, ali1, 'draft the release note'],
    ] as const) {
      const read = await callFull(caller, 'read_transcript', { agent })
      expect(read.structured, read.text).toMatchObject({ outcome: 'ok', agent: target })
      if (words === null) {
        expect(read.structured).toMatchObject({
          last_exchange: { received: null, answer: null },
          turns: [],
        })
      } else {
        expect(read.text).toContain(words)
      }
    }
    expect([ali1, ali2, bob, strayA, strayB].map((id) => store.events(id))).toEqual(before)
    for (const agent of ['W999', 'sess_nobody']) {
      const missing = await callFull(ali2, 'read_transcript', { agent })
      expect(missing.structured, missing.text).toMatchObject({
        outcome: 'refused',
        rail: 'no-such-agent',
      })
    }
    const afterRefusals = [ali1, ali2, bob, strayA, strayB].map((id) => store.events(id))
    const newEvents = store.events(ali2).slice(ali2EventsBefore.length)
    expect(newEvents.map((entry) => entry.event)).toEqual([
      expect.objectContaining({
        type: 'tool_refused',
        tool: 'read_transcript',
        rail: 'no-such-agent',
      }),
      expect.objectContaining({
        type: 'tool_refused',
        tool: 'read_transcript',
        rail: 'no-such-agent',
      }),
    ])
    const status = await callFull(strayA, 'get_agent_status', { agent: rootLabelOf(ali1) })
    expect(status.structured, status.text).toMatchObject({
      outcome: 'ok',
      agent: { agent: ali1 },
      last_turn_took: { text: 'draft the release note' },
    })
    expect([ali1, ali2, bob, strayA, strayB].map((id) => store.events(id))).toEqual(afterRefusals)

    for (const agent of [bob, rootLabelOf(bob)]) {
      const read = await callFull(ali2, 'read_transcript', { agent })
      expect(read.structured, read.text).toMatchObject({ outcome: 'ok', agent: bob })
      expect(read.text).toContain('plan the offsite')
    }
    expect(await callOn(ali2, 'get_agent_status', { agent: rootLabelOf(bob) })).toMatchObject({
      outcome: 'ok',
      agent: { agent: bob },
    })
  })

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §2 · list_tasks naming a piece
  // ───────────────────────────────────────────────────────────────────────────────────────────

  it('a conversation reads any named piece while a root says whose work it is', async () => {
    const ali1 = await personOpens('ali')
    const ali2 = await personOpens('ali')
    const carol = await personOpens('carol')
    await bringIdentityIntoBeing('bob')
    const pm = await personOpens('pm')
    const p1 = await aGive(pm, 'ali', 'the index', 'index it')
    const ali3 = p1.agent
    const p2 = await aGive(ali1, 'bob', 'the offsite', 'plan it')
    const bobKid = p2.agent
    expect(store.identityOf(bobKid)?.profileSlug).toBe('bob')
    const aliRoot = rootLabelOf(ali1)

    const recordOf = (caller: string, piece: string): Promise<Answered> =>
      callFull(caller, 'list_tasks', { piece })

    /**
     * ⚠️ A piece's record carries the PIECE's own `outcome` (null while it is open), so `outcome:
     * 'ok'` is a root's word and not a piece's: a piece's record is read as the piece and its brief,
     * and as not refused.
     */
    const aRecordOf = (
      answered: Answered,
      piece: { piece: string; label: string },
      brief: string,
    ) => {
      const said = JSON.stringify(answered.structured)
      expect(answered.structured, said).not.toHaveProperty('rail')
      expect(answered.structured.outcome, said).not.toBe('refused')
      expect(answered.structured, said).toMatchObject({
        piece: piece.piece,
        label: piece.label,
        brief,
      })
      expect(answered.text).toContain(piece.label)
    }

    // ⚑ The owner half: by label and by id, the same record.
    const p1ByLabel = await recordOf(ali2, p1.label)
    aRecordOf(p1ByLabel, p1, 'index it')
    expect(p1ByLabel.structured).toMatchObject({ title: 'the index', owner: ali3 })
    const p1ById = await recordOf(ali2, p1.piece)
    expect(p1ById.structured, p1ById.text).toEqual(p1ByLabel.structured)
    expect(p1ByLabel.text).toContain('the index')

    // ⚑ The giver half.
    const p2ByLabel = await recordOf(ali2, p2.label)
    aRecordOf(p2ByLabel, p2, 'plan it')
    expect(p2ByLabel.structured).toMatchObject({ title: 'the offsite', owner: bobKid })
    expect(p2ByLabel.text).toContain('the offsite')

    // ⚑ The paired positives, from the entitled readers themselves.
    for (const [caller, piece, brief] of [
      [pm, p1, 'index it'],
      [bobKid, p2, 'plan it'],
      [ali1, p2, 'plan it'],
    ] as const) {
      aRecordOf(await recordOf(caller, piece.label), piece, brief)
    }

    // ⚑ A root says whose work it is, to the reader: another Ali's, or its own.
    const sibling = await recordOf(ali2, aliRoot)
    expect(sibling.structured, sibling.text).toMatchObject({
      outcome: 'ok',
      root: true,
      owner: ali1,
      label: aliRoot,
    })
    expect(sibling.text).toContain('work a person gave that conversation')
    expect(sibling.text).not.toContain('your own work, from a person')
    for (const caller of [ali1, ali2]) {
      const own = await recordOf(caller, rootLabelOf(caller))
      expect(own.structured, own.text).toMatchObject({ outcome: 'ok', root: true, owner: caller })
      expect(own.text).toContain('your own work, from a person')
      expect(own.text).not.toContain('work a person gave that conversation')
    }

    const carolsOwn = await recordOf(carol, rootLabelOf(carol))
    expect(carolsOwn.structured, carolsOwn.text).toMatchObject({
      outcome: 'ok',
      root: true,
      owner: carol,
    })
    const unknown = await recordOf(ali2, 'W999')
    expect(unknown.structured).toMatchObject({ outcome: 'refused', rail: 'no-piece-by-that-name' })
    for (const [caller, piece, brief] of [
      [carol, p1, 'index it'],
      [carol, p2, 'plan it'],
      [bobKid, p1, 'index it'],
    ] as const) {
      aRecordOf(await recordOf(caller, piece.label), piece, brief)
      aRecordOf(await recordOf(caller, piece.piece), piece, brief)
    }
    const otherRoot = await recordOf(carol, aliRoot)
    expect(otherRoot.structured, otherRoot.text).toMatchObject({
      outcome: 'ok',
      root: true,
      owner: ali1,
      label: aliRoot,
    })
    expect(otherRoot.text).toContain('work a person gave that conversation')
  })

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §3 · list_tasks with made
  // ───────────────────────────────────────────────────────────────────────────────────────────

  it('list_tasks with made lists the files its profile’s conversations made — only those, newest first, each with the piece it was kept on — and each can be read', async () => {
    const ali1 = await personOpens('ali')
    const ali2 = await personOpens('ali')
    const carol = await personOpens('carol')
    const dave = await personOpens('dave')
    await bringIdentityIntoBeing('bob')
    const pm = await personOpens('pm')
    const p1 = await aGive(pm, 'ali', 'the index', 'index it')
    const ali3 = p1.agent
    const p2 = await aGive(ali1, 'bob', 'the offsite', 'plan it')
    const bobKid = p2.agent
    const aliRoot = store.rootOf(ali1)
    if (aliRoot === null) throw new Error('ali1 owns no root')

    // ⚑ Kept in THIS order, one call each, so each takes its own `tick`: a made file on a root, an
    // INPUT the giver handed a piece an Ali owns, a made file on that piece, a made file on a piece
    // an Ali GAVE (owned elsewhere), and another profile's file on its own root.
    const rootMd = await keeps(ali1, aliRoot.label, 'root.md', 'release notes\n', {
      title: 'Release notes',
    })
    const inMd = await keeps(pm, p1.label, 'in.md', 'the giver’s table\n')
    const outMd = await keeps(ali3, p1.label, 'out.md', 'the owner’s table\n')
    const bobsMd = await keeps(bobKid, p2.label, 'bobs.md', 'bob’s notes\n')
    const carolsMd = await keeps(carol, rootLabelOf(carol), 'carols.md', 'carol’s notes\n')

    // ⚠️ The premise, off the ledger: the roles are what the fixture says they are.
    expect(store.resource(inMd)?.role).toBe('input')
    for (const made of [rootMd, outMd, bobsMd, carolsMd]) {
      expect(store.resource(made)?.role).toBe('made')
    }
    const outKept = store.resource(outMd)
    const rootKept = store.resource(rootMd)
    if (outKept === null || rootKept === null) throw new Error('a kept file is not in the store')

    // ali2 made nothing, and lists what its profile made.
    const listed = await callFull(ali2, 'list_tasks', { made: true })
    expect(listed.structured, listed.text).toMatchObject({ outcome: 'ok', more: 0 })
    expect(namesOf(listed.structured.made)).toEqual(['out.md', 'root.md'])
    expect((listed.structured.made as unknown[])[0]).toEqual({
      resource: outMd,
      name: 'out.md',
      // ⚑ D-026 titles every file as it is kept: with no `# ` heading, the title is its name.
      title: 'out.md',
      piece: p1.piece,
      label: p1.label,
      piece_title: 'the index',
      kept_at: outKept.createdAt,
    })
    expect((listed.structured.made as unknown[])[1]).toEqual({
      resource: rootMd,
      name: 'root.md',
      title: 'root.md',
      piece: aliRoot.piece,
      label: aliRoot.label,
      piece_title: 'Release notes',
      kept_at: rootKept.createdAt,
    })
    // ⚑ The words: the lead, the line a model reads, the door that reads one, and no older ones.
    expect(listed.text.startsWith('files your profile made, newest first:')).toBe(true)
    expect(listed.text).toContain(
      `${outMd} (out.md) — on ${p1.label} · the index, ${clockTime(outKept.createdAt)}`,
    )
    expect(listed.text).toContain(`${rootMd} (root.md)`)
    expect(listed.text.trimEnd().endsWith('Read one with read_document.')).toBe(true)
    expect(listed.text).not.toContain('older')
    // ⛔ …and what is not the profile's made files appears in neither the structure nor the words.
    for (const [what, id, name] of [
      ['an input', inMd, 'in.md'],
      ['a file made on a piece the profile gave', bobsMd, 'bobs.md'],
      ['another profile’s file', carolsMd, 'carols.md'],
    ] as const) {
      for (const said of [JSON.stringify(listed.structured), listed.text]) {
        expect(said, what).not.toContain(id)
        expect(said, what).not.toContain(name)
      }
    }

    // ⚑ Each listed id is named to ali2 by read_document, and its kept path holds it whole.
    for (const [id, content] of [
      [outMd, 'the owner’s table\n'],
      [rootMd, 'release notes\n'],
    ] as const) {
      const read = await callFull(ali2, 'read_document', { resource: id })
      expect(read.structured, read.text).toMatchObject({
        outcome: 'ok',
        resource: id,
        role: 'made',
        sha256: shaOf(content),
      })
      expect(textOfTheKeptFile(read.text)).toBe(content)
    }

    // ⚑ The paired positive: the list is the PROFILE's, not the caller's — the makers list the same
    // two files in the same order as the conversation that made none.
    for (const maker of [ali1, ali3]) {
      const theirs = await callFull(maker, 'list_tasks', { made: true })
      expect(namesOf(theirs.structured.made), maker).toEqual(['out.md', 'root.md'])
      expect(theirs.structured.more).toBe(0)
    }
    // …and the scope cuts both ways: another profile lists its own files and not these.
    const carols = await callFull(carol, 'list_tasks', { made: true })
    expect(namesOf(carols.structured.made)).toEqual(['carols.md'])
    expect(carols.text).not.toContain('out.md')
    const bobs = await callFull(bobKid, 'list_tasks', { made: true })
    expect(namesOf(bobs.structured.made)).toEqual(['bobs.md'])
    expect(bobs.text).not.toContain('root.md')

    // A profile that made nothing lists nothing, and says so.
    const none = await callFull(dave, 'list_tasks', { made: true })
    expect(none.structured, none.text).toMatchObject({ outcome: 'ok', made: [], more: 0 })
    expect(none.text).toBe('your profile has made no files')
  })

  it('read_document reports the real SHA-256 of a file handed over with message_agent', async () => {
    await bringIdentityIntoBeing('ali')
    const pm = await personOpens('pm')
    const p1 = await aGive(pm, 'ali', 'the index', 'index it')
    const ali3 = p1.agent
    const content = 'a note sent with a message\n'

    const sent = await callOn(ali3, 'message_agent', {
      agent: pm,
      piece: p1.label,
      text: 'the note is attached',
      resources: [wrote('note.md', content)],
    })
    expect(sent.outcome, JSON.stringify(sent)).toBe('ok')
    const row = store.resourcesOf(p1.piece).find((one) => one.name === 'note.md')
    expect(row, 'the sent file is kept on the piece').toBeDefined()

    const read = await callFull(pm, 'read_document', { resource: row!.resource })
    expect(read.structured.outcome, read.text).toBe('ok')
    expect(textOfTheKeptFile(read.text)).toBe(content)
    expect(read.structured.sha256).toBe(shaOf(content))
  })

  it('find_files goes on to the older files after the conversation holding the last listed file is deleted', async () => {
    const ali = await personOpens('ali')
    const carol = await personOpens('carol')
    const aliRoot = rootLabelOf(ali)

    // Oldest first: two of Ali's, then Carol's, then 24 newer of Ali's — so Carol's file is the 25th
    // newest, the last one a first page lists.
    await keeps(ali, aliRoot, 'old1.md', 'old one\n')
    await keeps(ali, aliRoot, 'old2.md', 'old two\n')
    const boundary = await keeps(carol, rootLabelOf(carol), 'boundary.md', 'carol’s file\n')
    for (let n = 1; n <= 24; n++) {
      const name = `n${String(n).padStart(2, '0')}.md`
      await keeps(ali, aliRoot, name, `content of ${name}\n`)
    }

    const first = await callOn(ali, 'find_files', { where: 'everywhere' })
    const firstNames = (first.files as { name: string }[]).map((one) => one.name)
    expect(firstNames).toHaveLength(25)
    expect(firstNames.at(-1)).toBe('boundary.md')
    expect(first.older).toBe(2)
    expect(first.older_than).toMatch(new RegExp(`^${boundary}@\\d+$`))

    // The person deletes Carol's conversation before Ali asks for the next page.
    await host.close(carol, window)
    await host.archiveConversation(carol)
    expect(await host.deleteConversation(carol, ['records'])).toMatchObject({ done: true })

    // Ali's two older files still exist, and the id the first page gave must still lead to them.
    const next = await callOn(ali, 'find_files', {
      where: 'everywhere',
      older_than: first.older_than,
    })
    expect(next.outcome, JSON.stringify(next)).toBe('ok')
    expect((next.files as { name: string }[]).map((one) => one.name)).toEqual([
      'old2.md',
      'old1.md',
    ])
  })

  it('a find_files search still says where to go on when the last file it looked through is deleted mid-search', async () => {
    const ali = await personOpens('ali')
    const carol = await personOpens('carol')
    const aliRoot = rootLabelOf(ali)

    // Newest first, the first page of the search reads 100 files: the 25th match is the 100th file.
    await keeps(ali, aliRoot, 'older.md', 'rare older\n')
    await keeps(carol, rootLabelOf(carol), 'boundary.md', 'rare carol’s file\n')
    for (let n = 1; n <= 99; n++) {
      const name = `n${String(n).padStart(2, '0')}.md`
      await keeps(ali, aliRoot, name, n % 4 === 0 ? `rare ${name}\n` : `plain ${name}\n`)
    }

    // The person deletes Carol's conversation while the search hands the main process back.
    const operations = (
      host as unknown as {
        keptFiles: { operations: { handBackTheMainProcess: () => Promise<void> } }
      }
    ).keptFiles.operations
    const handBack = operations.handBackTheMainProcess
    let deleted = false
    operations.handBackTheMainProcess = async () => {
      await handBack()
      if (deleted) return
      deleted = true
      await host.close(carol, window)
      await host.archiveConversation(carol)
      expect(await host.deleteConversation(carol, ['records'])).toMatchObject({ done: true })
    }
    let first: Record<string, unknown>
    try {
      first = await callOn(ali, 'find_files', { where: 'everywhere', words: 'rare' })
    } finally {
      operations.handBackTheMainProcess = handBack
    }
    expect(deleted).toBe(true)
    const firstNames = (first.files as { name: string }[]).map((one) => one.name)
    expect(firstNames).toHaveLength(25)
    expect(firstNames.at(-1)).toBe('boundary.md')
    expect(first.older).toBe(1)
    expect(first.older_than).toMatch(/^res_\w+@\d+$/)

    const next = await callOn(ali, 'find_files', {
      where: 'everywhere',
      words: 'rare',
      older_than: first.older_than,
    })
    expect(next.outcome, JSON.stringify(next)).toBe('ok')
    expect((next.files as { name: string }[]).map((one) => one.name)).toEqual(['older.md'])
  })

  it('a file the giver keeps while closing a piece is listed as made by the giver’s profile, not the holder’s', async () => {
    await bringIdentityIntoBeing('ali')
    const pm = await personOpens('pm')
    const p1 = await aGive(pm, 'ali', 'the index', 'index it')
    const ali = p1.agent

    // The giver closes the piece and keeps its ending evidence with it.
    const closed = await callOn(pm, 'update_work', {
      piece: p1.label,
      close: true,
      status: 'not needed any more',
      resources: [wrote('evidence.md', 'why the giver closed it\n')],
    })
    expect(closed.outcome, JSON.stringify(closed)).toBe('ok')
    const kept = store.resourcesOf(p1.piece).find((one) => one.name === 'evidence.md')
    // ⚠️ The premise, off the store: the giver handed it in, and it is kept as made.
    expect(kept?.addedBy).toBe(pm)
    expect(kept?.role).toBe('made')

    // The giver's profile made it; the holder's did not.
    const pms = await callFull(pm, 'list_tasks', { made: true })
    const alis = await callFull(ali, 'list_tasks', { made: true })
    expect({ pm: namesOf(pms.structured.made), ali: namesOf(alis.structured.made) }).toEqual({
      pm: ['evidence.md'],
      ali: [],
    })
  })

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §4 · the bound
  // ───────────────────────────────────────────────────────────────────────────────────────────

  it('the made list holds the newest ten and says how many older ones it leaves out, and the older ones are still on their piece’s record', async () => {
    const ali1 = await personOpens('ali')
    const ali2 = await personOpens('ali')
    const ali3 = await personOpens('ali')
    const aliRoot1 = rootLabelOf(ali1)
    const aliRoot2 = rootLabelOf(ali2)
    const names = Array.from({ length: 12 }, (_, i) => `f${String(i + 1).padStart(2, '0')}.md`)

    // ⚑ Alternating makers, each on its own root, each its own call: file n is newer than file n-1.
    const keepNth = async (n: number): Promise<void> => {
      const name = names[n - 1] as string
      const odd = n % 2 === 1
      await keeps(odd ? ali1 : ali2, odd ? aliRoot1 : aliRoot2, name, `content of ${name}\n`)
    }
    const listedBy = async (): Promise<Answered> => callFull(ali3, 'list_tasks', { made: true })

    for (let n = 1; n <= 10; n++) await keepNth(n)
    const at10 = await listedBy()
    expect(namesOf(at10.structured.made), at10.text).toEqual(
      ['f10', 'f09', 'f08', 'f07', 'f06', 'f05', 'f04', 'f03', 'f02', 'f01'].map((n) => `${n}.md`),
    )
    expect(at10.structured.more).toBe(0)
    expect(at10.text).not.toContain('older')

    await keepNth(11)
    const at11 = await listedBy()
    expect(namesOf(at11.structured.made), at11.text).toEqual(
      ['f11', 'f10', 'f09', 'f08', 'f07', 'f06', 'f05', 'f04', 'f03', 'f02'].map((n) => `${n}.md`),
    )
    expect(at11.structured.more).toBe(1)
    expect(at11.text).toContain('1 older one is not listed')
    expect(at11.text).not.toContain('f01.md')

    await keepNth(12)
    const at12 = await listedBy()
    expect(namesOf(at12.structured.made), at12.text).toEqual(
      ['f12', 'f11', 'f10', 'f09', 'f08', 'f07', 'f06', 'f05', 'f04', 'f03'].map((n) => `${n}.md`),
    )
    expect(at12.structured.more).toBe(2)
    expect(at12.text).toContain('2 older ones are not listed')
    // ⚑ D-037 · the older ones are reached through find_files, or the record of their piece.
    expect(at12.text).toContain(
      'find_files finds them, or list_tasks naming the piece one was kept on',
    )
    for (const left of ['f01.md', 'f02.md']) expect(at12.text).not.toContain(left)

    // ⚑ The older ones are still on their piece's record, which the sentence promises: f01 is on
    // ali1's root, read here by ali3, a conversation that kept none of them.
    const record = await callFull(ali3, 'list_tasks', { piece: aliRoot1 })
    expect(record.structured, record.text).toMatchObject({ outcome: 'ok', root: true })
    const recorded = namesOf(record.structured.resources)
    expect(recorded).toContain('f01.md')
    expect(recorded).toEqual(['f01.md', 'f03.md', 'f05.md', 'f07.md', 'f09.md'])
    const pages = record.structured.pages as { files: { remaining: number; next: string } }
    expect(pages.files).toEqual({ remaining: 1, next: expect.any(String) })
    const rest = await callFull(ali3, 'list_tasks', {
      piece: aliRoot1,
      more: 'files',
      after: pages.files.next,
    })
    expect(rest.structured, rest.text).toMatchObject({ outcome: 'ok', remaining: 0, next: null })
    expect(namesOf(rest.structured.files)).toEqual(['f11.md'])
  })

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §5 · the shapes
  // ───────────────────────────────────────────────────────────────────────────────────────────

  it('made is refused beside a piece and as anything but true or false, false is the board, and a conversation this app can name no profile for lists no files', async () => {
    const ali1 = await personOpens('ali')
    const stray = aStranger('sess_stray_a')
    const aliRoot = rootLabelOf(ali1)
    await keeps(ali1, aliRoot, 'kept.md', 'one file\n')

    const problemsOf = (answer: Record<string, unknown>): string =>
      ((answer.detail as { problems?: string[] } | undefined)?.problems ?? []).join(' | ')

    // ⛔ Each refused shape differs from an accepted one by exactly one argument.
    const beside = await callOn(ali1, 'list_tasks', { made: true, piece: aliRoot })
    expect(beside, JSON.stringify(beside)).toMatchObject({
      outcome: 'refused',
      rail: 'malformed-request',
    })
    expect(problemsOf(beside)).toContain('made and piece cannot be given together')
    for (const [made, kind] of [
      ['yes', 'text'],
      [1, 'a number'],
    ] as const) {
      const refused = await callOn(ali1, 'list_tasks', { made })
      expect(refused, JSON.stringify(made)).toMatchObject({
        outcome: 'refused',
        rail: 'malformed-request',
      })
      expect(problemsOf(refused)).toContain(`made: expected true or false, got ${kind}`)
    }

    // ⚑ The paired positives: `made` alone is a list, `piece` alone is a record, `false` is the board.
    const list = await callOn(ali1, 'list_tasks', { made: true })
    expect(list, JSON.stringify(list)).toMatchObject({ outcome: 'ok', more: 0 })
    expect(namesOf(list.made)).toEqual(['kept.md'])
    const record = await callOn(ali1, 'list_tasks', { piece: aliRoot })
    expect(record, JSON.stringify(record)).toMatchObject({ outcome: 'ok', root: true })
    const board = await callOn(ali1, 'list_tasks', { made: false })
    expect(board, JSON.stringify(board)).toMatchObject({ outcome: 'ok' })
    expect(Array.isArray(board.you_hold)).toBe(true)
    expect(board).not.toHaveProperty('made')

    // ⚠️ A conversation no identity runs under is of no profile, and lists no files — said so, and
    // not as an empty list of a profile that made nothing.
    const strays = await callFull(stray, 'list_tasks', { made: true })
    expect(strays.structured, strays.text).toEqual({ outcome: 'ok', made: [], more: 0 })
    expect(strays.text).toBe(
      'this app cannot name the profile this conversation runs as, so it lists no files',
    )
  })
})
