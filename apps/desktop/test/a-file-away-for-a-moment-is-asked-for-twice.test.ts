import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as after } from 'node:timers/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { PersonDocuments } from '../src/main/runtime/person-documents'
import type { RuntimeEventSink, RuntimeHost } from '../src/main/runtime/runtime-host'

/** A file that is written anew is away for a moment. Every press on one goes through these. */

const GONE = { ok: false, reason: 'gone' } as const
const id = 'doc_menu'
const press = { sessionId: null, text: '/fictional/menu.md' }
const PRESSES: readonly { command: Record<string, unknown>; at: string }[] = [
  { command: { kind: 'readResource', resourceId: id }, at: 'read' },
  { command: { kind: 'drawResource', resourceId: id }, at: 'draw' },
  { command: { kind: 'revealResource', resourceId: id }, at: 'reveal' },
  { command: { kind: 'openDocument', id }, at: 'openDocument' },
  { command: { kind: 'openMessagePath', ...press }, at: 'openMessagePath' },
  { command: { kind: 'revealMessagePath', ...press }, at: 'revealMessagePath' },
]

it.each(PRESSES)('$command.kind', async ({ command, at }) => {
  const there = { ok: true }
  const door = vi.fn(async (): Promise<object> => there)
  const host = { personDocuments: { [at]: door }, [at]: door } as unknown as RuntimeHost
  const said = () => executeRuntimeCommand(host, {} as RuntimeEventSink, command)

  expect(await said()).toBe(there)
  expect(door).toHaveBeenCalledTimes(1)
  door.mockResolvedValueOnce(GONE)
  expect(await said()).toBe(there)
  expect(door).toHaveBeenCalledTimes(3)
  door.mockResolvedValueOnce(GONE).mockResolvedValueOnce(GONE)
  expect(await said()).toBe(GONE)
  const away = { ok: false, reason: 'server-unavailable' }
  door.mockClear().mockResolvedValueOnce(away)
  expect(await said()).toBe(away)
  expect(door).toHaveBeenCalledTimes(1)
})

let folder: string
beforeEach(() => (folder = mkdtempSync(join(tmpdir(), 'away for a moment '))))
afterEach(() => rmSync(folder, { recursive: true, force: true }))

/** The list over made-up files, and what a test does to them. */
function files(...names: string[]) {
  const path = (name: string) => join(folder, `${name}.md`)
  const row = { connection: null, title: 'Weekend menu', about: null, addedAt: 1 }
  const rows = names.map((name) => ({ ...row, id: name, path: path(name) }))
  const documents = new PersonDocuments({
    store: () => ({ all: () => [...rows], shown: () => [] }),
  } as unknown as ConstructorParameters<typeof PersonDocuments>[0])
  return {
    listed: async () => (await documents.list()).map((one) => one.id).sort(),
    add: (name: string) => rows.push({ ...row, id: name, path: path(name) }),
    save: (name: string) => writeFileSync(path(name), '# Weekend menu'),
    away: (name: string) => renameSync(path(name), `${path(name)}.new`),
    back: (name: string) => renameSync(`${path(name)}.new`, path(name)),
  }
}

it('the list of files keeps one that is written anew, and lets go of one that was deleted', async () => {
  const { listed, save, away, back } = files('menu', 'never')
  save('menu')
  expect(await listed()).toEqual(['menu'])

  away('menu')
  const meanwhile = listed()
  await after(150)
  back('menu')
  expect(await meanwhile).toEqual(['menu'])

  away('menu')
  expect(await listed()).toEqual([])
  // One that is known to be gone holds up no further list.
  const at = performance.now()
  expect(await listed()).toEqual([])
  expect(performance.now() - at).toBeLessThan(400)
})

it('one that is away only as another one is looked for again keeps its place', async () => {
  const { listed, save, away } = files('deleted', 'menu')
  save('deleted')
  save('menu')
  await listed()
  away('deleted')
  const meanwhile = listed()
  await after(150)
  away('menu')
  expect(await meanwhile).toEqual(['menu'])
})

it('a list that ends late forgets nothing a newer one has found', async () => {
  const { listed, add, save, away, back } = files('menu')
  save('menu')
  await listed()
  away('menu')
  const older = listed()
  await after(100)
  back('menu')
  add('photos')
  save('photos')
  expect(await listed()).toEqual(['menu', 'photos'])
  await older
  away('photos')
  const meanwhile = listed()
  await after(150)
  back('photos')
  expect(await meanwhile).toEqual(['menu', 'photos'])
})

it('a list that ends late forgets no file that a newer one has found again', async () => {
  const { listed, save, away, back } = files('menu')
  save('menu')
  await listed()
  away('menu')
  const older = listed()
  await after(100)
  back('menu')
  expect(await listed()).toEqual(['menu'])
  away('menu')
  expect(await older).toEqual([])
  const meanwhile = listed()
  await after(150)
  back('menu')
  expect(await meanwhile).toEqual(['menu'])
})

it('a file that is back counts again, also where another list has let go of it meanwhile', async () => {
  const { listed, save, away, back } = files('menu')
  save('menu')
  await listed()
  away('menu')
  const first = listed()
  await after(200)
  const second = listed()
  expect(await first).toEqual([])
  back('menu')
  expect(await second).toEqual(['menu'])
  away('menu')
  const meanwhile = listed()
  await after(150)
  back('menu')
  expect(await meanwhile).toEqual(['menu'])
})
