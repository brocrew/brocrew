import { computed, ref, watch } from 'vue'
import type { Provider, ProviderCapabilityMap } from '../../../shared/runtime-ipc'
import { fullTime } from '../lib/clock'
import type { ProviderAccess } from '../lib/provider-access'
import { keyCantBeRead as theKeyCantBeRead, unreadableKeySays } from '../lib/saved-key'
import { readableError } from '../lib/session-record'
import type { useClientProviders } from '../client-provider/injection'

/** A provider's saved API key on its card: the field, save, remove, check, and what is said of it. */
export function useProviderKey(
  access: ProviderAccess,
  client: ReturnType<typeof useClientProviders>,
  provider: () => Provider,
  name: () => string,
  capabilities: () => ProviderCapabilityMap | null,
) {
  const { auth } = access

  const keyStatus = access.keyStatus
  /** A key is saved and this computer can't read it; one not yet read is not that. */
  const keyCantBeRead = computed(() => theKeyCantBeRead(keyStatus.value))
  const keyDraft = ref('')
  const keyBusy = ref(false)
  const keySaid = ref<{ text: string; tone: 'note' | 'warn' } | null>(null)
  const keyEditing = ref(false)

  watch(
    access.keyError,
    (error) => {
      if (error !== null) keySaid.value = { text: error, tone: 'warn' }
    },
    { immediate: true },
  )
  async function readKey(): Promise<void> {
    await access.readKey()
    if (access.keyError.value !== null)
      keySaid.value = { text: access.keyError.value, tone: 'warn' }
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
      const changed = await client.setApiKey({ provider: provider(), key })
      keyStatus.value = changed
      if (changed.refused !== undefined) {
        keySaid.value = { text: `The key wasn’t saved. ${changed.refused}`, tone: 'warn' }
      } else {
        keyEditing.value = false
        keySaid.value = {
          text: changed.notice ?? `Key saved. ${name()}’s new conversations start on it.`,
          tone: 'note',
        }
      }
    } catch (error) {
      keySaid.value = { text: readableError(error), tone: 'warn' }
    } finally {
      keyBusy.value = false
    }
  }

  async function removeKey(): Promise<void> {
    if (keyBusy.value) return
    keyBusy.value = true
    keySaid.value = null
    try {
      const changed = await client.removeApiKey({ provider: provider() })
      keyStatus.value = changed
      keySaid.value = {
        text:
          changed.notice ??
          (loginBehindTheKey.value
            ? `Key removed. ${name()}’s new conversations start on its sign-in again.`
            : 'Key removed.'),
        tone: 'note',
      }
    } catch (error) {
      keySaid.value = { text: readableError(error), tone: 'warn' }
    } finally {
      keyBusy.value = false
    }
  }

  /**
   * Only a confirmed sign-in can be offered as what runs after removing the saved key.
   */
  const loginBehindTheKey = computed(() => {
    const state = auth.value
    return (
      state?.state === 'usable' && (state.login === 'account' || state.loginBehindTheKey === true)
    )
  })

  /** The provider's own short line about this sign-in, when it has one. */
  const authHint = computed(() => (auth.value?.state === 'usable' ? (auth.value.hint ?? '') : ''))

  const keyInUseSays = computed(() => {
    const status = keyStatus.value
    if (status === null) return ''
    if (status.unreadableReason === undefined && status.inUse) {
      return loginBehindTheKey.value
        ? `It outranks the sign-in: ${name()}’s new conversations start on the key.`
        : `${name()}’s conversations start on this key.`
    }
    return unreadableKeySays(status, name(), loginBehindTheKey.value)
  })

  /** What pressing the check sends, said under it before it is pressed. */
  const checkSpends = computed(() =>
    keyStatus.value?.aCheckSpendsAToken === true
      ? `Checking sends ${name()} “Hi”, which costs a tiny amount.`
      : `Checking only asks ${name()} for its model list, which costs nothing.`,
  )

  /**
   * What a start sends when the provider renews an expired login with a short message. Said only
   * while no key is saved, since a saved key is what a start runs on then.
   */
  const renewalSends = computed(() =>
    capabilities()?.[provider()]?.loginRenewalMessage?.state === 'available' &&
    keyStatus.value !== null &&
    !keyStatus.value.set
      ? `When this login has expired, starting a conversation renews it by sending ${name()} “ok”, with the instruction “Reply with: ok”.`
      : null,
  )

  /** ⚑ One real request to the provider — a few seconds, so the button says it is checking. */
  const keyChecking = ref(false)
  async function checkKey(): Promise<void> {
    if (keyBusy.value) return
    keyBusy.value = true
    keyChecking.value = true
    keySaid.value = null
    try {
      const said = await client.checkApiKey({ provider: provider() })
      keySaid.value = said.ok
        ? {
            text:
              said.answeredARequest === true
                ? `The key works, and its account can pay: ${name()} answered a one-token request on it.`
                : `The key works: ${name()} answered.`,
            tone: 'note',
          }
        : { text: said.reason, tone: 'warn' }
    } catch (error) {
      keySaid.value = { text: readableError(error), tone: 'warn' }
    } finally {
      keyBusy.value = false
      keyChecking.value = false
      await readKey()
    }
  }

  /**
   * The saved key's account can't pay, said where the key is, with the ways out: credit for that
   * account, another key, or the login, where removing the key leaves one this provider runs on.
   * `null` while nothing has been refused.
   */
  const keyRefusedSays = computed<string | null>(() => {
    const refused = keyStatus.value?.set === true ? keyStatus.value.refusedForBilling : undefined
    if (refused === undefined) return null
    const login =
      refused.aLoginRunsWithoutIt && loginBehindTheKey.value
        ? ', or remove it to run on the sign-in'
        : ''
    return (
      `A request on this key was refused at ${fullTime(refused.at)}: the account the key belongs ` +
      `to can’t pay for it. Add credit to that account, or replace the key${login}. This clears once ` +
      `a turn or a check on the key works.`
    )
  })

  function cancelKeyEdit(): void {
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
    keyInUseSays,
    keyRefusedSays,
    keySaid,
    keyStatus,
    loginBehindTheKey,
    readKey,
    removeKey,
    renewalSends,
    saveKey,
  }
}
