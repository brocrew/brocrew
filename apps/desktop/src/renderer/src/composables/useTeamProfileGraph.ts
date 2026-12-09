import { inject, onScopeDispose, provide, shallowRef, watch, type InjectionKey } from 'vue'
import {
  TEAM_PROFILE_GRAPH_BOUNDS as B,
  graphUnavailable,
  type GraphNode,
  type GraphEdge,
  type GraphUnavailable,
  type TeamProfileGraphRequest,
  type TeamProfileGraphResult,
} from '../../../shared/team-profile-graph'

type GraphHeader = Extract<TeamProfileGraphResult, { type: 'snapshot' }>
type GraphPage = Extract<TeamProfileGraphResult, { type: 'nodes' | 'edges' }>
export type GraphReading = {
  header: GraphHeader
  nodes: readonly GraphNode[]
  edges: readonly GraphEdge[]
}
const key: InjectionKey<TeamProfileGraphController> = Symbol('team-profile-graph')
export function provideTeamProfileGraph(controller: TeamProfileGraphController): void {
  provide(key, controller)
}
export function useTeamProfileGraph(): TeamProfileGraphController | undefined {
  return inject(key, undefined)
}
export type TeamProfileGraphController = ReturnType<typeof createTeamProfileGraph>

export function createTeamProfileGraph(options: {
  read: (request: TeamProfileGraphRequest) => Promise<TeamProfileGraphResult>
  workspace: () => string | null
}) {
  const reading = shallowRef<GraphReading | null>(null)
  const error = shallowRef<GraphUnavailable | null>(null)
  const busy = shallowRef(false)
  const stale = shallowRef(false)
  const retryAt = shallowRef(0)
  let generation = 0,
    mutation = 0,
    attempted = false,
    active = false,
    disposed = false
  let expiry: ReturnType<typeof setTimeout> | undefined
  let cooldown: ReturnType<typeof setTimeout> | undefined
  let releases: Promise<unknown> = Promise.resolve()
  const release = (): void => {
    releases = releases.then(() => options.read({ operation: 'release' })).catch(() => undefined)
  }
  function markStale(): void {
    mutation++
    if (reading.value) stale.value = true
  }
  function cancel(): void {
    generation++
    busy.value = false
    release()
  }
  async function refresh(): Promise<void> {
    if (disposed || !active || !options.workspace() || retryAt.value > Date.now()) return
    cancel()
    const serial = generation,
      revision = mutation
    busy.value = true
    attempted = true
    error.value = null
    markStale()
    const current = (): void => {
      if (serial !== generation || !active || disposed) throw graphUnavailable('cancelled')
    }
    try {
      await releases
      current()
      const read = async (request: TeamProfileGraphRequest): Promise<TeamProfileGraphResult> => {
        current()
        const result = await options.read(request)
        current()
        if (result.type === 'unavailable') throw result
        return result
      }
      const header = (await read({ operation: 'snapshot' })) as GraphHeader
      const completedAt = performance.now()
      const nodes: GraphNode[] = [],
        edges: GraphEdge[] = []
      let isStale = header.stale
      for (const operation of ['nodes', 'edges'] as const) {
        let cursor: string | undefined
        do {
          const page = (await read({
            operation,
            snapshot: header.snapshot,
            ...(cursor ? { cursor } : {}),
          })) as GraphPage
          isStale ||= page.stale
          if (page.type === 'nodes') nodes.push(...page.nodes)
          else edges.push(...page.edges)
          cursor = page.next ?? undefined
          // Yield between pages so an explicit cancel can discard staged data.
          await new Promise<void>((resolve) => setTimeout(resolve, 0))
          current()
        } while (cursor)
      }
      reading.value = { header, nodes, edges }
      stale.value = isStale || mutation !== revision + 1
      clearTimeout(expiry)
      expiry = setTimeout(markStale, Math.max(0, B.ttlMs - (performance.now() - completedAt)))
      release()
    } catch (failure) {
      if (serial !== generation) return
      error.value =
        (failure as Partial<GraphUnavailable> | null)?.type === 'unavailable'
          ? (failure as GraphUnavailable)
          : graphUnavailable('worker')
      const delay = error.value.retryAfterMs ?? 0
      if (delay > 0) {
        retryAt.value = Date.now() + delay
        clearTimeout(cooldown)
        cooldown = setTimeout(() => {
          retryAt.value = 0
        }, delay)
      }
      release()
    } finally {
      if (serial === generation) busy.value = false
    }
  }
  function setActive(value: boolean): void {
    active = value
    if (!value) {
      if (busy.value) cancel()
    } else if (!attempted) void refresh()
  }
  const stop = watch(options.workspace, () => {
    cancel()
    clearTimeout(expiry)
    reading.value = null
    error.value = null
    stale.value = false
    attempted = false
    if (active) void refresh()
  })
  function dispose(): void {
    disposed = true
    cancel()
    clearTimeout(expiry)
    clearTimeout(cooldown)
    stop()
  }
  onScopeDispose(dispose, true)
  return { reading, error, busy, stale, retryAt, refresh, setActive, markStale, dispose }
}
