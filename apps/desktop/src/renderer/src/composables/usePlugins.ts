import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { loadPluginConfiguration } from '../lib/plugin-configuration-load'
import { ALL_PLUGINS } from './usePluginJobs'
import {
  pluginMutationAllowed,
  pluginUnavailableNotice,
  pluginUnavailableRetryable,
  pluginDisplayedConsent,
  PluginWindowReviewSchema,
  pluginMutationFailureNotice,
  PLUGIN_DISCLOSURE_WORDS as words,
} from '../../../shared/plugin-settings'
import type {
  PluginCard,
  PluginReviewProgress,
  PluginWindowReview,
  PluginListState,
  PluginListFailureReason,
  PluginsClient,
  PluginSettingsRequest,
  PluginSettingsReply,
} from '../../../shared/plugin-settings'

const unavailable = 'Plugin unavailable. Try again.'

/** How installing or updating one ended; `to-review` waits for the person's own press. */
type ChangeEnded = 'done' | 'to-review' | 'not-done'

export type Plugins = ReturnType<typeof pluginsOver>

const held = new Map<PluginsClient | undefined, { plugins: Plugins; holders: number }>()

/**
 * The plugins as Settings shows them, one state for as long as somebody holds it: the page while
 * it is there, and the assistant while it updates one, so that goes on when the person leaves.
 */
export function holdPlugins(client: PluginsClient | undefined) {
  const one = held.get(client) ?? { plugins: pluginsOver(client), holders: 0 }
  held.set(client, one)
  one.holders++
  let holds = true
  return {
    plugins: one.plugins,
    letGo(): void {
      if (!holds) return
      holds = false
      if (--one.holders > 0) return
      held.delete(client)
      one.plugins.close()
    },
  }
}

/** What the page of Settings that shows the plugins holds. */
export function usePluginsPage(client: PluginsClient | undefined): Plugins {
  const { plugins, letGo } = holdPlugins(client)
  const { move } = plugins
  onMounted(() => {
    window.addEventListener('resize', move)
    window.addEventListener('scroll', move, true)
    void plugins.ready()
  })
  onUnmounted(() => {
    window.removeEventListener('resize', move)
    window.removeEventListener('scroll', move, true)
    letGo()
  })
  return plugins
}

function pluginsOver(client: PluginsClient | undefined) {
  const cards = ref<PluginCard[]>([]),
    query = ref(''),
    /** The job whose plugins a person asked for, or all. */
    job = ref(ALL_PLUGINS),
    error = ref<string | { kind: 'restart'; id: string; name: string }>(''),
    removalNotice = ref(''),
    busy = ref(false),
    /** The plugin an install is starting, so the wait reads as progress, not a fault. */
    starting = ref<string | null>(null)
  const reviews = ref(new Map<string, PluginWindowReview>())
  let stopReviews = () => {}
  interface ReviewPreparation {
    id: string
    action: 'install' | 'update'
    requestId: string
    generation: number
    stop: () => void
  }
  const preparation = shallowRef<ReviewPreparation | null>(null)
  const reviewProgress = ref<PluginReviewProgress | null>(null)
  const progressLabel = computed(() => {
    if (preparation.value?.action === 'update') return 'Updating…'
    const phase = reviewProgress.value?.phase
    return phase === 'checking' ? 'Checking…' : phase ? 'Downloading…' : 'Preparing…'
  })
  type Resource = PluginWindowReview['details']['permissions']['resources'][number]
  const access = (resource: Resource) =>
    resource.read && resource.write
      ? words.readWrite
      : resource.read
        ? words.read
        : resource.write
          ? words.write
          : words.noAccess
  function currentPreparation(own: ReviewPreparation) {
    return alive && preparation.value === own && own.generation === generation
  }
  function retirePreparation(cancel = false) {
    const own = preparation.value
    if (!own) return
    preparation.value = null
    reviewProgress.value = null
    own.stop()
    busy.value = false
    if (cancel) {
      generation++
      void request({ kind: 'cancel-prepare', id: own.id, requestId: own.requestId })
    }
  }
  const selected = ref<PluginCard | null>(null),
    confirmation = ref<PluginCard | null>(null),
    section = ref<HTMLElement | null>(null),
    stage = ref<HTMLElement | null>(null),
    configurationState = ref<'loading' | 'ready' | 'error'>('loading')
  const shown = computed(() => {
    const words = query.value.trim().toLowerCase()
    return cards.value.filter((card) =>
      [card.name, ...(card.kinds ?? [])].some((one) => one.toLowerCase().includes(words)),
    )
  })
  /** Lifts what a person searched and filtered by. */
  function listAll(): void {
    query.value = ''
    job.value = ALL_PLUGINS
  }
  let screenId: string | null = null
  let configurationAbort: AbortController | undefined
  let alive = true,
    generation = 0,
    stop = () => {},
    observer: ResizeObserver | undefined
  /** Null until the list answers; the first answer waits for the plugin service to start. */
  const listState = ref<PluginListState | null>(null)
  const listFailureReason = ref<PluginListFailureReason>()
  const refreshFailed = ref(false)
  let healthTimer: ReturnType<typeof setTimeout> | undefined
  function scheduleHealth() {
    if (alive) healthTimer = setTimeout(refreshHealth, 5000)
  }
  async function refreshHealth() {
    try {
      if (
        !alive ||
        busy.value ||
        selected.value ||
        reviews.value.size ||
        confirmation.value ||
        (!cards.value.length && listState.value !== 'fetch-error')
      )
        return
      const before = cards.value
      const turn = generation
      // This local status read never refetches the catalogue or cancels a person's review.
      const answer = await request({ kind: 'status' })
      if (
        alive &&
        turn === generation &&
        cards.value === before &&
        !busy.value &&
        !selected.value &&
        !reviews.value.size &&
        !confirmation.value &&
        answer.ok &&
        answer.cards
      ) {
        cards.value = answer.cards
        // A list that failed at mount is answered by this read once the service answers again.
        if (listState.value === 'fetch-error' && answer.cards.length) {
          listState.value = 'ready'
          listFailureReason.value = undefined
        }
      }
    } finally {
      scheduleHealth()
    }
  }
  const listMessage = computed(() => {
    switch (listState.value) {
      case 'not-published':
        return "Couldn't load plugins."
      case 'empty':
        return 'No plugins are available for this version yet.'
      case 'fetch-error':
        if (listFailureReason.value === 'path-too-long')
          return pluginUnavailableNotice('path-too-long')
        if (listFailureReason.value === 'supervisor-unavailable')
          return "Couldn't start the plugin service."
        return "Couldn't load plugins. Check your connection."
      default:
        return ''
    }
  })
  /** Another try can help, unless there is nothing to show or the folder's path is too long. */
  const listRetryable = computed(
    () =>
      listState.value === 'not-published' ||
      (listState.value === 'fetch-error' && listFailureReason.value !== 'path-too-long'),
  )
  function actionFailure(action: string, answer: PluginSettingsReply, consent = false): string {
    const detail = !answer.ok && 'detail' in answer ? answer.detail : undefined
    const cause = !answer.ok && 'mutationFailure' in answer ? answer.mutationFailure : undefined
    const notice =
      cause === 'policy-refused' && !consent
        ? 'The plugin service refused this request. Try again.'
        : cause
          ? pluginMutationFailureNotice(cause)
          : unavailable
    if (!detail || detail === unavailable || detail === notice)
      return `Couldn't ${action}. ${notice}`
    const next = cause && cause !== 'unavailable' ? notice : 'Try again.'
    return `Couldn't ${action}. ${detail} ${next}`
  }
  const current = (turn: number) => alive && turn === generation
  const failedRetries = ref(new Set<string>())
  const updating = (card: PluginCard) => card.unavailableReason === 'updating'
  const cannotStart = (card: PluginCard) => card.state === 'Unavailable' && !updating(card)
  /** Whether installing or updating it is shown for a yes first. */
  const needsReview = (card: PluginCard) => !!card.preparationRequired && !card.mutationBlocked
  const retryable = (card: PluginCard) =>
    cannotStart(card) && pluginUnavailableRetryable(card.unavailableReason)
  const errorNotice = computed(() => {
    if (typeof error.value === 'string') return error.value
    const attempted = error.value
    const card = cards.value.find((card) => card.id === attempted.id)
    if (card && !cannotStart(card) && !card.toolsUnavailable) return ''
    return `${attempted.name} is still unavailable after the restart request. ${card?.toolsCause ? `${card.toolsCause}. Try again.` : pluginUnavailableNotice(card?.unavailableReason)}`
  })
  async function runAction(card: PluginCard) {
    const action = card.action
    if (busy.value || !action) return
    const { id, name } = card
    const { id: actionId, failureAction } = action
    const turn = ++generation
    busy.value = true
    error.value = ''
    const answer = await request({ kind: 'action', id, actionId })
    if (!current(turn)) return
    busy.value = false
    if (!answer.ok) {
      error.value = actionFailure(failureAction, answer)
      return
    }
    // A done action whose answer carries no list leaves the shown one to the next status read.
    if (!answer.cards) return
    cards.value = answer.cards
    const updated = cards.value.find((card) => card.id === id)
    if (!updated || cannotStart(updated) || updated.toolsUnavailable)
      error.value = { kind: 'restart', id, name }
  }
  async function retry(card: PluginCard) {
    if (busy.value) return
    const turn = ++generation
    busy.value = true
    error.value = ''
    const answer = await request({ kind: 'retry', id: card.id })
    if (!current(turn)) return
    busy.value = false
    if (answer.ok && answer.cards) cards.value = answer.cards
    const updated = cards.value.find((one) => one.id === card.id)
    if (!answer.ok || !answer.cards || !updated || cannotStart(updated)) {
      failedRetries.value.add(card.id)
      error.value =
        !answer.ok || !answer.cards
          ? actionFailure(`start ${card.name} again`, answer)
          : `Couldn't start ${card.name} again. ${pluginUnavailableNotice(updated?.unavailableReason)}`
    } else failedRetries.value.delete(card.id)
  }
  async function request(input: PluginSettingsRequest): Promise<PluginSettingsReply> {
    const failure = (detail: string): PluginSettingsReply =>
      input.kind === 'list'
        ? { ok: false, listState: 'fetch-error' }
        : { ok: false, error: unavailable, detail }
    try {
      return (await client?.request(input)) ?? failure('The plugin service did not return a reply.')
    } catch {
      return failure('The Settings request failed before a reply was received.')
    }
  }
  async function readList() {
    const answer = await request({ kind: 'list' })
    if (!alive) return
    refreshFailed.value = 'refreshFailed' in answer && answer.refreshFailed === true
    if (answer.ok && answer.cards) {
      cards.value = answer.cards
      listState.value = answer.listState ?? (answer.cards.length ? 'ready' : 'empty')
    } else {
      listState.value = 'listState' in answer ? (answer.listState ?? 'fetch-error') : 'fetch-error'
      listFailureReason.value = 'reason' in answer ? answer.reason : undefined
    }
  }
  async function readListAgain() {
    busy.value = true
    if (!cards.value.length) listState.value = null
    // Reading the list ends every review the app prepared.
    reviews.value.clear()
    await readList()
    busy.value = false
  }
  function bounds() {
    const box = stage.value?.getBoundingClientRect()
    if (!box) return null
    const x = Math.round(box.x),
      y = Math.round(box.y),
      { clientWidth, clientHeight } = document.documentElement
    const left = Math.max(0, x),
      top = Math.max(0, y)
    return {
      x: left,
      y: top,
      width: Math.max(0, Math.min(x + Math.floor(box.width), clientWidth) - left),
      height: Math.max(0, Math.min(y + Math.floor(box.height), clientHeight) - top),
    }
  }
  function configurationFailed(answer: PluginSettingsReply, action: string) {
    const turn = ++generation
    const name = selected.value?.name ?? 'plugin'
    configurationAbort?.abort()
    screenId = null
    busy.value = false
    configurationState.value = 'error'
    observer?.disconnect()
    error.value = actionFailure(action, answer)
    void request({ kind: 'close' }).then((closed) => {
      if (current(turn) && !closed.ok)
        error.value += ` ${actionFailure(`close ${name} Settings`, closed)}`
    })
  }
  async function move() {
    const turn = generation,
      box = bounds()
    const card = selected.value
    if (card && configurationState.value === 'ready' && box) {
      const answer = await request({ kind: 'bounds', bounds: box })
      if (current(turn) && !answer.ok) configurationFailed(answer, `resize ${card.name} Settings`)
    }
  }
  async function cancel() {
    const name = selected.value?.name ?? 'plugin'
    reviews.value.clear()
    const turn = ++generation
    configurationAbort?.abort()
    error.value = ''
    screenId = null
    selected.value = null
    busy.value = false
    observer?.disconnect()
    const answer = await request({ kind: 'close' })
    if (current(turn) && !answer.ok) error.value = actionFailure(`close ${name} Settings`, answer)
  }
  async function configure(card: PluginCard) {
    if (busy.value) return
    reviews.value.clear()
    const turn = ++generation
    configurationAbort?.abort()
    const abort = new AbortController()
    configurationAbort = abort
    observer?.disconnect()
    configurationState.value = 'loading'
    error.value = ''
    busy.value = true
    selected.value = card
    const ownScreen = crypto.randomUUID()
    screenId = ownScreen
    await nextTick()
    if (!alive || turn !== generation) return
    const box = bounds()
    const answer = box
      ? await loadPluginConfiguration(
          () => request({ kind: 'configure', id: card.id, screenId: ownScreen, bounds: box }),
          abort.signal,
        )
      : ({
          ok: false,
          error: unavailable,
          detail: 'Settings could not measure the plugin page.',
        } as const)
    if (!alive || turn !== generation) return
    busy.value = false
    if (!answer.ok) {
      configurationFailed(answer, `open ${card.name} Settings`)
      return
    }
    configurationState.value = 'ready'
    observer = new ResizeObserver(() => {
      void move()
    })
    if (stage.value) observer.observe(stage.value)
  }
  /** What a press opened in a card can lie below the window's edge. */
  async function showInCard(card: PluginCard, part: string) {
    await nextTick()
    section.value
      ?.querySelector(`[data-plugin="${card.id}"] [data-cy="${part}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }
  const showReview = (card: PluginCard) => showInCard(card, 'plugin-review-details')
  function askUninstall(card: PluginCard) {
    confirmation.value = card
    void showInCard(card, 'plugin-confirmation')
  }
  async function preview(action: 'install' | 'update', card: PluginCard): Promise<ChangeEnded> {
    if (busy.value || card.mutationBlocked) return 'not-done'
    retirePreparation(true)
    const own: ReviewPreparation = {
      id: card.id,
      action,
      requestId: crypto.randomUUID(),
      generation: ++generation,
      stop: () => {},
    }
    preparation.value = own
    busy.value = true
    error.value = ''
    reviews.value.clear()
    own.stop =
      client?.onReviewProgress?.((progress) => {
        if (
          !currentPreparation(own) ||
          progress.id !== own.id ||
          progress.requestId !== own.requestId
        )
          return
        reviewProgress.value = { ...progress }
      }) ?? (() => {})
    const answer = await request({ kind: 'prepare', action, id: card.id, requestId: own.requestId })
    if (!currentPreparation(own)) return 'not-done'
    retirePreparation()
    const parsed = answer.ok ? PluginWindowReviewSchema.safeParse(answer.review) : null
    if (!parsed?.success || parsed.data.id !== card.id || parsed.data.action !== action) {
      error.value = actionFailure(`${action} ${card.name}`, answer)
      return 'not-done'
    }
    reviews.value.set(card.id, parsed.data)
    // An update that asks for nothing new installs on the same click.
    const { installed, changes } = parsed.data
    if (action === 'update' && installed && !changes.authors && !changes.permissions)
      return change('update', card)
    await showReview(card)
    return 'to-review'
  }
  async function cancelReview() {
    retirePreparation(true)
    const turn = ++generation
    reviews.value.clear()
    error.value = ''
    const answer = await request({ kind: 'close' })
    if (current(turn) && !answer.ok) error.value = actionFailure('close the plugin review', answer)
  }
  const start = (action: 'install' | 'update', card: PluginCard) =>
    needsReview(card) ? preview(action, card) : change(action, card)
  async function change(
    kind: 'install' | 'update' | 'uninstall',
    card: PluginCard,
  ): Promise<ChangeEnded> {
    const shown = reviews.value.get(card.id)
    const guarded = kind !== 'uninstall' && card.preparationRequired === true
    if (
      busy.value ||
      (kind !== 'uninstall' &&
        (card.preparationRequired || card.mutationBlocked) &&
        !pluginMutationAllowed(card, kind, shown))
    )
      return 'not-done'
    busy.value = true
    error.value = ''
    removalNotice.value = ''
    confirmation.value = null
    reviews.value.clear()
    const turn = ++generation
    screenId = null
    selected.value = null
    observer?.disconnect()
    // Main closes the existing screen while preserving only this validated review.
    // Uninstall closes it itself, so a stuck page can't stop the removal being sent.
    if (!guarded && kind !== 'uninstall') {
      const closed = await request({ kind: 'close' })
      if (!current(turn)) return 'not-done'
      if (!closed.ok) {
        busy.value = false
        error.value = actionFailure(`close ${card.name} Settings before ${kind}`, closed)
        return 'not-done'
      }
    }
    if (kind !== 'uninstall') starting.value = card.id
    const input: PluginSettingsRequest =
      kind === 'uninstall'
        ? { kind, id: card.id }
        : {
            kind,
            id: card.id,
            ...(guarded && shown ? { consent: pluginDisplayedConsent(shown) } : {}),
          }
    const answer = await request(input)
    if (!current(turn)) return 'not-done'
    starting.value = null
    busy.value = false
    if (answer.ok) {
      if (answer.cards) cards.value = answer.cards
      // A new install goes straight to the plugin's own page, where its setup is.
      const installed = cards.value.find((one) => one.id === card.id)
      if (kind === 'install' && installed?.installed && !cannotStart(installed))
        void configure(installed)
      if (kind === 'uninstall' && answer.removal) {
        removalNotice.value = [
          `${card.name}'s local data was ${answer.removal.data === 'deleted' ? 'deleted' : 'kept'}.`,
          answer.removal.notice,
        ]
          .filter(Boolean)
          .join(' ')
      }
      return 'done'
    } else {
      error.value = actionFailure(`${kind} ${card.name}`, answer, guarded)
      if (guarded) {
        const listed = await request({ kind: 'list' })
        if (!current(turn)) return 'not-done'
        if (listed.ok && listed.cards) cards.value = listed.cards
        else error.value += " Couldn't refresh plugins. Reopen Plugins."
      }
      return 'not-done'
    }
  }
  async function begin(): Promise<void> {
    stopReviews =
      client?.onReviewInvalidated?.(() => {
        if (!alive) return
        if (preparation.value || reviews.value.size > 0)
          error.value = 'Review is out of date. Review again.'
        retirePreparation(true)
        reviews.value.clear()
      }) ?? (() => {})
    stop =
      client?.onClosed((closedScreen) => {
        if (selected.value && closedScreen === screenId) {
          configurationFailed(
            {
              ok: false,
              error: unavailable,
              detail: 'The plugin Settings page closed unexpectedly.',
            },
            `keep ${selected.value.name} Settings open`,
          )
        }
      }) ?? (() => {})
    await readList()
    if (alive) scheduleHealth()
  }
  let begun: Promise<void> | undefined
  /** Once the list has answered. */
  const ready = (): Promise<void> => (begun ??= begin())
  function close(): void {
    retirePreparation(true)
    alive = false
    clearTimeout(healthTimer)
    generation++
    configurationAbort?.abort()
    stop()
    stopReviews()
    reviews.value.clear()
    observer?.disconnect()
    void request({ kind: 'close' })
  }

  return {
    cards,
    query,
    job,
    listAll,
    removalNotice,
    busy,
    starting,
    reviews,
    preparation,
    reviewProgress,
    progressLabel,
    access,
    selected,
    confirmation,
    section,
    stage,
    configurationState,
    shown,
    listState,
    refreshFailed,
    listMessage,
    listRetryable,
    failedRetries,
    updating,
    cannotStart,
    needsReview,
    retryable,
    errorNotice,
    runAction,
    retry,
    readListAgain,
    move,
    cancel,
    configure,
    retirePreparation,
    askUninstall,
    showReview,
    cancelReview,
    start,
    change,
    ready,
    close,
  }
}
