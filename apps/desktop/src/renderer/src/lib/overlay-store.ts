import { ref, type Ref } from 'vue'

/** One overlay at a time: opening another replaces the current one. */

export type ProfileSection = 'settings' | 'rules'

export type Overlay =
  /** Carries nothing: no identity exists yet to name. */
  | { kind: 'newAgent' }
  /** A slug, not a snapshot, so the sheet reads the profile's current rows. */
  | { kind: 'agentProfile'; profileSlug: string; section: ProfileSection }
  /** A slug, for the same reason as agentProfile. No folder: the sheet asks for it. */
  | { kind: 'startAsAgent'; profileSlug: string }
  /** Carries nothing: the registry is app-wide. Per-profile grants are set on agentProfile. */
  | { kind: 'externalMcpServers' }
  /**
   * The confirmation before a conversation is deleted. It carries the conversation's id alone: the
   * sheet asks main what a delete would remove each time it opens.
   */
  | { kind: 'deleteConversation'; sessionId: string }

interface Toast {
  id: number
  text: string
  title?: string
}

export interface OverlayStore {
  readonly overlay: Readonly<Ref<Readonly<Overlay> | null>>
  readonly toasts: Readonly<Ref<readonly Readonly<Toast>[]>>
  open(overlay: Overlay): void
  close(): void
  notify(text: string, title?: string): number
  dismiss(id: number): void
}

export const TOAST_MS = 3200

export function createOverlayStore(
  schedule: (fn: () => void, ms: number) => void = (fn, ms) => void setTimeout(fn, ms),
): OverlayStore {
  const overlay = ref<Overlay | null>(null)
  const toasts = ref<Toast[]>([])
  let nextId = 0

  return {
    overlay,
    toasts,
    open(next) {
      overlay.value = next
    },
    close() {
      overlay.value = null
    },
    notify(text, title) {
      const id = ++nextId
      toasts.value = [...toasts.value, { id, text, ...(title === undefined ? {} : { title }) }]
      schedule(() => {
        toasts.value = toasts.value.filter((toast) => toast.id !== id)
      }, TOAST_MS)
      return id
    },
    dismiss(id) {
      toasts.value = toasts.value.filter((toast) => toast.id !== id)
    },
  }
}

const store = createOverlayStore()

export function useOverlays(): OverlayStore {
  return store
}
