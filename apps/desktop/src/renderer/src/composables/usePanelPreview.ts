import { computed, nextTick, onScopeDispose, shallowRef, watch, type Ref } from 'vue'
import type { ConversationPaneProps } from '../lib/conversation-pane-props'
import type { KeptFile } from '../../../shared/runtime-ipc'
import type { ShownFailure } from '../lib/shown-files'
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
  /** `press` tells one press from the next, also on the same link. */
  const website = shallowRef<{ address: string; press: number } | null>(null)
  const showing = documentView.showing
  const active = computed(() => !!(picture.value || website.value || showing.value))
  let origin: HTMLElement | null = null
  /** The row of a shown file it was opened from, whose presses change with how a press went. */
  let originRow: Element | null = null
  function openedFrom(opener: HTMLElement | null): void {
    origin = opener
    originRow = opener?.closest('[data-cy="shown-file"]') ?? null
  }
  let fromLibrary = false
  let pending = false
  let asked = 0
  /** The last press was on a file of this conversation, and what is open stays while it waits. */
  let waitsHere = false

  function begin(opener?: HTMLElement | null) {
    const target = opener ?? document.activeElement
    if (target instanceof HTMLElement && !target.closest('[data-cy="panel-preview"]'))
      openedFrom(target)
    fromLibrary = opener !== undefined
    if (!fromLibrary && library?.opened.value) library.closePreview()
    documentView.close()
    picture.value = website.value = null
    pending = true
    waitsHere = false
    asked++
  }

  /** A press on a file that is not read here, or not yet; says later whether it is still the last. */
  function pressed(): () => boolean {
    asked++
    pending = false
    waitsHere = true
    return documentView.pressed()
  }

  async function open(resourceId: string, row: KeptFile | null, opener?: HTMLElement | null) {
    if (!props.onReadResource) return
    begin(opener)
    await documentView.open(resourceId, row)
  }

  /**
   * For a row that says itself why its file could not be read. What is open stays until the file
   * was read, and where it could not be.
   */
  async function openOrSay(id: string, title: string): Promise<ShownFailure | null> {
    if (!props.onReadResource) return null
    const opener = document.activeElement
    const back =
      opener instanceof HTMLElement && !opener.closest('[data-cy="panel-preview"]') ? opener : null
    if (!active.value) openedFrom(back)
    const mine = ++asked
    pending = waitsHere = true
    let failed: ShownFailure | null
    try {
      failed = await documentView.openOrSay(id, title)
    } finally {
      // A later press is still waiting for its own file.
      if (mine === asked) pending = waitsHere = false
    }
    if (failed !== null || mine !== asked || showing.value?.resourceId !== id) return failed
    if (back) openedFrom(back)
    picture.value = website.value = null
    if (fromLibrary) {
      fromLibrary = false
      library?.closePreview()
    }
    return null
  }

  function image(file: Picture) {
    begin()
    picture.value = file
  }

  function openWebsite(address: string) {
    begin()
    website.value = { address, press: asked }
  }

  watch(
    // Getters: a shallow ref here would call back each time the open file is renewed, and take the
    // cursor from somebody who is writing meanwhile.
    [() => picture.value, () => website.value, () => showing.value?.press],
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
    const row = originRow
    const session = props.record.sessionId
    const wasLibrary = fromLibrary
    pending = false
    fromLibrary = false
    openedFrom(null)
    picture.value = website.value = null
    documentView.close()
    if (wasLibrary && library?.opened.value) library.closePreview()
    if (restore)
      void nextTick(() => {
        if (session !== props.record.sessionId || pending || active.value || !pane.value) return
        // The focus of somebody in the file is gone with it. Anybody else keeps theirs, as in the
        // message box they write in.
        if (document.activeElement !== document.body) return
        const fallback = wasLibrary ? library?.searchElement.value : null
        const target =
          previous?.isConnected && previous !== document.body
            ? previous
            : ((row?.isConnected ? row.querySelector<HTMLElement>('.acts button') : null) ??
              fallback ??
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
      if (waitsHere) documentView.pressed()
      if (!fromLibrary) close(false)
    },
    { flush: 'sync' },
  )
  watch(available, () => close(false))
  onScopeDispose(() => close(false))
  const { now, renew } = documentView
  return {
    available,
    active,
    picture,
    website,
    showing,
    now,
    renew,
    library,
    pressed,
    open,
    openOrSay,
    image,
    openWebsite,
    close,
  }
}
