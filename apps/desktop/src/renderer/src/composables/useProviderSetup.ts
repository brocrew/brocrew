import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Provider } from '../../../shared/runtime-ipc'
import type { ProviderSetupState } from '../../../shared/provider-setup'
import { readableError } from '../lib/session-record'
import { useClientProviders } from '../client-provider/injection'

type Operation = 'install' | 'signIn'

export function useProviderSetup(
  provider: () => Provider,
  completed: (operation: Operation) => Promise<void>,
  enabled = () => true,
) {
  const api = useClientProviders()
  const state = shallowRef<ProviderSetupState | null>(null)
  const failure = ref<string | null>(null)
  /** Pressed, and not yet reported by the main process. */
  const admitting = ref<Operation | null>(null)
  let unsubscribe: (() => void) | undefined
  let alive = true
  let read = 0
  let events = 0
  /** Whether a person here pressed Cancel. An end nobody asked for, or from earlier, isn't told. */
  let cancelledHere = false
  let intent: { operation: Operation; completed?: () => void } | null = null

  const busy = computed(
    () =>
      admitting.value !== null ||
      ['installing', 'signing-in', 'cancelling'].includes(state.value?.phase ?? ''),
  )
  /** From the press on a sign-in until it ends or is being cancelled; an installation isn't one. */
  const signingIn = computed(
    () => admitting.value === 'signIn' || state.value?.phase === 'signing-in',
  )
  /** One that ended leaves nothing to tell: how the sign-in stands now is read and said anew. */
  const over = (was: ProviderSetupState): ProviderSetupState => ({
    ...was,
    phase: was.phase === 'cancelling' ? was.phase : 'idle',
    progress: '',
  })
  function accept(next: ProviderSetupState, event: boolean): void {
    if (!alive || next.provider !== provider()) return
    const untold =
      next.phase === 'signed-in'
        ? !event
        : /^cancel/.test(next.phase) && next.error === null && !cancelledHere
    state.value = untold ? over(next) : next
    if (event) events++
    if (next.phase === 'failed' || next.phase === 'cancelled') intent = null
    // A sign-in or install started before this page opened, here or in a closed window.
    if (intent === null && next.phase === 'installing') intent = { operation: 'install' }
    if (intent === null && next.phase === 'signing-in') intent = { operation: 'signIn' }
    const finished =
      next.phase === 'installed' ? 'install' : next.phase === 'signed-in' ? 'signIn' : null
    if (finished === null || intent?.operation !== finished) return
    const after = intent.completed
    const ours = read
    intent = null
    void completed(finished)
      .then(() => {
        if (!alive || ours !== read) return
        after?.()
        if (state.value?.phase === 'signed-in') state.value = over(state.value)
      })
      .catch((error: unknown) => {
        if (alive) failure.value = `Could not check setup again. ${readableError(error)}`
      })
  }
  async function refresh(): Promise<void> {
    const ours = ++read
    const before = events
    const id = provider()
    state.value = null
    failure.value = null
    admitting.value = null
    try {
      const next = await api.setup.state(id)
      if (alive && ours === read && before === events) accept(next, false)
    } catch (error) {
      if (alive && ours === read) failure.value = readableError(error)
    }
  }
  async function run(operation: Operation, after?: () => void): Promise<void> {
    if (busy.value) return
    failure.value = null
    intent = { operation, completed: after }
    admitting.value = operation
    const ours = read
    const id = provider()
    try {
      const result = await api.setup[operation](id)
      if (!alive || ours !== read) return
      if (!result.ok) {
        intent = null
        failure.value =
          result.reason === 'busy'
            ? 'Another setup operation is already running.'
            : 'Setup could not start. Try again.'
      }
    } catch (error) {
      if (alive && ours === read) {
        intent = null
        failure.value = readableError(error)
      }
    } finally {
      if (alive && ours === read) admitting.value = null
    }
  }
  async function cancel(byThePerson = true): Promise<void> {
    intent = null
    cancelledHere = byThePerson
    try {
      await api.setup.cancel(provider())
    } catch (error) {
      if (alive) failure.value = readableError(error)
    }
  }
  watch(provider, () => {
    if (!enabled()) return
    intent = null
    void refresh()
  })
  onMounted(() => {
    if (!enabled()) return
    unsubscribe = api.setup.onState((next) => accept(next, true))
    void refresh()
  })
  onBeforeUnmount(() => {
    alive = false
    read++
    unsubscribe?.()
    intent = null
  })
  return {
    state,
    busy,
    signingIn,
    error: computed(() => failure.value ?? (state.value?.error ? state.value.progress : null)),
    install: () => run('install'),
    signIn: (after?: () => void) => run('signIn', after),
    cancel,
    /** Asks again what can be done from here, unless something is being done. */
    readAgain: () => (busy.value ? undefined : refresh()),
  }
}
