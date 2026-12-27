import { onScopeDispose, shallowRef } from 'vue'
import {
  afterAMoment,
  aSurfaceMayOpenADocument,
  wasAway,
  type ResourceDrawer,
  type ResourceReader,
} from '../lib/opening-a-document'
import type { ShownFailure } from '../lib/shown-files'
import type { KeptFile, ResourceDrawing, ResourceReading } from '../../../shared/runtime-ipc'
import { useFollowedFile } from './useFollowedFile'
import { usePersonDocuments } from './usePersonDocuments'

/** Why there is no picture or PDF at all, rather than one that this window does not draw. */
const WAS_NOT_READ: readonly string[] = [
  'gone',
  'no-such-resource',
  'no-store',
  'not-readable-there',
  'server-unavailable',
  'unreadable',
]

/** Owns the file shown by one surface, regardless of how that surface presents it. */
export function useOpenDocument(options: { read?: ResourceReader; draw?: ResourceDrawer }) {
  const documents = usePersonDocuments()
  const attention = documents?.attention
  const reading = shallowRef<{
    resourceId: string
    result: ResourceReading
    file: KeptFile | null
    /** The title of a file an agent showed, which has no row of kept work. */
    title?: string
    /** Null unless the read is a picture or PDF and `draw` was given. */
    drawing: ResourceDrawing | null
    /** The press that opened it: the same while the file is renewed. */
    press: number
  } | null>(null)

  /** ⚑ Which open is the latest, so an answer that lands after a later press is dropped. */
  let opens = 0
  /** Ends the wait of a press that was taken back, so its row stops saying that it opens. */
  let giveUp = (): void => {}

  async function show(
    resourceId: string,
    told: { readonly file: KeptFile | null; readonly title?: string },
    opensOn: (result: ResourceReading) => boolean,
  ): Promise<ResourceReading | null> {
    const read = options.read
    if (!aSurfaceMayOpenADocument(read)) return null
    const at = Date.now()
    const asked = ++opens
    let result = await read(resourceId)
    if (wasAway(result)) result = await afterAMoment(() => read(resourceId))
    if (!opensOn(result)) return result
    const asks = drawingOf(resourceId, result)
    const drawing = asks && (await asks)
    if (asked !== opens) return result
    reading.value = { resourceId, result, drawing, press: asked, ...told }
    if (result.ok && (drawing === null || drawing.ok)) attention?.opened(resourceId, at)
    return result
  }

  /** Null at once for a file that is not drawn, so its text is shown without waiting. */
  function drawingOf(id: string, result: ResourceReading): Promise<ResourceDrawing> | null {
    const drawn =
      result.ok && result.text === null && (result.form === 'image' || result.form === 'pdf')
    return drawn && options.draw !== undefined ? options.draw(id) : null
  }

  /**
   * Shows what is in the open file now, also that it can't be drawn any more. Answers whether it
   * could be read: one that could not keeps what it showed.
   */
  async function readAgain(): Promise<boolean> {
    const shown = reading.value
    if (shown === null || !aSurfaceMayOpenADocument(options.read)) return true
    const at = Date.now()
    const result = await options.read(shown.resourceId)
    if (!result.ok) return false
    const drawing = await drawingOf(shown.resourceId, result)
    if (reading.value !== shown) return true
    if (drawing?.ok === false && WAS_NOT_READ.includes(drawing.reason)) return false
    reading.value = { ...shown, result, drawing }
    if (drawing === null || drawing.ok) attention?.opened(shown.resourceId, at)
    return true
  }

  const { now, renew } = useFollowedFile(reading, documents?.now, readAgain)

  async function open(resourceId: string, file: KeptFile | null = null): Promise<void> {
    await show(resourceId, { file }, () => true)
  }

  /** For a row that says itself why its file could not be read: then nothing is opened. */
  async function openOrSay(resourceId: string, title: string): Promise<ShownFailure | null> {
    const takenBack = new Promise<null>((done) => {
      giveUp = () => done(null)
    })
    const result = await Promise.race([
      show(resourceId, { file: null, title }, (read) => read.ok),
      takenBack,
    ])
    if (result === null || result.ok) return null
    if (result.reason === 'server-unavailable' || result.reason === 'not-readable-there')
      return result.reason
    return result.reason === 'gone' || result.reason === 'no-such-resource' ? 'gone' : 'failed'
  }

  /** Drops the file still being read; what is open stays. */
  function takeBack(): void {
    opens++
    giveUp()
  }

  function close(): void {
    takeBack()
    reading.value = null
  }

  // One that is read only after its surface has gone was seen by nobody.
  onScopeDispose(close)
  return { showing: reading, now, renew, open, openOrSay, takeBack, close }
}
