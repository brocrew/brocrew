import { computed, ref, watch, type Ref } from 'vue'
import { KEY_CANNOT_PAY } from '../../../shared/api-key-error'
import type { AuthState, Provider } from '../../../shared/runtime-ipc'
import type { ProviderAccess } from '../lib/provider-access'
import { keyCantBeRead as theKeyCantBeRead, unreadableKeySays } from '../lib/saved-key'
import { readableError } from '../lib/session-record'
import type { useClientProviders } from '../client-provider/injection'

/** A provider's saved API key on its card: the field, save, remove, check, and what is said of it. */
export function useProviderKey(
  access: ProviderAccess,
  /** The sign-in connection's own reading, the sign-in an API-key connection is told apart from. */
  signInAuth: Readonly<Ref<AuthState | null>>,
  client: ReturnType<typeof useClientProviders>,
  provider: () => Provider,
  name: () => string,
  /** An added connection's id; without it these are the provider's built-in key. */
  connectionId?: () => string,
) {
  const { auth } = access
  const own = () => (connectionId === undefined ? {} : { connectionId: connectionId() })

  const keyStatus = access.keyStatus
  /** A key is saved and this computer can't read it; one not yet read is not that. */
  const keyCantBeRead = computed(() => theKeyCantBeRead(keyStatus.value))
  const keyDraft = ref('')
  const keyBusy = ref(false)
  const keySaid = ref<{ text: string; summary?: string; tone: 'note' | 'warn' } | null>(null)
  const keyEditing = ref(false)
  /** Focus is inside the key's controls: a read must not redraw them away. */
  const keyHasFocus = ref(false)

  const couldntRead = (text: string) => ({
    text,
    summary: "Couldn't read the key. Try again.",
    tone: 'warn' as const,
  })
  watch(
    access.keyError,
    (error) => {
      if (error !== null) keySaid.value = couldntRead(error)
    },
    { immediate: true },
  )
  async function readKey(): Promise<void> {
    await access.readKey()
    if (access.keyError.value !== null) keySaid.value = couldntRead(access.keyError.value)
  }

  /**
   * 🔒 **The key leaves the field as it is sent** — the field is cleared before the call, and nothing
   * else keeps it. ⚑ A refusal says why in the host's words; the person pastes it again.
   * ⚑ No check here: a saved key is a login notice, which asks again (`loginMoved`).
   */
  async function saveKey(): Promise<void> {
    if (keyBusy.value) return
    const key = keyDraft.value.trim()
    keyDraft.value = ''
    if (key === '') return
    keyBusy.value = true
    keySaid.value = null
    try {
      const changed = await client.setApiKey({ provider: provider(), key, ...own() })
      keyStatus.value = changed
      if (changed.refused !== undefined) {
        keySaid.value = {
          text: `The key wasn’t saved. ${changed.refused}`,
          summary: "Couldn't save the key. Try again.",
          tone: 'warn',
        }
      } else {
        keyEditing.value = false
        keySaid.value = {
          text: changed.notice ?? 'Key saved for this API-key connection.',
          summary: 'Key saved for this API-key connection.',
          tone: 'note',
        }
      }
    } catch (error) {
      keySaid.value = {
        text: readableError(error),
        summary: "Couldn't save the key. Try again.",
        tone: 'warn',
      }
    } finally {
      keyBusy.value = false
      keyHasFocus.value = false
    }
  }

  /** Saves a key and asks the provider whether it takes it; whether it was kept. */
  async function saveAndCheck(key: string): Promise<boolean> {
    keyDraft.value = key
    await saveKey()
    const saved = keySaid.value
    if (saved?.tone === 'warn') return false
    await checkKey()
    // What saving said stays unless the check found something wrong.
    if (keySaid.value?.tone !== 'warn') keySaid.value = saved
    return true
  }

  async function removeKey(): Promise<void> {
    if (keyBusy.value) return
    keyBusy.value = true
    keySaid.value = null
    try {
      // An added connection goes with its key; the provider's built-in one stays, without it.
      if (connectionId !== undefined) {
        await client.removeProviderConnection({
          provider: provider(),
          connectionId: connectionId(),
        })
        return
      }
      const changed = await client.removeApiKey({ provider: provider() })
      keyStatus.value = changed
      keySaid.value = {
        text:
          changed.notice ?? 'Key removed. This API-key connection needs a key before it can start.',
        summary: 'Key removed. This API-key connection needs a key before it can start.',
        tone: 'note',
      }
    } catch (error) {
      keySaid.value = {
        text: readableError(error),
        summary: "Couldn't remove the key. Try again.",
        tone: 'warn',
      }
    } finally {
      keyBusy.value = false
    }
  }

  /**
   * Only a confirmed sign-in is offered as an option for a new conversation.
   */
  const loginBehindTheKey = computed(() => {
    return signInAuth.value?.state === 'usable'
  })

  /** The provider's own short line about this sign-in, when it has one. */
  const authHint = computed(() => (auth.value?.state === 'usable' ? (auth.value.hint ?? '') : ''))

  const keyInUseSays = computed(() => {
    const status = keyStatus.value
    if (status === null) return ''
    if (status.unreadableReason === undefined && status.inUse) {
      return 'This API-key connection uses the saved key.'
    }
    return unreadableKeySays(status, loginBehindTheKey.value)
  })

  /** What pressing the check sends, said under it before it is pressed. */
  const checkSpends = computed(() =>
    keyStatus.value?.aCheckSpendsAToken === true
      ? `Checking sends ${name()} “Hi”, which costs a tiny amount.`
      : 'Free check.',
  )

  /** ⚑ One real request to the provider — a few seconds, so the button says it is checking. */
  const keyChecking = ref(false)
  async function checkKey(): Promise<void> {
    if (keyBusy.value) return
    keyBusy.value = true
    keyChecking.value = true
    keySaid.value = null
    try {
      const said = await client.checkApiKey({ provider: provider(), ...own() })
      // A key that cannot pay is said by `keyRefusedSays`, from the standing read again below.
      keySaid.value = said.ok
        ? {
            text: said.note ?? 'Key works.',
            tone: 'note',
          }
        : said.cannotPay === true
          ? null
          : {
              text: said.reason,
              summary:
                said.rejected === true
                  ? 'Key refused. Replace it.'
                  : 'Key check failed. Try again.',
              tone: 'warn',
            }
    } catch (error) {
      keySaid.value = {
        text: readableError(error),
        summary: 'Key check failed. Try again.',
        tone: 'warn',
      }
    } finally {
      keyBusy.value = false
      keyChecking.value = false
      await readKey()
    }
  }

  /**
   * The saved key's account can't pay, said where the key is, with the ways out: credit,
   * another key, or a sign-in connection for a new conversation. `null` while nothing has been
   * refused.
   */
  const keyRefusedSays = computed<string | null>(() => {
    const refused = keyStatus.value?.set === true ? keyStatus.value.refusedForBilling : undefined
    if (refused === undefined) return null
    return refused.aLoginRunsWithoutIt && loginBehindTheKey.value
      ? `${KEY_CANNOT_PAY} Or choose a sign-in connection for a new conversation.`
      : KEY_CANNOT_PAY
  })

  function cancelKeyEdit(): void {
    keyHasFocus.value = false
    keyDraft.value = ''
    keyEditing.value = false
  }

  return {
    authHint,
    cancelKeyEdit,
    checkKey,
    checkSpends,
    keyBusy,
    keyCantBeRead,
    keyChecking,
    keyDraft,
    keyEditing,
    keyHasFocus,
    keyInUseSays,
    keyRefusedSays,
    keySaid,
    keyStatus,
    loginBehindTheKey,
    readKey,
    removeKey,
    saveAndCheck,
    saveKey,
  }
}
