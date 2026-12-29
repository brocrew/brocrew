<script setup lang="ts">
import { oneReadAtATime } from '../lib/one-read-at-a-time'
import { readProviderSetup } from '../lib/provider-setup'
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type Ref,
} from 'vue'
import type {
  Provider,
  ProviderCapabilityMap,
  ProviderResources,
  ProgramToTry,
  ProviderProgramNow,
} from '../../../shared/runtime-ipc'
import { DEFAULT_PROFILE_ID } from '../../../shared/runtime-ipc'
import { useVisibleProviders } from '../composables/useVisibleProviders'
import { useClientProviders } from '../client-provider/injection'
import { providerCatalogue } from '../client-provider/catalogue'
import { useProviderUsage } from '../composables/useProviderUsage'
import { useModelLists } from '../composables/useModelLists'
import { createProviderAccess } from '../lib/provider-access'
import { signInFact } from '../composables/useProfileSignIn'
import { useSettledLimits } from '../composables/useSettledLimits'
import type { ProviderLimitsView } from '../lib/persons-queue'
import { readableError } from '../lib/session-record'
import { useMinuteClock } from '../composables/useMinuteClock'
import { usePersistentToggle } from '../composables/usePersistentToggle'
import { OPEN_AT_FIRST, PROVIDER_PARTS, partKey, type ProviderPart } from '../lib/provider-parts'
import { keyFormAsked } from '../lib/key-form'
import ProviderCard from './ProviderCard.vue'
import ProviderTiles from './ProviderTiles.vue'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import { hasWorkRunning } from '../lib/who-is-idle'
import { currentUsageWarnings } from '../lib/current-usage-warnings'
import { atItsLimitSays } from '../lib/usage-limit'
import LoadingCards from './LoadingCards.vue'
import ErrorDetails from './ErrorDetails.vue'

/**
 * # the Providers screen — one card per provider
 *
 * Show each provider's status and sign-in controls. Reach this screen from the rail,
 * palette, Settings and a sign-in problem on the new-conversation form.
 *
 * ⛔ **Providers are iterated, never named** (`provider-neutrality.test.ts`).
 *
 * ## ⚑ the provider-wide facts, read here once for both cards
 *
 * - **Versions**: on mount, on a person's Check again, and on a return to the window — so a program
 *   updated in a terminal shows. The host keeps each answer while the same file answers.
 * - **Usage**: the window's one holder ({@link useProviderUsage}), read when the first surface
 *   needs it and again on each `usage` or `login` notice — no timer.
 * - **What is running**: `providerResources()` is read-driven, so this screen asks every
 *   {@link SAMPLE_MS} — ⛔ **only while it is mounted, the window is in front and the page is
 *   visible**. A sample is asked only after the last one answered, so two never overlap. Nothing runs
 *   when nobody is looking: the CPU fix this follows must not be undone by a screen left open.
 * - **Notices**: `onProvidersChanged` while mounted, unsubscribed on unmount.
 */
const props = defineProps<{
  capabilities: ProviderCapabilityMap | null
  /** The usage warnings — the queue's own view of the walls; `null` before the first look. */
  warnings: ProviderLimitsView | null
  clock: number
  setupProvider?: Provider | null
  setupForSignIn?: boolean
}>()

const emit = defineEmits<{
  authChanged: [profileId: string]
  /** ⚑ a provider's usage moved: the walls (and so *at its limit*) are worth reading now. */
  usageMoved: []
}>()

const client = useClientProviders()
const catalogue = providerCatalogue(client)
const catalogueState = catalogue.held
const descriptors = useVisibleProviders(() =>
  catalogueState.value.state === 'answered' ? catalogueState.value.providers : [],
)
const providers = computed(() => descriptors.value.map((descriptor) => descriptor.id as Provider))
const accesses = new Map<Provider, ReturnType<typeof createProviderAccess>>()
const modelLists = useModelLists(client)
function accessFor(provider: Provider) {
  let access = accesses.get(provider)
  if (!access) {
    access = createProviderAccess(
      () => provider,
      () => emit('authChanged', DEFAULT_PROFILE_ID),
      () => client,
      (pair) => signInFact(pair, client),
    )
    accesses.set(provider, access)
  }
  return access
}
const accessRefreshes = new Map<Provider, () => Promise<void>>()
function readAccess(provider: Provider): Promise<void> {
  let refresh = accessRefreshes.get(provider)
  if (!refresh) {
    const access = accessFor(provider)
    refresh = oneReadAtATime(async () => {
      if (!mounted) return
      await access.readKey()
      await access.check()
      if (!mounted) return
      loginMoved.value = {
        ...loginMoved.value,
        [provider]: (loginMoved.value[provider] ?? 0) + 1,
      }
    })
    accessRefreshes.set(provider, refresh)
  }
  return refresh()
}
function readVisibleAccess(): void {
  for (const provider of providers.value) {
    readAccess(provider)
    void modelLists.read(provider, undefined, { once: true })
  }
}
const surface = ref<HTMLElement | null>(null)
/** The provider whose card the page shows. */
const chosen = ref<Provider | null>(null)
const shown = computed(() =>
  chosen.value !== null && providers.value.includes(chosen.value)
    ? chosen.value
    : providers.value[0],
)
const listed = ref<Readonly<Record<string, number | null>>>({})
/** The provider another screen asked for, until its card is drawn. */
let pendingEntry: { provider: Provider; setup: boolean } | null = null
const setupAsked = ref<Provider | null>(null)
/** Read with the request itself, which its asker takes back at once. */
const signInAsked = ref(false)
function fulfillPendingEntry(): void {
  if (pendingEntry === null || !providers.value.includes(pendingEntry.provider)) return
  const { provider, setup: wanted } = pendingEntry
  pendingEntry = null
  chosen.value = provider
  setupAsked.value = wanted ? provider : null
  void nextTick(() =>
    surface.value
      ?.querySelector(`[data-cy="provider-card"][data-provider="${provider}"]`)
      ?.scrollIntoView({ block: 'nearest' }),
  )
}
watch(providers, () => {
  if (mounted) readVisibleAccess()
  fulfillPendingEntry()
})
watch(
  () => props.setupProvider,
  (provider) => {
    if (!provider) return
    pendingEntry = { provider, setup: true }
    signInAsked.value = props.setupForSignIn
    fulfillPendingEntry()
  },
  { immediate: true },
)

watch(
  keyFormAsked,
  (asked) => {
    if (asked === null) return
    pendingEntry = { provider: asked.provider, setup: false }
    fulfillPendingEntry()
  },
  { immediate: true },
)

/**
 * Which parts of the cards are open, one state per part for every card, so a fold keeps them level.
 * Remembered on this computer.
 */
const openParts = Object.fromEntries(
  PROVIDER_PARTS.map((part) => [part, usePersistentToggle(partKey(part), OPEN_AT_FIRST[part])]),
) as Record<ProviderPart, Ref<boolean>>
const open = computed(() =>
  Object.fromEntries(PROVIDER_PARTS.map((part) => [part, openParts[part].value])),
)

/* ------------------------------------------------------------------ provider-wide facts */

const versions = shallowRef<Readonly<Record<Provider, ProviderProgramNow | null>> | null>(null)
/** ⚑ The window's one holder: the title bar reads the same answer, asked once, newest ask first. */
const usage = useProviderUsage()
const resources = shallowRef<Readonly<Record<Provider, ProviderResources>> | null>(null)
const resourcesError = ref<string | null>(null)
/** ⚑ Per provider, moved on each `login` notice — the card asks its login and key again. */
const loginMoved = ref<Partial<Record<Provider, number>>>({})

/** How each tool is installed and signed in here; `null` while main reports none. */
const setup = shallowRef<Awaited<ReturnType<typeof readProviderSetup>>>(null)

/** Which read is the newest, so an older one that answers late never draws over it. */
let versionsAsked = 0

/**
 * The programs as this computer has them now: their versions, and the setup facts main words from
 * the same lookup, such as the sign-in command with the program's full path. Both are read again
 * whenever the versions are, so a program installed from the setup steps is named by its path.
 */
async function readVersions(tryStarting?: ProgramToTry): Promise<void> {
  const mine = ++versionsAsked
  void readProviderSetup(client).then((said) => {
    // A read that failed keeps the facts already in hand.
    if (said !== null && mine === versionsAsked) setup.value = said
  })
  let read: Readonly<Record<Provider, ProviderProgramNow>>
  try {
    read = await client.providerVersions(tryStarting)
  } catch (error) {
    const reason = readableError(error)
    read = Object.fromEntries(
      providers.value.map((provider) => [provider, { version: null, reason }]),
    ) as Record<Provider, ProviderProgramNow>
  }
  if (mine === versionsAsked) versions.value = read
}

/** Until the program is read again, nothing here calls it missing. */
function programInstalled(provider: Provider): void {
  if (versions.value?.[provider]?.program?.standing !== 'missing') return
  versions.value = { ...versions.value, [provider]: null }
}

/** ⚑ How often what is running is sampled while a person is looking (the host lists at most this often). */
const SAMPLE_MS = 5_000

let timer: ReturnType<typeof setTimeout> | null = null
let sampling = false
let mounted = false
/** ⚑ Whether a person can see this screen: mounted, the window in front, the page visible. */
const looking = ref(false)
/** ⚑ Whether a person has seen it since it mounted, so a return to it is told from the first look. */
let seenBefore = false

function canSee(): boolean {
  return mounted && document.visibilityState === 'visible' && document.hasFocus()
}

async function sample(): Promise<void> {
  if (sampling) return
  sampling = true
  try {
    resources.value = await client.providerResources()
    resourcesError.value = null
  } catch (error) {
    resourcesError.value = readableError(error)
  } finally {
    sampling = false
  }
  // ⛔ The next one only after this one answered, and only while someone is still looking.
  if (looking.value && timer === null) timer = setTimeout(tick, SAMPLE_MS)
}

function tick(): void {
  timer = null
  if (looking.value) void sample()
}

/** ⚑ Start or stop sampling as the window comes to the front or leaves it. */
function lookAgain(): void {
  const now = canSee()
  if (now === looking.value) return
  looking.value = now
  if (now) {
    void sample()
    // ⚑ Back at the window after updating a program in a terminal: its version is read again.
    if (seenBefore) void readVersions()
    seenBefore = true
  } else if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
}

let stopListening: (() => void) | null = null

onMounted(() => {
  mounted = true
  void catalogue.read()
  void readVersions()
  readVisibleAccess()
  stopListening = client.onProvidersChanged((message) => {
    if (message.what === 'usage') {
      emit('usageMoved')
    } else if (message.what === 'login' || message.what === 'key') {
      if (providers.value.includes(message.provider)) void readAccess(message.provider)
    } else if (message.what === 'models') void readVersions()
  })
  document.addEventListener('visibilitychange', lookAgain)
  window.addEventListener('focus', lookAgain)
  window.addEventListener('blur', lookAgain)
  lookAgain()
})

onBeforeUnmount(() => {
  pendingEntry = null
  mounted = false
  stopListening?.()
  document.removeEventListener('visibilitychange', lookAgain)
  window.removeEventListener('focus', lookAgain)
  window.removeEventListener('blur', lookAgain)
  looking.value = false
  if (timer !== null) clearTimeout(timer)
  timer = null
})

/**
 * The newer reading of the window's clock, which ticks only while something waits, and this screen's
 * minute: a reset said as "in 2 h" still moves, and a clock moved back counts from the new time.
 */
const minute = useMinuteClock()
const now = ref(minute.value)
watch(
  () => props.clock,
  (clock) => (now.value = clock),
)
watch(minute, (sampled) => (now.value = sampled))

const limitsRead = computed(() => (props.warnings === null ? null : !props.warnings.unread))
const limitsDisplay = useSettledLimits(() => props.warnings?.display)

function limitOf(provider: Provider) {
  return props.warnings?.walls.find((wall) => wall.provider === provider) ?? null
}

const cast = useWhoCalledWhom()
/** What a tile warns of: a stop the provider reported, or what its current readings say. */
function limitSays(provider: Provider): string | null {
  // A stop the provider reported counts whether or not a usage reading shows it.
  const reported = limitOf(provider)
  const warnings = [
    ...(reported !== null && atItsLimitSays(reported, now.value) !== null ? [reported] : []),
    ...currentUsageWarnings(usage.value?.[provider] ?? [], now.value),
  ]
  if (warnings.length === 0) return null
  return warnings.some((one) => atItsLimitSays(one, now.value) !== null)
    ? 'at its limit'
    : 'near limit'
}
function tileSays(provider: Provider): { says: string; warns: boolean } {
  // A server's connection runs without the program here, so it is drawn like any other.
  if (
    versions.value?.[provider]?.program?.standing === 'missing' &&
    !((listed.value[provider] ?? 0) > 0)
  )
    return { says: 'Not installed', warns: false }
  if (listed.value[provider] === 0) return { says: 'No connections', warns: false }
  const running = cast.runningConversations.value
  const open = running?.filter((row) => row.provider === provider).length
  const agents =
    open === undefined
      ? null
      : open === 0
        ? 'No agents'
        : `${open} ${open === 1 ? 'agent' : 'agents'}`
  const limit = limitSays(provider)
  return { says: [agents, limit].filter(Boolean).join(' · '), warns: limit !== null }
}
const tiles = computed(() =>
  descriptors.value.map((descriptor) => {
    const provider = descriptor.id as Provider
    return {
      provider,
      name: descriptor.displayName,
      mark: descriptor.capabilities.mark,
      ...tileSays(provider),
    }
  }),
)

// The rows with work running show each conversation's context, which is read when they change.
watch(
  () =>
    cast.runningConversations.value
      ?.filter((row) => hasWorkRunning(row.state))
      .map((row) => row.sessionId)
      .join(),
  () => cast.readAtWork.value?.(),
  { immediate: true },
)
</script>

<template>
  <!-- ⚑ Light paper, like every body surface inside `<main>`. -->
  <section
    ref="surface"
    class="providers-surface bb-conversation-ground bb-register-surface"
    data-cy="providers-screen"
    data-chat-theme="light"
  >
    <div class="page bb-register-page">
      <header class="page-head">
        <p>Each provider has its own connections. Each connection has its own models.</p>
        <!-- ⚑ A3 · a fact of every workspace (A2): saved API keys live in its own database. Sign-ins
             are expected to be per workspace too, but not yet confirmed, so not said. -->
        <p class="per-workspace" data-cy="providers-per-workspace">
          Keys are saved for this workspace only.
        </p>
      </header>

      <LoadingCards v-if="catalogueState.state === 'loading'" :count="3" />
      <p
        v-else-if="catalogueState.state === 'unread'"
        data-cy="provider-catalogue-status"
        role="status"
      >
        Couldn't load providers.
        <button type="button" @click="catalogue.read()">Try again</button>
      </p>
      <p v-else-if="descriptors.length === 0" data-cy="provider-catalogue-empty" role="status">
        No providers are available.
      </p>
      <ErrorDetails v-if="catalogueState.state === 'unread'" :detail="catalogueState.why" />
      <ProviderTiles
        v-if="descriptors.length > 1"
        :tiles="tiles"
        :selected="shown!"
        @select="(provider) => (chosen = provider)"
      />
      <div class="provider-list">
        <!-- Every card stays, so a choice reads nothing again and keeps what was being done. -->
        <ProviderCard
          v-for="descriptor in descriptors"
          v-show="descriptor.id === shown"
          :key="descriptor.id"
          :provider="descriptor.id as Provider"
          :descriptor="descriptor"
          :access="accessFor(descriptor.id as Provider)"
          :setup-requested="setupAsked === descriptor.id"
          :setup-for-sign-in="signInAsked"
          :capabilities="props.capabilities"
          :limit="limitOf(descriptor.id as Provider)"
          :limits-read="limitsRead"
          :limits-display="limitsDisplay"
          :clock="now"
          :version="versions?.[descriptor.id as Provider] ?? null"
          :setup="setup === null ? undefined : setup[descriptor.id as Provider]"
          :readings="usage === null ? null : (usage[descriptor.id as Provider] ?? [])"
          :resources="resources?.[descriptor.id as Provider] ?? null"
          :resources-paused="!looking"
          :resources-error="resourcesError"
          :login-moved="loginMoved[descriptor.id as Provider] ?? 0"
          :open="open"
          @toggle="(part) => (openParts[part].value = !openParts[part].value)"
          @reveal="(part) => (openParts[part].value = true)"
          @auth-changed="(profileId) => emit('authChanged', profileId)"
          :read-versions="readVersions"
          @installed="programInstalled(descriptor.id as Provider)"
          @listed="(count) => (listed = { ...listed, [descriptor.id]: count })"
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.providers-surface {
  position: relative;
  overflow-y: auto;
}

.page {
  padding: var(--space-8) var(--space-24);
  gap: var(--space-10);
}
/* Never shrunk below its words when the page is taller than the window. */
.page-head {
  position: relative;
  flex: none;
  padding-left: calc(var(--space-28) + var(--space-12));
  min-height: var(--space-28);
}
.page-head p {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-body);
  line-height: var(--leading-relaxed);
}
.page-head .per-workspace {
  color: var(--text-soft);
}
.page-head,
.provider-list {
  flex: none;
}
.provider-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
}
@media (max-width: 1000px) {
  .page {
    padding: var(--space-6) var(--space-8);
  }
}
</style>
