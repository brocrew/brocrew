<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { compatibilityConnectionId, type ProviderDescriptor } from '@brobot2/shared'
import { useClientProviders } from '../client-provider/injection'
import { providerCatalogue } from '../client-provider/catalogue'
import { PROVIDER_PARTS, type ProviderPart } from '../lib/provider-parts'
import type {
  CapabilityStatus,
  Provider,
  ProviderCapabilityMap,
  ProviderResources,
  ProviderUsageReading,
  ProviderVersion,
} from '../../../shared/runtime-ipc'
import { A_STANDING_WARNS, DEFAULT_PROFILE_ID } from '../../../shared/runtime-ipc'
import type { ProviderCondition } from '../../../shared/provider-limit'
import { localFormat } from '../../../shared/local-time'
import {
  limitsDisplayLabel,
  limitsDisplayWords,
  type LimitsDisplayState,
} from '../lib/limits-display'
import { modelListSays, resourcesSays } from '../lib/provider-card-says'
import type { ModelLists } from '../lib/model-lists'
import { readableError } from '../lib/session-record'
import { checkRanOutOfTime, signInProblem } from '../lib/credential-words'
import { usageTitle } from '../lib/usage-limit'
import { useModelLists } from '../composables/useModelLists'
import type { ProviderSetupSays } from '../lib/provider-setup'
import { useKeyAsked } from '../composables/useKeyAsked'
import { useProviderKey } from '../composables/useProviderKey'
import { isReady } from '../lib/provider-setup-steps'
import SignInPanel from './SignInPanel.vue'
import { createProviderAccess, type ProviderAccess } from '../lib/provider-access'
import { signInFact } from '../composables/useProfileSignIn'
import { providerStanding } from '../lib/provider-row'
import { modelsAfterConnection } from '../lib/models-after-connection'
import { useProviderSetup } from '../composables/useProviderSetup'
import { useProviderCardUsage } from '../composables/useProviderCardUsage'
import ProviderInstall from './ProviderInstall.vue'
import ErrorDetails from './ErrorDetails.vue'
import ProviderSetupProgress from './ProviderSetupProgress.vue'
import ProviderConnections from './ProviderConnections.vue'
import LoadingCards from './LoadingCards.vue'
import ProviderKeyPart from './ProviderKeyPart.vue'
import ProviderModelsPart from './ProviderModelsPart.vue'
import ProviderResourcesPart from './ProviderResourcesPart.vue'
import ProviderUsagePart from './ProviderUsagePart.vue'
import ProviderVersionPart from './ProviderVersionPart.vue'

/**
 * ⚑ One provider, for BroBot's own profile — the one a new conversation runs on: whether it is
 * ready and on which login, its API key, its program's version, its usage, what its agents use right
 * now, and its models. ⚑ W4.26 · the screen reads the provider-wide facts (version, usage, what is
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
    /** The list owns these readings; standalone cards keep their own controller. */
    access?: ProviderAccess
    displayName?: string
    provider: Provider
    descriptor?: ProviderDescriptor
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
    version: ProviderVersion | null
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
    readVersions?: () => Promise<void>
    /** Which parts are open; a part not named is open. */
    open?: Readonly<Partial<Record<ProviderPart, boolean>>>
  }>(),
  { lists: undefined, setup: undefined, readVersions: undefined, open: undefined },
)

const client = useClientProviders()
const catalogue = providerCatalogue(client)
const catalogueState = catalogue.held

const emit = defineEmits<{
  /** A person pressed a part's heading: fold it, or open it. */
  toggle: [part: ProviderPart]
  /** A folded part has something wrong to say, so it asks to be opened. */
  reveal: [part: ProviderPart]
  /** A sign-in or a copy settled for this profile: what the window holds about it is old. */
  authChanged: [profileId: string]
  /** A person pressed Check again: the program and its version are read again with the login. */
  checkedAgain: []
}>()

const nativeSetup = useProviderSetup(
  () => props.provider,
  async (operation) => {
    await nextTick()
    if (!cardOpen) return
    await aPersonChecksAgain(false)
    if (operation === 'signIn' && signInAuth.value?.state === 'usable')
      noticeSays(
        nativeSetup.state.value?.completedSignInMessage ?? 'Signed in.',
        false,
        'Signed in.',
      )
  },
)
const programMissing = computed(() => props.version?.program?.standing === 'missing')
const nativeSignIn = computed(
  () => nativeSetup.state.value?.available === true && nativeSetup.state.value.supported.signIn,
)
const canSignInAgain = computed(
  () => nativeSignIn.value || props.capabilities?.[props.provider]?.signIn.whileSignedIn === true,
)

const name = computed(() => props.displayName ?? descriptor.value?.displayName ?? 'Provider')

const partIds = useId()
const isOpen = (part: ProviderPart): boolean => props.open?.[part] ?? true
const lists = computed(() => props.lists ?? useModelLists(client))

const PENDING: CapabilityStatus = {
  state: 'absent',
  reason: 'Still asking this provider what it can do.',
  checkedAgainst: 'the capability fetch has not returned yet',
}
<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
/**
 * ⚑ **A saved key outranks a sign-in** — while one is saved, a sign-in or a copy is refused by the
 * host, so the panel offers neither and says why (an offer that could only refuse is not one).
 */
function whileAKeyIsSaved(status: CapabilityStatus): CapabilityStatus {
  if (status.state !== 'available' || keyStatus.value?.set !== true) return status
  return {
    state: 'absent',
    reason: `${
      keyStatus.value.inUse
        ? `${name.value} runs on the saved API key.`
        : `An API key is saved for ${name.value}.`
    }${loginBehindTheKey.value ? ' Remove it under “API key” to use sign-in.' : ''}`,
    checkedAgainst: 'the saved API key',
  }
}
const signIn = computed(() =>
  whileAKeyIsSaved(props.capabilities?.[props.provider]?.signIn ?? PENDING),
)
const reprovision = computed(() =>
  whileAKeyIsSaved(props.capabilities?.[props.provider]?.reprovisionAuth ?? PENDING),
)
=======
const signIn = computed(() => props.capabilities?.[props.provider]?.signIn ?? PENDING)
const reprovision = computed(() => props.capabilities?.[props.provider]?.reprovisionAuth ?? PENDING)
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8

/* ------------------------------------------------------------------ status */

const access =
  props.access ??
  createProviderAccess(
    () => props.provider,
    () => emit('authChanged', DEFAULT_PROFILE_ID),
    () => client,
    (pair) => signInFact(pair, client),
  )
const auth = access.auth
const signInAccess = createProviderAccess(
  () => props.provider,
  () => emit('authChanged', DEFAULT_PROFILE_ID),
  () => client,
  () => compatibilityConnectionId(props.provider, 'sign-in'),
)
const { auth: signInAuth, authBusy, asked, withGesture, check } = signInAccess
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
/** A person's Check again: the login, and the program and its version with it. */
async function aPersonChecksAgain(publishChange = true): Promise<void> {
  const provider = props.provider
  const keyMode = settingUp.value && setupKey.value
  const target = keyMode ? access : signInAccess
  const probe =
    publishChange &&
    !keyMode &&
    descriptor.value?.signIn.manualProbe === true &&
    !(target.auth.value?.state === 'usable' && target.auth.value.login === 'api-key')
  if (props.readVersions === undefined) {
    emit('checkedAgain')
    await target.check(probe)
  } else {
    await Promise.all([props.readVersions(), target.check(probe)])
  }
  const late = target.unanswered.value
  if (target !== access) await access.check()
  if (late !== null) noticeSays(late, true, 'The check timed out. Check again.')
  // The last notice stays while a new check runs, so what is under it holds its place.
  else if (probe && provider === props.provider) {
    if (target.auth.value?.state !== 'usable') noticeSays(null, false)
    else
      noticeSays(
        descriptor.value?.signIn.manualProbeSuccess ?? 'Sign-in works.',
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
    await access.check()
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

const descriptor = computed(
  () =>
    props.descriptor ??
    (catalogueState.value.state === 'answered'
      ? catalogueState.value.providers.find((item) => item.id === props.provider)
      : undefined),
)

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
/** Something is set up here, working or not: a saved key, or any sign-in but none at all. */
const hasConnection = computed(() => {
  const signIn = signInAuth.value
  if (configured.value || keyStatus.value?.set === true) return true
  if (signIn?.state === 'absent') return (signIn.why ?? 'no-login') !== 'no-login'
  return signIn?.state === 'usable' || signIn?.state === 'stale'
})
/** Nothing says it needs setting up: it is ready, or the check ran out of time. */
const offersSetup = computed(() => !configured.value && !checkRanOutOfTime(auth.value))

/* ------------------------------------------------------------------ API key */

const apiKey = useProviderKey(
  access,
  signInAuth,
  client,
  () => props.provider,
  () => name.value,
)
const {
  authHint,
  checkKey,
  checkSpends,
  keyBusy,
  keyCantBeRead,
  keyDraft,
  keyEditing,
  keyInUseSays,
  keyRefusedSays,
  keySaid,
  keyStatus,
  keyHasFocus,
  readKey,
  saveKey,
} = apiKey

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
    await modelsAfterConnection(lists.value, props.provider, refresh.signal)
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

/** What the Models part says, read here too so a folded part opens for a warning. */
const modelsHeld = computed(() => lists.value.held(props.provider))
const listSays = computed(() =>
  modelListSays({
    held: modelsHeld.value,
    refreshing: modelsRefreshing.value,
    name: name.value,
    signIn: signIn.value,
    reprovision: reprovision.value,
  }),
)
const modelSaid = ref<string | null>(null)

/* ------------------------------------------------------------------ usage */

const { usage, atItsLimit, signInReadings, signInUsage, readingLines } = useProviderCardUsage(
  props,
  name,
)

const resourcesSaid = computed(() =>
  resourcesSays(props.resources, props.resourcesPaused, props.resourcesError),
)
const resourcesWarn = computed(() =>
  resourcesSaid.value.tone === 'warn' ? resourcesSaid.value.text : null,
)

/* ------------------------------------------------------------------ setup */

const settingUp = ref(false)
const cardRoot = ref<HTMLElement | null>(null)
const setupKey = ref(false)
const setupExternal = ref(false)
const setupCopySays = ref<string | null>(null)
const setupCheckFailure = ref<string | null>(null)
const setupStep = ref<1 | 2>(1)
const setupChecking = ref(false)
const setupReady = computed(() => {
  const reading = setupKey.value ? auth.value : signInAuth.value
  if (reading?.state !== 'usable' || reading.login !== (setupKey.value ? 'api-key' : 'account'))
    return false
  if (setupKey.value && keyStatus.value?.set !== true) return false
  return (
    isReady({
      version: props.version,
      setup: props.setup,
      auth: reading,
      keyRefused: setupKey.value && keyRefusedSays.value !== null,
      keyUnreadable: setupKey.value && keyCantBeRead.value ? keyInUseSays.value : null,
    }) === true
  )
})
watch(setupReady, (ready) => {
  if (ready) {
    setupCheckFailure.value = null
  }
})
const setupBusy = computed(
  () => setupChecking.value || keyBusy.value || authBusy.value !== 'idle' || nativeSetup.busy.value,
)
const canSetUpSignIn = computed(
  () =>
    nativeSignIn.value ||
    signIn.value.state === 'available' ||
    (props.capabilities?.[props.provider]?.signIn.state === 'absent' && Boolean(props.setup)),
)
function beginSetup(): void {
  setupStep.value = 1
  setupKey.value = false
  setupExternal.value = false
  setupCopySays.value = null
  setupCheckFailure.value = null
  settingUp.value = true
  void nextTick(() =>
    cardRoot.value?.querySelector<HTMLElement>('[data-cy="provider-inline-setup"] button')?.focus(),
  )
}
watch(
  () => props.setupRequested,
  (requested) => {
    if (!requested) return
    beginSetup()
  },
  { immediate: true },
)
function useSetupKey(): void {
  setupKey.value = true
  setupExternal.value = false
}
async function setupSignIn(): Promise<void> {
  if (setupBusy.value || !canSetUpSignIn.value) return
  setupKey.value = false
  if (nativeSignIn.value) {
    await nativeSetup.signIn(() => {
      if (setupReady.value) settingUp.value = false
    })
  } else if (signIn.value.state === 'available') {
    if ((await signInHere()) && setupReady.value) settingUp.value = false
  } else setupExternal.value = true
}
async function copySetupCommand(): Promise<void> {
  if (!props.setup) return
  try {
    await navigator.clipboard.writeText(props.setup.signInCommand)
    setupCopySays.value = 'Copied.'
  } catch {
    setupCopySays.value = 'Could not copy. Select the command and copy it yourself.'
  }
}
function closeSetup(): void {
  if (setupBusy.value) return
  keyDraft.value = ''
  settingUp.value = false
}
async function checkSetup(): Promise<void> {
  if (setupBusy.value) return
  setupCheckFailure.value = null
  setupChecking.value = true
  setupStep.value = 2
  try {
    if (setupKey.value && keyDraft.value.trim()) {
      await saveKey()
      if (keySaid.value?.tone === 'warn') return
    }
    if (setupKey.value) {
      await checkKey()
      if (keySaid.value?.tone === 'warn') return
    }
    await aPersonChecksAgain()
    await readKey()
    if (setupReady.value) settingUp.value = false
    else {
      const reading = setupKey.value ? auth.value : signInAuth.value
      setupCheckFailure.value = checkRanOutOfTime(reading)
        ? 'The check timed out. Check again.'
        : reading?.state === 'usable'
          ? 'The provider program is not ready. Check its version below.'
          : canSetUpSignIn.value
            ? 'Not connected. Sign in.'
            : 'Not connected. Add an API key.'
    }
  } finally {
    setupChecking.value = false
  }
}
const keyPart = ref<InstanceType<typeof ProviderKeyPart> | null>(null)

/** The key lives on this card: close setup and put focus in its part. */
function toTheKeyField(): void {
  if (!isOpen('key')) emit('reveal', 'key')
  // After the dialog layer has given focus back to what opened it.
  void nextTick(() =>
    setTimeout(() => {
      const part = keyPart.value?.$el as HTMLElement | undefined
      part?.scrollIntoView({ block: 'center' })
      part?.querySelector<HTMLElement>('.part-body :is(input, button)')?.focus()
    }, 0),
  )
}

/** The setup window at launch asked for this provider's key field: go to it once it is drawn. */
const keyAsked = useKeyAsked()
watch(
  [keyAsked, () => keyStatus.value !== null],
  ([asked, read]) => {
    if (asked !== props.provider || !read) return
    keyAsked.value = null
    toTheKeyField()
  },
  { immediate: true },
)

/** ⚑ The provider said its login moved (a key, a sign-in, a copy): ask again. */
watch(
  () => props.loginMoved,
  () => {
    void check()
    if (props.access === undefined) {
      void access.check()
      void readKey()
    }
  },
)

onMounted(() => {
  if (props.descriptor === undefined) void catalogue.read()
  void check()
  if (props.access === undefined) {
    void access.check()
    void readKey()
  }
  if (!programMissing.value) void lists.value.read(props.provider, undefined, { once: true })
})
watch(programMissing, (missing) => {
  if (!missing) void lists.value.read(props.provider, undefined, { once: true })
})

/** The plan in the provider's own word, as a person writes it: `max` → *Max*. */
const plan = computed(() => {
  const said = signInAuth.value?.state === 'usable' ? signInAuth.value.plan : undefined
  return said === undefined || said === '' ? null : `${said[0]!.toUpperCase()}${said.slice(1)}`
})

const dayFormat = localFormat({ day: 'numeric', month: 'long', year: 'numeric' })

/** Names the person's usable sign-in, with expiry only when supplied by the provider. */
const loginSays = computed<string | null>(() => {
  const state = signInAuth.value
  if (state?.state !== 'usable') return null
  // A saved key this computer can't read starts nothing, so the card says only how to recover.
  if (keyCantBeRead.value) return null
  if (state.login === 'api-key') return `Runs on the saved API key.`
  const facts = [state.account, plan.value === null ? null : `${plan.value} plan`].filter(Boolean)
  const of = facts.length === 0 ? '' : ` (${facts.join(', ')})`
  const until = state.expiresAt === null ? '' : `, until ${dayFormat(state.expiresAt)}`
  return `Runs on your ${props.setup?.tool ?? name.value} login${of}${until}.`
})

/* ------------------------------------------------------------------ folding */

/**
 * New warnings or refusals reveal folded parts; folding seen words again keeps them folded.
 * Progress, successful gestures and steady usage pace do not reveal a part.
 * The card's top always shows the at-limit line and limits reading.
 */
const whatEachPartSays = computed<Record<ProviderPart, string | null>>(() => {
  const loginSays = [
    auth.value !== null && auth.value.state !== 'usable' && auth.value.state !== 'absent'
      ? auth.value.state
      : null,
    authNoticeWarns.value ? authNotice.value : null,
  ].filter((said): said is string => said !== null)
  const key = keyStatus.value
  const version = props.version
  return {
    login: loginSays.length === 0 ? null : loginSays.join(' · '),
    key:
      keyRefusedSays.value ??
      (keySaid.value?.tone === 'warn' ? keySaid.value.text : null) ??
      (key?.set === true && !key.inUse ? keyInUseSays.value : null),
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
    usage: usage.value.tone === 'warn' ? usage.value.text : null,
    resources: resourcesWarn.value,
    models: modelSaid.value ?? (listSays.value?.tone === 'warn' ? listSays.value.message : null),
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
defineExpose({ beginSetup })
</script>

<template>
  <article
    v-if="descriptor"
    ref="cardRoot"
    class="card"
    data-cy="provider-card"
    :data-provider="props.provider"
  >
    <!-- Everything above its sections, however much of it there is. -->
    <div class="card-top">
      <p v-if="authHint && !programMissing" class="line" data-cy="provider-hint">{{ authHint }}</p>
      <p v-if="programMissing && !props.setup?.install" class="line" role="status">
        Reading installation details…
      </p>
      <ProviderInstall
        v-if="programMissing && props.setup?.install"
        :tool="props.setup?.tool ?? name"
        :busy="nativeSetup.busy.value"
        :progress="nativeSetup.state.value?.progress ?? ''"
        :error="nativeSetup.error.value"
        :details="nativeSetup.state.value?.details ?? null"
        :docs="props.setup?.install?.docs ?? ''"
        @install="nativeSetup.install()"
        @cancel="nativeSetup.cancel()"
      />
      <p
        v-if="
          !programMissing &&
          (usage.tone === 'warn' ||
            (props.limitsDisplay !== undefined &&
              [limitsDisplayWords.updating, limitsDisplayWords.unavailable].includes(
                limitsDisplayLabel(props.limitsDisplay),
              )))
        "
        class="line"
        :class="{ warn: usage.tone === 'warn' }"
        :title="usage.title ?? undefined"
        data-cy="provider-usage-overview"
      >
        {{ usage.text }}
      </p>
      <p
        v-if="atItsLimit && !programMissing"
        class="at-limit"
        role="status"
        :title="props.limit ? usageTitle(props.limit) : undefined"
        data-cy="provider-at-limit"
      >
        <svg class="icon" aria-hidden="true"><use href="#i-clock" /></svg>
        {{ atItsLimit }}
      </p>
      <!-- The steps open where their button stood, so nothing above them moves. -->
      <section
        v-if="!programMissing && settingUp"
        class="part inline-setup"
        data-cy="provider-inline-setup"
      >
        <div class="setup-heading">
          <h3>{{ hasConnection ? 'Change sign-in or key' : `Set up ${name}` }}</h3>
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
        <p v-if="!hasConnection" class="line">Sign in or use an API key.</p>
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
            type="button"
            class="bb-button"
            data-cy="setup-use-key"
            :disabled="setupBusy"
            @click="useSetupKey"
          >
            Use an API key
          </button>
          <button
            v-if="authBusy === 'signing-in' || nativeSetup.busy.value"
            type="button"
            class="bb-button"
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
          <button type="button" class="bb-button" data-cy="setup-copy" @click="copySetupCommand">
            Copy command
          </button>
          <p v-if="setupCopySays" class="line quiet" role="status">{{ setupCopySays }}</p>
        </div>
        <label v-if="setupKey" class="setup-key"
          >API key<input
            v-model="keyDraft"
            class="bb-input"
            type="password"
            autocomplete="off"
            :disabled="setupBusy"
            :placeholder="`Paste your ${name} API key`"
            data-cy="setup-key-input"
        /></label>
        <p v-if="setupKey || keyStatus?.set" class="line quiet">{{ checkSpends }}</p>
        <template v-if="signIn.state !== 'available' && !setupKey && !props.setup">
          <p class="line quiet">Sign-in unavailable.</p>
          <ErrorDetails :detail="signIn.reason" />
        </template>
        <ProviderSetupProgress
          v-if="nativeSignIn"
          :progress="nativeSetup.state.value?.progress ?? ''"
          :auth-url="nativeSetup.state.value?.authUrl ?? null"
          :error="nativeSetup.error.value"
        />
        <div class="actions">
          <button
            type="button"
            class="bb-button bb-button--primary"
            data-cy="setup-check"
            :disabled="
              setupBusy ||
              !(setupKey
                ? keyStatus?.set || keyDraft.trim()
                : setupExternal || signInAuth?.state === 'usable')
            "
            @click="checkSetup"
          >
            {{ setupChecking ? 'Checking…' : 'Check' }}
          </button>
        </div>
        <p v-if="authNotice" class="line" :class="{ warn: authNoticeWarns }" role="status">
          {{ authNoticeSummary }}
        </p>
        <ErrorDetails v-if="authNotice && authNoticeSummary !== authNotice" :detail="authNotice" />
        <p v-if="setupCheckFailure" class="line warn" role="status">
          {{ setupCheckFailure }}
        </p>
        <p v-if="keySaid" class="line" :class="{ warn: keySaid.tone === 'warn' }" role="status">
          {{ keySaid.summary ?? keySaid.text }}
        </p>
        <ErrorDetails
          v-if="keySaid?.summary && keySaid.summary !== keySaid.text"
          :detail="keySaid.text"
        />
      </section>
      <div v-if="!programMissing && offersSetup && !settingUp" class="setup-entry">
        <p v-if="!hasConnection" class="line">Set up {{ name }}: Sign in or use an API key.</p>
        <button
          type="button"
          class="bb-button"
          :class="{ 'bb-button--primary': !configured }"
          data-cy="provider-set-up"
          @click="beginSetup"
        >
          {{ hasConnection ? 'Change sign-in or key' : `Set up ${name}` }}
        </button>
      </div>
      <ProviderConnections
        :provider="props.provider"
        :name="name"
        :key-auth="auth"
        :sign-in-auth="signInAuth"
        :key-status="keyStatus"
        :login-moved="props.loginMoved"
        :keep-controls="
          setupChecking ||
          keyBusy ||
          keyEditing ||
          keyHasFocus ||
          authBusy === 'copying' ||
          authBusy === 'signing-in' ||
          nativeSetup.busy.value
        "
      >
        <template #sign-in>
          <ProviderUsagePart
            v-if="
              !programMissing && ((readingLines?.length ?? 0) > 0 || signInUsage.tone === 'warn')
            "
            :open="isOpen('usage')"
            :body-id="`${partIds}-usage`"
            :usage="signInUsage"
            :readings="signInReadings"
            :reading-lines="readingLines"
            :clock="props.clock"
            @toggle="emit('toggle', 'usage')"
          />
          <section
            v-if="!programMissing && !settingUp"
            class="connection-details"
            data-cy="provider-status"
          >
            <div class="part-body">
              <template v-if="signInAuth?.state === 'usable'">
                <p v-if="loginSays !== null" class="line" data-cy="provider-account">
                  {{ loginSays }}
                </p>
                <div class="actions">
                  <button
                    type="button"
                    :disabled="authBusy !== 'idle'"
                    @click="aPersonChecksAgain()"
                  >
                    <svg class="icon" aria-hidden="true"><use href="#i-refresh" /></svg>
                    {{ authBusy === 'checking' ? 'Checking…' : 'Check again' }}
                  </button>
                  <button
                    v-if="canSignInAgain"
                    type="button"
                    data-cy="native-sign-in-again"
                    :disabled="setupBusy"
                    @click="signInHere"
                  >
                    {{ signInAuth.login === 'api-key' ? 'Sign in' : 'Sign in again' }}
                  </button>
                  <button
                    v-else-if="signInAuth.login !== 'api-key'"
                    type="button"
                    disabled
                    title="Sign out is not available yet"
                  >
                    Sign out
                  </button>
                  <button
                    v-if="authBusy === 'signing-in' || (nativeSignIn && nativeSetup.busy.value)"
                    type="button"
                    data-cy="provider-cancel-sign-in"
                    @click="cancelSignIn"
                  >
                    Cancel sign-in
                  </button>
                </div>
                <ProviderSetupProgress
                  v-if="nativeSignIn && nativeSetup.state.value?.phase !== 'idle'"
                  :progress="nativeSetup.state.value?.progress ?? ''"
                  :auth-url="nativeSetup.state.value?.authUrl ?? null"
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
                    <button
                      v-if="nativeSetup.busy.value"
                      type="button"
                      class="bb-button"
                      @click="cancelSignIn"
                    >
                      Cancel sign-in
                    </button>
                    <button
                      type="button"
                      class="bb-button"
                      :disabled="setupBusy"
                      @click="aPersonChecksAgain()"
                    >
                      {{ authBusy === 'checking' ? 'Checking…' : 'Check again' }}
                    </button>
                  </div>
                  <ProviderSetupProgress
                    :progress="nativeSetup.state.value?.progress ?? ''"
                    :auth-url="nativeSetup.state.value?.authUrl ?? null"
                    :error="nativeSetup.error.value"
                  />
                </div>
                <SignInPanel
                  v-else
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
                <p
                  v-if="keyStatus !== null && !keyStatus.set && !checkRanOutOfTime(signInAuth)"
                  class="line"
                  data-cy="provider-key-prompt"
                >
                  Or add an API key below.
                </p>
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
        <template #api-key>
          <ProviderKeyPart
            v-if="!programMissing && !settingUp"
            ref="keyPart"
            :open="isOpen('key')"
            :body-id="`${partIds}-key`"
            :name="name"
            :api-key="apiKey"
            @toggle="emit('toggle', 'key')"
          />
        </template>
        <template #unlisted>
          <button
            v-if="authBusy === 'signing-in' || nativeSetup.busy.value"
            type="button"
            @click="cancelSignIn"
          >
            Cancel sign-in
          </button>
        </template>
      </ProviderConnections>
    </div>

    <ProviderVersionPart
      v-if="!programMissing"
      :open="isOpen('version')"
      :body-id="`${partIds}-version`"
      :version="props.version"
      :configured="configured"
      @toggle="emit('toggle', 'version')"
    />

    <!-- Show this provider's running-agent count, memory and CPU on one line. -->
    <ProviderResourcesPart
      v-if="!programMissing"
      :open="isOpen('resources')"
      :body-id="`${partIds}-resources`"
      :resources="props.resources"
      :resources-paused="props.resourcesPaused"
      :resources-says="resourcesSaid"
      @toggle="emit('toggle', 'resources')"
    />

    <ProviderModelsPart
      v-if="!programMissing"
      :open="isOpen('models')"
      :body-id="`${partIds}-models`"
      :provider="props.provider"
      :name="name"
      :lists="lists"
      :list-says="listSays"
      :models-refreshing="modelsRefreshing"
      v-model:said="modelSaid"
      @toggle="emit('toggle', 'models')"
    />
  </article>
  <LoadingCards v-else-if="catalogueState.state === 'loading'" :count="1" />
  <div v-else data-cy="provider-catalogue-status" role="status">
    {{
      catalogueState.state === 'unread'
        ? "Couldn't load providers."
        : 'This provider is not available.'
    }}
    <button v-if="catalogueState.state === 'unread'" type="button" @click="catalogue.read()">
      Try again
    </button>
    <ErrorDetails v-if="catalogueState.state === 'unread'" :detail="catalogueState.why" />
  </div>
</template>

<style scoped src="./ProviderCard.css"></style>
