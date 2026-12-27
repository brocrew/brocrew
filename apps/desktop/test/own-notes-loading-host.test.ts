import { neutralHostDeps, RecordingSink } from './lib/host-fixture'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type StartOptions, type ResumeOptions, type SessionRef } from '@brobot2/runtime'
import { FakeRuntime, FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost, type TestHostDeps as RuntimeHostDeps } from './helpers/test-host'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import {
  profileBundleSpans,
  thisConversationSpans,
  type InstructionContext,
  type ToolsToldInText,
} from '../src/main/runtime/factory-text'
import { toolsToldInTextFor } from '../src/main/runtime/agent-tools'
import { publishProfileBundle } from '../src/main/runtime/profile-bundle'
import { readSessionInstructions } from '../src/main/runtime/instructions'
import { splitOwnNotes } from '../src/shared/own-note-entries'
import { prepareBuiltInSkills, readBuiltInSkills } from '../src/main/skills/prepare-built-in-skills'

// The explicit provider argument is the new composition seam; keep the RED compilable.
const leadFor = thisConversationSpans as (
  context: InstructionContext,
  tools: ToolsToldInText | undefined,
  provider: Provider,
) => ReturnType<typeof thisConversationSpans>
const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
class Window extends RecordingSink {
  override readonly ownerId = 'webContents:1'
}

// The real host, repository, publisher and instruction reader. Only the external providers are
// faked; captures are the start/resume options handed to their runtime boundary.
describe('own notes reach starts and cold resumes from one recorded launch snapshot', () => {
  let root: string
  let cwd: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let buildHost: () => RuntimeHost
  let window: Window
  let counter: number
  let sequence: number
  let sessions: FakeProviderSessions
  let skillPreparation: RuntimeHostDeps['prepareBuiltInSkills']
  let atLaunch: (() => Promise<void>) | undefined
  let options: (StartOptions | ResumeOptions)[]
  let reads: {
    provider: Provider
    context: InstructionContext
    bundle: ReturnType<typeof profileBundleSpans>
    lead: ReturnType<typeof thisConversationSpans>
    read: ReturnType<typeof readSessionInstructions>
  }[]

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'notes-launch-'))
    cwd = join(root, 'project')
    mkdirSync(cwd)
    db = openDatabase(join(root, 'app.sqlite'))
    applyMigrations(db, migrations)
    counter = 1000
    sequence = 0
    sessions = new FakeProviderSessions()
    store = createSessionStore(db, () => counter++)
    options = []
    reads = []
    atLaunch = undefined
    skillPreparation = undefined
    class Runtime extends FakeRuntime {
      override async start(opts: StartOptions): ReturnType<FakeRuntime['start']> {
        options.push(opts)
        if (atLaunch) await atLaunch()
        return super.start(opts)
      }
      override async resume(
        ref: SessionRef,
        opts: ResumeOptions,
      ): ReturnType<FakeRuntime['resume']> {
        options.push(opts)
        if (atLaunch) await atLaunch()
        return super.resume(ref, opts)
      }
    }
    const home = (provider: Provider, profile?: string | null) =>
      join(root, 'homes', profile ?? 'brobot', provider)
    buildHost = () =>
      new RuntimeHost({
        store,
        prepareBuiltInSkills: skillPreparation,
        ...neutralHostDeps(() => root),
        createRuntime: (provider) => new Runtime(provider, { sessions }),
        prepareProviderHome: (provider, profile) => {
          const value = home(provider, profile)
          mkdirSync(value, { recursive: true })
          return value
        },
        providerHomePath: home,
        resolveCwd: (id, requested) => resolveSessionCwd(root, id, requested),
        newSessionId: () => `launch-${++sequence}`,
        now: () => counter++,
        readProviderConfig: (_provider, path) => ({
          home: path,
          homeEnv: 'CODEX_HOME',
          model: 'm',
          authNote: null,
          files: [],
        }),
        readInstructions: (provider, cwd, providerHome, context) => {
          const bundle = profileBundleSpans(context, provider)
          const lead = leadFor(context, toolsToldInTextFor(provider), provider)
          const published = publishProfileBundle(provider, providerHome, bundle.text)
          const read = readSessionInstructions({
            provider,
            cwd,
            providerHome,
            home: root,
            bundle: published,
            bundleComposed: bundle,
            thisConversation: lead,
          })
          reads.push({ provider, context, bundle, lead, read })
          return {
            instructions: read.instructions,
            systemHint: read.systemHint ?? undefined,
            ...(read.firstTurnLead === null ? {} : { firstTurnLead: read.firstTurnLead }),
            memoryLoaded: read.memoryLoaded,
            profileFile: read.profileFile,
            context,
          }
        },
      })
    host = buildHost()
    window = new Window()
  })
  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  // Finish the fake turn without a permission card; these cases test loading and lead retention.
  const start = async (provider: Provider, profileId = 'lark') =>
    (
      await host.createSession(
        { provider, profileId, cwd, approvalMode: 'auto', model: `fake-${provider}-a` },
        window,
      )
    ).sessionId
  /** Sets the profile's one note; empty text removes it. */
  const save = async (profile: string, text: string, expectedVersion = 0) => {
    const held = store.currentOwnNotesOf(profile)?.notes.find((note) => note.text !== null)
    const result = await host.saveOwnNotes(
      profile,
      {
        expectedVersion,
        noteId: held?.id ?? null,
        title: 'Notes',
        text: text === '' ? null : text,
        why: 'Keep this standing wish.',
      },
      window,
    )
    expect(result).not.toBeNull()
    return result
  }
  const launches = (id: string) =>
    store.events(id).flatMap(({ event }) => (event.type === 'launched' ? [event] : []))
  const turns = (id: string) =>
    store.events(id).flatMap(({ event }) => (event.type === 'user_turn' ? [event] : []))

  it.each(['claude', 'codex'] as const)(
    'the Skills launch callback obeys the stored grant at %s start and resume',
    async (provider) => {
      const production: NonNullable<RuntimeHostDeps['prepareBuiltInSkills']> = (input) =>
        prepareBuiltInSkills({
          ...input,
          managedRoot: join(root, 'homes'),
          shipped: () =>
            readBuiltInSkills(resolve(import.meta.dirname, '../resources/built-in-skills')),
        })
      const seed = await start(provider)
      await host.close(seed, window)
      const names: string[][] = []
      skillPreparation = async (input) => {
        const prepared = await production(input)
        names.push(prepared.context.skills.map((one) => one.name.replace(/^brobot:/, '')))
        return prepared
      }
      await host.closeAll()
      host = buildHost()
      const me = await start(provider)
      expect(names).toHaveLength(1)
      expect(names.at(-1)).toContain('build-a-team')
      expect(names.at(-1)).toContain('add-a-capability')
      await host.close(me, window)
      await host.resumeSession(me, window)
      expect(names.at(-1)).toContain('build-a-team')
      expect(names.at(-1)).toContain('add-a-capability')
    },
  )

  it('reads a legacy launch without a notes version and keeps an explicit version zero', async () => {
    const me = await start('claude')
    await host.close(me, window)
    const given = launches(me).at(-1)?.given
    expect(given).toBeDefined()
    if (given === undefined) throw new Error('Missing fixture launch')
    expect(given.ownNotesVersion).toBe(0)
    expect((await host.whatThisAgentWasGiven(me)).ownNotesVersion).toBe(0)
    const legacy = { ...given }
    delete legacy.ownNotesVersion
    store.append(me, store.nextOrdinal(me), { type: 'launched', given: legacy }, counter++)
    expect(await host.whatThisAgentWasGiven(me)).not.toHaveProperty('ownNotesVersion')
  })

  it.each(['claude', 'codex'] as const)(
    'records the original notes at launch and delivers later edits and clears once on %s',
    async (provider) => {
      const seed = await start(provider)
      await host.close(seed, window)
      expect(
        await host.instructAgent('lark', 'Standing wishes stay first.', undefined, window),
      ).not.toBeNull()
      await save('lark', 'First page.')
      const me = await start(provider)
      const first = reads.at(-1)!
      expect(first.context).toMatchObject({ ownNotes: { version: 1, text: 'First page.' } })
      expect(launches(me).at(-1)?.given).toMatchObject({ ownNotesVersion: 1 })
      const initiallySent =
        provider === 'claude' ? options.at(-1)?.systemHint : first.read.firstTurnLead
      expect(initiallySent).toContain('> First page.')
      expect(provider === 'claude' ? first.lead.text : first.bundle.text).not.toContain(
        '## Your own notes',
      )
      if (provider === 'claude')
        expect(initiallySent!.indexOf('Standing wishes stay first.')).toBeLessThan(
          initiallySent!.indexOf('## Your own notes'),
        )
      else expect(options.at(-1)?.systemHint).toBeUndefined()
      await save('lark', 'Second page.', 1)
      expect(first.context).toMatchObject({ ownNotes: { version: 1, text: 'First page.' } })
      await host.send(me, 'Read your standing context.', window)
      await vi.waitFor(() => expect(turns(me)).toHaveLength(1))
      await vi.waitFor(() =>
        expect(store.events(me).some(({ event }) => event.type === 'turn')).toBe(true),
      )
      const updated = turns(me)[0]?.sent
      if (provider === 'codex') expect(updated).toContain('> First page.')
      expect(updated).toContain('Your own note “Notes” (changed at')
      expect(updated).toContain('Second page.')
      expect(updated).not.toContain('> Second page.')

      await host.close(me, window)
      await host.resumeSession(me, window)
      const resumed = reads.at(-1)!
      expect(resumed.context).toMatchObject({ ownNotes: { version: 2, text: 'Second page.' } })
      expect(launches(me).at(-1)?.given).toMatchObject({ ownNotesVersion: 1 })
      expect(launches(me).at(-1)?.promptStart).toEqual({ from: expect.any(Number) })
      if (provider === 'claude') expect(options.at(-1)?.systemHint).toBe(initiallySent)
      await host.send(me, 'Continue with the current notes.', window)
      await vi.waitFor(() => expect(turns(me)).toHaveLength(2))
      expect(turns(me)[1]?.lead).toBeUndefined()
      expect(turns(me)[1]?.sent).not.toContain('Second page.')
      expect(turns(me)[1]?.sent).not.toContain('## The brobot tools')
      await vi.waitFor(() =>
        expect(store.events(me).filter(({ event }) => event.type === 'turn')).toHaveLength(2),
      )
      await save('lark', '', 2)
      await host.close(me, window)
      await host.resumeSession(me, window)
      const clear = reads.at(-1)!
      expect(clear.context).toMatchObject({ ownNotes: { version: 3, text: '' } })
      expect(launches(me).at(-1)?.given).toMatchObject({ ownNotesVersion: 1 })
      expect(launches(me).at(-1)?.promptStart).toEqual({ from: expect.any(Number) })
      if (provider === 'claude') expect(options.at(-1)?.systemHint).toBe(initiallySent)
      await host.send(me, 'Continue after clearing the page.', window)
      await vi.waitFor(() => expect(turns(me)).toHaveLength(3))
      expect(turns(me)[2]?.lead).toBeUndefined()
      expect(turns(me)[2]?.sent).toContain('Your own note “Notes” (changed at')
      expect(turns(me)[2]?.sent).toContain('This note was removed.')
      expect(turns(me)[2]?.sent).not.toContain('Second page.')
      expect(turns(me)[2]?.sent).not.toContain('## The brobot tools')
    },
  )

  it.each(['claude', 'codex'] as const)(
    'keeps a note with headings and an open code block as written, and the notes after it whole, on %s',
    async (provider) => {
      const seed = await start(provider)
      await host.close(seed, window)
      const odd = '## Not a note\n```\nopen'
      const note = (expectedVersion: number, title: string, text: string) =>
        host.saveOwnNotes(
          'lark',
          { expectedVersion, noteId: null, title, text, why: 'Fixture.' },
          window,
        )
      expect(await note(0, 'Odd', odd)).not.toBeNull()
      expect(await note(1, 'After', 'Still its own note.')).not.toBeNull()
      const me = await start(provider)
      expect(me).toBeTruthy()
      const read = reads.at(-1)!
      const page = (read.context.ownNotes as { text: string }).text
      expect(splitOwnNotes(page)).toEqual([
        { title: 'Odd', text: '### Not a note\n```\nopen\n```' },
        { title: 'After', text: 'Still its own note.' },
      ])
      const sent = provider === 'claude' ? options.at(-1)?.systemHint : read.read.firstTurnLead
      expect(sent).toContain('> ### Not a note')
      expect(sent).toContain('> ## After\n> Still its own note.')
      expect(store.ownNotesOf('lark')!.notes.map(({ title, text }) => ({ title, text }))).toEqual([
        { title: 'Odd', text: odd },
        { title: 'After', text: 'Still its own note.' },
      ])
      // A later turn quotes the changed note the same way, so the update after it stays whole.
      const id = store.ownNotesOf('lark')!.notes[0]!.id
      const edited = `${odd}\nmore`
      expect(
        await host.saveOwnNotes(
          'lark',
          { expectedVersion: 2, noteId: id, title: 'Odd', text: edited, why: 'Fixture.' },
          window,
        ),
      ).not.toBeNull()
      await host.send(me, 'Read your notes.', window)
      await vi.waitFor(() => expect(turns(me)).toHaveLength(1))
      const update = turns(me)[0]!.sent
      expect(update).toContain('Your own note “Odd” (changed at')
      expect(update).toContain('## Odd\n### Not a note\n```\nopen\nmore\n```')
      expect(store.ownNotesOf('lark')!.notes[0]!.text).toBe(edited)
    },
  )

  it.each(['claude', 'codex'] as const)(
    'records the version actually read when another conversation writes during %s start',
    async (provider) => {
      const seed = await start(provider)
      await host.close(seed, window)
      await save('lark', 'Read before the race.')
      atLaunch = async () => {
        atLaunch = undefined
        await save('lark', 'Written during launch.', 1)
      }
      const me = await start(provider)
      expect(store.currentOwnNotesOf('lark')?.current?.version).toBe(2)
      expect(reads.at(-1)?.context).toMatchObject({
        ownNotes: { version: 1, text: 'Read before the race.' },
      })
      expect(launches(me).at(-1)?.given).toMatchObject({ ownNotesVersion: 1 })
      expect(
        provider === 'claude' ? options.at(-1)?.systemHint : reads.at(-1)?.read.firstTurnLead,
      ).toContain('> Read before the race.')
    },
  )

  it.each(['claude', 'codex'] as const)(
    'does not compose another profile page into %s instructions',
    async (provider) => {
      const other = await start(provider, 'wren')
      await host.close(other, window)
      await save('wren', 'Other role only.')
      const me = await start(provider, 'lark')
      const read = reads.at(-1)!
      expect(read.context).toMatchObject({ ownNotes: { version: 0, text: '' } })
      expect(JSON.stringify(read)).not.toContain('Other role only.')
      expect(launches(me).at(-1)?.given).toMatchObject({ ownNotesVersion: 0 })
    },
  )

  it.each(['claude', 'codex'] as const)(
    'saves what %s already knows only with a message that changed it, and finds it again',
    async (provider) => {
      const seed = await start(provider)
      await host.close(seed, window)
      await save('lark', 'First page.')
      const me = await start(provider)
      const session = () => host['slots'].get(me)!.session!
      const known = () => session().turnBlockSnapshot.promptUpdates
      const send = async (words: string) => {
        const before = turns(me).length
        await host.send(me, words, window)
        await vi.waitFor(() => expect(turns(me)).toHaveLength(before + 1))
        await vi.waitFor(() =>
          expect(store.events(me).filter(({ event }) => event.type === 'turn')).toHaveLength(
            before + 1,
          ),
        )
        return turns(me).at(-1)!.promptUpdates
      }
      /** Quits and starts again: what it knows is read from its record. */
      const restarts = async () => {
        const before = known()
        await host.closeAll()
        host = buildHost()
        await host.resumeSession(me, window)
        expect(known()).not.toBe(before)
        expect(known()).toEqual(before)
      }
      const note = `note:${store.ownNotesOf('lark')!.notes[0]!.id}`

      expect(await send('One.')).toMatchObject({ 'note:': 'seen', [note]: '1' })
      expect(await send('Two, and nothing changed.')).toBeUndefined()
      expect(await send('Three, and nothing changed.')).toBeUndefined()
      await restarts()
      expect(await send('Four, after the restart.')).toBeUndefined()

      await save('lark', 'Second page.', 1)
      expect(await send('Five, with the note changed.')).toMatchObject({ [note]: '2' })
      expect(await send('Six, and nothing changed.')).toBeUndefined()
      await restarts()
      expect(known()).toMatchObject({ [note]: '2' })

      // A compaction may take what a message told it, so it knows its start again and no more.
      ;(session().handle as FakeSessionHandle).simulateCompaction()
      await vi.waitFor(() => expect(known()).toMatchObject({ [note]: '1' }))
      expect(await send('Seven, after the compaction.')).toMatchObject({ [note]: '2' })
      expect(turns(me).at(-1)!.sent).toContain('Second page.')
      expect(await send('Eight, and nothing changed.')).toBeUndefined()
      await restarts()
      expect(known()).toMatchObject({ [note]: '2' })

      expect(await send('Nine, and nothing changed.')).toBeUndefined()

      // Idle past the provider's cache, it opens with a new start, which is newer than the list
      // last saved: what that start says counts.
      await save('lark', 'Third page.', 2)
      await host.closeAll()
      counter += 2 * 60 * 60 * 1000
      host = buildHost()
      await host.resumeSession(me, window)
      expect(launches(me).at(-1)?.promptStart).not.toHaveProperty('from')
      expect(known()).toMatchObject({ [note]: '3' })
      expect(await send('Ten, after the new start.')).toBeUndefined()
      await restarts()
      expect(known()).toMatchObject({ [note]: '3' })
      expect(await send('Eleven, and nothing changed.')).toBeUndefined()
      expect(turns(me).at(-1)!.sent).not.toContain('Third page.')
    },
  )
})
