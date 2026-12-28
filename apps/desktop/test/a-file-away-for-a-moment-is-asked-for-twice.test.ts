import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as after } from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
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

it('an open one is still what was read once it is back, and gone when it stays away', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'away for a moment '))
  const path = join(folder, 'menu.md')
  const documents = new PersonDocuments({
    store: () => ({ find: () => ({ id, path, connection: null, title: 'Menu' }) }),
    now: () => 1,
  } as unknown as ConstructorParameters<typeof PersonDocuments>[0])
  writeFileSync(path, '# Weekend menu')
  const before = await documents.now(id)
  renameSync(path, `${path}.new`)
  const meanwhile = documents.now(id)
  await after(150)
  renameSync(`${path}.new`, path)
  expect(await meanwhile).toEqual(before)
  rmSync(folder, { recursive: true })
  expect(await documents.now(id)).toEqual(GONE)
})
