import { ReadinessWire as Wire } from './fixtures/readiness-wire'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CodexRuntime } from '../src/codex/codex-runtime'
import {
  withManagedPluginAttachments,
  type ManagedPluginAttachment,
} from '../src/managed-plugin-session'
import type { RuntimeEvent, SessionHandle } from '../src/index'

const route = { name: 'plugin-fern', url: 'http://127.0.0.1:8123/mcp', capability: 'a'.repeat(64) }
const folders: string[] = []
const handles: SessionHandle[] = []
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.close()
  vi.useRealTimers()
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})
function home() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fictional-plugin-readiness-')))
  folders.push(root)
  const providerHome = join(root, 'home')
  mkdirSync(providerHome)
  return { providerHome, cwd: root }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((ready) => {
    resolve = ready
  })
  return { promise, resolve }
}
const ready = (name = route.name) => ({
  data: [{ name, runtimeStatus: 'connected', toolsError: null, tools: { echo: {} } }],
})
const tick = () => vi.advanceTimersByTimeAsync(0)

async function start(managedPluginMcp: readonly (typeof route & { retained?: true })[]) {
  const location = home(),
    wire = new Wire(location, ready)
  const runtime = new CodexRuntime(() => wire)
  const handle = await runtime.start({ ...location, managedPluginMcp })
  handles.push(handle)
  const events: RuntimeEvent[] = []
  void (async () => {
    for await (const event of handle.events()) events.push(event)
  })()
  return { wire, handle, events }
}

const configured = (wire: Wire) =>
  JSON.stringify(wire.requests.find((one) => one.method === 'thread/start')?.params)

it('a route kept while its plugin is starting is configured but never awaited before a turn', async () => {
  const kept = { ...route, name: 'plugin-aster', retained: true as const }
  const { wire, handle } = await start([kept])
  wire.discovery = () => new Promise<unknown>(() => {})
  expect(configured(wire)).toContain('plugin-aster')
  await handle.send('fictional words')
  await tick()
  expect(wire.catalogsAtTurns).toHaveLength(1)
  expect(wire.requests.some((one) => one.method === 'mcpServerStatus/list')).toBe(false)
})

it('a served route beside a kept one is the only one awaited, and the turn waits for it', async () => {
  const kept = { ...route, name: 'plugin-aster', retained: true as const }
  const { wire, handle } = await start([route, kept])
  expect(configured(wire)).toContain('plugin-aster')
  expect(configured(wire)).toContain(route.name)
  const asked: unknown[] = []
  const reply = deferred<unknown>()
  wire.discovery = (params) => {
    asked.push(params)
    return reply.promise
  }
  await handle.send('fictional words')
  await tick()
  expect(asked).toEqual([
    { threadId: 'fictional-thread', serverName: route.name, detail: 'toolsAndAuthOnly' },
  ])
  expect(wire.catalogsAtTurns).toHaveLength(0)
  reply.resolve(ready(route.name))
  await tick()
  expect(wire.catalogsAtTurns).toHaveLength(1)
  expect(JSON.stringify(asked)).not.toContain('plugin-aster')
})

it('a route served at launch that turns pending on the same handle stays configured and is no longer awaited', async () => {
  const location = home()
  const wire = new Wire(location, ready)
  const fern = { ...route, pluginId: 'fern' }
  let reply: ManagedPluginAttachment = {
    revision: 'served',
    servers: [fern],
    plugins: { pending: [], none: [], unknown: false },
  }
  const handle = await withManagedPluginAttachments(new CodexRuntime(() => wire), {
    read: async () => reply,
    close: async () => {},
  }).start(location)
  handles.push(handle)
  const saved = handle.ref
  await handle.send('fictional first words')
  await tick()
  expect(wire.catalogsAtTurns).toHaveLength(1)
  wire.finish()
  await tick()
  reply = {
    revision: 'starting',
    servers: [],
    plugins: { pending: ['fern'], none: [], unknown: false },
  }
  wire.discovery = async () => ({
    data: [{ name: route.name, runtimeStatus: 'starting', toolsError: null }],
  })
  const before = wire.requests.length
  await handle.send('fictional later words')
  await tick()
  expect(wire.catalogsAtTurns).toHaveLength(2)
  // One health read of the configured set before the turn; no wait on the starting route.
  expect(
    wire.requests.slice(before).filter((one) => one.method === 'mcpServerStatus/list'),
  ).toHaveLength(1)
  expect(configured(wire)).toContain(route.name)
  wire.finish()
  await tick()

  // Served again: the health read says nothing certain, and the turn waits for the route.
  reply = {
    revision: 'served-again',
    servers: [fern],
    plugins: { pending: [], none: [], unknown: false },
  }
  const held = deferred<unknown>()
  const asked: unknown[] = []
  wire.discovery = (params) => {
    asked.push(params)
    return asked.length === 1
      ? Promise.resolve({
          data: [{ name: route.name, runtimeStatus: 'starting', toolsError: null }],
        })
      : held.promise
  }
  await handle.send('fictional words once it is back')
  await tick()
  // The health read, then the turn's own discovery of the served route, both scoped to it.
  const scoped = {
    threadId: 'fictional-thread',
    serverName: route.name,
    detail: 'toolsAndAuthOnly',
  }
  expect(asked).toEqual([scoped, scoped])
  expect(wire.catalogsAtTurns).toHaveLength(2)
  held.resolve(ready(route.name))
  await tick()
  expect(wire.catalogsAtTurns).toHaveLength(3)
  expect(wire.requests.filter((one) => one.method === 'thread/start')).toHaveLength(1)
  expect(wire.requests.filter((one) => one.method === 'thread/resume')).toHaveLength(0)
  expect(handle.ref).toEqual(saved)
})
