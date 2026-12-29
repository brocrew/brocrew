import { onScopeDispose, shallowRef } from 'vue'
import {
  aSurfaceMayOpenADocument,
  type ResourceDrawer,
  type ResourceReader,
} from '../lib/opening-a-document'
import type { ShownFailure } from '../lib/shown-files'
import type { KeptFile, ResourceDrawing, ResourceReading } from '../../../shared/runtime-ipc'
import { useFollowedFile } from './useFollowedFile'
import { usePersonDocuments } from './usePersonDocuments'

/** Why nothing of a file was read, rather than read and not drawn in this window. */
const WAS_NOT_READ: readonly string[] = [
  'gone',
  'no-such-resource',
  'no-store',
  'not-readable-there',
  'server-unavailable',
  'unreadable',
]

interface Shown {
  readonly resourceId: string
  readonly result: ResourceReading
  readonly file: KeptFile | null
  /** The title of a file an agent showed, which has no row of kept work. */
  readonly title?: string
  /** Null unless the read is a picture or PDF and `draw` was given. */
  readonly drawing: ResourceDrawing | null
  /** The press that opened it: the same while the file is renewed. */
  readonly press: number
}

/** Owns the file shown by one surface, regardless of how that surface presents it. */
export function useOpenDocument(options: { read?: ResourceReader; draw?: ResourceDrawer }) {
  const documents = usePersonDocuments()
  const attention = documents?.attention
  const reading = shallowRef<Shown | null>(null)

  /** The presses so far, so an answer that lands after a later press is dropped. */
  let presses = 0
  /** Ends the wait of a press that was taken back, so its row stops saying that it opens. */
  let giveUp = (): void => {}

  /**
   * Takes a press's place in their order: what an earlier one waits for is opened no more. Says
   * later whether it is still the last one.
   */
  function pressed(): () => boolean {
    const mine = ++presses
    giveUp()
    return () => mine === presses
  }

  /**
   * Reads what is in a file now, with what is drawn of it, and hands it over at once. `unread`: why
   * nothing of it could be read.
   */
  async function readFor<Said>(
    read: ResourceReader,
    id: string,
    land: (is: Pick<Shown, 'result' | 'drawing'>, unread: string | null, readAt: number) => Said,
  ): Promise<Said> {
    const readAt = Date.now()
    const result = await read(id)
    const isDrawn =
      result.ok && result.text === null && (result.form === 'image' || result.form === 'pdf')
    const drawing = (isDrawn && (await options.draw?.(id))) || null
    const failed = !result.ok ? result : drawing?.ok === false ? drawing : null
    const unread = failed !== null && WAS_NOT_READ.includes(failed.reason) ? failed.reason : null
    return land({ result, drawing }, unread, readAt)
  }

  /** Puts a file on the screen. One of which nothing can be shown there was not seen. */
  function put(file: Shown, readAt: number): void {
    reading.value = file
    if ((file.result.ok && file.result.text !== null) || file.drawing?.ok)
      attention?.opened(file.resourceId, readAt)
  }

  /** Answers why the file could not be read. `evenUnread`: it is opened then too, and says so. */
  async function show(
    resourceId: string,
    told: Pick<Shown, 'file' | 'title'>,
    evenUnread: boolean,
  ): Promise<string | null> {
    if (!aSurfaceMayOpenADocument(options.read)) return null
    const isLast = pressed()
    const press = presses
    return readFor(options.read, resourceId, (is, unread, readAt) => {
      if (isLast() && (unread === null || evenUnread))
        put({ resourceId, ...is, press, ...told }, readAt)
      return unread
    })
  }

  /**
   * Shows what is in the open file now, also that it can't be drawn any more. Answers why it shows
   * what it showed before: the file could not be read, or by now what is shown is to be `kept`.
   */
  async function readAgain(kept: () => boolean): Promise<'unreadable' | 'changed' | null> {
    const shown = reading.value
    if (shown === null || !aSurfaceMayOpenADocument(options.read)) return null
    return readFor(options.read, shown.resourceId, (is, unread, readAt) => {
      if (reading.value !== shown) return null
      if (unread !== null) return 'unreadable'
      if (kept()) return 'changed'
      put({ ...shown, ...is }, readAt)
      return null
    })
  }

  const { now, renew } = useFollowedFile(reading, documents?.now, readAgain)

  async function open(resourceId: string, file: KeptFile | null = null): Promise<void> {
    await show(resourceId, { file }, true)
  }

  /** For a row that says itself why its file could not be read: then nothing is opened. */
  async function openOrSay(resourceId: string, title: string): Promise<ShownFailure | null> {
    const shown = show(resourceId, { file: null, title }, false)
    const takenBack = new Promise<null>((done) => {
      giveUp = () => done(null)
    })
    const unread = await Promise.race([shown, takenBack])
    if (unread === null || unread === 'server-unavailable' || unread === 'not-readable-there')
      return unread
    return unread === 'gone' || unread === 'no-such-resource' ? 'gone' : 'failed'
  }

  function close(): void {
    pressed()
    reading.value = null
  }

  // One that is read only after its surface has gone was seen by nobody.
  onScopeDispose(close)
  return { showing: reading, now, renew, pressed, open, openOrSay, close }
}
