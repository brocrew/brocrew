import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  watch,
  type ComputedRef,
  type Ref,
} from 'vue'
import type { LibraryEntry } from '../../../shared/runtime-ipc'
import type { ClientScreenApi } from '../../../shared/client-screen-api'
import { readableError } from '../lib/session-record'
import { refusedToOpen } from '../lib/taking-over'
import { useWhoCalledWhom } from './useWhoCalledWhom'
import { createWindow, openAt, prependPage, type WindowState } from '../lib/transcript-window'
import { linkFailureReason, type ResolvedMessageLink } from '../lib/message-links'
import type { createMessageLinkResolver } from '../lib/runtime-message-links'
import { createPlaceHistory, type HistoryEntry, type Place } from '../lib/place-history'
import { goToTheMessage } from './useMessageBoxOnScreen'
import { usePersistentChoice } from './usePersistentToggle'
import { aDialogIsOpen } from '../lib/a-dialog-is-open'
import { listedConversationRow, savedTitleOr } from '../lib/conversation-row-view'
import { platformHere } from '../lib/this-computer'
import { provideGraphPlaces } from './useGraphPlaces'
import { provideMainTab, provideTeamTab, type MainTab, type TeamTab } from './useMainTab'
import { providePlaceNavigator } from './usePlaceNavigator'
import type { AgentStore } from '../lib/agent-store'
import type { SessionStore } from '../lib/session-store'
import { isWindowPlace, WINDOW_PLACES } from '../lib/window-places'
import type { DrawerTab } from '../lib/drawer'
import type { SettingsTab } from '../components/SettingsScreen.vue'
import type { Surface } from './useSurface'

export function useRuntimeNavigation({
  store,
  agentStore,
  place,
  activeId,
  view,
  showConversation,
  settingsTab,
  drawerTab,
  openSettings,
  onScreenNow,
  runtime,
  resolveMessageLink,
  say,
}: {
  store: SessionStore
  agentStore: AgentStore
  place: Surface['place']
  activeId: Surface['activeId']
  view: Surface['view']
  showConversation: Surface['showConversation']
  settingsTab: Ref<SettingsTab>
  drawerTab: Ref<DrawerTab>
  openSettings: (tab?: SettingsTab) => void
  onScreenNow: ComputedRef<string | null>
  runtime: () => ClientScreenApi
  resolveMessageLink: ReturnType<typeof createMessageLinkResolver>
  say: (message: string) => void
}) {
  /**
   * A Library entry with no record (never imported), shown in the Library reader.
   * The screen, not the pane, owns which one is shown.
   */
  const reading = ref<{ entry: LibraryEntry; history: WindowState } | null>(null)

  /**
   * An archived Library row uses the same read-only history route as conversation search.
   * Other recorded rows open in their full view. Provider-only rows keep the Library reader.
   */
  async function readFromTheLibrary(entry: LibraryEntry): Promise<boolean> {
    if (entry.recordId)
      return entry.archivedAt === undefined
        ? openConversation(entry.recordId)
        : openFoundConversation(entry.recordId)
    reading.value = { entry, history: createWindow() }
    place.value = 'reading'
    return true
  }

  /** Back to the list. The transcript is dropped with it — nothing here is worth keeping warm. */
  function closeReading(): void {
    reading.value = null
    place.value = 'sessions'
  }

  /**
   * Shown at once if this window is fed it; otherwise looked up first with `store.look`.
   * Opening never starts it. Resolves to whether it ended up on screen.
   */
  let conversationRequests = 0

  async function openConversation(
    sessionId: string,
    stillHere: () => boolean = () => true,
    onlyLatest = false,
  ): Promise<boolean> {
    if (!stillHere()) return false
    const request = ++conversationRequests
    const from = view()
    const opened = store.isLive(sessionId) ? sessionId : await store.look(sessionId)
    if (!stillHere() || (onlyLatest && request !== conversationRequests)) return false
    if (opened === null) {
      say(refusedToOpen(store.lookError.value))
      return false
    }
    showConversation(opened, from)
    const showing = place.value === null && activeId.value === opened
    if (showing) linkedHistory.value = null
    return showing
  }

  const lastConversation = usePersistentChoice<string>(
    'brocrew.lastConversation',
    '',
    (value): value is string => typeof value === 'string',
  )
  const conversationAtStartup = lastConversation.value
  type LinkedHistoryReading = { sessionId: string; title: string; history: WindowState }
  const startupHistory = ref<Pick<LinkedHistoryReading, 'sessionId' | 'history'> | null>(null)

  watch(onScreenNow, (sessionId) => {
    if (sessionId !== null) lastConversation.value = sessionId
  })

  const cancelStartupRestore = (event?: Event): void => {
    // Reading in the page does not cancel the restore. A click in the rail or a sheet does.
    if (
      event !== undefined &&
      startupHistory.value !== null &&
      (event.type !== 'click' ||
        (event.target instanceof Node && mainArea()?.contains(event.target)))
    )
      return
    conversationRequests += 1
    startupHistory.value = null
  }
  const stopHearingStartupIntent = (): void => {
    window.removeEventListener('click', cancelStartupRestore, true)
    window.removeEventListener('keydown', cancelStartupRestore, true)
  }
  onUnmounted(() => {
    cancelStartupRestore()
    stopHearingStartupIntent()
  })

  onMounted(async () => {
    if (conversationAtStartup === '') return
    const asked = view()
    const requestedAt = conversationRequests
    const arrivedAt = arrivals
    // Hear the gesture before a link lookup or a new conversation begins its own wait.
    window.addEventListener('click', cancelStartupRestore, true)
    window.addEventListener('keydown', cancelStartupRestore, true)
    let restoring = true
    const stillRestoring = (): boolean => {
      const now = view()
      return (
        restoring &&
        conversationRequests === requestedAt &&
        arrivals === arrivedAt &&
        now.place === asked.place &&
        now.activeId === asked.activeId &&
        now.launchersOpened === asked.launchersOpened
      )
    }
    try {
      const handover = store.look(conversationAtStartup)
      // The handover waits for restart repair. Only draw saved history while that work is pending.
      void runtime()
        .latestHistory({ sessionId: conversationAtStartup })
        .then(
          (page) => {
            if (!stillRestoring() || page.entries.length === 0) return
            const history = createWindow()
            openAt(history, page, conversationAtStartup)
            startupHistory.value = {
              sessionId: conversationAtStartup,
              history,
            }
          },
          () => {},
        )
      const opened = await handover
      if (opened === null) {
        if (startupHistory.value !== null && stillRestoring())
          say(refusedToOpen(store.lookError.value))
        return
      }
      if (stillRestoring()) showConversation(opened, asked)
      if (opened !== onScreenNow.value) store.forget(opened)
    } finally {
      restoring = false
      startupHistory.value = null
      stopHearingStartupIntent()
    }
  })

  interface MessageLinkPlace {
    view: ReturnType<typeof view>
    history: LinkedHistoryReading | null
    identity: string | null
  }
  const appElement = ref<HTMLElement | null>(null)
  const mainArea = (): HTMLElement | null =>
    appElement.value?.querySelector<HTMLElement>('main.main') ?? null
  const linkedIdentity = ref<string | null>(null)
  const linkedHistory = ref<LinkedHistoryReading | null>(null)

  function messageLinkPlace(): MessageLinkPlace {
    return { view: view(), history: linkedHistory.value, identity: linkedIdentity.value }
  }

  function stillAtLinkPlace(from: MessageLinkPlace): boolean {
    const now = view()
    return (
      now.place === from.view.place &&
      now.activeId === from.view.activeId &&
      now.launchersOpened === from.view.launchersOpened &&
      linkedHistory.value === from.history &&
      linkedIdentity.value === from.identity
    )
  }

  function stayAtThisPlace(): () => boolean {
    const from = placeHere()
    const startedAt = arrivals
    return () => {
      const now = placeHere()
      return startedAt === arrivals && from?.key === now?.key && from?.tab === now?.tab
    }
  }

  function conversationOpenerFromHere() {
    const here = stayAtThisPlace()
    return (sessionId: string, current?: () => boolean) =>
      openConversation(sessionId, () => here() && (current?.() ?? true), current !== undefined)
  }

  function stayAtThisNavigation(): () => boolean {
    const here = stayAtThisPlace()
    const request = conversationRequests
    return () => request === conversationRequests && here()
  }

  /** Two frames on, what the screen shows now is drawn. */
  const drawn = (): Promise<void> =>
    new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))

  /** The page's title takes the keyboard: a screen reader says it, and Tab goes on from there. */
  function goToTheTitle(): void {
    const heading = mainArea()?.querySelector<HTMLElement>('h1, h2')
    if (!heading) return
    if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1')
    heading.focus({ preventScroll: true })
  }

  /**
   * Opens what a person chose in the left menu or its search. Chosen with the keyboard or by a
   * screen reader, it takes the keyboard into the page, which the whole menu parts it from: to the
   * message box, to the open tab of Settings, else to the title. `open` answers false where it
   * didn't open. Whoever has gone on to another page or a field meanwhile is left there.
   */
  async function chosen(open: () => unknown): Promise<void> {
    const press = window.event
    const withKeys =
      press instanceof KeyboardEvent || (press instanceof MouseEvent && press.detail === 0)
    const from = document.activeElement
    if ((await open()) === false || !withKeys) return
    const opened = placeHere()?.key
    await nextTick()
    await drawn()
    if (placeHere()?.key !== opened) return
    const on = document.activeElement
    if (aDialogIsOpen() || (on !== from && on?.matches('input, textarea'))) return
    if (goToTheMessage()) return
    const tab = mainArea()?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    if (place.value === 'settings' && tab) tab.focus()
    else goToTheTitle()
  }

  /** After a link opened a place, the window's Back takes the focus, so a key press goes back. */
  async function focusBack(): Promise<void> {
    await nextTick()
    appElement.value?.querySelector<HTMLButtonElement>('[data-cy="nav-back"]')?.focus()
  }

  function pressMessageLink(): (answer: ResolvedMessageLink) => Promise<boolean> {
    const from = messageLinkPlace()
    return (answer) => openMessageDestination(answer, from)
  }

  /**
   * Opening a link reads or selects; it never starts a conversation or answers its cards. It opens
   * only while the person is still where they pressed it.
   */
  async function openMessageDestination(
    answer: ResolvedMessageLink,
    from: MessageLinkPlace,
  ): Promise<boolean> {
    conversationRequests += 1
    const destination = answer.opens
    if (destination === null || answer.state === 'unavailable') return false
    if ('identityId' in destination) {
      await agentStore.load()
      if (agentStore.loadError.value !== null) return false
      if (!agentStore.identities.value?.identities.some((one) => one.id === destination.identityId))
        return false
      if (!stillAtLinkPlace(from)) return false
      linkedHistory.value = null
      linkedIdentity.value = destination.identityId
      place.value = 'team'
      await focusBack()
      return true
    }
    if (answer.state === 'archived') {
      const page = await runtime().latestHistory({ sessionId: destination.sessionId })
      if (!stillAtLinkPlace(from)) return false
      const history = createWindow()
      openAt(history, page, destination.sessionId)
      linkedHistory.value = { sessionId: destination.sessionId, title: answer.title ?? '', history }
      return true
    }
    if (!(await openConversation(destination.sessionId, () => stillAtLinkPlace(from)))) return false
    linkedHistory.value = null
    linkedIdentity.value = null
    await focusBack()
    return true
  }

  async function openFoundConversation(id: string): Promise<boolean> {
    conversationRequests += 1
    const from = messageLinkPlace()
    try {
      const result = await resolveMessageLink(`brocrew://conversation/${encodeURIComponent(id)}`)
      if (!stillAtLinkPlace(from)) return false
      if (await openMessageDestination(result, from)) return true
      if (stillAtLinkPlace(from)) say(linkFailureReason(result))
    } catch (cause) {
      if (stillAtLinkPlace(from)) say(readableError(cause))
    }
    return false
  }

  /**
   * Back and Forward. A place is recorded by watching what the screen shows, so every way
   * of getting there counts. A step only reads: nothing is sent, started or answered.
   */
  const mainTab = ref<MainTab>('conversation')
  provideMainTab(mainTab)
  provideGraphPlaces()
  const teamTab = ref<TeamTab>('roster')
  provideTeamTab(teamTab)
  const places = createPlaceHistory()
  /** Set while Back or Forward puts a place on screen, so nothing reads that as a move of its own. */
  let showingFromHistory = false
  /** Bumped on each history change, since `places` is not reactive. */
  const historyMoved = ref(0)
  /**
   * Counts the places a person went to, so a step that finishes after they went on is dropped. A
   * different place or another tab of it is a move; the same place drawn again with a new name is not.
   */
  let arrivals = 0

  // Every row of a long list asks for its conversation, so none of them walks through all of these.
  const listedById = computed(
    () =>
      new Map(
        (useWhoCalledWhom().listedConversations.value ?? []).map((one) => [one.sessionId, one]),
      ),
  )
  const listedOne = (sessionId: string) => listedById.value.get(sessionId)

  const agentIn = (sessionId: string): string | null => listedOne(sessionId)?.label ?? null

  // The name Back says: the conversation's saved title, as the listing carries it.
  function conversationName(sessionId: string): string {
    const row = listedOne(sessionId)
    if (row === undefined) return 'a conversation'
    const listed = listedConversationRow(row, null, null)
    return savedTitleOr(listed, listed.initialIdentity)
  }

  /** The place on screen now, or `null` while it shows nothing a person chose. */
  function placeHere(): Place | null {
    const archive = linkedHistory.value
    if (archive !== null) {
      return {
        key: `archive:${archive.sessionId}`,
        name: archive.title === '' ? 'an archived conversation' : archive.title,
        conversation: archive.sessionId,
        identity: null,
        tab: null,
        payload: archive,
      }
    }
    const where = place.value
    if (where === 'team' && linkedIdentity.value !== null) {
      const id = linkedIdentity.value
      const one = agentStore.identities.value?.identities.find((each) => each.id === id)
      return {
        key: `profile:${id}`,
        name: one === undefined ? 'an agent' : (one.displayName ?? one.slug),
        conversation: null,
        identity: id,
        tab: null,
      }
    }
    if (where === 'reading') {
      const read = reading.value
      if (read === null) return null
      return {
        key: `reading:${read.entry.id}`,
        name: read.entry.title,
        conversation: null,
        identity: null,
        tab: null,
        payload: read.entry,
      }
    }
    if (where !== null) {
      return {
        key: `screen:${where}`,
        name: isWindowPlace(where) ? WINDOW_PLACES[where].name : where,
        conversation: null,
        identity: null,
        tab: where === 'settings' ? settingsTab.value : where === 'team' ? teamTab.value : null,
      }
    }
    const id = activeId.value
    if (id === null) return null
    return {
      key: `conversation:${id}`,
      name: conversationName(id),
      conversation: id,
      identity: null,
      tab: mainTab.value,
      panel: drawerTab.value,
    }
  }

  function mainScroller(): HTMLElement | null {
    const main = mainArea()
    if (main === null) return null
    let best: HTMLElement | null = null
    for (const one of main.querySelectorAll<HTMLElement>('*')) {
      if (one.scrollHeight <= one.clientHeight + 1) continue
      const overflow = getComputedStyle(one).overflowY
      if (overflow !== 'auto' && overflow !== 'scroll') continue
      if (best === null || one.clientHeight > best.clientHeight) best = one
    }
    return best
  }

  const scrollNow = (): number | null => mainScroller()?.scrollTop ?? null

  // Whatever moved the screen, the place it shows now is recorded, before it is drawn, so the page
  // being left still says where it was scrolled to.
  watch(
    placeHere,
    (now) => {
      if (now === null) return
      const was = places.current()?.place
      if (!showingFromHistory && (was?.key !== now.key || was.tab !== now.tab)) {
        arrivals += 1
        startupHistory.value = null
      }
      places.arrive(now, scrollNow)
      historyMoved.value += 1
    },
    // The first place too: a window that opens on the launcher can come back to it.
    { flush: 'pre', immediate: true },
  )

  // An archived history is read over the place it was opened from; moving to another place ends it.
  watch(
    [place, activeId],
    () => {
      if (!showingFromHistory) linkedHistory.value = null
    },
    { flush: 'sync' },
  )

  /** What an arrow calls the place it leads to: a listed conversation by the name it has now. */
  function nameAhead(step: -1 | 1): string | null {
    void historyMoved.value
    const to = places.next(step)?.place
    if (to === undefined) return null
    const id = to.conversation
    return id !== null && listedOne(id) !== undefined ? conversationName(id) : to.name
  }
  const backTo = computed(() => nameAhead(-1))
  const forwardTo = computed(() => nameAhead(1))

  async function archiveReading(sessionId: string, title: string): Promise<LinkedHistoryReading> {
    const page = await runtime().latestHistory({ sessionId })
    const history = createWindow()
    openAt(history, page, sessionId)
    return { sessionId, title, history }
  }

  /** Read before anything moves; `gone` covers a removed profile or a deleted conversation. */
  type Readiness =
    | { kind: 'ready'; archive: LinkedHistoryReading | null }
    | { kind: 'gone' }
    | { kind: 'refused'; words: string }

  async function readyToShow(entry: HistoryEntry): Promise<Readiness> {
    const target = entry.place
    if (target.identity !== null) {
      await agentStore.load()
      const known = agentStore.identities.value?.identities.some(
        (one) => one.id === target.identity,
      )
      return known === false ? { kind: 'gone' } : { kind: 'ready', archive: null }
    }
    const id = target.conversation
    if (id === null) return { kind: 'ready', archive: null }
    const archived = target.key.startsWith('archive:')
    if (!archived && store.get(id) !== null) return { kind: 'ready', archive: null }
    // Deleted since, it is gone past; archived since, it comes back as its read-only history.
    const now = await resolveMessageLink(`brocrew://conversation/${encodeURIComponent(id)}`).catch(
      () => null,
    )
    if (now?.state === 'deleted') return { kind: 'gone' }
    if (!archived && now?.state === 'archived') {
      places.markArchived([id], archiveKey)
      historyMoved.value += 1
    } else if (!archived) {
      if ((await store.look(id)) !== null) return { kind: 'ready', archive: null }
      return { kind: 'refused', words: refusedToOpen(store.lookError.value) }
    }
    // A page already read is shown again only once the host has said the conversation is there.
    const kept = target.payload as LinkedHistoryReading | undefined
    const there = now?.state === 'archived' || now?.state === 'available'
    if (archived && there && kept !== undefined) return { kind: 'ready', archive: kept }
    try {
      return { kind: 'ready', archive: await archiveReading(id, entry.place.name) }
    } catch (cause) {
      return { kind: 'refused', words: refusedToOpen(readableError(cause)) }
    }
  }

  const archiveKey = (conversation: string): string => `archive:${conversation}`

  async function show(target: Place, archive: LinkedHistoryReading | null): Promise<void> {
    showingFromHistory = true
    try {
      if (archive !== null) {
        linkedIdentity.value = null
        linkedHistory.value = archive
        return
      }
      linkedHistory.value = null
      if (target.key.startsWith('conversation:') && target.conversation !== null) {
        linkedIdentity.value = null
        activeId.value = target.conversation
        place.value = null
        mainTab.value = (target.tab as MainTab | null) ?? 'conversation'
        if (target.panel) drawerTab.value = target.panel
        return
      }
      if (target.key.startsWith('profile:')) {
        linkedIdentity.value = target.identity
        place.value = 'team'
        return
      }
      if (target.key.startsWith('reading:')) {
        reading.value = { entry: target.payload as LibraryEntry, history: createWindow() }
        place.value = 'reading'
        return
      }
      linkedIdentity.value = null
      const screen = target.key.slice('screen:'.length)
      if (screen === 'team') teamTab.value = (target.tab as TeamTab | null) ?? 'roster'
      if (screen === 'settings') openSettings((target.tab as SettingsTab | null) ?? 'providers')
      else place.value = screen
    } finally {
      await nextTick()
      showingFromHistory = false
    }
  }

  /**
   * Where a step is: `reading` until the place it goes to is on screen, then `drawing` while that
   * page settles (its scroll and focus are put back).
   */
  let travelling: 'reading' | 'drawing' | null = null
  /** A press made while a step was drawing, and the arrivals count it was made at. */
  let pressedWhileDrawing: { step: -1 | 1; at: number } | null = null

  /**
   * Whether a step read so far may now be taken: refused when the person went somewhere meanwhile,
   * or a dialog opened while it was read. Asked right before anything moves, after every wait.
   */
  const mayMoveNow = (startedAt: number): boolean => arrivals === startedAt && !aDialogIsOpen()

  /**
   * One step back (-1) or forward (1). Each place on the way is checked before anything moves: a
   * removed one is gone past and named, and one that can't be shown leaves the window and its place
   * in the history where they were. A person who goes somewhere meanwhile keeps their move.
   */
  async function go(step: -1 | 1): Promise<void> {
    conversationRequests += 1
    if (aDialogIsOpen()) return
    // Once the reached place is on screen, a press is the next step, taken when this one is done.
    if (travelling === 'drawing') {
      // The first press since the person's last move is kept; one from before that move is replaced.
      if (pressedWhileDrawing === null || pressedWhileDrawing.at !== arrivals)
        pressedWhileDrawing = { step, at: arrivals }
      return
    }
    // A press while a step is still reading is that step's, and does nothing more.
    if (travelling !== null) return
    travelling = 'reading'
    const startedAt = arrivals
    const looked: string[] = []
    try {
      for (;;) {
        const target = places.next(step)
        if (target === undefined) return
        const conversation = target.place.conversation
        const held = conversation !== null && store.get(conversation) !== null
        const ready = await readyToShow(target)
        if (conversation !== null && !held && store.get(conversation) !== null)
          looked.push(conversation)
        // The one wait before anything moves is over: from here to the step, nothing awaits.
        if (!mayMoveNow(startedAt)) return
        if (ready.kind === 'refused') {
          say(ready.words)
          return
        }
        if (ready.kind === 'gone') {
          const removed = target.place.identity ?? target.place.conversation
          if (removed === null) return
          places.markGone([removed])
          historyMoved.value += 1
          continue
        }
        const { reached, passed } = places.go(step, scrollNow)
        historyMoved.value += 1
        const way = step === -1 ? 'Back' : 'Forward'
        for (const one of passed) say(`${way}: skipped deleted ${one.place.name}.`)
        if (reached === undefined) return
        arrivals += 1
        await show(reached.place, ready.archive)
        travelling = 'drawing'
        await nextTick()
        await drawn()
        const scroller = mainScroller()
        if (scroller !== null && reached.scroll !== null) scroller.scrollTop = reached.scroll
        // Focus lost with the old page moves to the new page's title.
        const focused = document.activeElement
        if (focused === null || focused === document.body || !focused.isConnected) goToTheTitle()
        return
      }
    } finally {
      travelling = null
      // A conversation opened for a step that didn't happen is let go again.
      for (const id of looked) if (id !== onScreenNow.value) store.forget(id)
      const next = pressedWhileDrawing
      pressedWhileDrawing = null
      // A person who went somewhere after the press keeps that move instead.
      if (next !== null && next.at === arrivals) void go(next.step)
    }
  }

  providePlaceNavigator({
    backTo,
    forwardTo,
    back: () => void go(-1),
    forward: () => void go(1),
  })

  const onAMac = /mac/i.test(platformHere())

  function historyKey(event: KeyboardEvent): -1 | 1 | null {
    if (onAMac) {
      if (!event.metaKey || event.ctrlKey || event.altKey) return null
      if (event.key === '[' || event.code === 'BracketLeft') return -1
      if (event.key === ']' || event.code === 'BracketRight') return 1
      return null
    }
    if (!event.altKey || event.ctrlKey || event.metaKey) return null
    if (event.key === 'ArrowLeft') return -1
    if (event.key === 'ArrowRight') return 1
    return null
  }

  /**
   * A mouse's side button can reach the window twice, as its own press and as main's push, in either
   * order. The other channel's event for the same step within this long is the same press: it is
   * paired with the press it belongs to and does nothing, and a press already paired takes no more.
   */
  const SAME_PRESS_MS = 300
  let lastPress: { step: -1 | 1; at: number; from: 'mouse' | 'main'; paired: boolean } | null = null

  function pressed(step: -1 | 1, from: 'mouse' | 'main'): void {
    const now = Date.now()
    const before = lastPress
    if (
      before !== null &&
      !before.paired &&
      before.from !== from &&
      before.step === step &&
      now - before.at < SAME_PRESS_MS
    ) {
      before.paired = true
      return
    }
    lastPress = { step, at: now, from, paired: false }
    void go(step)
  }

  function onSideButton(event: MouseEvent): void {
    if (event.button !== 3 && event.button !== 4) return
    event.preventDefault()
    if (event.type !== 'mouseup') return
    pressed(event.button === 3 ? -1 : 1, 'mouse')
  }

  async function olderLinkedHistory(): Promise<void> {
    const reading = linkedHistory.value
    if (reading === null) return
    const page = await runtime().earlierHistory({
      sessionId: reading.sessionId,
      before: reading.history.from,
    })
    if (linkedHistory.value === reading) prependPage(reading.history, page, reading.sessionId)
  }

  return {
    appElement,
    archiveKey,
    chosen,
    closeReading,
    conversationName,
    agentIn,
    conversationOpenerFromHere,
    go,
    historyKey,
    historyMoved,
    linkedHistory,
    linkedIdentity,
    mainTab,
    olderLinkedHistory,
    onSideButton,
    openConversation,
    openFoundConversation,
    places,
    pressMessageLink,
    pressed,
    readFromTheLibrary,
    reading,
    startupHistory,
    stayAtThisNavigation,
  }
}
