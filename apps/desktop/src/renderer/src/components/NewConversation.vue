<script lang="ts">
import { SUPPORTED_PROVIDERS } from '@brobot2/shared/providers'
import type { LaunchRefusal } from '../../../shared/runtime-ipc'

/**
 * Whether the automatic sign-in check can add anything to the refusal: true for a
 * 'sign-in' refusal or a failure with no refusal word. Exported so node tests can call it.
 */
export function theCheckCanSayMore(refusedAs: LaunchRefusal | null | undefined): boolean {
  return refusedAs == null || refusedAs === 'sign-in'
}

/**
 * Mirrors SignInPanel's own visible rule (state non-null and not 'usable'), so the wrapper
 * does not open an empty gap when the answer is usable. Change both together.
 */
export function blockingGroupShows(input: {
  error: string | null
  /** `null` when there is no answer to draw; `usable` when the answer was "you are fine". */
  authState: { state: string } | null
}): boolean {
  return input.error !== null || (input.authState !== null && input.authState.state !== 'usable')
}
</script>

<script setup lang="ts">
import type { HandedPath } from '../../../shared/attachment-contracts'
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import { onAServer as runsOnServer } from '@brobot2/shared'
import type {
  CapabilityStatus,
  CreateSessionInput,
  Provider,
  ProviderProgram,
} from '../../../shared/runtime-ipc'
import { A_STANDING_WARNS, DEFAULT_PROFILE_ID } from '../../../shared/runtime-ipc'
import { sessionFacets } from '../lib/agent-state'
import type { ConversationRowView } from '../lib/conversation-row'
import type { LaunchChoices } from '../lib/launch-choices'
import { theFormSends, type PickedModel } from '../lib/model-lists'
import { useLaunchConnection } from '../composables/useLaunchConnection'
import { CHANGEABLE_LIVE_IN, launchFailureWords } from '../lib/front-door-words'
import { joiningTheBox, shouldRestoreDraft } from '../lib/drafts'
import type { SendBlock } from '../lib/composer-notice'
import { createSignInGesture } from '../lib/sign-in-gesture'
import { signInFact } from '../composables/useProfileSignIn'
import { useClientApi, useClientProviders } from '../client-provider/injection'
import { useProviderNames } from '../composables/useProviderNames'
import type { SendIntent } from '../lib/session-store'
import PromptComposer from './PromptComposer.vue'
import SessionHeader from './SessionHeader.vue'
import SignInPanel from './SignInPanel.vue'
import LaunchRefusalBox from './LaunchRefusalBox.vue'
import ModelPicker from './ModelPicker.vue'
import LoadingCards from './LoadingCards.vue'
import ConversationRow from './ConversationRow.vue'
import { conversationTitle, type ListedConversation } from '../lib/conversation-list'
import type { NewConversationEmits, NewConversationProps } from '../lib/new-conversation-props'
import { agentStateWords } from '../../../shared/agent-state'

const LAUNCHER_FACETS = sessionFacets({
  phase: null,
  status: null,
  activity: null,
  streaming: false,
  liveness: null,
})

const props = withDefaults(defineProps<NewConversationProps>(), {
  approvalDefaultChosen: undefined,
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
const recentConversations = computed(() => {
  const words = [...new Set(foldTitle(props.draft).match(/[\p{L}\p{N}]+/gu) ?? [])]
  return (props.recent ?? [])
    .filter((row) => row.identity === profileId.value)
    .map((row) => ({
      row,
      matches: words.filter((word) =>
        foldTitle(conversationTitle(row.label, row.named)).includes(word),
      ).length,
    }))
    .sort(
      (a, b) =>
        b.matches - a.matches ||
        b.row.updatedAt - a.row.updatedAt ||
        a.row.sessionId.localeCompare(b.row.sessionId),
    )
    .slice(0, 6)
})

function recentRow(row: ListedConversation): ConversationRowView {
  return {
    id: row.sessionId,
    facets: null,
    plateLabel: row.label,
    head: 'plain',
    title: conversationTitle(row.label, row.named),
    status: {
      profile: row.label,
      provider: providers.value.find((provider) => provider === row.provider) ?? null,
      word: agentStateWords(row.state),
      activityAt: row.updatedAt,
      elsewhere: row.inAnotherWindow ? 'Open in another window' : null,
    },
  }
}

// Answers are about this Mac's sign-in, so none is drawn while a server connection is chosen.
const stillAsking = (asked: { readonly provider: Provider; readonly profileId: string }): boolean =>
  asked.provider === props.defaultProvider &&
  asked.profileId === profileId.value &&
  !onAServer.value

/**
 * This surface's own sign-in gestures: the busy phase and notice belong to the launcher,
 * while what they learn also goes into the profile's shared sign-in fact. Answers are drawn
 * only while stillAsking, because the provider or profile can change while a gesture runs
 * (NewAgent is an overlay, so this stays mounted).
 */
const signInClient = useClientProviders()
const providerName = useProviderNames(signInClient)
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

/**
 * A settled answer is about the old provider and profile, so clear it when they change.
 * stillAsking only stops late answers from landing.
 */
function forgetAnswer(): void {
  // Not while a gesture runs: the Cancel for a pending sign-in is inside SignInPanel, which
  // renders only while there is an answer. A gesture that ends on another pair clears itself.
  if (signInHere.busy !== 'idle') return
  signInHere.auth = null
  signInHere.notice = null
  signInHere.noticeSummary = null
}
watch([() => props.defaultProvider, profileId], forgetAnswer)

/** The short problem and next step for the last failed start, where its reason establishes them. */
const launchSummary = computed(() => launchFailureWords(props.refusedAs) ?? undefined)

const blockingShowing = computed(() =>
  blockingGroupShows({ error: props.error, authState: signInHere.auth }),
)

/**
 * Shown when the program's standing warns (missing, unreadable or older than tested).
 * Does not block sending.
 */
const programNotice = computed<ProviderProgram | null>(() => {
  const program = props.programs?.[props.defaultProvider]
  return program === undefined || !A_STANDING_WARNS[program.standing] ? null : program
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

/**
 * After a start sent from here fails, ask the provider about the sign-in. Key off the refusal
 * word, never the error text. Where the refusal already explained the failure, only deal with
 * an earlier answer (below).
 */
watch(
  () => [props.busy, props.error] as const,
  ([busy, error], previous) => {
    const wasBusy = previous?.[0] ?? false
    if (!(wasBusy && !busy && error !== null)) return
    // A server's start is the server's to explain: this Mac's sign-in cannot fix it.
    if (!launchedFromHere.value || onAServer.value) return
    lastSaidWhy = !theCheckCanSayMore(props.refusedAs)
    if (!lastSaidWhy) {
      void checkAuth(true)
      return
    }
    // The refusal already said why: clear an earlier 'could not check' answer, which would be a
    // second box, and re-ask an earlier expired or not-signed-in answer so the provider keeps
    // or clears it. Skipped while a gesture runs.
    if (signInHere.busy !== 'idle') return
    if (signInHere.auth?.state === 'unknown') {
      signInHere.auth = null
      return
    }
    if (signInHere.auth !== null && signInHere.auth.state !== 'usable') void checkAuth(true)
  },
)

/**
 * Whether the settling launch was started by this surface. The busy prop also rises for
 * things this surface did not start (resolving the door, other launches), so the sign-in
 * check runs only after a send from here. Cleared when busy falls.
 */
const launchedFromHere = ref(false)
watch(
  () => props.busy,
  (busy) => {
    if (!busy) launchedFromHere.value = false
  },
)

/**
 * Whether the latest failed start from here was refused with a word that already explains
 * it. While true, an automatic check answering 'unknown' clears the panel instead of
 * drawing it. A person's Check again (checkAuth() with no argument) is drawn whatever it answers.
 */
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

/**
 * Sign this profile in. The promise stays pending for as long as the browser flow takes, which is
 * why the busy phase drives a Cancel button beside it rather than a spinner alone.
 */
async function signIn(): Promise<void> {
  await signInHere.signIn()
}

/** A cancel that could not be delivered says so, or the sign-in it did not stop looks cancelled. */
async function cancelSignIn(): Promise<void> {
  await signInHere.cancel()
}

const providers = computed<Provider[]>(() => [...SUPPORTED_PROVIDERS])

/**
 * Merges the patch onto the current choices prop, so the parent holds the only copy of the
 * choices (see LaunchChoices for why it lives there).
 */
function choose(patch: Partial<LaunchChoices>): void {
  emit('update:choices', { ...props.choices, ...patch })
}

const {
  lists,
  modelMatchesProvider,
  readConnectionId,
  launchChoices,
  launchReadiness,
  connectionToSend,
  connectionPickable,
} = useLaunchConnection(props, () =>
  choose({ connectionId: undefined, model: '', reasoningEffort: '' }),
)

const shownPick = computed<PickedModel | null>(() => {
  if (readConnectionId.value !== undefined && launchChoices.value === null) return null
  const model = props.choices.model.trim()
  if (model !== '' && modelMatchesProvider.value) {
    return {
      provider: props.defaultProvider,
      model,
      effort: props.choices.reasoningEffort === '' ? null : props.choices.reasoningEffort,
      ...(readConnectionId.value === undefined ? {} : { connectionId: readConnectionId.value }),
    }
  }
  const starts = props.team ? null : (launchChoices.value?.defaultModel ?? null)
  return starts === null
    ? null
    : {
        provider: props.defaultProvider,
        ...starts,
        ...(readConnectionId.value === undefined ? {} : { connectionId: readConnectionId.value }),
      }
})

const shownEmpty = computed(() =>
  props.team
    ? `Default: ${providerName(props.defaultProvider) ?? 'this provider'}`
    : 'Choose a model',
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

const startsOnSays = `Change it later in ${CHANGEABLE_LIVE_IN}.`

/**
 * The front door opens with the caret in the composer, through PromptComposer's exposed
 * focus(). Not on an agent's sheet.
 */
const composer = ref<{ focus(): void } | null>(null)
onMounted(() => {
  if (!props.team) void nextTick(() => composer.value?.focus())
})

/**
 * The model and effort to send: a person's pick on the provider shown, else the last pick where
 * the host would not start on it anyway (defaultModelToSend), else null so the host resolves the
 * default. An agent's sheet gets no supplied last pick.
 */
const sends = computed(() => {
  const supplied = props.team ? null : launchChoices.value
  return modelMatchesProvider.value
    ? theFormSends(props.choices, supplied)
    : (supplied?.defaultModelToSend ?? null)
})

const firstApproval = ref<'ask' | 'auto' | null>(null)
const needsApproval = computed(
  () =>
    !props.team && (props.approvalDefaultChosen === false || props.defaultApprovalMode === null),
)
const launchMode = computed(
  () => firstApproval.value ?? (needsApproval.value ? null : (props.defaultApprovalMode ?? 'ask')),
)
/**
 * Exposed to useFrontDoorResolve: while a sign-in is shown or running, a readiness answer
 * does not move the door off the provider on screen, and the door re-resolves when it closes.
 */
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
const providerProblems = computed(() =>
  providerChecks.value.flatMap(({ provider, check }) =>
    check.state === 'settled' && check.reason !== null ? [{ provider, reason: check.reason }] : [],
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
const providerFailure = computed(() => {
  if (launchReadiness.value === null || launchReadiness.value[props.defaultProvider] === true)
    return null
  const check = lists.value.readiness(
    props.defaultProvider,
    props.team?.profileId,
    readConnectionId.value,
  )
  return check.state === 'settled' ? check.reason : null
})
const headerProvider = computed(() =>
  launchReadiness.value === null
    ? (providerName(props.defaultProvider) ?? 'this provider')
    : launchReadiness.value[props.defaultProvider] === true
      ? `${providerName(props.defaultProvider) ?? 'this provider'} · Ready`
      : undefined,
)
const approvalBlocked = computed(
  () =>
    providerFailure.value ??
    (launchReadiness.value?.[props.defaultProvider] === false
      ? `${providerName(props.defaultProvider) ?? 'this provider'} isn't set up. Set it up in Settings → Providers.`
      : launchReadiness.value !== null && launchReadiness.value[props.defaultProvider] !== true
        ? `${providerName(props.defaultProvider) ?? 'this provider'} · Checking…`
        : (!props.team && props.defaultApprovalMode === null) || launchMode.value === null
          ? 'Choose Ask or Auto before sending.'
          : null),
)
/** Whether the connection this starts on runs on a server, where the folder is typed. */
const onAServer = computed(() =>
  runsOnServer(launchChoices.value?.connections?.find(({ id }) => id === readConnectionId.value)),
)
const canPickReadyServer = computed(
  () =>
    !props.team &&
    !(modelMatchesProvider.value && props.choices.connectionId !== undefined) &&
    !onAServer.value &&
    providers.value.some((provider) =>
      lists.value
        .choices(provider)
        ?.connections?.some(
          (connection) => runsOnServer(connection) && connection.auth?.state === 'usable',
        ),
    ),
)
const launchBlocked = computed<SendBlock[]>(() => {
  if (approvalBlocked.value === null) return []
  const choosingServer =
    launchReadiness.value?.[props.defaultProvider] === false && canPickReadyServer.value
  return [{ words: choosingServer ? shownEmpty.value : approvalBlocked.value }]
})

const recentHeadingId = useId()

/** A server's folder exactly as typed, none for its home; else the Mac folder chosen, if any. */
const cwdToSend = computed(() =>
  onAServer.value ? (serverFolder.value.trim() === '' ? null : serverFolder.value) : folder.value,
)

const settings = computed<CreateSessionInput & { profileId: string }>(() => ({
  provider: props.defaultProvider,
  profileId: profileId.value,
  approvalMode: launchMode.value ?? 'ask',
  ...(cwdToSend.value === null ? {} : { cwd: cwdToSend.value }),
  ...(sends.value === null ? {} : { model: sends.value.model }),
  ...(connectionToSend.value === undefined ? {} : { connectionId: connectionToSend.value }),
  ...(sends.value?.effort == null ? {} : { reasoningEffort: sends.value.effort }),
}))

// The sign-in answer is about this Mac, so it is not shown for a server connection.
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
  if (approvalBlocked.value !== null || props.busy) return
  if (props.submit) {
    launchedFromHere.value = true
    await props.submit(settings.value, text, attachments)
    return
  }
  lastTried = text
  lastTriedPaths = attachments
  launchedFromHere.value = true
  // The intent is always 'now' here: the composer is given 'starting' or 'idle', never 'busy'
  // (sendIntentFor).
  emit('start', settings.value, text, attachments)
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
    data-cy="new-conversation-surface"
    data-chat-theme="light"
  >
    <SessionHeader
      v-if="!props.team"
      :session="null"
      :status="null"
      :default-provider="headerProvider"
      :facets="LAUNCHER_FACETS"
      :starting="props.busy"
    />

    <div class="empty-stage" :class="{ 'team-stage': props.team }">
      <div class="front-door">
        <div class="launcher" data-cy="launcher-column">
          <div v-if="!props.team" class="es-head">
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
              placeholder="Empty: home folder"
              :disabled="props.busy"
            />
          </div>
          <div v-else-if="props.team" class="launcher-folder">
            <span v-if="folder" :title="folder" data-cy="start-as-agent-folder">{{ folder }}</span>
            <span v-else data-cy="start-as-agent-no-folder">Agent home</span>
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
              Use agent home
            </button>
          </div>
          <p
            v-if="folderRefusal && !onAServer"
            class="note"
            data-cy="start-as-agent-folder-refused"
          >
            {{ folderRefusal }}
          </p>

          <div
            v-if="canChooseProvider && programNotice"
            class="program-notice"
            data-cy="launch-program"
            :data-standing="programNotice.standing"
            :role="programNotice.standing === 'missing' ? 'alert' : 'status'"
          >
            <p class="p-body">{{ programNotice.said }}</p>
            <a
              v-if="programNotice.help"
              class="p-help"
              :href="programNotice.help.url"
              target="_blank"
              rel="noopener"
            >
              {{ programNotice.help.label }}
            </a>
          </div>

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
              :text-cy="props.team ? 'start-as-agent-error' : 'command-error'"
            />
            <SignInPanel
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
              {{ providerName(problem.provider) ?? 'This provider' }} isn't signed in.
            </p>
            <p v-if="checkingProviders" class="note">Checking providers…</p>
            <template v-else>
              <p v-if="providerProblems.length === 0" class="note">
                Set up a provider to start a conversation.
              </p>
              <button
                type="button"
                class="bb-button bb-button--primary"
                data-cy="new-provider-setup"
                @click="emit('open-providers')"
              >
                Set up a provider
              </button>
            </template>
          </div>
          <template v-else>
            <PromptComposer
              ref="composer"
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
                  <span class="lbl">model</span>
                  <ModelPicker
                    choose-connection
                    :providers="providers"
                    :profile-id="props.team?.profileId"
                    :readiness="launchReadiness"
                    :programs="props.programs"
                    :set-up="(provider) => emit('open-providers', provider)"
                    :shown="shownPick"
                    :fixed="Boolean(props.team && props.busy)"
                    :connection-id="readConnectionId"
                    :connection-provider="props.defaultProvider"
                    :empty="shownEmpty"
                    take-words="Start on this"
                    :take="startOn"
                    :reaches="() => startsOnSays"
                    :lists="lists"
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
                    :class="{ 'bb-button--primary': launchMode === mode }"
                    :data-cy="`choose-${mode}`"
                    :aria-pressed="launchMode === mode"
                    :disabled="props.busy"
                    @click="firstApproval = mode"
                  >
                    {{ mode === 'ask' ? 'Ask' : 'Auto' }}
                  </button>
                </div>
                <p v-if="launchMode" class="note" data-cy="first-approval-description">
                  {{ launchMode === 'ask' ? 'Asks before acting.' : 'Runs without asking.' }}
                </p>
              </div>
            </div>
          </template>
        </div>
        <section
          class="recent-conversations"
          :aria-labelledby="recentHeadingId"
          data-cy="recent-conversations"
        >
          <h2 :id="recentHeadingId" class="bb-heading">Pick up a conversation</h2>

          <p
            v-if="props.recent == null && props.recentError"
            class="recent-empty bb-card"
            data-cy="recent-error"
          >
            Couldn't read recent conversations. Trying again…
          </p>
          <LoadingCards v-else-if="props.recent == null" :count="3" data-cy="recent-loading" />
          <p
            v-else-if="recentConversations.length === 0"
            class="recent-empty bb-card"
            data-cy="recent-empty"
          >
            No conversations yet.
          </p>
          <div v-else class="recent-grid">
            <button
              v-for="{ row, matches } in recentConversations"
              :key="row.sessionId"
              class="recent-card bb-card"
              type="button"
              :data-cy="`recent-conversation-${row.sessionId}`"
              :aria-label="`Open ${conversationTitle(row.label, row.named)}. ${row.label}. ${agentStateWords(row.state)}${row.inAnotherWindow ? ' · open in another window' : ''}`"
              @click="emit('open', row.sessionId)"
            >
              <ConversationRow :row="recentRow(row)" />
              <span v-if="matches > 0" class="bb-chip bb-chip--accent">Title match</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  </section>
</template>

<style scoped src="./NewConversation.css"></style>
