import { computed, onScopeDispose, ref } from 'vue'
import {
  plateWord,
  standingOf,
  standingWord,
  STANDING_LABEL,
  STANDING_TONE,
} from '../lib/agent-state'
import { capitalise } from '../lib/agent-state-parts/standing'
import { stillThinkingSays } from '../lib/still-thinking'
import type { SessionHeaderProps } from '../lib/session-header-props'
import type { AgentState } from '../../../shared/agent-state-contracts'
import { numberCalled } from '../../../shared/piece-called'

/** The state with only the numbers of whom it waits on: the header's line has little room. */
function briefly(state: AgentState | undefined): AgentState | undefined {
  if (state?.is === 'waiting-on-an-answer') return { ...state, from: numberCalled(state.from) }
  if (state?.is !== 'waiting-on-a-worker') return state
  const [first, ...more] = state.on
  return { ...state, on: [numberCalled(first), ...more.map(numberCalled)] }
}

/**
 * The header's standing and the provider's silence (moved out of `SessionHeader.vue` unchanged).
 */
export function useHeaderStanding(
  props: Readonly<
    Pick<
      SessionHeaderProps,
      'session' | 'facets' | 'state' | 'providerLimit' | 'waitsOnPurpose' | 'ownWait'
    >
  >,
) {
  /**
   * ⚠️ **This component decides NOTHING about what the session is doing** (099) — the same sentence
   * `ActivityPill` carries, for the same reason, one component further round the bar.
   *
   * Derive the status pill through {@link standingOf} from the same `facets` object as the plate. A separate status-to-word map can disagree with the plate during updates.
   *
   * ⚠️ **`props.status` is still a prop, and still on `data-status`.** It is the host's raw word,
   * which is what a diagnostic should say; the LABEL is the app's one answer. Do not re-introduce a visible string derived from it.
   */
  const standing = computed(() => standingOf(props.facets))
  const onPurpose = computed(() =>
    standing.value === 'elsewhere' ? (props.waitsOnPurpose ?? null) : null,
  )
  /** A wait the host's state names, on another agent or a pick, in the list's and panel's words. */
  const namedWait = computed(() =>
    (standing.value === 'elsewhere' &&
      (props.state?.is === 'waiting-on-an-answer' || props.state?.is === 'waiting-on-a-worker')) ||
    (standing.value === 'working' &&
      props.state?.is === 'active' &&
      props.state.waitingForAPick !== undefined)
      ? capitalise(standingWord(props.facets, props.state))
      : undefined,
  )
  const briefWait = computed(() =>
    namedWait.value === undefined
      ? undefined
      : capitalise(standingWord(props.facets, briefly(props.state))),
  )
  const holderWait = computed(() => (standing.value === 'idle' ? (props.ownWait ?? null) : null))
  const statusLabel = computed(() =>
    props.facets.being === 'starting'
      ? 'Starting'
      : (props.providerLimit?.word ??
        onPurpose.value?.says ??
        (holderWait.value === null
          ? (briefWait.value ?? STANDING_LABEL[standing.value])
          : capitalise(holderWait.value.brief))),
  )
  // Keep the detail that used to sit under the panel avatar, including names and wake times.
  const statusDetail = computed(() => {
    if (props.providerLimit) return props.providerLimit.detail
    if (onPurpose.value) return onPurpose.value.whole
    if (holderWait.value) return holderWait.value.detail
    if (namedWait.value) return namedWait.value
    if (props.facets.being === 'starting') return undefined
    const word = plateWord(props.facets, props.state)
    return capitalise(word) === statusLabel.value ? undefined : word
  })
  /** Whether the label is a wait said by a number, which is never cut in the middle. */
  const saysANumber = computed(
    () =>
      (statusLabel.value === briefWait.value && briefWait.value !== namedWait.value) ||
      (holderWait.value !== null &&
        holderWait.value.brief !== holderWait.value.word &&
        statusLabel.value === capitalise(holderWait.value.brief)),
  )
  /** The words as they stand in the header, wherever on its lines there is room for them. */
  const said = computed(() => ({
    text: props.providerLimit ? statusLabel.value : (onPurpose.value?.status ?? statusLabel.value),
    title: statusDetail.value,
    'aria-description': statusDetail.value,
    tabindex: statusDetail.value ? 0 : undefined,
    sessionId: onPurpose.value?.conversation ?? props.session?.sessionId,
  }))
  const statusTone = computed(() => STANDING_TONE[standing.value])

  /**
   * Provider liveness. The state is decided host-side; all the renderer does is show it and count
   * the seconds off `since`, so "silent 40s" keeps climbing instead of freezing at whatever it was
   * when the message was sent. The `pid` moved to the Info tab (079 §1 #5): the state is a
   * glance-state, the process is something you copy.
   */
  const now = ref(Date.now())
  const ticker = setInterval(() => (now.value = Date.now()), 1000)
  onScopeDispose(() => clearInterval(ticker))

  const liveness = computed(() => props.session?.liveness ?? null)
  const silentFor = computed(() =>
    liveness.value ? Math.max(0, Math.round((now.value - liveness.value.since) / 1000)) : 0,
  )
  /**
   * ⚑ **D-017b · only the silence is said** — *"silent 40s"*: a turn said it was working and nothing
   * has arrived since. ⛔ *provider live*, *ended* and *errored* were whether a process runs (`05` rule
   * 5), so the pill is drawn only while the provider is silent. The amber is a condition, not an error.
   */
  const providerSilent = computed(() => liveness.value?.state === 'silent')
  /** Why the provider is quiet: how long the model has been thinking, counted here, or the host's line. */
  const livenessDetail = computed(() => {
    const provider = liveness.value
    if (provider === null) return null
    if (provider.state === 'silent' && provider.thinking === true) {
      return stillThinkingSays(now.value - provider.since)
    }
    return provider.detail ?? null
  })

  return {
    standing,
    onPurpose,
    said,
    saysANumber,
    statusTone,
    liveness,
    silentFor,
    providerSilent,
    livenessDetail,
  }
}
