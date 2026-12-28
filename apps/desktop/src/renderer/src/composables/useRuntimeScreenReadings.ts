import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  toRaw,
  watch,
  type ComputedRef,
  type Ref,
} from 'vue'
import type { AppInfo } from '@brobot2/shared'
import type { KeptFile, Provider, RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import { DEFAULT_PROFILE_ID, HELD_ELSEWHERE } from '../../../shared/runtime-ipc'
import { type AgentStore } from '../lib/agent-store'
import type { ClientScreenApi } from '../../../shared/client-screen-api'
import { oneReadAtATime } from '../lib/one-read-at-a-time'
import { leftTheListsFromElsewhere, sayWhatBecameOfThem } from '../lib/archive-and-delete'
import type { ResolveMessageLink } from '../lib/message-links'
import { whenTheWorldMoves } from '../lib/the-world-moved'
import { appClosing } from '../lib/app-closing'
import { followSavedTitles, publishTitles } from './useConversationIdentities'
import { askOr } from '../lib/read-or-null'
import { readableError } from '../lib/session-record'
import { LOOK_EVERY_MS, type PersonsQueue } from '../lib/persons-queue'
import { pickInAConversation } from '../lib/model-lists'
import type { WhatIsBeingDone } from '../../../shared/what-is-being-done'
import type { ForestWindow } from '../../../shared/the-whole-forest'
import {
  aGraphStands,
  aWholeGraphStands,
  type ForestSnapshot,
  oneQuietRetry,
  readForestPages,
} from '../lib/forest-reading'
import { foldGraphReading } from '../lib/forest-graph-reading'
import { ROSTER_EVERY_MS } from '../lib/team-roster'
import type { WorkGivenOutReading } from '../lib/work-given-out'
import type {
  ConversationIdentity,
  ConversationRenameInput,
} from '../../../shared/conversation-title'
import { filesReadFor } from '../lib/files-kept'
import { keptIfSame } from '../lib/kept-if-same'
import { screenFacts, useWhoCalledWhom } from './useWhoCalledWhom'
import { sharedAtWork, usagePanelOpen } from './useUsageDoors'
import { MAX_DIGEST_SPAN_MS } from '../../../shared/digest'
import type { RecentActivityReading } from '../../../shared/recent-activity'
import {
  ACTIVITY_READ_EVERY_MS,
  DEFAULT_ACTIVITY_WINDOW_MS,
  sinceView,
} from '../lib/recent-activity'
import { useLastSeen } from './useLastSeen'
import type { TitleHistorySource } from '../components/ConversationTitleHistory.vue'
import type { TaskPageSource } from './useConversationTaskPage'
import { listenProviderStates } from '../lib/provider-limit-facts'
import type { ModelLists } from '../lib/model-lists'
import type { SessionStore } from '../lib/session-store'
import type SessionLibrary from '../components/SessionLibrary.vue'
import type SideRail from '../components/SideRail.vue'
import type { FilesLibraryController } from './useFilesLibrary'
import type { PersonDocuments } from './usePersonDocuments'
import type { MainTab } from './useMainTab'
import type { Surface } from './useSurface'
import type { TeamProfileGraphController } from './useTeamProfileGraph'
import type { useRuntimeAttention } from './useRuntimeAttention'

/** While agents work, an open graph is read again after this many milliseconds at the earliest. */
const GRAPH_SPACE_MS = 1_000

export function useRuntimeScreenReadings({
  attention,
  screen,
  info,
  mainTab,
  onScreenNow,
  rail,
  library,
  teamProfileGraph,
  filesLibrary,
  personDocuments,
  modelLists,
  agentStore,
  persons,
  runtime,
  archivedHere,
  deletedHere,
  draftedConversations,
  resolveMessageLink,
  refreshAgents,
  refreshConversationStars,
  authChangedFor,
  invalidatePrograms,
  readPrograms,
  openConversation,
  store,
}: {
  attention: ReturnType<typeof useRuntimeAttention>
  screen: Pick<Surface, 'active' | 'activeId' | 'surface'>
  info: Ref<AppInfo | null>
  mainTab: Ref<MainTab>
  onScreenNow: ComputedRef<string | null>
  rail: Ref<InstanceType<typeof SideRail> | null>
  library: Ref<InstanceType<typeof SessionLibrary> | null>
  teamProfileGraph: TeamProfileGraphController
  filesLibrary: FilesLibraryController
  personDocuments: PersonDocuments
  modelLists: ModelLists
  agentStore: AgentStore
  persons: PersonsQueue
  runtime: () => ClientScreenApi
  archivedHere: (conversations: readonly string[]) => void
  deletedHere: (conversations: readonly string[]) => void
  /** The conversations the window holds unsent words or attached paths for. */
  draftedConversations: () => readonly string[]
  resolveMessageLink: ResolveMessageLink
  refreshAgents: () => void
  refreshConversationStars: () => Promise<void>
  authChangedFor: (profileId: string, changedProvider?: Provider) => void
  invalidatePrograms: () => void
  readPrograms: () => Promise<void>
  /** Whether the conversation is on screen now. */
  openConversation: (sessionId: string) => Promise<boolean>
  store: SessionStore
}) {
  const { active, activeId, surface } = screen
  const {
    conversationWaits,
    limitsLane,
    lookAfterAQueueNotice,
    lookForWhatIsYours,
    readWhatIsWaiting,
    refreshLimitsDisplay,
    closeActionableReads,
  } = attention
  let stopHearingLimits: (() => void) | null = null
  let looking: ReturnType<typeof setInterval> | null = null
  /** A tick skipped while the window was out of view, owed as one look when it is back in view. */
  let aLookWasSkipped = false

  const activityWindowMs = ref<number>(DEFAULT_ACTIVITY_WINDOW_MS)

  function chooseActivityWindow(ms: number): void {
    activityWindowMs.value = ms
    void readActivity()
  }

  /** Kept with the span it was read for, so a late reply for another span is not shown. */
  const activityHeld = ref<{ span: number; reading: RecentActivityReading | null } | null>(null)
  const activityRead = computed(() => activityHeld.value?.span === activityWindowMs.value)
  const activityReading = computed(() =>
    activityRead.value ? (activityHeld.value?.reading ?? null) : null,
  )
  const sinceReading = ref<{
    since: number
    from: number
    reading: RecentActivityReading
  } | null>(null)
  let activityAsked = 0
  let sinceAsked = 0
  let readingActivity: ReturnType<typeof setInterval> | null = null
  const lastSeen = useLastSeen(() => info.value?.workspace.path ?? null)

  async function readActivity(): Promise<void> {
    if (surface.value === 'away') return readPage()
    if (surface.value === 'waiting') return readSince()
  }

  async function readPage(): Promise<void> {
    const to = Date.now()
    const asked = activityWindowMs.value
    const mine = ++activityAsked
    const reading = await store.recentActivity(to - asked, to)
    if (mine === activityAsked && asked === activityWindowMs.value)
      activityHeld.value = { span: asked, reading }
  }

  async function readSince(): Promise<void> {
    const since = lastSeen.since.value
    if (since === null) return
    const to = Date.now()
    // No further back than one read may reach; the box then says the time it starts from.
    const from = Math.max(since, to - MAX_DIGEST_SPAN_MS)
    const mine = ++sinceAsked
    const reading = await store.recentActivity(from, to)
    if (mine !== sinceAsked || since !== lastSeen.since.value) return
    sinceReading.value = reading === null ? null : { since, from, reading }
  }

  const sinceLastHere = computed(() => {
    const held = sinceReading.value
    if (held === null || held.since !== lastSeen.since.value) return null
    const seen = sinceView(held.reading, held.from)
    return seen === null ? null : { view: seen, since: held.from }
  })
  watch(lastSeen.since, () => void readActivity())

  /** The conversations this window holds; the same list until one is added or gone. */
  const conversationsHeld = computed<readonly string[]>((was) =>
    keptIfSame(
      was,
      store.live.value.map((record) => record.sessionId),
    ),
  )
  const forestFacts = () => ({
    waits: conversationWaits.value,
    identities: agentStore.identities.value?.identities ?? null,
    held: new Set(conversationsHeld.value),
    said: cast.railSays.value,
  })
  const beingDone = ref<WhatIsBeingDone | null>(null)
  const forestWindow = ref<ForestWindow>('day')
  const theForest = ref<ForestSnapshot | null>(null)
  const forestPending = ref(false)
  const forestError = ref<string | null>(null)
  let forestEpoch = 0
  const teamRetry = oneQuietRetry()
  const theForestView = computed(() =>
    foldGraphReading(theForest.value, beingDone.value, forestFacts()),
  )
  const ownForest = ref<ForestSnapshot | null>(null)
  const ownForestFor = ref<string | null>(null)
  const ownForestPending = ref(false)
  const ownForestWindow = ref<ForestWindow>('day')
  const ownForestCounts = computed(() => ownForest.value?.reading.counts ?? null)
  const ownForestError = ref<string | null>(null)
  let ownForestEpoch = 0
  const ownRetry = oneQuietRetry()
  const conversationForestView = computed(() =>
    ownForestFor.value === activeId.value
      ? foldGraphReading(ownForest.value, cast.reading.value?.atWork ?? null, forestFacts())
      : null,
  )
  const readConversationForest = () => conversationForestView.value

  /** Changing the window or leaving Team drops an answer still in flight. */
  async function readWhoIsWorkingOnce(): Promise<void> {
    if (surface.value !== 'team') return
    const window = forestWindow.value
    const scope = { is: 'the-workspace', window } as const
    const epoch = forestEpoch
    const current = () =>
      surface.value === 'team' && epoch === forestEpoch && window === forestWindow.value
    forestPending.value = true
    // What a failed refresh said stays until one has worked.
    if (!aGraphStands(theForest.value, scope)) forestError.value = null
    const doing = atWorkNow()
    const complete = await readForestPages(store, scope, current, (snapshot) => {
      if (snapshot.complete || !aWholeGraphStands(theForest.value, scope))
        theForest.value = snapshot
    })
    const atWork = await doing
    if (!current()) return
    beingDone.value = atWork
    if (complete) teamRetry.reset()
    else if (aWholeGraphStands(theForest.value, scope) && teamRetry.mayTryAgain()) {
      void readWhoIsWorking(true)
      return
    }
    forestPending.value = false
    forestError.value = complete ? null : 'Could not finish reading the graph.'
    if (!complete && !aGraphStands(theForest.value, scope)) theForest.value = null
  }
  /**
   * What agents do has the graph read again in its turn, {@link GRAPH_SPACE_MS} after the last time
   * at the earliest: with several at work that is more than twice a second otherwise. What a person
   * chooses reads now.
   */
  const readWhoIsWorking = oneReadAtATime(readWhoIsWorkingOnce, { spaced: GRAPH_SPACE_MS })
  function chooseForestWindow(window: ForestWindow): void {
    forestEpoch += 1
    forestWindow.value = window
    forestError.value = null
    teamRetry.reset()
    void readWhoIsWorking()
  }
  watch(surface, (now) => {
    forestEpoch += 1
    if (now === 'team') void readWhoIsWorking()
  })

  async function readOwnForestOnce(): Promise<void> {
    const asked =
      surface.value === 'conversation' && mainTab.value === 'graph' ? activeId.value : null
    if (asked === null) return
    const epoch = ownForestEpoch
    const window = ownForestWindow.value
    const scope = { is: 'the-tree-of', conversation: asked, window } as const
    const current = () =>
      epoch === ownForestEpoch &&
      window === ownForestWindow.value &&
      surface.value === 'conversation' &&
      mainTab.value === 'graph' &&
      activeId.value === asked
    if (ownForestFor.value !== asked) ownForest.value = null
    ownForestFor.value = asked
    ownForestPending.value = true
    // What a failed refresh said stays until one has worked.
    if (!aGraphStands(ownForest.value, scope)) ownForestError.value = null
    const complete = await readForestPages(store, scope, current, (snapshot) => {
      if (!snapshot.complete && aWholeGraphStands(ownForest.value, scope)) return
      ownForest.value = snapshot
      castFacts.update({ forest: snapshot.forest })
    })
    if (!current()) return
    if (complete) ownRetry.reset()
    else if (aWholeGraphStands(ownForest.value, scope) && ownRetry.mayTryAgain()) {
      void readOwnForest(true)
      return
    }
    ownForestPending.value = false
    ownForestError.value = complete ? null : 'Could not finish reading the graph.'
    if (!complete && !aGraphStands(ownForest.value, scope)) ownForest.value = null
  }
  const readOwnForest = oneReadAtATime(readOwnForestOnce, { spaced: GRAPH_SPACE_MS })
  /** Also the way to try again: the window that is chosen already. */
  function chooseOwnForestWindow(window: ForestWindow): void {
    ownForestEpoch += 1
    ownForestWindow.value = window
    ownForestError.value = null
    ownRetry.reset()
    void readOwnForest()
  }
  /** What the conversation pane draws its graph from: the tree, its state and its time window. */
  const ownGraph = computed(() => ({
    forest: readConversationForest,
    forestPending: ownForestPending.value,
    forestError: ownForestError.value,
    forestWindow: ownForestWindow.value,
    forestCounts: ownForestCounts.value,
  }))
  watch([mainTab, activeId, surface], () => {
    ownForestEpoch += 1
    if (surface.value === 'conversation' && mainTab.value === 'graph') void readOwnForest()
  })

  const work = ref<WorkGivenOutReading | null>(null)
  let workRead = 0
  /** When the newest answered read was asked: a kept answer keeps its first `at`, an age needs this. */
  let workAnsweredAt = 0
  let workReading = false
  let workClosed = false

  async function readTheWork(): Promise<void> {
    workRead += 1
    if (workReading) return

    workReading = true
    try {
      while (!workClosed && surface.value === 'conversation' && activeId.value !== null) {
        const asked = activeId.value
        const mine = workRead
        const at = Date.now()
        const answer = await store.workGivenBy(asked)
        // A newer ask arrived during this read, so this answer is not written.
        if (mine !== workRead) continue
        if (workClosed || surface.value !== 'conversation' || asked !== activeId.value) return
        // A re-read with the same rows keeps the last answer. The age a failed read draws counts
        // from the newest answered read, so that read's `at` goes in only then.
        if (answer !== null) workAnsweredAt = at
        work.value =
          answer !== null
            ? keptIfSame(
                work.value,
                { conversation: asked, walk: answer, answered: true, at },
                'at',
              )
            : work.value?.conversation === asked
              ? { ...work.value, answered: false, at: workAnsweredAt }
              : null
        return
      }
    } finally {
      workReading = false
    }
  }

  watch([activeId, surface], () => void readTheWork())

  const cast = useWhoCalledWhom()
  const castFacts = screenFacts()
  const atWorkNow = sharedAtWork(store, castFacts)
  /** The conversation id cannot tell two reads of one conversation apart. */
  let castRead = 0
  /** The newest answered read's own `readAt`, which a kept answer may not carry (see `workAnsweredAt`). */
  let castAnsweredAt = 0

  async function readTheCast(): Promise<void> {
    const asked = surface.value === 'conversation' ? activeId.value : null
    if (asked === null) return
    castRead += 1
    const mine = castRead
    const last = cast.reading.value
    // Only a conversation with no cards drawn yet shows that it is loading; flipping this on every
    // re-read would redraw every card that reads it.
    if (last?.conversation !== asked || !last.answered) castFacts.update({ loadingFor: asked })
    const answerPending = store.whoCalledWhom(asked)
    const doingPending = atWorkNow()
    const answer = await answerPending
    if (mine !== castRead || asked !== activeId.value) return
    castFacts.update({ loadingFor: null })
    const kept = cast.reading.value
    if (answer !== null) {
      // A re-read that moved only `readAt` keeps the last answer; the cards keep this
      // conversation's last activity words until this read's activity lands.
      castAnsweredAt = answer.readAt
      castFacts.update({
        reading: keptIfSame(kept, {
          conversation: asked,
          read: keptIfSame(kept?.read, answer, 'readAt'),
          answered: true,
          atWork: kept?.conversation === asked ? toRaw(kept).atWork : null,
        }),
      })
    } else {
      // A failed refresh keeps this conversation's last cards, without old activity words, aged from
      // the newest read that answered (the kept one's, on a screen that has answered nothing yet).
      castFacts.update({
        reading:
          kept?.conversation === asked
            ? {
                ...kept,
                read: { ...kept.read, readAt: Math.max(castAnsweredAt, kept.read.readAt) },
                answered: false,
                atWork: null,
              }
            : null,
      })
    }
    const doing = await doingPending
    if (mine !== castRead || asked !== activeId.value) return
    const reading = cast.reading.value
    if (reading?.conversation === asked && reading.answered) {
      castFacts.update({
        reading: keptIfSame(reading, {
          ...toRaw(reading),
          atWork: keptIfSame(reading.atWork, doing, 'readAt'),
        }),
      })
    }
  }
  /**
   * A burst of pushes reads the band once more after the read in flight, not once per push. Opening
   * a conversation calls {@link readTheCast} itself, so a switch never waits behind a slow read.
   */
  const rereadTheCast = oneReadAtATime(readTheCast)

  watch([activeId, surface], () => void readTheCast())

  const canSeeMemory = () =>
    !appClosing.value && document.visibilityState === 'visible' && document.hasFocus()
  let memoryClosed = false

  let stoppedDuringSample: Set<string> | null = null

  // The title bar shows the total on every page. The drawer can ask immediately for its own
  // figures; a task notice does not call this. A concurrent glance uses the sample already started.
  const readProcessMemory = oneReadAtATime(async () => {
    if (memoryClosed || !canSeeMemory()) return
    const stopped = new Set<string>()
    stoppedDuringSample = stopped
    const held = await store.processMemory().finally(() => (stoppedDuringSample = null))
    if (memoryClosed || !canSeeMemory()) return
    const measured = new Map(
      (held?.conversations ?? []).flatMap(({ conversation, bytes }) =>
        stopped.has(conversation) ? [] : [[conversation, bytes] as const],
      ),
    )
    castFacts.update({
      processMemory: keptIfSame(cast.processMemory.value, measured),
      memoryUnmeasured: held?.unmeasured ?? null,
    })
  })

  watch(cast.runningConversations, (running, before) => {
    if (before === null || running === null) return
    // The process sample can know about a start before the rail does. Retire only agents this
    // list has actually seen leave, including from a sample that has yet to reach the window.
    const ids = new Set(running.map((row) => row.sessionId))
    const kept = cast.processMemory.value
    const measured = new Map(kept)
    for (const { sessionId } of before) {
      if (ids.has(sessionId)) continue
      stoppedDuringSample?.add(sessionId)
      measured.delete(sessionId)
    }
    if (measured.size !== kept.size) castFacts.update({ processMemory: measured })
  })

  /**
   * Reads what no push carries (what each agent is doing, process memory) and retries
   * reads that did not answer.
   */
  let glancing: ReturnType<typeof setInterval> | null = null
  /** A glance that lands after a newer one does not write. */
  let glanceRead = 0
  async function glance(): Promise<void> {
    if (document.visibilityState !== 'visible' || !document.hasFocus()) return
    glanceRead += 1
    const mine = glanceRead
    void readProcessMemory('scheduled')
    if (surface.value === 'team') {
      // The Team graph's time window rolls, so it is re-read on this clock.
      void readWhoIsWorking(true)
      return
    }
    const asked = surface.value === 'conversation' ? activeId.value : null
    // Away from a conversation, only the open usage panel needs what each agent is doing.
    if (asked === null) return void (usagePanelOpen.value && (await atWorkNow()))
    // ⚑ Rows kept after a read that did not answer are asked again, whole.
    if (work.value?.conversation === asked && !work.value.answered) void readTheWork()
    const files = cast.treeFiles.value
    if (files?.conversation === asked && !files.answered) void readTheFiles()
    if (cast.reading.value?.conversation === asked && !cast.reading.value.answered) {
      void readTheCast()
      return
    }
    const doing = await atWorkNow()
    // On a reading that did not answer, drop the doing words rather than show stale ones.
    const reading = cast.reading.value
    if (mine !== glanceRead || asked !== activeId.value) return
    if (reading === null || reading.conversation !== asked) return
    castFacts.update({
      reading: keptIfSame(reading, {
        ...toRaw(reading),
        atWork: reading.answered ? keptIfSame(reading.atWork, doing, 'readAt') : null,
      }),
    })
  }

  /** ⚑ This window coming back to the front glances at once, rather than at the next tick. */
  function glanceOnReturn(): void {
    if (aLookWasSkipped && document.visibilityState === 'visible') {
      aLookWasSkipped = false
      void lookForWhatIsYours(true)
      void readWhatIsWaiting()
    }
    if (document.visibilityState === 'visible' && document.hasFocus()) {
      void glance()
      // ⚑ And the programs, so one updated in a terminal is what the new-conversation form says.
      void readPrograms()
    }
  }

  /** A read sent the last revision returns no rows when nothing changed, so lists stay. */
  let filesClosed = false
  let filesRevision: { readonly conversation: string; readonly revision: string } | null = null
  async function readTheFilesOnce(): Promise<void> {
    const asked = surface.value === 'conversation' ? activeId.value : null
    if (asked === null || filesClosed) return
    const held = cast.treeFiles.value
    const kept = held?.answered === true && held.conversation === asked ? filesRevision : null
    const since = kept?.conversation === asked ? kept.revision : undefined
    let tree: readonly KeptFile[] | null = null
    let added: readonly KeptFile[] | null = null
    let revision: string | undefined
    try {
      const answer = await runtime().filesKept({
        scope: 'tree',
        conversation: asked,
        withAdded: true,
        since,
      })
      if (answer.ok && 'unchanged' in answer) return
      if (answer.ok) ({ files: tree, added = null, revision } = answer)
    } catch {
      // A failed read keeps the previous lists and allows the next refresh to retry.
    }
    if (filesClosed || surface.value !== 'conversation' || asked !== activeId.value) return
    if (tree !== null)
      filesRevision = revision === undefined ? null : { conversation: asked, revision }
    castFacts.update({
      treeFiles: filesReadFor(asked, tree, cast.treeFiles.value),
      cardFiles: filesReadFor(asked, added, cast.cardFiles.value),
    })
  }
  const readTheFiles = oneReadAtATime(readTheFilesOnce)

  watch([activeId, surface], () => void readTheFiles())

  /**
   * A recorded conversation is held only while on screen; `forget` defers one being handed
   * over or with a command out, and `keep` cancels that if it comes back.
   */
  watch(onScreenNow, (now, was) => {
    if (was !== null)
      store.forget(was, draftedConversations().includes(was) ? undefined : 'nothing-unsent')
    if (now !== null) store.keep(now)
  })
  watch(conversationsHeld, (now, before) => {
    for (const sessionId of before ?? []) {
      if (!now.includes(sessionId) && sessionId !== onScreenNow.value) store.forget(sessionId)
    }
  })

  /** The conversations the host's list named at its last answer, `null` before it first answered. */
  let listedLastTime: ReadonlySet<string> | null = null

  /** Back in the list or running here: it did not leave. */
  const listedOrRunning = (sessionId: string): boolean =>
    rail.value?.theOneList?.some((row) => row.sessionId === sessionId) === true ||
    store.live.value.some((record) => record.sessionId === sessionId)

  function lookAgainIfItMoved(): void {
    const sessionId = onScreenNow.value
    const listedNow = rail.value?.theOneList?.map((row) => row.sessionId) ?? null
    const before = listedLastTime
    if (listedNow !== null) listedLastTime = new Set(listedNow)
    // Archived or deleted elsewhere: handled as a press here would be. Drafted conversations
    // off the list are asked too, since a later delete drops their words.
    const runningHere = store.live.value.map((record) => record.sessionId)
    const left = leftTheListsFromElsewhere(before, listedNow, runningHere)
    const leftOnScreen = sessionId !== null && left.includes(sessionId)
    const withWords =
      listedNow === null
        ? []
        : draftedConversations().filter(
            (id) => !listedNow.includes(id) && !runningHere.includes(id),
          )
    const asked = [...new Set([...withWords, ...(leftOnScreen ? [sessionId] : [])])]
    if (asked.length > 0)
      void sayWhatBecameOfThem(asked, left, resolveMessageLink, listedOrRunning, {
        deletedHere,
        archivedHere,
      })
    if (leftOnScreen) return
    if (sessionId === null) return
    const record = store.get(sessionId)
    if (record?.phase !== 'recorded' || record.meta === null) return
    const listed = rail.value?.listedOf(sessionId) ?? null
    if (listed === null) return
    const toldItWasElsewhere = record.meta.cannotTakeAMessage === HELD_ELSEWHERE
    // A claim or release writes no ledger row, so updatedAt alone would miss it.
    if (
      listed.updatedAt === record.meta.liveness.since &&
      listed.inAnotherWindow === toldItWasElsewhere
    ) {
      return
    }
    void store.look(sessionId, 'again')
  }

  /**
   * One list can answer everyone who asked while the window was hidden, all at the same moment. They
   * look once, after the last of them.
   */
  let lookDue = false
  function lookOncePerAnswer(): void {
    if (lookDue) return
    lookDue = true
    queueMicrotask(() => {
      lookDue = false
      lookAgainIfItMoved()
    })
  }

  /**
   * The row's state, so a view drawn from its ledger says what its row says; `null` until
   * the list names it.
   */
  const listedStateOfActive = computed(() =>
    active.value === null ? null : (rail.value?.listedOf(active.value.sessionId)?.state ?? null),
  )
  const listedNamedOfActive = computed(() =>
    active.value === null ? null : (rail.value?.listedOf(active.value.sessionId)?.named ?? null),
  )

  const selectedForIdentity = computed(() =>
    surface.value === 'conversation' && active.value?.meta ? active.value : null,
  )
  const conversationIdentity = ref<ConversationIdentity | null>(null)
  const workRevision = ref(0)
  const savedTitles = followSavedTitles()
  const titleRevision = savedTitles.revision
  publishTitles(castFacts, runtime, titleRevision)
  const readTitleHistory: TitleHistorySource['read'] = (input) =>
    appClosing.value ? Promise.resolve(null) : runtime().readConversationTitleHistory(input)
  const readTaskPage: TaskPageSource['read'] = (input) =>
    appClosing.value
      ? Promise.resolve({ ok: false, reason: 'unknown-conversation' })
      : runtime().readConversationTasks(input)
  const readAllTasks: NonNullable<TaskPageSource['readAll']> = (input) =>
    appClosing.value
      ? Promise.resolve({ ok: false, reason: 'unknown-conversation' })
      : runtime().readAllConversationTasks(input)
  const setRules: NonNullable<TaskPageSource['setRules']> = (input) =>
    appClosing.value
      ? Promise.resolve({ ok: false, reason: 'The app is closing.' })
      : runtime().setCurrentRules(input)
  let identityRead = 0
  let identitySelection = 0

  async function readSelectedIdentity(): Promise<void> {
    const selected = selectedForIdentity.value
    const reading = ++identityRead
    if (selected === null || appClosing.value) return
    const sessionId = selected.sessionId
    try {
      const identity = await runtime().readConversationIdentity({ sessionId })
      if (reading !== identityRead || selected !== selectedForIdentity.value) return
      if (identity === null || identity.conversation === sessionId)
        conversationIdentity.value = identity
    } catch {
      // Keep the last reading for this selection when the host cannot answer.
    }
  }
  /**
   * Pushes coalesce to one read in flight and one owed; a new selection and a rename read
   * directly.
   */
  const rereadSelectedIdentity = oneReadAtATime(readSelectedIdentity)
  watch(titleRevision, () => void rereadSelectedIdentity())

  watch(
    selectedForIdentity,
    () => {
      identitySelection += 1
      conversationIdentity.value = null
      void readSelectedIdentity()
    },
    { immediate: true, flush: 'sync' },
  )

  async function renameConversation(input: ConversationRenameInput) {
    const selection = identitySelection
    const renamed = await runtime().renameConversation(input)
    if (renamed.ok && selectedForIdentity.value?.sessionId === renamed.conversation) {
      if (selection === identitySelection) conversationIdentity.value = renamed
      // Re-read after the reply so a concurrent work notice cannot leave an older title visible.
      void readSelectedIdentity()
    }
    return renamed
  }

  // Arriving at Recent activity or Waiting on you reads again at once, so neither shows a reading up
  // to a tick old.
  watch(surface, (now) => {
    if (now === 'away' || now === 'waiting') void readActivity()
  })

  let stopListening: (() => void) | null = null
  let stopProviderFacts: (() => void) | null = null
  let stopHearingStates: (() => void) | null = null
  let stopHearingIdentityEvents: (() => void) | null = null
  onMounted(() => {
    stopProviderFacts = runtime().onProvidersChanged((message) => {
      // Sign-in and readiness move with a login, a key or the connections themselves; a
      // rename alone moves none of them.
      if (
        message.what === 'login' ||
        message.what === 'key' ||
        (message.what === 'connections' && !message.metadataOnly)
      )
        authChangedFor(DEFAULT_PROFILE_ID, message.provider)
      if (message.what === 'connections') store.connectionsMoved(message.provider)
      // A last pick, a hand-added model or a new version: that provider's lists are read again.
      if (message.what === 'models') void modelLists.reread(message.provider)
    })
    stopHearingIdentityEvents = runtime().onEvent(savedTitles.heardEvent)
    stopHearingStates = listenProviderStates(runtime(), store, (message) => {
      rail.value?.hearStates(message)
      void readWhoIsWorking(true)
      if (message.kept.length > 0) void readTheFiles()
    })
    // Files have no clock of their own, so a remount on an open conversation reads them here.
    void readTheFiles()
    const titlesHear = (listener: (message: RuntimeChangeMessage) => void) =>
      runtime().onChanged((message) => {
        savedTitles.heardChange(message.what)
        listener(message)
      })
    stopListening = whenTheWorldMoves(titlesHear, {
      'starred-conversations': () => void refreshConversationStars(),
      'scheduled-work': () => undefined,
      documents: () => void personDocuments.refresh(),
      conversations: () => {
        void rail.value?.refreshResumable().then(lookOncePerAnswer)
        void library.value?.reread()
        void rereadTheCast()
        void readOwnForest(true)
        void readWhoIsWorking(true)
        // A deleted conversation lowers its agent's count.
        refreshAgents()
        lookAfterAQueueNotice()
      },
      work: () => {
        workRevision.value += 1
        void rereadTheCast()
        void readOwnForest(true)
        // The rail's rows name each conversation's work.
        void rail.value?.refreshResumable()
        void readWhoIsWorking(true)
        void readTheWork()
        // File rows show each piece's current title, so a retitle re-reads them.
        void readTheFiles()
      },
      agents: () => {
        // The listing carries each conversation's title, which may be its agent's name.
        void rail.value?.refreshResumable()
        refreshAgents()
        // File rows name the agent that added each one, so a rename re-reads them.
        void readTheFiles()
        lookAfterAQueueNotice()
      },
      persons: () => {
        lookAfterAQueueNotice()
        store.heldMessages.mayHaveMoved()
      },
      // An open All conversations page follows each turn that ends, without a read.
      'turn-endings': (message) => library.value?.noteEndings(message.endings ?? []),
      files: () => {
        // Marks the shown page out of date rather than re-reading it.
        filesLibrary.markStale()
        // The conversation's graph counts each task's files.
        void readOwnForest()
      },
      // Marks the shown graph out of date rather than re-reading it.
      'team-graph': () => teamProfileGraph.markStale(),
    })
    void refreshConversationStars()
    stopHearingLimits = runtime().onLimitsDisplayChanged((message) => {
      limitsLane.changed(message)
      if (message.why === 'scope') void refreshLimitsDisplay()
    })
    void lookForWhatIsYours()
    void readWhatIsWaiting()
    // Out of view the tick reads nothing, and coming back looks once.
    looking = setInterval(() => {
      if (document.visibilityState !== 'visible') {
        aLookWasSkipped = true
        return
      }
      void lookForWhatIsYours(true)
      void readWhatIsWaiting()
    }, LOOK_EVERY_MS)
    void readProcessMemory('scheduled')
    void readActivity()
    readingActivity = setInterval(() => void readActivity(), ACTIVITY_READ_EVERY_MS)
    glancing = setInterval(() => void glance(), ROSTER_EVERY_MS)
    window.addEventListener('focus', glanceOnReturn)
    document.addEventListener('visibilitychange', glanceOnReturn)
    castFacts.update({
      heldMessages: store.heldMessages,
      readProcessMemory: () => void readProcessMemory('scheduled'),
      goTo: async (conversation, tab) => {
        if ((await openConversation(conversation)) && tab !== undefined) mainTab.value = tab
      },
      compact: (conversation) => store.compact(conversation),
      pickModel: (conversation, pick) =>
        askOr(async () => {
          await pickInAConversation(store, conversation, pick, 'throw')
          return null
        }, readableError),
    })
  })
  onUnmounted(() => {
    // The preload's ipcRenderer listener outlives this component under HMR.
    stopListening?.()
    stopProviderFacts?.()
    stopProviderFacts = null
    invalidatePrograms()
    closeActionableReads()
    limitsLane.close()
    stopHearingLimits?.()
    stopHearingLimits = null
    stopListening = null
    stopHearingStates?.()
    stopHearingStates = null
    stopHearingIdentityEvents?.()
    stopHearingIdentityEvents = null
    if (looking !== null) clearInterval(looking)
    if (readingActivity !== null) clearInterval(readingActivity)
    if (glancing !== null) clearInterval(glancing)
    window.removeEventListener('focus', glanceOnReturn)
    document.removeEventListener('visibilitychange', glanceOnReturn)
    // Every read still out belongs to this screen, so none of them may write once it has gone.
    castRead++
    forestEpoch++
    ownForestEpoch++
    memoryClosed = true
    filesClosed = true
    glanceRead++
    workClosed = true
    // The shared refs outlive this component under HMR; release clears what belongs to this
    // screen.
    castFacts.release()
    // The queue is a module singleton that outlives this component under HMR; back to
    // 'nobody has answered' so no stale rows remain.
    persons.forget()
  })

  return {
    activityWindowMs,
    chooseActivityWindow,
    activityRead,
    activityReading,
    sinceLastHere,
    conversationsHeld,
    beingDone,
    forestWindow,
    theForest,
    forestPending,
    forestError,
    theForestView,
    chooseOwnForestWindow,
    ownGraph,
    chooseForestWindow,
    work,
    castFacts,
    readTheCast,
    listedStateOfActive,
    listedNamedOfActive,
    conversationIdentity,
    workRevision,
    titleRevision,
    readTitleHistory,
    readTaskPage,
    readAllTasks,
    setRules,
    renameConversation,
  }
}
