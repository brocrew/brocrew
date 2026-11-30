import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TeamProfileGraphController } from '../../src/renderer/src/composables/useTeamProfileGraph'
import type { RuntimeBridge, RuntimeStatesMessage } from '../../src/shared/runtime-ipc'
import type { TeamProfileGraphRequest } from '../../src/shared/team-profile-graph'
import { fictionalGraph, fictionalGraphWire } from '../fixtures/team-profile-graph-view'
import { mount } from './harness'
import {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
} from './runtime-screen-fixture'

// The window's own Team graph, as the screen makes it.
const made = vi.hoisted(() => ({ graph: null as TeamProfileGraphController | null }))
vi.mock('../../src/renderer/src/composables/useTeamProfileGraph', async (importOriginal) => {
  const real =
    await importOriginal<typeof import('../../src/renderer/src/composables/useTeamProfileGraph')>()
  return {
    ...real,
    provideTeamProfileGraph: (graph: TeamProfileGraphController) => {
      made.graph = graph
      real.provideTeamProfileGraph(graph)
    },
  }
})

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(() => {
  made.graph = null
  installRuntimeScreenFixture()
})
afterEach(disposeRuntimeScreenFixture)

it('stays current when a state is pushed or conversations, work, agents or files move, and goes out of date when main says what it reads moved', async () => {
  const wire = fictionalGraphWire(fictionalGraph(3))
  let hear: (message: RuntimeStatesMessage) => void = () => {}
  const onStates: RuntimeBridge['onStates'] = (listener) => {
    hear = listener
    return () => {}
  }
  Object.assign(window.api.runtime, {
    teamProfileGraph: vi.fn(async (request: TeamProfileGraphRequest) => wire(request)),
    onStates,
  })
  mount(RuntimeScreen, {})
  await vi.waitFor(() => expect(made.graph).not.toBeNull())
  const graph = made.graph!
  // The first reading waits for the screen to know its workspace.
  await vi.waitFor(() => {
    if (graph.reading.value === null && !graph.busy.value) {
      graph.setActive(false)
      graph.setActive(true)
    }
    expect(graph.reading.value?.nodes).toHaveLength(3)
  })
  await vi.waitFor(() => expect(graph.busy.value).toBe(false))
  expect(graph.stale.value).toBe(false)

  // A reply's text moves what a conversation's state says, with nothing written that the graph
  // reads; the other notices say nothing about it either. Main says that on its own.
  hear({ moved: [{ conversation: 'fictional-conversation', state: { is: 'active' } }], kept: [] })
  for (const what of ['conversations', 'work', 'agents', 'persons', 'files'] as const)
    changed({ what })
  expect(graph.stale.value).toBe(false)

  changed({ what: 'team-graph' })
  expect(graph.stale.value).toBe(true)
})
