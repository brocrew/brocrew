<script lang="ts">
import { OFFERED_PROVIDERS } from '@brobot2/shared/providers'
import type { LaunchRefusal } from '../../../shared/runtime-ipc'

/** Whether the automatic sign-in check can add anything to the launch refusal. */
export function theCheckCanSayMore(refusedAs: LaunchRefusal | null | undefined): boolean {
  return refusedAs == null || refusedAs === 'sign-in'
}

/**
 * Mirrors SignInPanel's own visible rule (state non-null and not 'usable'), so the wrapper
 * does not open an empty gap when the answer is usable. Change both together.
 */
export function blockingGroupShows(input: {
  error: string | null
  authState: { state: string } | null
}): boolean {
  return input.error !== null || (input.authState !== null && input.authState.state !== 'usable')
}
</script>

<script setup lang="ts">
import type { HandedPath } from '../../../shared/attachment-contracts'
import { useAssistantSwitch } from '../composables/useAssistantConversation'
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import { onAServer as runsOnServer } from '@brobot2/shared'
import type {
  CapabilityStatus,
  CreateSessionInput,
  Provider,
  ProviderProgram,
} from '../../../shared/runtime-ipc'
import { A_STANDING_WARNS, DEFAULT_PROFILE_ID } from '../../../shared/runtime-ipc'
import type { ConversationRowView } from '../lib/conversation-row'
import type { LaunchChoices } from '../lib/launch-choices'
import { theFormSends, type PickedModel } from '../lib/model-lists'
import { NO_LAUNCH_CHOICES } from '../lib/launch-choices'
import { useLaunchConnection } from '../composables/useLaunchConnection'
import { CHANGEABLE_LIVE_IN, launchFailureWords } from '../lib/front-door-words'
import { joiningTheBox, shouldRestoreDraft } from '../lib/drafts'
import type { SendBlock } from '../lib/composer-notice'
import { askMeans, askMeansByDefault } from '../lib/approval-mode'
import { createSignInGesture } from '../lib/sign-in-gesture'
import { signInFact } from '../composables/useProfileSignIn'
import { useClientApi, useClientProviders } from '../client-provider/injection'
import { useProviderNames } from '../composables/useProviderNames'
import { useConnectionKinds } from '../composables/useConnectionKinds'
import { runsOnSignIn, takesAKey, unreachedSaid } from '../lib/connection-kinds'
import type { SendIntent } from '../lib/session-store'
import PromptComposer from './PromptComposer.vue'
import SessionHeader from './SessionHeader.vue'
import SignInPanel from './SignInPanel.vue'
import LaunchRefusalBox from './LaunchRefusalBox.vue'
import ModelPicker from './ModelPicker.vue'
import ConversationListStatus from './ConversationListStatus.vue'
import ProgramNotice from './ProgramNotice.vue'
import ConversationRow from './ConversationRow.vue'
import CheckAgainButton from './CheckAgainButton.vue'
import { KEY_CANNOT_PAY, KEY_CHECK_FAILED } from '../../../shared/api-key-error'
import type { ListedConversation } from '../lib/conversation-list'
import {
  conversationRowView,
  listedConversationRow,
  savedTitleOr,
} from '../lib/conversation-row-view'
import { providerLimitDisplay } from '../lib/provider-limit-status'
import { useProviderLabel } from '../composables/useProviderLabel'
import { useMinuteClock } from '../composables/useMinuteClock'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import { standingOf } from '../lib/agent-state'
import {
  LAUNCHER_FACETS,
  type NewConversationEmits,
  type NewConversationProps,
} from '../lib/new-conversation-props'

const props = withDefaults(defineProps<NewConversationProps>(), {
  approvalDefaultChosen: undefined,
  touch: false,
  providerReadiness: null,
})

const emit = defineEmits<NewConversationEmits>()

const profileId = computed(() => props.team?.profileId ?? DEFAULT_PROFILE_ID)
const who = computed(() => props.team?.name ?? 'BroBot')
const desktop = useClientApi().desktop
const folder = ref<string | null>(null)
const folderRefusal = ref<string | null>(null)

async function chooseFolder(): Promise<void> {
  const chosen = await desktop.chooseCwd()
  if (chosen == null) return
  folderRefusal.value = chosen.refusal ?? null
  if (chosen.refusal === undefined) folder.value = chosen.path
}

/** The folder typed for a server's conversation; kept apart from the Mac folder chosen above. */
const serverFolder = ref('')

function useAgentHome(): void {
  folder.value = null
  folderRefusal.value = null
}

const foldTitle = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
// Each card's title is its saved one, as the rail draws it, from the listing that carries it for
// every candidate, so the draft is scored against the same title the card shows.
const recentTitle = (row: ListedConversation): string => {
  const listed = listedConversationRow(row, null, null)
  return savedTitleOr(listed, listed.initialIdentity)
}
const assistant = useAssistantSwitch()
const recentConversations = computed(() => {
  const words = [...new Set(foldTitle(props.draft).match(/[\p{L}\p{N}]+/gu) ?? [])]
  return (props.recent ?? [])
    .filter(
      (row) => row.identity === profileId.value && row.sessionId !== assistant?.conversation.value,
    )
    .map((row) => ({
      row,
      matches: words.filter((word) => foldTitle(recentTitle(row)).includes(word)).length,
    }))
    .sort(
      (a, b) =>
        b.matches - a.matches ||
        b.row.updatedAt - a.row.updatedAt ||
        a.row.sessionId.localeCompare(b.row.sessionId),
    )
    .slice(0, 6)
    .map((card) => ({ ...card, view: recentRow(card.row) }))
})

const minute = useMinuteClock()

const providerLabel = useProviderLabel()
const cast = useWhoCalledWhom()
// The rail's own row for the same conversation: its avatar, its words and its limit. A
// conversation this window holds says what its rail row says, off the live facts the listing lacks.
function recentRow(row: ListedConversation): ConversationRowView {
  const listed = listedConversationRow(
    row,
    null,
    providerLimitDisplay(row, row.state, minute.value),
  )
  const said = cast.railSays.value?.get(row.sessionId)
  const shown = said
    ? {
        ...listed,
        facets: said.facets,
        standing: standingOf(said.facets),
        word: said.word,
        detail: said.detail,
        elsewhere: said.elsewhere === true,
      }
    : listed
  return conversationRowView(shown, {
    identity: row.called ?? null,
    agents: null,
    minute: minute.value,
    providerLabel,
  })
}

// Answers are about this Mac's sign-in, so none is drawn while a server connection is chosen.
const stillAsking = (asked: { readonly provider: Provider; readonly profileId: string }): boolean =>
  asked.provider === props.defaultProvider &&
  asked.profileId === profileId.value &&
  !onAServer.value

/** Answers check stillAsking: under the NewAgent overlay the pair can change mid-gesture. */
const signInClient = useClientProviders()
const providerName = useProviderNames(signInClient)
const connectionKinds = useConnectionKinds(signInClient)
/** Whether this computer lacks the program the provider would be signed in to with. */
const programMissing = (provider: Provider): boolean =>
  props.programs?.[provider]?.standing === 'missing' &&
  !(provider === props.defaultProvider && onAServer.value)
/** A provider whose kinds offer no sign-in is set up by adding a connection. */
const lacking = (provider: Provider): string =>
  connectionKinds.of(provider)?.some(runsOnSignIn) === false || programMissing(provider)
    ? 'set up'
    : 'signed in'
const notReady = (provider: Provider): string =>
  `${providerName(provider) ?? 'This provider'} isn't ${lacking(provider)}.`
const signInHere = createSignInGesture({
  pair: () => ({ provider: props.defaultProvider, profileId: profileId.value }),
  bridge: () => signInClient,
  fact: (pair) => signInFact(pair, signInClient),
  words: {
    signedIn: (pair) => `Signed in to ${providerName(pair.provider) ?? 'this provider'}.`,
    unchanged: 'Sign-in expired.',
  },
  stillAsking,
  checkWhileBusy: 'drop',
  // Raised when a sign-in or copy ends, whether it succeeded or not: a failed flow may still
  // have written a credential.
  settled: (phase, asked) => {
    if (phase !== 'checking') emit('auth-changed', asked.profileId)
  },
})

/** A drawn answer is about the old pair, so it is cleared when the pair changes. */
function forgetAnswer(): void {
  // Not while a gesture runs: the Cancel for a pending sign-in is inside SignInPanel, which
  // renders only while there is an answer. A gesture that ends on another pair clears itself.
  if (signInHere.busy !== 'idle') return
  signInHere.auth = null
  signInHere.notice = null
  signInHere.noticeSummary = null
}
watch([() => props.defaultProvider, profileId], forgetAnswer)

const launchSummary = computed(() => launchFailureWords(props.refusedAs) ?? undefined)

const blockingShowing = computed(() =>
  blockingGroupShows({ error: props.error, authState: signInHere.auth }),
)

/**
 * Shown when this computer's program warns (missing, unreadable or older than tested), unless the
 * conversation starts on a server. Does not block sending.
 */
const programNotice = computed<ProviderProgram | null>(() => {
  const program = props.programs?.[props.defaultProvider]
  return program === undefined || onAServer.value || !A_STANDING_WARNS[program.standing]
    ? null
    : program
})

/** Used while this provider's capabilities are unknown, so nothing is offered on a guess. */
const pendingCapability: CapabilityStatus = {
  state: 'absent',
  reason: 'Still asking this provider what it can do.',
  checkedAgainst: 'the capability fetch has not returned yet',
}
const signInCapability = computed<CapabilityStatus>(
  () => props.capabilities?.[props.defaultProvider]?.signIn ?? pendingCapability,
)
const reprovisionCapability = computed<CapabilityStatus>(
  () => props.capabilities?.[props.defaultProvider]?.reprovisionAuth ?? pendingCapability,
)

/** Judged by the refusal word, not the error text. */
watch(
  () => [props.busy, props.error] as const,
  ([busy, error], previous) => {
    const wasBusy = previous?.[0] ?? false
    if (!(wasBusy && !busy && error !== null)) return
    // A server's start is the server's to explain: this Mac's sign-in cannot fix it.
    if (props.touch || !launchedFromHere.value || onAServer.value) return
    lastSaidWhy = !theCheckCanSayMore(props.refusedAs)
    if (!lastSaidWhy) {
      void checkAuth(true)
      return
    }
    // The refusal said why: clear an earlier 'could not check' answer (a second box) and
    // re-ask an earlier expired or signed-out answer.
    if (signInHere.busy !== 'idle') return
    if (signInHere.auth?.state === 'unknown') {
      signInHere.auth = null
      return
    }
    if (signInHere.auth !== null && signInHere.auth.state !== 'usable') void checkAuth(true)
  },
)

/**
 * busy also rises for things this surface did not start, so the sign-in check runs only
 * after a send from here.
 */
const launchedFromHere = ref(false)
watch(
  () => props.busy,
  (busy) => {
    if (!busy) launchedFromHere.value = false
  },
)

/** While true, an automatic check answering 'unknown' clears the panel instead of drawing it. */
let lastSaidWhy = false

async function checkAuth(automatic = false): Promise<void> {
  await signInHere.check((said) =>
    automatic && lastSaidWhy && said.state === 'unknown' ? null : said,
  )
}

async function reprovisionAuth(): Promise<void> {
  await signInHere.copyMachineSignIn()
  // Re-check rather than assume the copy fixed it: the machine credential may itself be expired.
  await checkAuth()
}

async function signIn(): Promise<void> {
  await signInHere.signIn()
}

async function cancelSignIn(): Promise<void> {
  await signInHere.cancel()
}

const providers = computed<Provider[]>(() => [...OFFERED_PROVIDERS])

/** The parent holds the only copy of the choices. */
function choose(patch: Partial<LaunchChoices>): void {
  emit('update:choices', { ...props.choices, ...patch })
}

const {
  lists,
  modelMatchesProvider,
  readConnectionId,
  launchChoices,
  onAServer,
  launchReadiness,
  connectionPickable,
  awaitedServer,
  recordedMeanwhile,
} = useLaunchConnection(props, () =>
  choose({ connectionId: undefined, model: '', reasoningEffort: '' }),
)

const shownPick = computed(() => {
  const connectionId = readConnectionId.value
  if (connectionId === undefined) return null
  const heldChoice =
    modelMatchesProvider.value && props.choices.connectionId !== undefined
      ? props.choices
      : NO_LAUNCH_CHOICES
  const pair = theFormSends(heldChoice, launchChoices.value)
  return pair === null ? null : { provider: props.defaultProvider, connectionId, ...pair }
})

const shownEmpty = computed(() =>
  awaitedServer.value === undefined ? 'Choose a model' : `${awaitedServer.value.name} · Checking…`,
)

/**
 * Picking only records the choice, provider included, with the parent. Nothing is sent until
 * the launch.
 */
function startOn(pick: PickedModel): Promise<string | null> {
  choose({
    provider: pick.provider,
    model: pick.model,
    reasoningEffort: pick.effort ?? '',
    connectionId: pick.connectionId,
  })
  return Promise.resolve(null)
}

/** The phone has no such tab, so it says nothing there. */
const startsOnSays = props.touch ? null : `Change it later in ${CHANGEABLE_LIVE_IN}.`

/** The front door opens with the caret in the composer. */
const composer = ref<{ focus(): void } | null>(null)
onMounted(() => {
  if (!props.team && !props.touch) void nextTick(() => composer.value?.focus())
})

const firstApproval = ref<'ask' | 'auto' | null>(null)
const needsApproval = computed(
  () =>
    !props.team && (props.approvalDefaultChosen === false || props.defaultApprovalMode === null),
)
const launchMode = computed(
  () => firstApproval.value ?? (needsApproval.value ? null : (props.defaultApprovalMode ?? 'ask')),
)
const askSays = computed(() => {
  const declared = props.capabilities?.[props.defaultProvider]
  // A phone isn't the computer the agent runs on, and isn't told which kind that is.
  return props.touch && !onAServer.value
    ? askMeansByDefault(declared ? { [props.defaultProvider]: declared } : null, providerName)
    : askMeans(declared?.approvals, onAServer.value)
})
const saysOf = (mode: 'ask' | 'auto'): string =>
  mode === 'ask' ? askSays.value : 'Runs without asking.'
/** Under the choice: what the mode does where no button says it, and that a first choice stays. */
const modeSays = computed(() => {
  if (launchMode.value === null) return null
  const own = props.team || props.touch ? [saysOf(launchMode.value)] : []
  const where = props.touch ? 'on your computer' : 'in Settings'
  const stays = needsApproval.value
    ? [`Your choice stays for new conversations; change it ${where}.`]
    : []
  return [...own, ...stays].join(' ') || null
})
/** Read by useFrontDoorResolve through the frontDoor template ref. */
const signInUp = computed(
  () =>
    signInHere.busy !== 'idle' || blockingGroupShows({ error: null, authState: signInHere.auth }),
)
defineExpose({ signInUp })
const canChooseProvider = computed(
  () =>
    signInUp.value ||
    connectionPickable.value ||
    props.providerReadiness === null ||
    Object.values(props.providerReadiness).includes(true),
)
const providerChecks = computed(() =>
  providers.value.map((provider) => ({
    provider,
    check: lists.value.readiness(
      provider,
      props.team?.profileId,
      provider === props.defaultProvider ? readConnectionId.value : undefined,
    ),
  })),
)
/** What to say of the server the page starts on while it is not reached; whether it was before. */
const unreached = computed(() => {
  const row = launchChoices.value?.connections?.find(({ id }) => id === readConnectionId.value)
  const said = row === undefined ? null : unreachedSaid(row)
  if (said === null) return null
  return {
    said,
    disconnected: row?.auth?.state === 'unknown' && row.auth.server === 'disconnected',
  }
})
const unreachedServer = computed(() => unreached.value?.said ?? null)
/** The key the page starts on can't pay: once it can again, a check lets it start. */
const keyCannotPay = computed(() => keyProblem(props.defaultProvider) === KEY_CANNOT_PAY)
const checking = ref(false)
/** The last check of that key got no answer about it, which its standing doesn't say. */
const keyCheckFailed = ref(false)
watch(readConnectionId, () => (keyCheckFailed.value = false))
async function checkTheKey(provider: Provider, connectionId: string | undefined): Promise<void> {
  keyCheckFailed.value = false
  const said = await signInClient.checkApiKey({ provider, connectionId }).catch(() => null)
  keyCheckFailed.value = said === null || (!said.ok && !said.cannotPay && !said.rejected)
}
/** The way back for what the page starts on: its server or its key is asked again, then its list. */
async function checkAgain(): Promise<void> {
  if (checking.value) return
  const provider = props.defaultProvider
  const connectionId = readConnectionId.value
  const profile = profileId.value
  checking.value = true
  try {
    await (
      keyCannotPay.value
        ? checkTheKey(provider, connectionId)
        : signInClient.checkProviderAuth({
            provider,
            profileId: profile,
            connectionId,
            probe: true,
          })
    ).catch(() => undefined)
    await lists.value.read(provider, profile, { afresh: true, connectionId })
  } finally {
    checking.value = false
  }
}
/** How often a disconnected server is asked again by itself: as often as for an open conversation. */
const SERVER_RETRY_MS = 30_000
watch(
  () => unreached.value?.disconnected === true,
  (disconnected, _before, onCleanup) => {
    if (!disconnected) return
    const retry = setInterval(() => {
      void lists.value.read(props.defaultProvider, profileId.value, {
        afresh: true,
        quiet: true,
        connectionId: readConnectionId.value,
      })
    }, SERVER_RETRY_MS)
    onCleanup(() => clearInterval(retry))
  },
  { immediate: true },
)
/** What keeps the key a provider would start on from working, in its own words. */
function keyProblem(provider: Provider): string | null {
  const onThePage = provider === props.defaultProvider
  const choices = onThePage
    ? launchChoices.value
    : lists.value.choices(provider, props.team?.profileId)
  const connectionId = onThePage ? readConnectionId.value : choices?.defaultConnectionId
  const row = choices?.connections?.find(({ id }) => id === connectionId)
  const kind = connectionKinds.of(provider)?.find(({ id }) => id === row?.kind)
  const auth = choices?.auth
  return kind && takesAKey(kind) && (auth?.state === 'stale' || auth?.state === 'absent')
    ? auth.reason
    : null
}
function problemSaid(provider: Provider): string {
  if (provider === props.defaultProvider && unreachedServer.value !== null)
    return unreachedServer.value
  const ofItsKey = keyProblem(provider)
  if (ofItsKey === null) return notReady(provider)
  const unanswered = provider === props.defaultProvider && keyCheckFailed.value
  return `${providerName(provider) ?? 'This provider'}: ${unanswered ? KEY_CHECK_FAILED : ofItsKey}`
}
/** To the key that has to be put right, else to the page as it is. */
function openProviders(): void {
  if (keyProblem(props.defaultProvider) === null) emit('open-providers')
  else emit('open-providers', props.defaultProvider)
}
const providerProblems = computed(() =>
  providerChecks.value.flatMap(({ provider, check }) =>
    check.state === 'settled' && check.reason !== null
      ? [{ provider, said: problemSaid(provider) }]
      : [],
  ),
)
const checkingProviders = computed(
  () =>
    launchReadiness.value !== null &&
    providerChecks.value.some(
      ({ provider, check }) =>
        launchReadiness.value?.[provider] == null && check.state === 'pending',
    ),
)
/** No provider can start this, and none is still being checked. */
const noProviderFound = computed(() => !canChooseProvider.value && !checkingProviders.value)
const providerFailure = computed(() => {
  if (launchReadiness.value === null || launchReadiness.value[props.defaultProvider] === true)
    return null
  const check = lists.value.readiness(
    props.defaultProvider,
    props.team?.profileId,
    readConnectionId.value,
  )
  if (check.state !== 'settled' || check.reason === null) return null
  const auth = launchChoices.value?.auth
  const signedOut = auth?.state === 'absent' && (auth.why ?? 'no-login') === 'no-login'
  return signedOut &&
    connectionKinds.signsIn(props.defaultProvider, readConnectionId.value ?? '') === true
    ? notReady(props.defaultProvider)
    : keyProblem(props.defaultProvider) === null
      ? check.reason
      : problemSaid(props.defaultProvider)
})
const headerProvider = computed(() =>
  launchReadiness.value === null
    ? (providerName(props.defaultProvider) ?? 'this provider')
    : launchReadiness.value[props.defaultProvider] === true
      ? `${providerName(props.defaultProvider) ?? 'this provider'} · Ready`
      : undefined,
)
/** While the saved choice of Ask or Auto isn't read yet, which a start has to know. */
const CHECKING_SETTINGS = 'Checking your settings…'
const approvalBlocked = computed(
  () =>
    providerFailure.value ??
    (launchReadiness.value?.[props.defaultProvider] === false
      ? `${providerName(props.defaultProvider) ?? 'this provider'} isn't set up. Set it up in Settings → Providers.`
      : launchReadiness.value !== null && launchReadiness.value[props.defaultProvider] !== true
        ? `${providerName(props.defaultProvider) ?? 'this provider'} · Checking…`
        : launchMode.value === null || shownPick.value === null
          ? chooseSays.value
          : !props.team && props.defaultApprovalMode === null
            ? CHECKING_SETTINGS
            : null),
)
const connectionChosen = computed(
  () => modelMatchesProvider.value && props.choices.connectionId !== undefined,
)
const readyServers = computed(() =>
  providers.value.filter((provider) =>
    lists.value
      .choices(provider)
      ?.connections?.some(
        (connection) => runsOnServer(connection) && connection.auth?.state === 'usable',
      ),
  ),
)
const canPickReadyServer = computed(
  () => !props.team && !connectionChosen.value && !onAServer.value && readyServers.value.length > 0,
)
const firstProvider = computed(() => {
  if (
    props.team ||
    props.choices.provider !== null ||
    connectionChosen.value ||
    !lists.value.choices(props.defaultProvider)?.beforeFirstPick
  )
    return undefined
  // A pick refreshes only its own provider. Its answer takes precedence over older lists.
  for (const provider of providers.value) {
    const choices = lists.value.choices(provider)
    if (choices?.defaultConnectionId !== undefined && !choices.beforeFirstPick) return undefined
  }
  const usable = (provider: Provider) =>
    launchReadiness.value?.[provider] === true || readyServers.value.includes(provider)
  return usable(props.defaultProvider) ? undefined : providers.value.find(usable)
})
const SET_UP = 'Set up a provider'
const checkIt = computed(() => ({
  label: checking.value ? 'Checking…' : 'Check again',
  press: () => void checkAgain(),
}))
/** What the page starts on can't be used, and a server that can is one pick away. */
const choosingServer = computed(
  () => launchReadiness.value?.[props.defaultProvider] === false && canPickReadyServer.value,
)
/** What the person still has to choose before the first message, in one line. */
const chooseSays = computed(() => {
  const missing = [
    ...(launchMode.value === null ? ['Ask or Auto'] : []),
    ...(shownPick.value === null || choosingServer.value ? ['a model'] : []),
  ]
  return `Choose ${missing.join(' and ')} before sending.`
})
const launchBlocked = computed<SendBlock[]>(() => {
  if (awaitedServer.value !== undefined && !connectionChosen.value)
    return [{ words: shownEmpty.value }]
  if (approvalBlocked.value === null) return []
  if (choosingServer.value) return [{ words: chooseSays.value }]
  const words = approvalBlocked.value
  if (providerFailure.value === null) return [{ words, brief: words === CHECKING_SETTINGS }]
  if (unreachedServer.value !== null) return [{ words, fixes: [checkIt.value] }]
  const setUpHere =
    !props.touch && !onAServer.value && launchReadiness.value?.[props.defaultProvider] === false
  return setUpHere
    ? [
        {
          words,
          fixes: [
            { label: SET_UP, press: () => emit('open-providers', props.defaultProvider) },
            ...(keyCannotPay.value ? [checkIt.value] : []),
          ],
        },
      ]
    : [{ words }]
})

const recentHeadingId = useId()

/** A server's folder exactly as typed, none for its home; else the Mac folder chosen, if any. */
const cwdToSend = computed(() =>
  onAServer.value ? (serverFolder.value.trim() === '' ? null : serverFolder.value) : folder.value,
)

watch(onAServer, forgetAnswer)

/**
 * The text and attachments of the last start, held until it settles so a failed or
 * cancelled start can hand them back.
 */
let lastTried = ''
let lastTriedPaths: HandedPath[] = []
let cancelled = false

function cancel(): void {
  cancelled = true
  emit('cancel')
}

async function startWith(
  text: string,
  _intent: SendIntent = 'now',
  attachments: HandedPath[] = [],
): Promise<void> {
  const pick = shownPick.value
  if (pick === null || approvalBlocked.value !== null || props.busy) return
  const settings: CreateSessionInput & { profileId: string } = {
    provider: pick.provider,
    profileId: profileId.value,
    approvalMode: launchMode.value ?? 'ask',
    model: pick.model,
    connectionId: pick.connectionId,
    ...(cwdToSend.value === null ? {} : { cwd: cwdToSend.value }),
    ...(pick.effort === null ? {} : { reasoningEffort: pick.effort }),
  }
  if (props.submit) {
    launchedFromHere.value = true
    await props.submit(settings, text, attachments)
    return
  }
  lastTried = text
  lastTriedPaths = attachments
  launchedFromHere.value = true
  // The intent is always 'now' here: the composer is given 'starting' or 'idle', never 'busy'
  // (sendIntentFor).
  emit('start', settings, text, attachments)
}

// A start that fails or is cancelled hands its text back to this surface's own draft,
// joined to anything typed since.
watch(
  () => props.busy,
  (busy, wasBusy) => {
    const settled = wasBusy && !busy
    if (
      shouldRestoreDraft({ busy, wasBusy, error: props.error, lastTried }) ||
      (settled && cancelled && lastTried !== '')
    ) {
      emit('update:draft', joiningTheBox(props.draft, lastTried))
    }
    // Paths are handed back on their own condition: shouldRestoreDraft requires non-empty text,
    // and a send can be attachments only.
    if (settled && (props.error !== null || cancelled) && lastTriedPaths.length > 0) {
      props.handing.stage(lastTriedPaths)
    }
    // Consumed either way once the attempt has settled: a message is handed back at most once,
    // and never by a LATER attempt that happens to fail.
    if (settled) {
      lastTried = ''
      lastTriedPaths = []
      cancelled = false
    }
  },
)
</script>

<template>
  <section
    class="conversation-pane bb-conversation-ground"
    :class="{ 'touch-launcher': touch }"
    data-cy="new-conversation-surface"
    data-chat-theme="light"
  >
    <SessionHeader
      v-if="!props.team && !touch"
      :session="null"
      :status="null"
      :default-provider="headerProvider"
      :facets="LAUNCHER_FACETS"
      :starting="props.busy"
    />

    <div class="empty-stage" :class="{ 'team-stage': props.team }">
      <div class="front-door">
        <div class="launcher" data-cy="launcher-column">
          <div v-if="!props.team && !touch" class="es-head">
            <div class="empty-mark">
              <svg class="icon"><use href="#i-bot" /></svg>
            </div>
            <h2 class="bb-title">What should we work through?</h2>
          </div>

          <div v-if="onAServer" class="launcher-folder">
            <label for="launcher-server-folder">Folder on the server</label>
            <input
              id="launcher-server-folder"
              v-model="serverFolder"
              class="bb-input"
              data-cy="server-folder"
              autocomplete="off"
              spellcheck="false"
              placeholder="Empty: the agent’s own folder"
              :disabled="props.busy"
            />
          </div>
          <div v-else-if="props.team" class="launcher-folder">
            <span v-if="folder" :title="folder" data-cy="start-as-agent-folder">{{ folder }}</span>
            <span v-else data-cy="start-as-agent-no-folder">Its own folder</span>
            <button
              type="button"
              class="bb-button"
              data-cy="start-as-agent-choose-folder"
              @click="chooseFolder"
            >
              Choose folder…
            </button>
            <button
              v-if="folder"
              type="button"
              class="bb-button"
              data-cy="start-as-agent-use-home"
              @click="useAgentHome"
            >
              Use its own folder
            </button>
          </div>
          <p
            v-if="folderRefusal && !onAServer"
            class="note"
            data-cy="start-as-agent-folder-refused"
          >
            {{ folderRefusal }}
          </p>

          <ProgramNotice
            v-if="canChooseProvider && programNotice"
            class="program-notice"
            data-cy="launch-program"
            :data-standing="programNotice.standing"
            :role="programNotice.standing === 'missing' ? 'alert' : 'status'"
            :program="programNotice"
          />

          <div
            v-if="canChooseProvider && blockingShowing"
            class="blockers"
            data-cy="launch-blocked"
          >
            <LaunchRefusalBox
              v-if="props.error"
              :data-cy="props.team ? 'start-as-agent-refused' : undefined"
              :error="props.error"
              :summary="launchSummary"
              :detail="props.errorDetail"
              :text-cy="props.team ? 'start-as-agent-error' : 'command-error'"
            />
            <SignInPanel
              v-if="!touch"
              :display-name="providerName(props.defaultProvider)"
              :state="signInHere.auth"
              :sign-in="signInCapability"
              :reprovision="reprovisionCapability"
              :busy="signInHere.busy"
              :notice="signInHere.notice"
              :notice-summary="signInHere.noticeSummary"
              offer-providers
              @open-providers="emit('open-providers')"
              @check="checkAuth()"
              @reprovision="reprovisionAuth"
              @sign-in="signIn"
              @cancel-sign-in="cancelSignIn"
            />
          </div>

          <div v-if="!canChooseProvider" class="provider-setup-needed" role="status">
            <p
              v-for="problem in providerProblems"
              :key="problem.provider"
              class="note"
              data-cy="provider-readiness-failure"
            >
              {{ problem.said }}
            </p>
            <p v-if="checkingProviders" class="note">Checking providers…</p>
            <p v-if="noProviderFound && touch" class="note">Set up a provider on your computer.</p>
            <template v-else-if="noProviderFound">
              <p v-if="providerProblems.length === 0" class="note">
                Set up a provider to start a conversation.
              </p>
              <CheckAgainButton
                v-if="unreachedServer !== null"
                class="bb-button bb-button--primary"
                data-cy="server-check"
                :checking="checking"
                @check="checkAgain"
              />
              <button
                v-else
                type="button"
                class="bb-button bb-button--primary"
                data-cy="new-provider-setup"
                @click="openProviders"
              >
                {{ SET_UP }}
              </button>
              <CheckAgainButton
                v-if="unreachedServer === null && keyCannotPay"
                class="bb-button"
                data-cy="server-check"
                :checking="checking"
                @check="checkAgain"
              />
            </template>
          </div>
          <template v-else>
            <p v-if="touch" class="phone-message-label">Message</p>
            <PromptComposer
              ref="composer"
              :touch="touch"
              :reserve-notice="touch"
              send-label="Start"
              :state="props.busy ? 'starting' : 'idle'"
              :who="who"
              :placeholder="`What would you like ${who} to do?`"
              :draft="props.draft"
              :handing="props.handing"
              :can-attach="true"
              :blocked="launchBlocked"
              :submit="props.submit ? startWith : undefined"
              @send="startWith"
              @interrupt="cancel"
              @update:draft="(text) => emit('update:draft', text)"
            />
            <div class="said">
              <div class="choices" data-cy="launcher-choices">
                <div class="choice">
                  <span class="lbl">{{ touch ? 'Connection and model' : 'model' }}</span>
                  <ModelPicker
                    choose-connection
                    require-launch-pair
                    :providers="providers"
                    :profile-id="props.team?.profileId"
                    :readiness="launchReadiness"
                    :programs="props.programs"
                    :set-up="touch ? undefined : (provider) => emit('open-providers', provider)"
                    :shown="shownPick"
                    :fixed="Boolean(props.team && props.busy)"
                    :connection-id="readConnectionId"
                    :connection-provider="props.defaultProvider"
                    :first-provider="firstProvider"
                    :empty="touch ? 'Choose connection and model' : shownEmpty"
                    take-words="Use this model"
                    :take="startOn"
                    :reaches="() => startsOnSays"
                    :lists="lists"
                    :recorded-meanwhile="recordedMeanwhile"
                    :checking-connection="awaitedServer?.id"
                  />
                </div>
              </div>

              <div class="setting" data-cy="first-approval-choice">
                <p class="governs">
                  {{ needsApproval ? 'CHOOSE HOW THIS AGENT WORKS' : 'HOW THIS AGENT WORKS' }}
                </p>
                <div v-if="!props.team" class="first-approval-buttons">
                  <button
                    v-for="mode in ['ask', 'auto'] as const"
                    :key="mode"
                    type="button"
                    class="bb-button"
                    :class="{ 'bb-button--primary': launchMode === mode, 'bb-says': !touch }"
                    :data-cy="`choose-${mode}`"
                    :aria-pressed="launchMode === mode"
                    :disabled="props.busy"
                    @click="firstApproval = mode"
                  >
                    <strong>{{ mode === 'ask' ? 'Ask' : 'Auto' }}</strong>
                    <small v-if="!touch" :data-cy="`choose-${mode}-says`">{{ saysOf(mode) }}</small>
                  </button>
                </div>
                <p v-if="modeSays" class="note" data-cy="first-approval-description">
                  {{ modeSays }}
                </p>
              </div>
            </div>
          </template>
        </div>
        <section
          v-if="!touch"
          class="recent-conversations"
          :aria-labelledby="recentHeadingId"
          data-cy="recent-conversations"
        >
          <h2 :id="recentHeadingId" class="bb-heading">Pick up a conversation</h2>

          <ConversationListStatus
            v-if="props.recent == null"
            loading
            :error="props.recentError ?? null"
            :data-cy="props.recentError ? 'recent-error' : 'recent-loading'"
          />
          <p
            v-else-if="recentConversations.length === 0"
            class="recent-empty bb-card"
            data-cy="recent-empty"
          >
            No conversations yet.
          </p>
          <div v-else class="recent-grid">
            <button
              v-for="{ row, matches, view } in recentConversations"
              :key="row.sessionId"
              class="recent-card bb-card"
              type="button"
              :data-cy="`recent-conversation-${row.sessionId}`"
              :aria-label="`Open ${view.title}. ${view.status.hint ?? view.status.word ?? ''}`"
              @click="emit('open', row.sessionId)"
            >
              <ConversationRow :row="view" :minute="minute" />
              <span v-if="matches > 0" class="bb-chip bb-chip--accent">Title match</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  </section>
</template>

<style scoped src="./NewConversation.css"></style>
