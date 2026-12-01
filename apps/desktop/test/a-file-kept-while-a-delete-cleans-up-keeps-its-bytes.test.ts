import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { acceptedGive, aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { resourcesRoot } from '../src/main/resources/resources'
import { removal } from './helpers/held-removal'

// Holds the delete's file removal, so the test can act between the records' commit and the removal.
vi.mock('../src/main/conversation-files', async (importOriginal) =>
  (await import('./helpers/held-removal')).withRemovalsHeld(importOriginal),
)

const NOTES = '# Fictional notes\n\nThe same words in two conversations.\n'
const SHA = createHash('sha256').update(NOTES).digest('hex')

/** A file kept while a delete is still removing the files its records named keeps its bytes. */
describe('a file kept while a delete cleans up keeps its bytes', () => {
  let world: AServiceWorld
  let host: RuntimeHost
  let gone: string
  let stays: string

  const loopTurns = async (n = 3) => {
    for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve))
  }
  const keep = (conversation: string) =>
    host.updateWork(
      {
        piece: null,
        title: null,
        status: null,
        on: null,
        brief: null,
        close: false,
        resources: ['notes.md'],
      },
      { ownerId: agentCallerId(conversation) },
    )
  /** Deletes `gone` and stops just after its records are gone, before its files are removed. */
  const deleteUpToTheCleanup = async () => {
    await host.close(gone, world.window)
    await loopTurns()
    let release!: () => void
    removal.held = new Promise<void>((resolve) => (release = resolve))
    const deleting = host.deleteConversation(gone, ['records'], world.window)
    await vi.waitFor(() => expect(removal.started).toBeGreaterThan(0))
    // The records are gone, so nothing names gone's copy of the notes any more.
    expect(world.store.recordedOne(gone)).toBeNull()
    return async () => {
      release()
      expect(await deleting).toMatchObject({ done: true })
    }
  }

  beforeEach(async () => {
    removal.held = null
    removal.started = 0
    world = aServiceWorld()
    world.anAgent('source', 'normal')
    world.anAgent('target', 'normal')
    host = world.aHost()
    gone = await world.aPersonOpens(host, 'source')
    stays = await world.aPersonOpens(host, 'target')
    writeFileSync(join(world.folder, 'notes.md'), NOTES)
    // The conversation about to be deleted kept the notes on its work.
    expect(await keep(gone)).toMatchObject({ ok: true })
    expect(existsSync(join(resourcesRoot(world.folder), SHA, 'notes.md'))).toBe(true)
  })
  afterEach(async () => world.cleanUp())

  it('a file update_work keeps during the cleanup can still be read', async () => {
    const finish = await deleteUpToTheCleanup()
    // Another conversation keeps the same notes, by the same name, on its own work.
    expect(await keep(stays)).toMatchObject({ ok: true })
    const kept = world.store.resourcesOf(world.store.rootOf(stays)!.piece)
    expect(kept.map((row) => [row.name, row.sha256])).toEqual([['notes.md', SHA]])
    await finish()
    // Its row is still there, and so must be the bytes it names.
    expect(world.store.resourcesOf(world.store.rootOf(stays)!.piece)).toHaveLength(1)
    expect(existsSync(join(resourcesRoot(world.folder), SHA, 'notes.md'))).toBe(true)
  })

  it('a file message_agent sends during the cleanup can still be read', async () => {
    const finish = await deleteUpToTheCleanup()
    // Another conversation sends the same notes, by the same name, about its own work.
    const sent = await host.prepareFilesForSend(
      stays,
      ['notes.md'],
      world.store.rootOf(stays)!.piece,
    )
    if (!sent.ok) throw new Error(JSON.stringify(sent))
    const resource = sent.files[0]
    if (resource === undefined || !('resource' in resource)) throw new Error(JSON.stringify(sent))
    const row = world.store.resource(resource.resource)
    expect(row).toMatchObject({ name: 'notes.md' })
    await finish()
    // Its row is still there, and so must be the bytes it names.
    expect(world.store.resource(resource.resource)).not.toBeNull()
    expect(existsSync(join(resourcesRoot(world.folder), row!.sha256, 'notes.md'))).toBe(true)
  })

  it('a file give_work hands over while it waits its turn can still be read', async () => {
    const worker = await world.aPersonOpens(host, 'target')
    await host.close(worker, world.window)
    await loopTurns()
    const to = host.addressOf(worker)
    const finish = await deleteUpToTheCleanup()
    // An earlier give starts the stopped conversation again, and its start is held.
    const resumes = world.resumesAsked
    let resume!: () => void
    world.resumesWait = new Promise<void>((resolve) => (resume = resolve))
    const earlier = world.gives(host, stays, 'target', { to, title: 'Book the room' })
    await vi.waitFor(() => expect(world.resumesAsked).toBeGreaterThan(resumes))
    // The next give hands over the same notes, by the same name, and waits behind the first.
    const giving = world.gives(host, stays, 'target', {
      to,
      title: 'Read the notes',
      resources: ['notes.md'],
    })
    await loopTurns()
    expect(world.store.piecesGivenBy(stays).map((piece) => piece.title)).toEqual(['Book the room'])
    await finish()
    world.resumesWait = null
    resume()
    expect(await earlier).toMatchObject({ ok: true })
    const given = acceptedGive(await giving)
    const input = given.inputs[0]
    if (input === undefined) throw new Error(JSON.stringify(given))
    const row = world.store.resource(input.resource)
    expect(row).toMatchObject({ name: 'notes.md' })
    // Its row is there, and so must be the bytes it names.
    expect(existsSync(join(resourcesRoot(world.folder), row!.sha256, 'notes.md'))).toBe(true)
  })
})
