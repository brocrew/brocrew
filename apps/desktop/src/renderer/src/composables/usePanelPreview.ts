import { computed, nextTick, onScopeDispose, shallowRef, watch, type Ref } from 'vue'
import type { ConversationPaneProps } from '../lib/conversation-pane-props'
import type { KeptFile } from '../../../shared/runtime-ipc'
import { useFilesLibrary } from './useFilesLibrary'
import { useOpenDocument } from './useOpenDocument'

type Picture = { path: string; prompt?: string }

/** The panel borrows the conversation's saved tab and width without changing either. */
export function usePanelPreview(props: ConversationPaneProps, pane: Ref<HTMLElement | null>) {
  const available = computed(() => props.desktopActions !== false && !!props.record.meta)
  const library = useFilesLibrary()
  const documentView = useOpenDocument({
    get read() {
      return props.onReadResource
    },
    get draw() {
      return props.onDrawResource
    },
  })
  const picture = shallowRef<Picture | null>(null)
  const showing = documentView.showing
  const active = computed(() => !!(picture.value || showing.value))
  let origin: HTMLElement | null = null
  let fromLibrary = false
  let pending = false

  function begin(opener?: HTMLElement | null) {
    const target = opener ?? document.activeElement
    if (target instanceof HTMLElement && !target.closest('[data-cy="panel-preview"]'))
      origin = target
    fromLibrary = opener !== undefined
    if (!fromLibrary && library?.opened.value) library.closePreview()
    documentView.close()
    picture.value = null
    pending = true
  }

  async function open(resourceId: string, row: KeptFile | null, opener?: HTMLElement | null) {
    if (!props.onReadResource) return
    begin(opener)
    await documentView.open(resourceId, row)
  }

  function image(file: Picture) {
    begin()
    picture.value = file
  }

  watch(
    [picture, showing],
    () => {
      if (!active.value) return
      pending = false
      pane.value
        ?.querySelector<HTMLElement>('[data-cy="panel-preview"] [data-cy="close-overlay"]')
        ?.focus({ preventScroll: true })
    },
    { flush: 'post' },
  )

  function close(restore = true): boolean {
    if (!active.value && !pending) return false
    const previous = origin
    const session = props.record.sessionId
    const wasLibrary = fromLibrary
    pending = false
    fromLibrary = false
    origin = null
    picture.value = null
    documentView.close()
    if (wasLibrary && library?.opened.value) library.closePreview()
    if (restore)
      void nextTick(() => {
        if (session !== props.record.sessionId || pending || active.value || !pane.value) return
        const fallback = wasLibrary ? library?.searchElement.value : null
        const target =
          previous?.isConnected && previous !== document.body
            ? previous
            : (fallback ??
              pane.value.querySelector<HTMLElement>('[data-cy="card-files-all"]') ??
              pane.value.querySelector<HTMLElement>('[data-cy="toggle-session-panel"]'))
        target?.focus({ preventScroll: true })
      })
    return true
  }

  if (library)
    watch(library.opened, (entry) => {
      if (!entry) {
        if (fromLibrary) close()
      } else if (available.value) void open(entry.file.resourceId, entry.file, entry.opener)
    })
  // Library files follow the workspace. A transcript or card file belongs to its conversation.
  watch(
    () => props.record.sessionId,
    () => {
      if (!fromLibrary) close(false)
    },
    { flush: 'sync' },
  )
  watch(available, () => close(false))
  onScopeDispose(() => close(false))
  return { available, active, picture, showing, library, open, image, close }
}
