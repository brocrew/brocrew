<script setup lang="ts">
import { SUPPORTED_PROVIDERS } from '@brobot2/shared/providers'
import { useClientProviders } from '../client-provider/injection'
import { onBeforeUnmount, onMounted, ref, shallowRef, watchEffect } from 'vue'
import type { ApiKeyStatus, Provider, ProviderVersion } from '../../../shared/runtime-ipc'
import { DEFAULT_PROFILE_ID } from '../../../shared/runtime-ipc'
import { useProfileSignIn, type ProfileSignIn } from '../composables/useProfileSignIn'
import { readProviderSetup } from '../lib/provider-setup'
import { isReady, type SetupFacts } from '../lib/provider-setup-steps'
import { keyCantBeRead, unreadableKeySays } from '../lib/saved-key'
import { readableError } from '../lib/session-record'

const emit = defineEmits<{
  openProviders: []
}>()

const client = useClientProviders()
const providers = [...SUPPORTED_PROVIDERS]

const versions = shallowRef<Readonly<Record<Provider, ProviderVersion>> | null>(null)
const setup = shallowRef<Awaited<ReturnType<typeof readProviderSetup>>>(null)
const setupRead = ref(false)
const keys = shallowRef<Partial<Record<Provider, ApiKeyStatus>>>({})
const keysRead = ref(false)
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

async function readKeys(): Promise<void> {
  const read: Partial<Record<Provider, ApiKeyStatus>> = {}
  await Promise.all(
    providers.map(async (provider) => {
      try {
        read[provider] = await client.apiKeyStatus({ provider })
      } catch {
        // No key fact: nothing is said about a key.
      }
    }),
  )
  keys.value = read
  keysRead.value = true
}

function factsOf(provider: Provider): SetupFacts {
  const key = keys.value[provider]
  return {
    version: versions.value?.[provider] ?? null,
    setup: setup.value === null ? undefined : setup.value[provider],
    auth: signIns[provider].auth,
    // A refused key doesn't stop a provider that a login can still run.
    keyRefused: key?.set === true && key.refusedForBilling?.aLoginRunsWithoutIt === false,
    keyUnreadable:
      key !== undefined && keyCantBeRead(key)
        ? unreadableKeySays(
            key,
            (signIns[provider].auth as { loginBehindTheKey?: boolean } | null)
              ?.loginBehindTheKey === true,
          )
        : null,
  }
}

watchEffect(() => {
  if (decided) return
  if (versions.value === null || !setupRead.value || !keysRead.value) return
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
  void readKeys()
  for (const provider of providers) void signIns[provider].check()
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', used, { capture: true })
  window.removeEventListener('keydown', used, { capture: true })
})
</script>

<template><span hidden aria-hidden="true" /></template>
