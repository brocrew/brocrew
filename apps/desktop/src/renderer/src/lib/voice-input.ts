import { computed, onBeforeUnmount, ref, shallowReactive, watch, type Ref } from 'vue'
import {
  VOICE_ERRORS,
  appendDictation,
  isVoiceSettingsPane,
  type VoiceBridge,
  type VoiceError,
  type VoicePhase,
} from '../../../shared/voice'

/** The ways to speak in this window whose microphone is open, or about to open. */
const open = shallowReactive(new Set<object>())
/** Whether this window hears the person now: what it plays itself would be in the recording. */
export const microphoneIsOpen = computed(() => open.size > 0)

export function useVoiceInput(options: {
  /** The way to dictate now; a recording that has begun stays with the one it began with. */
  bridge: () => VoiceBridge
  draft: Ref<string>
  identity: () => object
  allowed: () => boolean
}) {
  const phase = ref<VoicePhase | 'idle' | 'error'>('idle')
  const failure = ref<VoiceError | null>(null)
  const error = computed(() => (failure.value ? VOICE_ERRORS[failure.value] : ''))
  /** The System Settings pane that fixes the current error, if one does. */
  const settingsPane = computed(() => (isVoiceSettingsPane(failure.value) ? failure.value : null))
  const version = ref(0)
  const active = computed(() => phase.value !== 'idle' && phase.value !== 'error')
  let current:
    { id: string; identity: object; bridge: VoiceBridge; release: () => void } | undefined
  watch(
    () => phase.value === 'permission' || phase.value === 'listening',
    (hears) => (hears ? open.add(phase) : open.delete(phase)),
    { flush: 'sync' },
  )
  const cancel = (): void => {
    const request = current
    current = undefined
    phase.value = 'idle'
    request?.release()
    if (request) void request.bridge.cancel(request.id).catch(() => undefined)
  }
  const start = async (): Promise<void> => {
    const bridge = options.bridge()
    if (!bridge.supported || active.value || !options.allowed()) return
    version.value += 1
    failure.value = null
    phase.value = 'permission'
    const request = {
      id: crypto.randomUUID(),
      identity: options.identity(),
      bridge,
      release: () => {},
    }
    current = request
    request.release = bridge.onState((state) => {
      if (current !== request || state.id !== request.id) return
      phase.value = state.phase
    })
    try {
      const result = await bridge.start(request.id)
      if (current !== request || options.identity() !== request.identity || !options.allowed())
        return
      if (result.ok) {
        options.draft.value = appendDictation(options.draft.value, result.text)
        phase.value = 'idle'
      } else {
        failure.value = Object.hasOwn(VOICE_ERRORS, result.error) ? result.error : 'protocol'
        phase.value = error.value ? 'error' : 'idle'
      }
    } catch {
      if (current === request) {
        failure.value = 'unavailable'
        phase.value = 'error'
      }
    } finally {
      request.release()
      if (current === request) {
        current = undefined
      }
    }
  }
  function stop(): void {
    if (!current || phase.value !== 'listening') return
    phase.value = 'transcribing'
    void current.bridge.stop(current.id).catch(() => cancel())
  }
  function dismiss(): void {
    failure.value = null
    if (phase.value === 'error') phase.value = 'idle'
  }
  function openSettings(): void {
    const pane = settingsPane.value
    if (pane)
      void options
        .bridge()
        .openSettings(pane)
        .catch(() => undefined)
  }
  watch(
    [options.identity, options.allowed],
    ([identity, allowed], [previousIdentity]) => {
      if (identity !== previousIdentity) {
        cancel()
        dismiss()
      } else if (current && !allowed) cancel()
    },
    { flush: 'sync' },
  )
  onBeforeUnmount(cancel)
  return {
    phase,
    error,
    settingsPane,
    active,
    version,
    start,
    stop,
    cancel,
    dismiss,
    openSettings,
  }
}
