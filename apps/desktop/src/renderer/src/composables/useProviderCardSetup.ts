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
import type { useProviderSetup } from './useProviderSetup'

/** The card's inline sign-in: its check, and when it is done. A key is added in its own sheet. */
export function useProviderCardSetup(
  props: {
    readonly setupRequested?: boolean
    readonly setupForSignIn?: boolean
    readonly provider: Provider
    readonly capabilities: ProviderCapabilityMap | null
    readonly version: ProviderVersion | null
    readonly setup?: ProviderSetupSays | null
  },
  cardRoot: Readonly<Ref<HTMLElement | null>>,
  card: {
    readonly signInAuth: ProviderAccess['auth']
    readonly authBusy: ProviderAccess['authBusy']
    readonly nativeSetup: ReturnType<typeof useProviderSetup>
    readonly nativeSignIn: Readonly<Ref<boolean>>
    readonly signIn: Readonly<Ref<CapabilityStatus>>
    readonly signInHere: () => Promise<boolean>
    readonly checkAgain: () => Promise<void>
    /** The command shown while the program waits for a browser; absent while it doesn't. */
    readonly withoutBrowser: Readonly<Ref<string | undefined>>
  },
) {
  const { signInAuth, authBusy, nativeSetup, nativeSignIn, signIn, signInHere, checkAgain } = card
  const { withoutBrowser } = card
  const settingUp = ref(false)
  /** Opened for a sign-in the person was missing, not to add a connection. */
  const forSignIn = ref(false)
  const setupExternal = ref(false)
  const setupCheckFailure = ref<string | null>(null)
  const setupStep = ref<1 | 2>(1)
  const setupChecking = ref(false)
  const setupReady = computed(() => {
    const reading = signInAuth.value
    if (reading?.state !== 'usable') return false
    return (
      isReady({
        version: props.version,
        setup: props.setup,
        auth: reading,
        keyRefused: false,
        keyUnreadable: null,
      }) === true
    )
  })
  watch(setupReady, (ready) => {
    if (ready) {
      setupCheckFailure.value = null
    }
  })
  const setupBusy = computed(
    () => setupChecking.value || authBusy.value !== 'idle' || nativeSetup.busy.value,
  )
  /** A sign-in that waits for the browser does not hold up a check: the person may be signed in by now. */
  const mayCheck = () =>
    withoutBrowser.value === undefined
      ? !setupBusy.value
      : !setupChecking.value && authBusy.value === 'idle'
  const canCheckSetup = computed(
    () =>
      mayCheck() &&
      (setupExternal.value ||
        withoutBrowser.value !== undefined ||
        signInAuth.value?.state === 'usable'),
  )
  const canSetUpSignIn = computed(
    () =>
      nativeSignIn.value ||
      signIn.value.state === 'available' ||
      (props.capabilities?.[props.provider]?.signIn.state === 'absent' && Boolean(props.setup)),
  )
  function beginSetup(signIn = false): void {
    forSignIn.value = signIn
    setupStep.value = 1
    setupExternal.value = false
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
      beginSetup(props.setupForSignIn)
    },
    { immediate: true },
  )
  async function setupSignIn(): Promise<void> {
    if (setupBusy.value || !canSetUpSignIn.value) return
    if (nativeSignIn.value) {
      await nativeSetup.signIn(() => {
        if (setupReady.value) settingUp.value = false
      })
    } else if (signIn.value.state === 'available') {
      if ((await signInHere()) && setupReady.value) settingUp.value = false
    } else setupExternal.value = true
  }
  function closeSetup(): void {
    if (setupBusy.value) return
    settingUp.value = false
  }
  async function checkSetup(): Promise<void> {
    if (!mayCheck()) return
    setupCheckFailure.value = null
    setupChecking.value = true
    setupStep.value = 2
    try {
      await checkAgain()
      if (setupReady.value) {
        settingUp.value = false
        // Signed in without the browser: the program that still waits for it is not needed.
        if (nativeSetup.signingIn.value) await nativeSetup.cancel(false)
      } else {
        const reading = signInAuth.value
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
  }
}
