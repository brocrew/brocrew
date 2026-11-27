import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost, RuntimeEventSink } from '../src/main/runtime/runtime-host'
import type { SkillsRequest, SkillsWindow } from '../src/shared/skills-window'

function sink(person: boolean): RuntimeEventSink {
  return {
    ownerId: person ? 'webContents:fictional' : 'agent:fictional',
    alive: true,
    aPersonIsBehindIt: person,
    send: () => {},
    sendLiveness: () => {},
  }
}
function host(run: SkillsWindow): RuntimeHost {
  return { closing: false, skillsForAPerson: run } as unknown as RuntimeHost
}

it.each<SkillsRequest>([
  { operation: 'shared-list' },
  { operation: 'profile-list', profileId: 'recipe-reviewer' },
  { operation: 'shared-toggle', folder: 'recipe-check', enabled: false },
])('routes the colleague %j operation and returns the service answer', async (request) => {
  const reply = { operation: 'refused', reason: 'source-unavailable' } as const
  const run = vi.fn<SkillsWindow>().mockResolvedValue(reply)
  await expect(
    executeRuntimeCommand(host(run), sink(false), { kind: 'skills', request }),
  ).resolves.toBe(reply)
  expect(run).toHaveBeenCalledTimes(1)
  expect(run).toHaveBeenCalledWith(request)
})

it('refuses writes and imports during quit before calling the service', async () => {
  const run = vi.fn<SkillsWindow>()
  const quitting = { closing: true, skillsForAPerson: run } as unknown as RuntimeHost
  await expect(
    executeRuntimeCommand(quitting, sink(true), {
      kind: 'skills',
      request: { operation: 'shared-toggle', folder: 'recipe-check', enabled: true },
    }),
  ).rejects.toThrow()
  expect(run).not.toHaveBeenCalled()
})

it('strictly refuses undeclared fields and oversized editor payloads at the wire', async () => {
  const run = vi.fn<SkillsWindow>()
  for (const request of [
    { operation: 'shared-list', notDeclared: true },
    { operation: 'shared-toggle', folder: 'x'.repeat(257), enabled: true },
  ])
    await expect(
      executeRuntimeCommand(host(run), sink(true), { kind: 'skills', request }),
    ).rejects.toThrow('invalid runtime command')
  expect(run).not.toHaveBeenCalled()
})
