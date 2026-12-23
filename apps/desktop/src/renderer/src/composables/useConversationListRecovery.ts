import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { AgentState as OneState } from '../../../shared/agent-state-contracts'
import type { ClientSessionApi } from '../../../shared/client-session-api'
import type {
  ResumableSessionInfo,
  RuntimeStatesMessage,
  UnresumableSessionInfo,
} from '../../../shared/runtime-ipc'
import { epochDecision } from '../../../shared/data-version'
import type { PublishedListing, RecentConversation } from '../../../shared/listing-published'
import { createProviderBlockStore, type ProviderBlockStore } from '../lib/provider-limit-facts'
import { readableError } from '../lib/session-record'
import { appClosing } from '../lib/app-closing'
import { keptRowsIfSame } from '../lib/kept-if-same'

/** One list read at a time, with one follow-up after a change or a failed read. */
export function useConversationListRecovery(workspace: () => string | null, reset: () => void) {
  let generation = 0
  let failedSince: number | undefined
  let disposed = false
  let reading = false
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Callers that asked while a read ran: the read owed to them answers them, not the one running. */
  let owed: (() => void)[] = []
  /** Callers the running read answers when it finishes. */
  let answering: (() => void)[] = []
  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
  }
  const current = (read: number) => !disposed && !appClosing.value && read === generation
  const invalidate = () => {
    cancel()
    generation++
    failedSince = undefined
    reading = false
    // The read these callers waited for will not finish. A replacement read answers them; once the
    // rail is gone or the app is closing, none will, so they are answered now.
    const waiting = [...answering, ...owed]
    answering = []
    owed = []
    if (disposed || appClosing.value) for (const answered of waiting) answered()
    else owed = waiting
  }
  // The window's folder first arrives after the first read was asked, of that same workspace: only a
  // change of folder leaves a read stale.
  watch(
    workspace,
    (_now, before) => {
      if (before === null) return
      invalidate()
      reset()
    },
    { flush: 'sync' },
  )
  watch(
    appClosing,
    (closing) => {
      if (closing) invalidate()
    },
    { flush: 'sync' },
  )
  onBeforeUnmount(() => {
    disposed = true
    invalidate()
  })
  return {
    begin: (): number | undefined => {
      if (!current(generation)) return undefined
      if (reading) return undefined
      cancel()
      reading = true
      answering = owed
      owed = []
      return generation
    },
    /** Settles once a read that began after this call has finished. */
    owed: (): Promise<void> =>
      current(generation) ? new Promise((resolve) => owed.push(resolve)) : Promise.resolve(),
    isOwed: (): boolean => owed.length > 0,
    current,
    succeeded: () => {
      failedSince = undefined
    },
    failed: () => {
      failedSince ??= Date.now()
      return Date.now() - failedSince >= 2_000
    },
    finish: (read: number, retry: boolean, refresh: () => void): void => {
      if (!current(read)) return
      reading = false
      for (const answered of answering) answered()
      answering = []
      if (!retry && owed.length === 0) return
      cancel()
      const quietRemaining = failedSince === undefined ? 0 : 2_000 - (Date.now() - failedSince)
      timer = setTimeout(
        () => {
          timer = undefined
          if (current(read)) refresh()
        },
        quietRemaining > 0 ? Math.min(1_000, quietRemaining) : 1_000,
      )
    },
  }
}

const rowKey = (row: { readonly sessionId: string }): string => row.sessionId

/** The two reads the list is made from. */
export type ListReads = Pick<ClientSessionApi, 'listConversations' | 'listRecentConversations'>

/**
 * Listing membership and pushed state share the same read and recovery lifetime. `sessions` is
 * null while there is nothing to read from, such as a phone whose link to the Mac is down: a read
 * then neither asks nor retries, and the next link asks again.
 */
export function useRecoveredConversationList(
  workspace: () => string | null,
  sessions: () => ListReads | null,
  sharedProviderBlocks: () => ProviderBlockStore | undefined,
) {
  const listing = shallowRef<{
    readonly resumable: readonly ResumableSessionInfo[]
    readonly unresumable: readonly UnresumableSessionInfo[]
    readonly complete: boolean
  }>({ resumable: [], unresumable: [], complete: false })
  const hostResumable = computed(() => listing.value.resumable)
  const hostUnresumable = computed(() => listing.value.unresumable)
  const coverageComplete = computed(() => listing.value.complete)
  /** Whether the list has ever looked. Until it has, it has no count to give — not a count of 0. */
  const looked = ref(false)
  const listError = ref<string | null>(null)

  /**
   * A pushed state outlives any list read already in flight when the push arrived.
   * A later read replaces it; the paired lists may otherwise contain an older state.
   */
  const said = shallowRef<
    ReadonlyMap<
      string,
      {
        readonly state: OneState
        readonly after: number
        readonly published?: RuntimeStatesMessage['published']
      }
    >
  >(new Map())
  const localProviderBlocks = createProviderBlockStore()
  const providerBlocks = computed(() => sharedProviderBlocks() ?? localProviderBlocks)
  /**
   * ⚑ How many list reads this rail has begun — the number {@link said} dates each push by. ⚠️ A
   * read the quit stops is counted too, which moves nothing: main pushes nothing once a quit begins.
   */
  let readsAsked = 0
  let lastShown: Pick<PublishedListing, 'published' | 'readAsOf'> | undefined

  /**
   * ⚑ **D-019 · main said what some agents are doing now** — the screen hands every message on
   * `runtime:states` here. ⚠️ A conversation the list does not name yet is kept too, because the read
   * already in flight may name it; a read asked after it names it in its own answer.
   *
   * ⚑ **D-026 · a message that moved no state leaves the list as it was** — files kept, alone: the
   * rail draws no files, and a copy of what it heard would redraw every row for nothing.
   */
  function hearStates(message: RuntimeStatesMessage): void {
    if (message.moved.length === 0) return
    const next = new Map(said.value)
    for (const moved of message.moved) {
      if (lastShown !== undefined && message.published !== undefined) {
        const epoch = epochDecision(lastShown.published.epoch, message.published.epoch)
        if (epoch === 'drop') continue
        if (
          epoch === 'accept' &&
          (lastShown.published.covers.complete ||
            lastShown.published.covers.ids.includes(moved.conversation)) &&
          message.published.seq < lastShown.published.seq
        )
          continue
      }
      const previous = next.get(moved.conversation)?.published
      if (
        previous !== undefined &&
        message.published !== undefined &&
        (epochDecision(previous.epoch, message.published.epoch) === 'drop' ||
          (epochDecision(previous.epoch, message.published.epoch) === 'accept' &&
            message.published.seq <= previous.seq))
      )
        continue
      next.set(moved.conversation, {
        state: moved.state,
        after: readsAsked,
        published: message.published,
      })
    }
    said.value = next
    if (!sharedProviderBlocks()) localProviderBlocks.acceptMany(message.moved)
  }

  const recent = shallowRef<readonly RecentConversation[]>([])
  let recentAsked = false
  const listRecovery = useConversationListRecovery(workspace, () => {
    recent.value = []
    recentAsked = false
    listing.value = { resumable: [], unresumable: [], complete: false }
    lastShown = undefined
    said.value = new Map()
    looked.value = false
    listError.value = null
    void refreshListed()
  })

  const outOfSight = (): boolean => document.visibilityState === 'hidden'
  /** The one read owed for everything asked while nobody could see the list. */
  function readWhatWasMissed(): void {
    if (!outOfSight() && listRecovery.isOwed()) void refreshListed()
  }
  onMounted(() => document.addEventListener('visibilitychange', readWhatWasMissed))
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', readWhatWasMissed))

  async function refreshListed(): Promise<void> {
    // The first list is read wherever the window is; after that, one nobody can see waits until the
    // window is back, and so does whoever asked for it. Pushed states still arrive meanwhile.
    if (looked.value && outOfSight()) return listRecovery.owed()
    const cycle = listRecovery.begin()
    // Asked while a read runs: that read began before what was asked about, so the caller waits for
    // the read owed to it.
    if (cycle === undefined) return listRecovery.owed()
    let retry = false
    let accepted = false
    const asked = ++readsAsked
    const providerReadAt = providerBlocks.value.beginRead()
    try {
      const sessionsApi = sessions()
      if (sessionsApi === null) return
      if (!recentAsked) {
        recentAsked = true
        void sessionsApi.listRecentConversations().then(
          (rows) => {
            if (listRecovery.current(cycle) && !looked.value) recent.value = rows
          },
          () => {},
        )
      }
      const answer = await sessionsApi.listConversations()
      if (!listRecovery.current(cycle)) return
      const refused = 'refused' in answer
      retry = !refused && answer.refresh === true
      if (lastShown !== undefined) {
        const epoch = epochDecision(lastShown.published.epoch, answer.published.epoch)
        if (epoch === 'drop' || epoch === 'hold') return
        if (
          epoch === 'accept' &&
          (answer.published.seq < lastShown.published.seq ||
            (!refused &&
              answer.published.seq === lastShown.published.seq &&
              (answer.readAsOf ?? 0) <= (lastShown.readAsOf ?? 0)))
        )
          return
      }
      if (refused) throw new Error(answer.refused)
      let resumable: readonly ResumableSessionInfo[] = answer.resumable
      let unresumable: readonly UnresumableSessionInfo[] = answer.unresumable
      if (!answer.published.covers.complete) {
        const included = new Set([...resumable, ...unresumable].map((row) => row.sessionId))
        resumable = [
          ...resumable,
          ...hostResumable.value.filter((row) => !included.has(row.sessionId)),
        ]
        unresumable = [
          ...unresumable,
          ...hostUnresumable.value.filter((row) => !included.has(row.sessionId)),
        ]
      }
      lastShown = { published: answer.published, readAsOf: answer.readAsOf }
      if (!listRecovery.current(cycle)) return
      providerBlocks.value.acceptListed(
        [...answer.resumable, ...answer.unresumable],
        providerReadAt,
      )
      // An overtaken full answer still covers every conversation it draws; its re-read follows.
      // A re-read that finds a row unchanged keeps it, so the rail redraws only what moved.
      listing.value = {
        resumable: keptRowsIfSame(listing.value.resumable, resumable, rowKey),
        unresumable: keptRowsIfSame(listing.value.unresumable, unresumable, rowKey),
        complete: answer.published.covers.complete,
      }
      accepted = true
      // A dispatch floor cannot replace states pushed after that floor, even before this caller joined.
      said.value = new Map(
        [...said.value].filter(([id, heard]) => {
          if (heard.published === undefined) return heard.after >= asked
          if (!answer.published.covers.complete && !answer.published.covers.ids.includes(id))
            return true
          const epoch = epochDecision(answer.published.epoch, heard.published.epoch)
          return (
            epoch === 'advance' ||
            (epoch === 'accept' && heard.published.seq >= answer.published.seq)
          )
        }),
      )
      looked.value = true
      recent.value = []
      listRecovery.succeeded()
      listError.value = null
    } catch (cause) {
      if (!listRecovery.current(cycle)) return
      if (!accepted && listing.value.complete) listing.value = { ...listing.value, complete: false }
      if (listRecovery.failed()) listError.value = readableError(cause)
      retry = true
    } finally {
      listRecovery.finish(cycle, retry, () => {
        void refreshListed()
      })
    }
  }

  return {
    hostResumable,
    hostUnresumable,
    coverageComplete,
    recent,
    looked,
    listError,
    said,
    providerBlocks,
    hearStates,
    refreshListed,
  }
}
