import { onScopeDispose, shallowRef, watch, type Ref } from 'vue'
import type { DocumentNow } from '../../../shared/person-documents'
import type { ResourceReading } from '../../../shared/runtime-ipc'

/** How often an open file is asked after. */
const LOOK_EVERY_MS = 2_000

const IS_GONE: readonly string[] = ['gone', 'no-such-resource']

/** Why what is shown of a file may not be what is in it; `at`: when it last was. */
export type FileNow =
  | { readonly is: 'changed' | 'gone' | 'unreadable' }
  | { readonly is: 'server-unavailable'; readonly at: number }

interface Open {
  readonly resourceId: string
  readonly result: ResourceReading
}

/** Somebody marking words in the viewer keeps them until they let go. */
function marksWordsInIt(): boolean {
  const marked = document.getSelection()
  const node = marked?.isCollapsed === false ? marked.anchorNode : null
  const at = node instanceof Element ? node : node?.parentElement
  return at?.closest('[data-cy="canonical-document-viewer"]') != null
}

/**
 * Asks after the file that is open, and after nothing while none is. One that changed is read
 * again; a page or a PDF would begin at its start, so for those it is only said. `readAgain`
 * answers why it left what was shown, and asks `kept` just before it shows anything else.
 */
export function useFollowedFile<T extends Open>(
  open: Readonly<Ref<T | null>>,
  look: ((id: string) => Promise<DocumentNow>) | undefined,
  readAgain: (kept: () => boolean) => Promise<'unreadable' | 'changed' | null>,
): { readonly now: Readonly<Ref<FileNow | null>>; renew(): Promise<void> } {
  const now = shallowRef<FileNow | null>(null)
  let timer: ReturnType<typeof setInterval> | undefined
  let asking = false
  let asItWasAt = 0
  /**
   * The look that missed it first. A file that is written anew is away for a moment, so another
   * look has to miss it too. Of one on a server the same look may be told of again.
   */
  let missedAt: number | null = null
  /** The look that found it changed when it then could not be read. */
  let unreadAt: number | null = null

  /** A person's press shows what is in the file now, whatever is marked in it. */
  async function renew(kept = () => false): Promise<void> {
    const file = open.value
    const left = await readAgain(kept)
    if (left !== null && open.value === file) now.value = { is: left }
  }

  async function ask(): Promise<void> {
    const file = open.value
    if (asking || document.hidden || !file?.result.ok || look === undefined) return
    asking = true
    try {
      const said = await look(file.resourceId)
      if (open.value !== file) return
      if (!said.ok) {
        if (said.reason === 'server-unavailable') now.value = { is: said.reason, at: asItWasAt }
        else if (missedAt === null) missedAt = said.at
        else if (missedAt !== said.at)
          now.value = { is: IS_GONE.includes(said.reason) ? 'gone' : 'unreadable' }
        return
      }
      missedAt = null
      if (said.as === file.result.as) {
        asItWasAt = said.at
        now.value = null
      } else if (['page', 'pdf'].includes(file.result.form) || marksWordsInIt())
        now.value = { is: 'changed' }
      else if (said.at !== unreadAt) {
        unreadAt = said.at
        await renew(marksWordsInIt)
      }
    } catch {
      // The next look asks again.
    } finally {
      asking = false
    }
  }

  function stop(): void {
    clearInterval(timer)
    timer = undefined
    document.removeEventListener('visibilitychange', ask)
  }

  watch(open, (file) => {
    now.value = null
    missedAt = unreadAt = null
    asItWasAt = Date.now()
    if (look === undefined || !file?.result.ok || file.result.as === undefined) stop()
    else if (timer === undefined) {
      timer = setInterval(() => void ask(), LOOK_EVERY_MS)
      document.addEventListener('visibilitychange', ask)
    }
  })
  onScopeDispose(stop)
  return { now, renew: () => renew() }
}
