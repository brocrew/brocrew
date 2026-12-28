import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import {
  VOICE_ERRORS,
  appendDictation,
  isVoiceSettingsPane,
  type VoiceBridge,
  type VoiceError,
  type VoicePhase,
} from '../../../shared/voice'

export function useVoiceInput(options: {
  /** The way to dictate now; a recording that has begun stays with the one it began with. */
  bridge: () => VoiceBridge
  draft: Ref<string>
  identity: () => object
  allowed: () => boolean
  /** Words that may well be said into this box. */
  expected?: () => readonly string[]
  /** Spoken words now stand in the draft. */
  heard?: (words: string) => void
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
      const names = options.expected?.() ?? []
      const result = await (names.length > 0
        ? bridge.start(request.id, names)
        : bridge.start(request.id))
      if (current !== request || options.identity() !== request.identity || !options.allowed())
        return
      if (result.ok) {
        options.draft.value = appendDictation(options.draft.value, result.text)
        // A plugin's words come later, into the draft itself.
        if (result.text.trim() !== '') options.heard?.(result.text.trim())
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
