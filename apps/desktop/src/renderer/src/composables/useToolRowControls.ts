import { computed, onUnmounted, ref, shallowReactive, watch } from 'vue'
import type { CommandTail, ProviderCapabilityMap, ToolAnswer } from '../../../shared/runtime-ipc'
import type { SessionRecord } from '../lib/session-record'

export interface ToolRowProps {
  readonly record: SessionRecord
  readonly capabilities: ProviderCapabilityMap | null
  readonly onStopBackgroundWork?: (id: string) => Promise<boolean>
  readonly onReadCommandOutput?: (toolCallId: string) => Promise<CommandTail | null>
  readonly onReadToolAnswer?: (toolCallId: string) => Promise<ToolAnswer | null>
}

export function useToolRowControls(props: ToolRowProps) {
  /**
   * Off while `closing`: close sets that phase before it awaits the host, and the
   * rows are still on screen during teardown.
   */
  const canStopBackgroundWork = computed(
    () =>
      props.record.meta?.liveness.canStopBackgroundWork === true &&
      props.onStopBackgroundWork !== undefined &&
      props.record.phase !== 'closing',
  )

  /**
   * Stays on while `closing`, unlike Stop: reading what a command printed is
   * still worth it during teardown.
   */
  const canWatchCommands = computed(
    () =>
      props.record.meta?.liveness.canReadCommandOutput === true &&
      props.onReadCommandOutput !== undefined,
  )

  const canReadToolAnswers = computed(
    () =>
      props.record.meta?.liveness.canReadToolAnswer === true &&
      props.onReadToolAnswer !== undefined,
  )

  const outputCapability = computed(() => {
    const provider = props.record.meta?.provider
    if (provider === undefined) return null
    // `?.` rather than a null check: a mount that omits the prop passes `undefined`.
    return props.capabilities?.[provider]?.commandOutput ?? null
  })

  const backgroundOutputCapability = computed(() => {
    const provider = props.record.meta?.provider
    if (provider === undefined) return null
    return props.capabilities?.[provider]?.backgroundCommandOutput ?? null
  })

  /**
   * One pane timer for all followed calls, not one per virtualized card; a card
   * withdraws in its onBeforeUnmount. Tails are replaced, not mutated, so
   * shallowReactive is enough.
   */
  const followed = shallowReactive(new Map<string, CommandTail | null>())
  /** ⚠️ Not a `computed` over `followed`: a call can be followed before its first read answers. */
  const following = new Set<string>()
  let followTimer: ReturnType<typeof setInterval> | null = null

  const FOLLOW_MS = 1_000

  /** Single-flight: the timer fires every second and a read can take longer. */
  let draining: Promise<void> | null = null
  /** An ask that arrived mid-drain — collapsed into ONE follow-up, never a queue. */
  let drainAgain = false

  async function readFollowed(): Promise<void> {
    const read = props.onReadCommandOutput
    if (read === undefined) return
    // An ask that arrives mid-drain sets drainAgain, so a newly opened card is read
    // right after this drain instead of a second later.
    if (draining !== null) {
      drainAgain = true
      return
    }
    draining = (async () => {
      // ⚠️ **The id list is snapshotted before the awaits**, so a card that withdraws mid-drain does
      // not mutate the set being iterated — and the write below re-checks membership, because a
      // withdrawal that lands while its own read is in flight must not put the answer back.
      for (const callId of [...following]) {
        // A card that withdrew while an earlier read was in flight is not asked for its tail.
        if (!following.has(callId)) continue
        const tail = await read(callId)
        if (following.has(callId)) followed.set(callId, tail)
      }
    })()
    try {
      await draining
    } finally {
      draining = null
    }
    if (drainAgain) {
      drainAgain = false
      await readFollowed()
    }
  }

  function tick(): void {
    if (following.size === 0) {
      stopFollowing()
      return
    }
    void readFollowed()
  }

  function stopFollowing(): void {
    if (followTimer === null) return
    clearInterval(followTimer)
    followTimer = null
  }

  /** The first read does not wait for the timer, so a just-opened card does not sit empty. */
  function onWatchCommand(callId: string, on: boolean): void {
    if (!on) {
      following.delete(callId)
      followed.delete(callId)
      if (following.size === 0) stopFollowing()
      return
    }
    if (!canWatchCommands.value) return
    following.add(callId)
    void readFollowed()
    if (followTimer === null) followTimer = setInterval(tick, FOLLOW_MS)
  }

  const tailFor = (callId: string): CommandTail | null => followed.get(callId) ?? null

  /**
   * Keyed by call id, not the stop key: a later command can reuse the same stop
   * key, and a call id is unique.
   */
  const stoppingCalls = ref(new Set<string>())
  const stoppingCall = (callId: string): boolean => stoppingCalls.value.has(callId)

  async function onStopCommand(callId: string, key: string): Promise<void> {
    const stop = props.onStopBackgroundWork
    if (stop === undefined || stoppingCalls.value.has(callId)) return
    stoppingCalls.value = new Set(stoppingCalls.value).add(callId)
    // No catch: the store's stopBackgroundWork already turns a failure into `false`
    // and notes it.
    if (!(await stop(key))) {
      const next = new Set(stoppingCalls.value)
      next.delete(callId)
      stoppingCalls.value = next
    }
  }

  watch(
    () => props.record.sessionId,
    () => {
      // The pane switches conversations without remounting, so drop the previous
      // conversation's tails and stop latches.
      following.clear()
      followed.clear()
      drainAgain = false
      stopFollowing()
      if (stoppingCalls.value.size > 0) stoppingCalls.value = new Set()
    },
  )

  onUnmounted(() => {
    stopFollowing()
  })

  return {
    canStopBackgroundWork,
    canWatchCommands,
    canReadToolAnswers,
    outputCapability,
    backgroundOutputCapability,
    onWatchCommand,
    tailFor,
    stoppingCall,
    onStopCommand,
  }
}
