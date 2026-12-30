import { useClientApi } from '../client-provider/injection'
import type { ClientSessionApi } from '../../../shared/client-session-api'
import { computed, ref, shallowReactive, watch, type ComputedRef, type Ref } from 'vue'
import { copyText } from '../lib/copy-text'
import { keptIfSame } from '../lib/kept-if-same'
import {
  MAX_MESSAGE_PATH_LENGTH,
  MAX_MESSAGE_PATHS,
  type MessagePath,
} from '../../../shared/runtime-ipc'
import { answerFor, fileManagerWord, pressFailedWords, type PathCalls } from '../lib/message-paths'
import { folderCopyFailed } from '../../../shared/folder-copy-words'
import { escaped } from '../lib/named-in-a-reply'
import {
  LINK_COPY_ATTRIBUTE,
  markPathsIn,
  pathClicked,
  pathsNamedIn,
  type FolderCopyView,
  type PathWords,
} from '../lib/the-paths-a-message-names'

/**
 * What a pane hands its messages so a path in them can be pressed: one conversation, main's answers
 * for it so far, and the press that opens.
 */
export interface PathsHere {
  readonly sessionId: string | null
  readonly words: PathWords
  /** Main's answer for a text, or undefined while it has not answered. Reactive. */
  known(text: string): MessagePath | undefined
  /**
   * Asks main about the texts it has not found yet, in one call. One that was not there is asked
   * about again by each message that names it later: an approval names a file before it is made.
   */
  ask(texts: readonly string[]): void
  /**
   * Opens the path a text names, or shows it where main will not open it or the window may not.
   * Resolves to the line to show when it did not work; `yours` is a file the person attached.
   */
  press(text: string, kindHint?: 'file' | 'folder', yours?: boolean): Promise<string | null>
}

/** The captured client's path calls. */
export function runtimePathCalls(
  runtime: Pick<ClientSessionApi, 'resolveMessagePaths' | 'revealMessagePath' | 'openMessagePath'>,
): PathCalls {
  return {
    resolve: (input) => runtime.resolveMessagePaths(input),
    reveal: (input) => runtime.revealMessagePath(input),
    open: (input) => runtime.openMessagePath(input),
  }
}

/** Capture this client during setup; bind its path operations only when they are enabled. */
export function useClientMessagePaths(
  sessionId: () => string | null,
  enabled: () => boolean = () => true,
  onServer: ServerPaths = {},
): ComputedRef<PathsHere | null> {
  const client = useClientApi()
  let calls: PathCalls | undefined
  if (enabled()) calls = runtimePathCalls(client.sessions)
  return useMessagePaths(
    sessionId,
    () => {
      if (!enabled()) return null
      if (calls === undefined) calls = runtimePathCalls(client.sessions)
      return calls
    },
    onServer,
  )
}

/** What a pane adds for a conversation on a server. */
interface ServerPaths {
  /** Whether its server is away. Once it is back, what it could not answer is asked again. */
  readonly away?: () => boolean
  /** Opens the copy of a server's file, kept under this id. */
  readonly open?: (resourceId: string) => void
}

function fileManagerHere(): string {
  return fileManagerWord(typeof navigator === 'undefined' ? '' : navigator.platform)
}

/**
 * One pane's paths: once found, kept per text and conversation for as long as the pane lives. None
 * is asked about on a timer.
 *
 * @param calls the window's calls, or null while it may not ask; every path is then plain text.
 *   Without an open call the main control shows too.
 */
export function useMessagePaths(
  sessionId: () => string | null,
  calls: () => PathCalls | null,
  onServer: ServerPaths = {},
): ComputedRef<PathsHere | null> {
  const answers = shallowReactive(new Map<string, MessagePath>())
  const asking = new Set<string>()
  const folders = shallowReactive(new Map<string, FolderCopyView>())
  const fileManager = fileManagerHere()
  const keyOf = (session: string | null, text: string): string => `${session ?? ''}\n${text}`
  // A conversation's state is replaced with every word of how it stands. Only a different answer
  // counts: a new object here has every message on the screen searched for paths again.
  const itsServerIsAway = computed(() => onServer.away?.() === true)
  const itsId = computed(sessionId)

  return computed(() => {
    const here = calls()
    if (here === null) return null
    const session = itsId.value
    const away = itsServerIsAway.value
    const words: PathWords = {
      canOpen: here.open !== null,
      fileManager,
      folderCopy: (text) => folders.get(keyOf(session, text)),
    }
    const known = (text: string): MessagePath | undefined => answers.get(keyOf(session, text))

    const settle = (texts: readonly string[], said: readonly MessagePath[]): void => {
      texts.forEach((text, index) => {
        const key = keyOf(session, text)
        // Still not there says nothing new, and must not have every message that names it searched.
        answers.set(key, keptIfSame(answers.get(key), answerFor(text, said[index])))
        asking.delete(key)
        const found = said[index]
        if (
          here.open === null ||
          !found?.found ||
          !found.onServer ||
          found.kind !== 'folder' ||
          folders.has(key)
        )
          return
        folders.set(key, { preparing: true })
        void here.resolve({ sessionId: session, texts: [text], includeFolderSize: true }).then(
          ([measured]) => {
            folders.set(
              key,
              measured?.found && measured.folderSize ? { size: measured.folderSize } : {},
            )
          },
          () => {
            folders.set(key, {})
          },
        )
      })
    }

    return {
      sessionId: session,
      words,
      known,
      ask(texts) {
        const fresh = [...new Set(texts)]
          .filter((text) => text !== '' && text.length <= MAX_MESSAGE_PATH_LENGTH)
          .filter(
            (text) =>
              !answers.get(keyOf(session, text))?.found && !asking.has(keyOf(session, text)),
          )
          .slice(0, MAX_MESSAGE_PATHS)
        if (fresh.length === 0 || away) return
        for (const text of fresh) asking.add(keyOf(session, text))
        // A refused or failed call leaves those texts plain until a later message names them, or
        // until their server was away and is back.
        here.resolve({ sessionId: session, texts: fresh }).then(
          (said) => settle(fresh, said),
          () => {
            if (onServer.away === undefined) settle(fresh, [])
            else for (const text of fresh) asking.delete(keyOf(session, text))
          },
        )
      },
      async press(text, kindHint = 'file', yours = false) {
        if (text === '') return null
        const answer = known(text)
        const kind = answer?.found === true ? answer.kind : kindHint
        const opening = here.open !== null
        const folder = answer?.found && answer.onServer && answer.kind === 'folder'
        const key = keyOf(session, text)
        const state = folders.get(key)
        if (folder && (state?.preparing || state?.copying)) return null
        if (folder && opening) folders.set(key, { ...state, copying: true })
        try {
          if (here.open !== null) {
            const did = await here.open({ sessionId: session, text })
            if (did.ok) {
              if (did.did !== 'kept') return null
              onServer.open?.(did.resourceId)
              return onServer.open === undefined
                ? 'Copy saved. Find it in Graph, under Attachments.'
                : null
            }
            return folder
              ? folderCopyFailed(did.why)
              : (did.why ?? pressFailedWords(did.reason, kind, fileManager, 'open', yours))
          }
          const shown = await here.reveal({ sessionId: session, text })
          return shown.ok ? null : pressFailedWords(shown.reason, kind, fileManager, 'show', yours)
        } catch {
          return folder
            ? folderCopyFailed()
            : pressFailedWords('failed', kind, fileManager, opening ? 'open' : 'show')
        } finally {
          if (folder && opening) folders.set(key, state ?? {})
        }
      },
    }
  })
}

/** One message's paths: what to draw, the line under it, and its one click handler. */
export interface PathsInAMessage {
  /**
   * The message's rendered HTML with every found path marked; `written` is the same message read
   * as written, when it is markdown.
   */
  mark(html: string, written?: string): string
  /** Plain text as HTML with its found paths marked, or null when it has none to mark. */
  markText(text: string): string | null
  /** What the last press did not manage, in plain words. */
  readonly failure: Ref<string | null>
  /** Delegated: bind it once on the element holding the message. */
  clicked(event: MouseEvent): void
}

const COPIED_FOR_MS = 1600
/** Each Copy button's pending reset, so the latest copy always gets its whole "Copied" time. */
const copiedResets = new WeakMap<Element, ReturnType<typeof setTimeout>>()

/** The Copy control's brief "Copied", drawn on the pressed button itself so focus stays on it. */
function showCopied(target: EventTarget | null): void {
  const button = (target as Partial<Element> | null)?.closest?.('.message-path-icon')
  const was = button?.hasAttribute(LINK_COPY_ATTRIBUTE) ? 'Copy link' : 'Copy path'
  const glyph = button?.querySelector('use')
  if (!button || !glyph) return
  glyph.setAttribute('href', '#i-check')
  button.setAttribute('title', 'Copied')
  button.setAttribute('aria-label', 'Copied')
  clearTimeout(copiedResets.get(button))
  copiedResets.set(
    button,
    setTimeout(() => {
      copiedResets.delete(button)
      glyph.setAttribute('href', '#i-copy')
      button.setAttribute('title', was)
      button.setAttribute('aria-label', was)
    }, COPIED_FOR_MS),
  )
}

/**
 * A press on a Copy control: copies what it carries and shows "Copied" on it. Resolves to the line
 * to show when it did not copy; null when the press was not on a Copy control.
 */
export function copyPressed(event: MouseEvent): Promise<string | null> | null {
  const hit = pathClicked(event.target)
  if (hit?.pressed !== 'copy') return null
  const what = hit.link ? 'link' : 'path'
  return copyText(hit.text).then((copied) => {
    if (!copied) return `That ${what} didn't copy. Select its text and copy it instead.`
    showCopied(event.target)
    return null
  })
}

/**
 * Asks about one message's paths once it has settled, and only again if its texts change.
 *
 * @param htmls the message's rendered HTML pieces, read as written when they are markdown, or an
 *   empty list while it is still streaming.
 * @param bareNames whether a file name without a folder counts: only in the words of the
 *   conversation's own agent, as another's `report.md` lies in another folder.
 */
export function usePathsIn(
  paths: () => PathsHere | null | undefined,
  htmls: () => readonly string[],
  bareNames: () => boolean = () => false,
): PathsInAMessage {
  const failure = ref<string | null>(null)
  const texts = computed(() => {
    if (!paths()) return []
    return [...new Set(htmls().flatMap((html) => pathsNamedIn(html, bareNames())))].slice(
      0,
      MAX_MESSAGE_PATHS,
    )
  })

  watch(
    [() => paths() ?? null, () => texts.value.join('\n')],
    ([here]) => {
      if (here !== null && texts.value.length > 0) here.ask(texts.value)
    },
    { immediate: true },
  )

  const mark = (html: string, written?: string): string => {
    const here = paths()
    return here ? markPathsIn(html, here.known, here.words, written, bareNames()) : html
  }

  return {
    mark,
    markText(text) {
      if (!paths()) return null
      const html = escaped(text)
      const marked = mark(html)
      return marked === html ? null : marked
    },
    failure,
    clicked(event) {
      const here = paths()
      const hit = here ? pathClicked(event.target) : null
      if (!here || hit === null) return
      event.preventDefault()
      failure.value = null
      if (hit.pressed === 'copy') {
        void copyPressed(event)?.then((said) => {
          if (said !== null) failure.value = said
        })
        return
      }
      if (hit.link) {
        if (!/^https?:\/\//i.test(hit.text)) return
        // The window-open hand-off: main sends only http and https to the browser.
        window.open(hit.text, '_blank', 'noopener')
        return
      }
      void here.press(hit.text).then((said) => {
        failure.value = said
      })
    },
  }
}
