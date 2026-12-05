import { computed, nextTick, ref, watch, type Ref } from 'vue'
import type {
  CapabilityStatus,
  Provider,
  ProviderCapabilityMap,
  ProviderVersion,
} from '../../../shared/runtime-ipc'
import type { ProviderAccess } from '../lib/provider-access'
import type { ProviderSetupSays } from '../lib/provider-setup'
import { checkRanOutOfTime } from '../lib/credential-words'
import { isReady } from '../lib/provider-setup-steps'
import type { useProviderKey } from './useProviderKey'
import type { useProviderSetup } from './useProviderSetup'

/** The card's inline setup: which way in was chosen, its check, and when it is done. */
export function useProviderCardSetup(
  props: {
    readonly setupRequested?: boolean
    readonly provider: Provider
    readonly capabilities: ProviderCapabilityMap | null
    readonly version: ProviderVersion | null
    readonly setup?: ProviderSetupSays | null
  },
  cardRoot: Readonly<Ref<HTMLElement | null>>,
  card: {
    readonly access: ProviderAccess
    readonly signInAuth: ProviderAccess['auth']
    readonly authBusy: ProviderAccess['authBusy']
    readonly apiKey: ReturnType<typeof useProviderKey>
    readonly nativeSetup: ReturnType<typeof useProviderSetup>
    readonly nativeSignIn: Readonly<Ref<boolean>>
    readonly signIn: Readonly<Ref<CapabilityStatus>>
    readonly signInHere: () => Promise<boolean>
    readonly checkAgain: () => Promise<void>
  },
) {
  const { signInAuth, authBusy, nativeSetup, nativeSignIn, signIn, signInHere, checkAgain } = card
  const auth = card.access.auth
  const {
    checkKey,
    keyBusy,
    keyCantBeRead,
    keyDraft,
    keyInUseSays,
    keyRefusedSays,
    keySaid,
    keyStatus,
    readKey,
    saveKey,
  } = card.apiKey

  const settingUp = ref(false)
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
    () =>
      setupChecking.value || keyBusy.value || authBusy.value !== 'idle' || nativeSetup.busy.value,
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
      cardRoot.value
        ?.querySelector<HTMLElement>('[data-cy="provider-inline-setup"] button')
        ?.focus(),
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
      await checkAgain()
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
  return {
    settingUp,
    setupKey,
    setupExternal,
    setupCopySays,
    setupCheckFailure,
    setupStep,
    setupChecking,
    setupBusy,
    canSetUpSignIn,
    beginSetup,
    useSetupKey,
    setupSignIn,
    copySetupCommand,
    closeSetup,
    checkSetup,
  }
}
