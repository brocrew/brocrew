<script setup lang="ts">
import { additionalConnectionId } from '@brobot2/shared'
import { OFFERED_PROVIDERS } from '@brobot2/shared/providers'
import { useClientProviders } from '../client-provider/injection'
import { onBeforeUnmount, onMounted, ref, shallowRef, watchEffect } from 'vue'
import type { Provider, ProviderVersion } from '../../../shared/runtime-ipc'
import { DEFAULT_PROFILE_ID } from '../../../shared/runtime-ipc'
import { useProfileSignIn, type ProfileSignIn } from '../composables/useProfileSignIn'
import { readProviderSetup } from '../lib/provider-setup'
import { isReady, type SetupFacts } from '../lib/provider-setup-steps'
import { readableError } from '../lib/session-record'

const emit = defineEmits<{
  openProviders: []
}>()

const client = useClientProviders()
const providers = [...OFFERED_PROVIDERS]

const versions = shallowRef<Readonly<Record<Provider, ProviderVersion>> | null>(null)
const setup = shallowRef<Awaited<ReturnType<typeof readProviderSetup>>>(null)
const setupRead = ref(false)
/**
 * Whether a person added a connection or saved a key, whatever it answers now; null until read,
 * and where the connections can't be read.
 */
const somethingSetUp = ref<boolean | null>(null)
const signIns = Object.fromEntries(
  providers.map((provider) => [provider, useProfileSignIn(provider, DEFAULT_PROFILE_ID)]),
) as Record<Provider, ProfileSignIn>

let decided = false
/** The person pressed or typed in the window before the check finished: its jump would undo that. */
let usedTheWindow = false
const used = (): void => {
  usedTheWindow = true
}

async function readVersions(): Promise<void> {
  try {
    versions.value = await client.providerVersions()
  } catch (error) {
    const reason = readableError(error)
    versions.value = Object.fromEntries(
      providers.map((provider) => [provider, { version: null, reason }]),
    ) as Record<Provider, ProviderVersion>
  }
}

async function keyIsSaved(provider: Provider): Promise<boolean> {
  try {
    return (await client.apiKeyStatus({ provider })).set
  } catch {
    return false
  }
}

async function readWhatIsSetUp(): Promise<void> {
  try {
    const [connections, keys] = await Promise.all([
      client.providerConnections(),
      Promise.all(providers.map(keyIsSaved)),
    ])
    somethingSetUp.value =
      keys.includes(true) ||
      connections.some(
        ({ provider, id }) =>
          providers.includes(provider) && additionalConnectionId(provider, id) !== undefined,
      )
  } catch {
    // Not known to be a new person: they stay where they are.
  }
}

function factsOf(provider: Provider): SetupFacts {
  return {
    version: versions.value?.[provider] ?? null,
    setup: setup.value === null ? undefined : setup.value[provider],
    auth: signIns[provider].auth,
    // Read only where no key is saved.
    keyRefused: false,
  }
}

watchEffect(() => {
  if (decided || somethingSetUp.value !== false) return
  if (versions.value === null || !setupRead.value) return
  if (providers.some((provider) => signIns[provider].auth?.state === 'unknown')) return
  const ready = providers.map((provider) => isReady(factsOf(provider)))
  if (ready.some((one) => one === null)) return
  decided = true
  if (ready.every((one) => one === false) && !usedTheWindow) emit('openProviders')
})

onMounted(() => {
  window.addEventListener('pointerdown', used, { capture: true, once: true })
  window.addEventListener('keydown', used, { capture: true, once: true })
  void readVersions()
  void readProviderSetup(client).then((said) => {
    setup.value = said
    setupRead.value = true
  })
  void readWhatIsSetUp()
  for (const provider of providers) void signIns[provider].check()
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', used, { capture: true })
  window.removeEventListener('keydown', used, { capture: true })
})
</script>

<template><span hidden aria-hidden="true" /></template>
