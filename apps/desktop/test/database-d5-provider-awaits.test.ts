import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { Discovery } from '../src/main/adopt/discovery-types'
import type { UserHomeDiscovery } from '../src/main/adopt/user-homes'
import type { ProviderChildWorkRequest } from '../src/main/providers/transcript-policy'
import { discoverUserHomeSessions } from '../src/main/adopt/user-homes'
import { readLibrary } from '../src/main/library/session-library'
import { readChild } from '../src/main/providers/codex/child-work'

const mocks = vi.hoisted(() => ({ discover: vi.fn(), readChildFile: vi.fn() }))
vi.mock('../src/main/adopt/discover-sessions', () => ({ discoverSessionsIn: mocks.discover }))
vi.mock('../src/main/providers/index', () => ({ providerDefinitions: {} }))
vi.mock('../src/main/child-work-file', () => ({
  readChildFile: mocks.readChildFile,
  MAX_CHILD_WORK_BYTES: 1024,
}))

const roots: string[] = []
afterEach(() => {
  vi.clearAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

it('discovers homes sequentially and retains ordered native identities', async () => {
  const root = mkdtempSync(join(tmpdir(), 'brocrew-d5-homes-'))
  roots.push(root)
  const first = join(root, 'first.jsonl')
  const second = join(root, 'second.jsonl')
  writeFileSync(first, 'one')
  writeFileSync(second, 'second')
  const order: string[] = []
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  mocks.discover.mockImplementation(async (_provider: string, home: string) => {
    order.push(home)
    if (home === 'first-home') await held
    const id = home === 'first-home' ? 'native-first' : 'native-second'
    const path = home === 'first-home' ? first : second
    return {
      found: [
        {
          provider: 'codex',
          sessionId: id,
          cwd: root,
          profileId: 'discarded-profile',
          createdAt: 1,
          updatedAt: 2,
          path,
        },
      ],
      skipped: [{ provider: 'codex', path: home, reason: 'retained reason' }],
    }
  })
  const discovering = discoverUserHomeSessions([
    { provider: 'codex', path: 'first-home' },
    { provider: 'codex', path: 'second-home' },
  ])
  try {
    expect(order).toEqual(['first-home'])
  } finally {
    release()
  }
  const result = await discovering
  expect(order).toEqual(['first-home', 'second-home'])
  expect(
    result.found.map(({ sessionId, profileId, bytes }) => ({ sessionId, profileId, bytes })),
  ).toEqual([
    { sessionId: 'native-first', profileId: null, bytes: 3 },
    { sessionId: 'native-second', profileId: null, bytes: 6 },
  ])
  expect(result.skipped.map(({ path }) => path)).toEqual(['first-home', 'second-home'])
})

it('awaits discovery before descriptions and retains skipped rows', async () => {
  let release!: (value: UserHomeDiscovery) => void
  const discovery = new Promise<UserHomeDiscovery>((resolve) => {
    release = resolve
  })
  const indexedDescriptions = vi.fn(async () => new Map())
  const reading = readLibrary({
    recorded: () => [],
    userHomeSessions: () => discovery,
    indexedDescriptions,
    archivedAt: () => null,
  })
  const skipped: Discovery['skipped'] = [
    {
      provider: 'codex',
      path: 'native-state.sqlite',
      reason: 'its state database could not be read',
    },
  ]
  try {
    await Promise.resolve()
    expect(indexedDescriptions).not.toHaveBeenCalled()
  } finally {
    release({ found: [], skipped })
  }
  const result = await reading
  expect(indexedDescriptions).toHaveBeenCalledTimes(1)
  expect(result.entries).toEqual([])
  expect(result.skipped).toEqual(skipped)
  expect(result.skippedTotal).toBe(1)
})

const childRequest = (
  pathForChild: ProviderChildWorkRequest['pathForChild'],
): ProviderChildWorkRequest => ({
  ref: { provider: 'codex', sessionId: 'parent', cwd: '/owned/project', rotation: 2 },
  updatedAt: 7,
  part: 'transcript',
  agents: ['native-child'],
  taskId: null,
  home: () => '/owned/provider-home',
  pathForChild,
})

it('awaits a child lookup before reporting a missing path', async () => {
  let release!: (value: string | null) => void
  const path = new Promise<string | null>((resolve) => {
    release = resolve
  })
  const pathForChild = vi.fn(() => path)
  const reading = readChild(childRequest(pathForChild))
  try {
    expect(pathForChild).toHaveBeenCalledWith('/owned/provider-home', {
      provider: 'codex',
      sessionId: 'native-child',
      cwd: '/owned/project',
      rotation: 2,
    })
    expect(mocks.readChildFile).not.toHaveBeenCalled()
  } finally {
    release(null)
  }
  expect(await reading).toEqual({ ok: false, reason: 'gone' })
  expect(mocks.readChildFile).not.toHaveBeenCalled()
})

it('preserves a native path lookup rejection without trying to read a transcript', async () => {
  const cause = new Error('native lookup stopped')
  await expect(
    readChild(
      childRequest(async () => {
        throw cause
      }),
    ),
  ).rejects.toBe(cause)
  expect(mocks.readChildFile).not.toHaveBeenCalled()
})
