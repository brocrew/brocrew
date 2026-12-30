<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import type { ProviderDescriptor } from '@brobot2/shared'
import { useClientProviders } from '../client-provider/injection'
import { PROVIDER_PARTS, type ProviderPart } from '../lib/provider-parts'
import type {
  CapabilityStatus,
  Provider,
  ProviderCapabilityMap,
  ProviderResources,
  ProviderUsageReading,
  ProgramToTry,
  ProviderProgramNow,
} from '../../../shared/runtime-ipc'
import { A_STANDING_WARNS, DEFAULT_PROFILE_ID } from '../../../shared/runtime-ipc'
import type { ProviderCondition } from '../../../shared/provider-limit'
import {
  limitsDisplayLabel,
  limitsDisplayWords,
  type LimitsDisplayState,
} from '../lib/limits-display'
import { resourcesSays, resourcesInShort } from '../lib/provider-card-says'
import type { ModelLists } from '../lib/model-lists'
import { readableError } from '../lib/session-record'
import { wasCancelled } from '../lib/sign-in-gesture'
import { checkRanOutOfTime, COPY_MACHINE_SIGN_IN, signInProblem } from '../lib/credential-words'
import { usageTitle } from '../lib/usage-limit'
import { useModelLists } from '../composables/useModelLists'
import type { ProviderSetupSays } from '../lib/provider-setup'
import { useProviderKey } from '../composables/useProviderKey'
import CopyButton from './CopyButton.vue'
import CheckAgainButton from './CheckAgainButton.vue'
import SignInPanel from './SignInPanel.vue'
import { createProviderAccess, type ProviderAccess } from '../lib/provider-access'
import { useConnectionKinds } from '../composables/useConnectionKinds'
import { signInFact } from '../composables/useProfileSignIn'
import { providerStanding } from '../lib/provider-row'
import { modelsAfterConnection } from '../lib/models-after-connection'
import { useProviderSetup } from '../composables/useProviderSetup'
import { useProviderCardUsage } from '../composables/useProviderCardUsage'
import { useProviderCardSetup } from '../composables/useProviderCardSetup'
import ProgramNotice from './ProgramNotice.vue'
import ProviderInstall from './ProviderInstall.vue'
import ProviderLimitLines from './ProviderLimitLines.vue'
import ProviderMark from './ProviderMark.vue'
import ProviderBandFacts from './ProviderBandFacts.vue'
import ProviderDetailsSheet from './ProviderDetailsSheet.vue'
import OverlayHost from './OverlayHost.vue'
import SheetShell from './SheetShell.vue'
import ErrorDetails from './ErrorDetails.vue'
import ProviderSetupProgress from './ProviderSetupProgress.vue'
import ProviderConnections from './ProviderConnections.vue'
import { useFocusKept } from '../composables/useFocusKept'
import ProviderModelsFold from './ProviderModelsFold.vue'
import ProviderResourcesPart from './ProviderResourcesPart.vue'
import ProviderVersionPart from './ProviderVersionPart.vue'

/**
 * ⚑ One provider, for BroBot's own profile — the one a new conversation runs on: whether it is
 * ready and on which login, its API key, its program's version, its usage, what its agents use right
 * now, and its models. ⚑ the screen reads the provider-wide facts (version, usage, what is
 * running, the change notices) and hands them down; the card reads the login and the key itself.
 *
 * 🔒 **The key field**: the key is in the field until it is sent, and the field is cleared as it is
 * sent. Nothing answers with the key, and nothing here logs it.
 *
 * Display names and sign-in words come from supplied provider facts.
 */
const props = withDefaults(
  defineProps<{
    setupRequested?: boolean
    /** The setup asked for is a sign-in to a connection that is already in use. */
    setupForSignIn?: boolean
    /** The list owns these readings. */
    access: ProviderAccess
    provider: Provider
    descriptor: ProviderDescriptor
    capabilities: ProviderCapabilityMap | null
    /** This provider's usage warning, or `null` when it has sent none. */
    limit: ProviderCondition | null
    /** `null`: the warnings have not been read yet; `false`: the last read did not answer. */
    limitsRead: boolean | null
    limitsDisplay?: LimitsDisplayState
    clock: number
    /**
     * The program's version, `null` before the read lands. `program` says which one runs, from
     * where — one a person installed, or the copy BroBot carries — and how it stands against the
     * tested versions where a range applies.
     */
    version: ProviderProgramNow | null
    /** The newest reading per window — `null` before the read lands; `[]` is *no reading yet*. */
    readings: readonly ProviderUsageReading[] | null
    /** What its agents use right now — `null` before the first sample. */
    resources: ProviderResources | null
    /** ⚑ The screen stopped sampling: the window is not in front. */
    resourcesPaused: boolean
    /** Why the last sample failed, or `null`. */
    resourcesError: string | null
    /** ⚑ Moves when the provider says its login changed — the card asks again. */
    loginMoved: number
    /** Injectable for tests; the window's one holder otherwise. */
    lists?: ModelLists
    /**
     * How its tool is installed and signed in here: `null` when there is nothing to set up outside
     * BroBot, absent while main does not report it.
     */
    setup?: ProviderSetupSays | null
    /** Reads the program and its version again; resolves once it answered. */
    readVersions: (tryStarting?: ProgramToTry) => Promise<void>
    /** Which parts are open; a part not named is open. */
    open?: Readonly<Partial<Record<ProviderPart, boolean>>>
  }>(),
  { lists: undefined, setup: undefined, open: undefined },
)

const client = useClientProviders()

const emit = defineEmits<{
  /** A person pressed a part's heading: fold it, or open it. */
  toggle: [part: ProviderPart]
  /** A folded part has something wrong to say, so it asks to be opened. */
  reveal: [part: ProviderPart]
  /** A sign-in or a copy settled for this profile: what the window holds about it is old. */
  authChanged: [profileId: string]
  /** How many connections the card lists; `null` while that is not known. */
  listed: [count: number | null]
  /** Its program was just installed from here: a reading that calls it missing is out of date. */
  installed: []
}>()

const nativeSetup = useProviderSetup(
  () => props.provider,
  async (operation) => {
    if (operation === 'install') {
      justInstalled.value = nativeSetup.state.value?.progress ?? null
      emit('installed')
    }
    await nextTick()
    if (!cardOpen) return
    await aPersonChecksAgain(false)
    if (operation !== 'signIn') return
    if (confirmedSignIn.value) {
      noticeSays(
        nativeSetup.state.value?.completedSignInMessage ?? 'Signed in.',
        false,
        'Signed in.',
      )
    } else if (signInAccess.unanswered.value === null) {
      noticeSays(signInProblem(signInAuth.value) || "Couldn't check the sign-in.", true)
    }
  },
)
const programMissing = computed(() => props.version?.program?.standing === 'missing')
/** One that ended well has nothing to say beside a program that is missing now. */
const installProgress = computed(() => {
  const state = nativeSetup.state.value
  return state === null || state.phase === 'installed' ? '' : state.progress
})
/** What an installation that just ended said, until the program itself has been read. */
const justInstalled = ref<string | null>(null)
watch(
  () => props.version,
  (read) => {
    if (read !== null) justInstalled.value = null
  },
)
const nativeSignIn = computed(
  () => nativeSetup.state.value?.available === true && nativeSetup.state.value.supported.signIn,
)
const canSignInAgain = computed(
  () => nativeSignIn.value || props.capabilities?.[props.provider]?.signIn.whileSignedIn === true,
)

const name = computed(() => props.descriptor.displayName)

const partIds = useId()
const isOpen = (part: ProviderPart): boolean => props.open?.[part] ?? true
const lists = computed(() => props.lists ?? useModelLists(client))

const PENDING: CapabilityStatus = {
  state: 'absent',
  reason: 'Still asking this provider what it can do.',
  checkedAgainst: 'the capability fetch has not returned yet',
}
const signIn = computed(() => props.capabilities?.[props.provider]?.signIn ?? PENDING)
const reprovision = computed(() => props.capabilities?.[props.provider]?.reprovisionAuth ?? PENDING)

/* ------------------------------------------------------------------ status */

const access = props.access
const auth = access.auth
const connectionKinds = useConnectionKinds(client)
const subscription = (): string | undefined => connectionKinds.builtIn(props.provider, 'sign-in')
const signInAccess = createProviderAccess(
  () => props.provider,
  () => emit('authChanged', DEFAULT_PROFILE_ID),
  () => client,
  (pair) => signInFact(pair, client),
  subscription,
)
const { auth: signInAuth, authBusy, asked, withGesture, check } = signInAccess
const confirmedSignIn = computed(
  () => signInAuth.value?.state === 'usable' && signInAccess.unanswered.value === null,
)
const signingIn = computed(() => authBusy.value === 'signing-in' || nativeSetup.signingIn.value)
/** While the program waits for a browser, the person may sign in without it and check. */
const waitsForTheBrowser = computed(() => nativeSetup.state.value?.withoutBrowser !== undefined)
const mayCheckAgain = computed(
  () => authBusy.value === 'idle' && (waitsForTheBrowser.value || !setupBusy.value),
)
const authNotice = ref<string | null>(null)
const authNoticeSummary = ref<string | null>(null)
/** Whether the notice above warns or refuses, rather than saying how a gesture is going. */
const authNoticeWarns = ref(false)

/** The notice a login gesture answers with, and whether it warns. */
function noticeSays(text: string | null, warns: boolean, summary?: string): void {
  authNotice.value = text
  authNoticeSummary.value = text === null ? null : (summary ?? text)
  authNoticeWarns.value = warns
}
/** Starts the program a connection runs on, to say whether it does. */
const checkProgram = (connectionId?: string): Promise<void> =>
  props.readVersions({ provider: props.provider, connectionId })
/** A person's Check again: the login, and the program and its version with it. */
async function aPersonChecksAgain(publishChange = true): Promise<void> {
  const provider = props.provider
  const target = signInAccess
  const probe = publishChange && props.descriptor.signIn.manualProbe === true
  const workedBefore = target.auth.value?.state === 'usable'
  // Not waited for: a program that hangs must not hold up what the sign-in answers.
  void checkProgram(subscription())
  await target.check(probe)
  const late = target.unanswered.value
  await access.readDefault()
  if (target.asked().connectionId !== access.asked().connectionId) await access.check()
  // Signed in without the browser: the program that still waits for it is not needed. Where a
  // sign-in worked before, that does not show whether the new one has come, so it goes on.
  const worksNow = !workedBefore && target.auth.value?.state === 'usable'
  if (publishChange && worksNow && nativeSetup.signingIn.value) await nativeSetup.cancel(false)
  if (late !== null) noticeSays(late, true, 'The check timed out. Check again.')
  // The last notice stays while a new check runs, so what is under it holds its place.
  else if (probe && provider === props.provider) {
    if (target.auth.value?.state !== 'usable') noticeSays(null, false)
    else
      noticeSays(
        props.descriptor.signIn.manualProbeSuccess ?? 'Sign-in works.',
        false,
        'Sign-in works.',
      )
  }
  if (
    late === null &&
    cardOpen &&
    provider === props.provider &&
    target.auth.value?.state === 'usable'
  ) {
    if (publishChange) emit('authChanged', DEFAULT_PROFILE_ID)
    await refreshConnectedModels()
  }
}

/** Offered where this computer's sign-in can be copied and none is working here. */
const canCopySignIn = computed(
  () =>
    reprovision.value.state === 'available' &&
    !nativeSignIn.value &&
    signInAuth.value !== null &&
    signInAuth.value.state !== 'usable' &&
    !checkRanOutOfTime(signInAuth.value),
)
async function copyMachineSignIn(): Promise<void> {
  await withGesture('copying', async () => {
    noticeSays(null, false)
    try {
      const outcome = await client.reprovisionProviderAuth(asked())
      noticeSays(
        outcome === 'replaced'
          ? 'Copied your machine sign-in into this profile.'
          : 'Sign-in expired.',
        outcome !== 'replaced',
        outcome === 'replaced' ? 'Sign-in copied.' : "Sign-in wasn't copied.",
      )
    } catch (error) {
      noticeSays(readableError(error), true)
    }
  })
  // ⚑ No check here: a copy that landed is a login notice, which asks again (`loginMoved`).
}

async function signInHere(): Promise<boolean> {
  if (nativeSignIn.value) {
    await nativeSetup.signIn()
    return false
  }
  let connected = false
  await withGesture('signing-in', async () => {
    noticeSays(
      'Finish signing in in your browser, then come back.',
      false,
      'Finish signing in in your browser.',
    )
    try {
      const result = await client.signInProvider(asked())
      if (wasCancelled(result)) return noticeSays(null, false)
      if (result.success || signInAuth.value?.state !== 'usable') signInAuth.value = result.state
      connected = result.success && signInAuth.value?.state === 'usable'
      noticeSays(
        result.success
          ? (result.presentation?.message ?? 'Signed in.')
          : (result.detail ?? 'The sign-in did not complete.'),
        !result.success,
        result.success ? 'Signed in.' : "Couldn't sign in. Try again.",
      )
    } catch (error) {
      noticeSays(readableError(error), true)
    }
  })
  if (connected) {
    await access.readDefault()
    if (signInAccess.asked().connectionId !== access.asked().connectionId) await access.check()
    await refreshConnectedModels()
  }
  return connected
}

async function cancelSignIn(): Promise<void> {
  if (nativeSignIn.value) {
    await nativeSetup.cancel()
    return
  }
  noticeSays(null, false)
  try {
    await client.cancelProviderSignIn({ provider: props.provider, profileId: DEFAULT_PROFILE_ID })
  } catch (error) {
    noticeSays(readableError(error), true, "Couldn't cancel sign-in. Try again.")
  }
}

const mark = computed(() => props.descriptor.capabilities.mark)

const standing = computed(() =>
  providerStanding({
    auth: auth.value,
    key: keyStatus.value,
    version: props.version,
    atItsLimit: atItsLimit.value,
  }),
)
const configured = computed(
  () => standing.value?.tone === 'ready' || standing.value?.tone === 'at-limit',
)
/* ------------------------------------------------------------------ API key */

const apiKey = useProviderKey(
  access,
  signInAuth,
  client,
  () => props.provider,
  () => name.value,
)
const { authHint, keyBusy, keyEditing, keyStatus, keyHasFocus } = apiKey

/* ------------------------------------------------------------------ models */

const modelsRefreshing = ref(false)
let modelRefresh: AbortController | null = null
let cardOpen = true
async function refreshConnectedModels(): Promise<void> {
  if (!cardOpen) return
  modelRefresh?.abort()
  const refresh = new AbortController()
  modelRefresh = refresh
  modelsRefreshing.value = true
  await nextTick()
  try {
    // The provider's default list, and the subscription's own, which its pane shows.
    await Promise.all(
      [...new Set([undefined, subscription()])].map((connectionId) =>
        modelsAfterConnection(lists.value, props.provider, refresh.signal, undefined, connectionId),
      ),
    )
  } finally {
    if (modelRefresh === refresh) modelsRefreshing.value = false
  }
}
watch(
  () => props.provider,
  () => {
    modelRefresh?.abort()
    modelsRefreshing.value = false
  },
)
onBeforeUnmount(() => {
  cardOpen = false
  modelRefresh?.abort()
})

/* ------------------------------------------------------------------ usage */

const { usage, atItsLimit, signInUsage } = useProviderCardUsage(props, name)

/** The limit lines: in the subscription's pane, or above the connections while none is listed. */
const limitLines = computed(() => {
  const unread =
    props.limitsDisplay !== undefined &&
    [limitsDisplayWords.updating, limitsDisplayWords.unavailable].includes(
      limitsDisplayLabel(props.limitsDisplay),
    )
  // With nothing said of the whole provider, the subscription's own warning is the news.
  const said =
    usage.value.tone !== 'warn' && signInUsage.value.tone === 'warn'
      ? signInUsage.value
      : usage.value
  const { text, title, tone } = said
  return {
    usage: tone === 'warn' || unread ? { text, title, warn: tone === 'warn' } : null,
    atItsLimit: atItsLimit.value,
    limitTitle: props.limit ? usageTitle(props.limit) : undefined,
  }
})

const resourcesSaid = computed(() =>
  resourcesSays(props.resources, props.resourcesPaused, props.resourcesError),
)
const bandRunning = computed(() => resourcesInShort(props.resources, props.resourcesError))
const resourcesWarn = computed(() =>
  resourcesSaid.value.tone === 'warn' ? resourcesSaid.value.text : null,
)

/* ------------------------------------------------------------------ setup */

const cardRoot = ref<HTMLElement | null>(null)
const {
  settingUp,
  forSignIn,
  setupExternal,
  setupCheckFailure,
  setupStep,
  setupChecking,
  setupBusy,
  canCheckSetup,
  canSetUpSignIn,
  beginSetup,
  setupSignIn,
  closeSetup,
  checkSetup,
} = useProviderCardSetup(props, cardRoot, {
  signInAuth,
  authBusy,
  nativeSetup,
  nativeSignIn,
  signingIn,
  confirmedSignIn,
  signIn,
  signInHere,
  checkAgain: aPersonChecksAgain,
  waitsForTheBrowser,
})

const controlsBusy = computed(
  () =>
    setupChecking.value ||
    keyBusy.value ||
    keyEditing.value ||
    authBusy.value === 'copying' ||
    authBusy.value === 'signing-in' ||
    nativeSetup.busy.value,
)
// Check again and Sign in turn their buttons off; the sign-in sheet is drawn outside this card.
useFocusKept(() => setupBusy.value || setupChecking.value || authBusy.value !== 'idle', {
  meanwhile: () =>
    document.querySelector<HTMLElement>('[data-cy="setup-cancel-sign-in"]') ??
    cardRoot.value?.querySelector<HTMLElement>('[data-cy="provider-cancel-sign-in"]') ??
    null,
})
const connections = ref<InstanceType<typeof ProviderConnections> | null>(null)
const servers = computed(() => connections.value?.onServers ?? [])
const setupTitle = computed(() => (forSignIn.value ? `Sign in to ${name.value}` : 'Add connection'))
/** A key has one way in: the new-key sheet, which never writes over a saved one. */
function addKeyInstead(): void {
  closeSetup()
  connections.value?.addKey()
}

/**
 * The list asks about the connection it reads, so the sign-in is asked here only when it is another
 * one, or when a sign-in under way has to be asked again once it ends.
 */
function checkSignIn(): void {
  if (
    authBusy.value !== 'idle' ||
    signInAccess.asked().connectionId !== access.asked().connectionId
  )
    void check()
}

/** ⚑ The provider said its login moved (a key, a sign-in, a copy): ask again. */
watch(() => props.loginMoved, checkSignIn)

onMounted(() => {
  checkSignIn()
  if (!programMissing.value) void lists.value.read(props.provider, undefined, { once: true })
})
watch(programMissing, (missing) => {
  if (missing) return
  // Installed from outside: from now on this page can start its sign-in too.
  void nativeSetup.readAgain()
  void lists.value.read(props.provider, undefined, { once: true })
})

/**
 * New warnings reveal folded parts; folding seen words again keeps them folded.
 */
const whatEachPartSays = computed<Record<ProviderPart, string | null>>(() => {
  const version = props.version
  return {
    version:
      version === null
        ? null
        : version.program
          ? A_STANDING_WARNS[version.program.standing]
            ? version.program.said
            : null
          : version.version === null
            ? version.reason
            : null,
    resources: resourcesWarn.value,
  }
})

watch(
  whatEachPartSays,
  (now, before) => {
    for (const part of PROVIDER_PARTS) {
      const said = now[part]
      if (said !== null && said !== before?.[part] && !isOpen(part)) emit('reveal', part)
    }
  },
  { immediate: true },
)
const detailsOpen = ref(false)
defineExpose({ beginSetup })
</script>

<template>
  <article ref="cardRoot" class="card" data-cy="provider-card" :data-provider="props.provider">
    <!-- The provider's own facts: its program, not any connection's. -->
    <header class="provider-zone">
      <div class="provider-id">
        <span class="provider-logo">
          <ProviderMark :provider="props.provider" :name="name" :mark="mark" />
        </span>
        <h2>{{ name }}</h2>
      </div>
      <p v-if="programMissing && props.setup === undefined" class="line" role="status">
        Reading installation details…
      </p>
      <ProviderInstall
        v-else-if="programMissing && props.setup?.install"
        :tool="props.setup?.tool ?? name"
        :busy="nativeSetup.busy.value"
        :progress="installProgress"
        :error="nativeSetup.error.value"
        :details="nativeSetup.state.value?.details ?? null"
        :docs="props.setup?.install?.docs ?? ''"
        @install="nativeSetup.install()"
        @cancel="nativeSetup.cancel()"
      />
      <!-- One this app can't install says where to get it. -->
      <ProgramNotice
        v-else-if="programMissing && props.version?.program"
        :program="props.version.program"
      />
      <p
        v-else-if="justInstalled && !props.version"
        class="line"
        role="status"
        data-cy="just-installed"
      >
        {{ justInstalled }}
      </p>
      <ProviderBandFacts v-else :version="props.version" :running="bandRunning" />
      <!-- A provider that runs on a server has details, kept rules among them, without a program here. -->
      <button
        v-if="!programMissing || servers.length > 0"
        type="button"
        class="bb-button provider-act"
        data-cy="provider-details"
        @click="detailsOpen = true"
      >
        Details
      </button>
    </header>

    <div class="connections-zone">
      <p v-if="authHint && !programMissing" class="line" data-cy="provider-hint">{{ authHint }}</p>
      <ProviderConnections
        ref="connections"
        :provider="props.provider"
        :name="name"
        :missing="programMissing"
        :did-not-start="props.version?.didNotStart"
        @check-program="checkProgram"
        :install-name="props.setup?.tool ?? name"
        :sign-in-auth="signInAuth"
        :sign-in-last-usable="signInAccess.lastUsable.value"
        :key-status="keyStatus"
        :api-key="apiKey"
        :login-moved="props.loginMoved"
        :keep-controls="controlsBusy || keyHasFocus"
        :rename-off="controlsBusy"
        @sign-in="beginSetup()"
        @listed="(count) => emit('listed', count)"
        @server-readiness="emit('authChanged', DEFAULT_PROFILE_ID)"
      >
        <template #sign-in="{ stopShown }">
          <ProviderLimitLines
            v-if="!programMissing"
            v-bind="limitLines"
            :at-its-limit="limitLines.atItsLimit === stopShown ? null : limitLines.atItsLimit"
          />
          <section v-if="!programMissing" class="connection-details" data-cy="provider-status">
            <div class="part-body">
              <template v-if="signInAuth?.state === 'usable'">
                <div class="actions">
                  <CheckAgainButton
                    :checking="authBusy === 'checking'"
                    :disabled="authBusy !== 'idle'"
                    @check="aPersonChecksAgain()"
                  >
                    <template #icon>
                      <svg class="icon" aria-hidden="true"><use href="#i-refresh" /></svg>
                    </template>
                  </CheckAgainButton>
                  <button
                    v-if="canSignInAgain"
                    type="button"
                    data-cy="native-sign-in-again"
                    :disabled="setupBusy"
                    @click="signInHere"
                  >
                    Sign in again
                  </button>
                  <button v-else type="button" disabled title="Sign out is not available yet">
                    Sign out
                  </button>
                  <button
                    v-if="signingIn"
                    type="button"
                    data-cy="provider-cancel-sign-in"
                    @click="cancelSignIn"
                  >
                    Cancel sign-in
                  </button>
                </div>
                <ProviderSetupProgress
                  v-if="nativeSignIn && nativeSetup.state.value?.phase !== 'idle'"
                  :state="nativeSetup.state.value"
                  :error="nativeSetup.error.value"
                />
              </template>
              <p v-else-if="signInAuth === null" class="line quiet">Asking {{ name }}…</p>
              <template v-else>
                <div v-if="nativeSignIn" class="native-sign-in">
                  <p class="line" data-cy="provider-auth-result">
                    {{ signInProblem(signInAuth) }}
                  </p>
                  <ErrorDetails :detail="signInAuth.reason" />
                  <p v-if="!checkRanOutOfTime(signInAuth)" class="line">
                    Sign in with {{ props.setup?.tool ?? name }}.
                  </p>
                  <div class="actions">
                    <button
                      v-if="!checkRanOutOfTime(signInAuth)"
                      type="button"
                      class="bb-button bb-button--primary"
                      data-cy="native-sign-in"
                      :disabled="setupBusy"
                      @click="signInHere"
                    >
                      {{ signInAuth.state === 'stale' ? 'Sign in again' : 'Sign in' }}
                    </button>
                    <button v-if="signingIn" type="button" class="bb-button" @click="cancelSignIn">
                      Cancel sign-in
                    </button>
                    <CheckAgainButton
                      class="bb-button"
                      :checking="authBusy === 'checking'"
                      :disabled="!mayCheckAgain"
                      @check="aPersonChecksAgain()"
                    />
                  </div>
                  <ProviderSetupProgress
                    :state="nativeSetup.state.value"
                    check="Check again"
                    :error="nativeSetup.error.value"
                  />
                </div>
                <SignInPanel
                  v-else
                  shared
                  :display-name="name"
                  :state="signInAuth"
                  :sign-in="signIn"
                  :reprovision="reprovision"
                  :busy="authBusy"
                  :notice="authNotice"
                  :notice-summary="authNoticeSummary"
                  @check="aPersonChecksAgain()"
                  @reprovision="copyMachineSignIn"
                  @sign-in="signInHere"
                  @cancel-sign-in="cancelSignIn"
                />
              </template>
              <p
                v-if="signInAuth?.state === 'usable' && authNotice"
                class="line"
                :class="{ warn: authNoticeWarns }"
                data-cy="provider-auth-notice"
                role="status"
              >
                {{ authNoticeSummary }}
              </p>
              <ErrorDetails
                v-if="
                  signInAuth?.state === 'usable' && authNotice && authNoticeSummary !== authNotice
                "
                :detail="authNotice"
              />
            </div>
          </section>
        </template>
        <template #models="{ connectionId, connectionName, onAServer, ready, drawer }">
          <ProviderModelsFold
            v-if="!programMissing || onAServer"
            :provider="props.provider"
            :connection-id="connectionId"
            :connection-name="connectionName"
            :ready="ready"
            :name="name"
            :lists="lists"
            :models-refreshing="modelsRefreshing && connectionId === subscription()"
            @drawer="drawer"
          />
        </template>
        <template #unlisted>
          <ProviderLimitLines v-if="!programMissing" v-bind="limitLines" />
          <template v-if="signingIn">
            <p class="line" role="status">Sign-in in progress.</p>
            <button type="button" @click="cancelSignIn">Cancel sign-in</button>
          </template>
          <ProviderSetupProgress
            v-else-if="!programMissing && nativeSignIn && nativeSetup.error.value"
            :state="nativeSetup.state.value"
            :error="nativeSetup.error.value"
          />
          <template v-else-if="authNoticeWarns && authNotice">
            <p class="line warn" role="status">{{ authNoticeSummary }}</p>
            <ErrorDetails v-if="authNoticeSummary !== authNotice" :detail="authNotice" />
          </template>
        </template>
      </ProviderConnections>
    </div>

    <!-- The steps open over the page, so nothing on it moves. -->
    <OverlayHost v-if="!programMissing && settingUp" :label="setupTitle" @close="closeSetup">
      <SheetShell :glyph="forSignIn ? name.slice(0, 1) : '+'" @close="closeSetup">
        <template #header>
          <strong data-cy="setup-title">{{ setupTitle }}</strong>
          <small v-if="!forSignIn">{{ name }}</small>
        </template>
        <template #body>
          <section class="inline-setup" data-cy="provider-inline-setup">
            <p v-if="signingIn" class="line" role="status">
              You can close this window and follow the sign-in in Settings → Providers.
            </p>
            <div v-else class="setup-heading">
              <button
                type="button"
                class="bb-button bb-button--quiet"
                :disabled="setupBusy"
                @click="closeSetup"
              >
                Cancel
              </button>
            </div>
            <ol class="setup-steps" aria-label="Setup steps">
              <li :aria-current="setupStep === 1 ? 'step' : undefined">1 · Connect</li>
              <li :aria-current="setupStep === 2 ? 'step' : undefined">2 · Check</li>
            </ol>
            <p class="line">Sign in or use an API key.</p>
            <div class="actions">
              <button
                type="button"
                class="bb-button"
                data-cy="setup-sign-in"
                :disabled="setupBusy || !canSetUpSignIn"
                :title="!canSetUpSignIn ? 'Sign-in unavailable.' : undefined"
                @click="setupSignIn"
              >
                Sign in
              </button>
              <button
                v-if="canCopySignIn"
                type="button"
                class="bb-button"
                data-cy="sign-in-reprovision"
                :disabled="setupBusy"
                @click="copyMachineSignIn"
              >
                {{ authBusy === 'copying' ? 'Copying…' : COPY_MACHINE_SIGN_IN }}
              </button>
              <button
                type="button"
                class="bb-button"
                data-cy="setup-use-key"
                :disabled="setupBusy"
                @click="addKeyInstead"
              >
                Use an API key
              </button>
              <button
                v-if="signingIn"
                type="button"
                class="bb-button"
                data-cy="setup-cancel-sign-in"
                @click="cancelSignIn"
              >
                Cancel sign-in
              </button>
            </div>
            <div v-if="setupExternal && props.setup" class="setup-command">
              <p class="line">Run this in {{ props.setup.shell }}, then come back.</p>
              <p v-if="props.setup.signInInstructions" class="line" data-cy="setup-instructions">
                {{ props.setup.signInInstructions }}
              </p>
              <code data-cy="setup-command">{{ props.setup.signInCommand }}</code>
              <CopyButton
                :text="props.setup.signInCommand"
                label="Copy command"
                copied="Copied."
                refused="Could not copy. Select the command and copy it yourself."
                class="bb-button"
                data-cy="setup-copy"
              />
            </div>
            <template v-if="signIn.state !== 'available' && !props.setup">
              <p class="line quiet">Sign-in unavailable.</p>
              <ErrorDetails :detail="signIn.reason" />
            </template>
            <ProviderSetupProgress
              v-if="nativeSignIn"
              :state="nativeSetup.state.value"
              check="Check"
              :error="nativeSetup.error.value"
            />
            <div class="actions">
              <button
                type="button"
                class="bb-button bb-button--primary"
                data-cy="setup-check"
                :disabled="!canCheckSetup"
                @click="checkSetup"
              >
                {{ setupChecking ? 'Checking…' : 'Check' }}
              </button>
            </div>
            <p v-if="authNotice" class="line" :class="{ warn: authNoticeWarns }" role="status">
              {{ authNoticeSummary }}
            </p>
            <ErrorDetails
              v-if="authNotice && authNoticeSummary !== authNotice"
              :detail="authNotice"
            />
            <p v-if="setupCheckFailure" class="line warn" role="status">
              {{ setupCheckFailure }}
            </p>
          </section>
        </template>
      </SheetShell>
    </OverlayHost>

    <ProviderDetailsSheet
      v-if="detailsOpen"
      :provider="props.provider"
      :name="name"
      :servers="servers"
      @close="detailsOpen = false"
      @check="aPersonChecksAgain()"
    >
      <ProviderVersionPart
        :open="isOpen('version')"
        :body-id="`${partIds}-version`"
        :version="props.version"
        :configured="configured"
        @toggle="emit('toggle', 'version')"
      />
      <ProviderResourcesPart
        :open="isOpen('resources')"
        :body-id="`${partIds}-resources`"
        :resources="props.resources"
        :resources-paused="props.resourcesPaused"
        :resources-says="resourcesSaid"
        @toggle="emit('toggle', 'resources')"
      />
    </ProviderDetailsSheet>
  </article>
</template>

<style scoped src="./ProviderCard.css"></style>
