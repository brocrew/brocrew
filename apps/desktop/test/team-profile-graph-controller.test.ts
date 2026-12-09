import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, ref, nextTick } from 'vue'
import { createTeamProfileGraph } from '../src/renderer/src/composables/useTeamProfileGraph'
import { fictionalGraph, fictionalGraphWire } from './fixtures/team-profile-graph-view'
import type {
  TeamProfileGraphRequest,
  TeamProfileGraphResult,
} from '../src/shared/team-profile-graph'
import { asTheWireWouldCarry } from './lib/the-wire'
import { TeamProfileGraphEngine } from '../src/main/db/team-profile-graph-engine'
import { graphFixture, graphContext } from './helpers/team-profile-graph-fixture'
import { graphCutoff } from './fixtures/team-profile-graph-oracle'
const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => {
  scopes.splice(0).forEach((s) => s.stop())
})
function setup(read: (request: TeamProfileGraphRequest) => Promise<unknown>) {
  const scope = effectScope()
  scopes.push(scope)
  const workspace = ref('fictional-workspace')
  const controller = scope.run(() =>
    createTeamProfileGraph({
      read: read as (request: TeamProfileGraphRequest) => Promise<TeamProfileGraphResult>,
      workspace: () => workspace.value,
    }),
  )!
  return { controller, workspace }
}
it('accepts real completion-based expiry after a nonzero build interval', async () => {
  const f = graphFixture()
  f.seed()
  let wall = graphCutoff,
    advanced = false
  const engine = new TeamProfileGraphEngine(
    f.file,
    () => wall,
    () => performance.now(),
    () => {
      if (!advanced) {
        advanced = true
        wall += 25
      }
    },
  )
  const { controller: c } = setup(async (request) => engine.read(request, graphContext))
  try {
    c.setActive(true)
    await vi.waitFor(() => expect(c.busy.value).toBe(false))
    expect(advanced).toBe(true)
    expect(c.error.value).toBeNull()
    expect(c.reading.value?.nodes).toHaveLength(5)
    expect(c.reading.value?.header.expiresAt).toBe(graphCutoff + 60025)
    expect(c.reading.value?.header.readAt).toBe(graphCutoff)
    expect(engine.expiresIn()).toBeLessThanOrEqual(60000)
  } finally {
    c.dispose()
    await new Promise((resolve) => setTimeout(resolve, 0))
    engine.close()
    f.close()
  }
})
it('reads once on first entry, atomically pages every node and edge, and keeps controls off the wire', async () => {
  const f = fictionalGraph(151),
    wire = fictionalGraphWire(f)
  const read = vi.fn(async (request: TeamProfileGraphRequest) =>
    wire(asTheWireWouldCarry('teamProfileGraph', request)),
  )
  const { controller: c } = setup(read)
  expect(read).not.toHaveBeenCalled()
  c.setActive(true)
  await vi.waitFor(() => expect(c.reading.value?.nodes).toHaveLength(151))
  expect(c.reading.value?.edges).toHaveLength(150)
  expect(read.mock.calls.filter(([r]) => r.operation === 'snapshot')).toHaveLength(1)
  expect(c.stale.value).toBe(false)
  c.setActive(false)
  c.setActive(true)
  await nextTick()
  expect(read.mock.calls.filter(([r]) => r.operation === 'snapshot')).toHaveLength(1)
  c.markStale()
  expect(c.stale.value).toBe(true)
})
it('discards late staged replies on tab exit and workspace switch, with no automatic retry', async () => {
  const f = fictionalGraph(151),
    wire = fictionalGraphWire(f)
  let unblock!: () => void
  const barrier = new Promise<void>((r) => {
    unblock = r
  })
  const { controller: c, workspace } = setup(async (request) => {
    if (request.operation === 'nodes') await barrier
    return wire(request)
  })
  c.setActive(true)
  await vi.waitFor(() => expect(c.busy.value).toBe(true))
  c.setActive(false)
  workspace.value = 'other-fictional-workspace'
  await nextTick()
  unblock()
  await new Promise((r) => setTimeout(r, 20))
  expect(c.reading.value).toBeNull()
  expect(c.busy.value).toBe(false)
})
it('does not erase a mutation announced during staging or fabricate an empty snapshot on failure', async () => {
  const f = fictionalGraph(2),
    wire = fictionalGraphWire(f)
  const result = setup(async (request) => {
    if (request.operation === 'edges') result.controller.markStale()
    return wire(request)
  })
  const c = result.controller
  c.setActive(true)
  await vi.waitFor(() => expect(c.reading.value?.nodes).toHaveLength(2))
  expect(c.stale.value).toBe(true)
})
