import { shallowRef } from 'vue'
import {
  aSurfaceMayOpenADocument,
  type ResourceDrawer,
  type ResourceReader,
} from '../lib/opening-a-document'
import type { ShownFailure } from '../lib/shown-files'
import type { KeptFile, ResourceDrawing, ResourceReading } from '../../../shared/runtime-ipc'
import { usePersonDocuments } from './usePersonDocuments'

/** Owns the file shown by one surface, regardless of how that surface presents it. */
export function useOpenDocument(options: { read?: ResourceReader; draw?: ResourceDrawer }) {
  const attention = usePersonDocuments()?.attention
  const reading = shallowRef<{
    resourceId: string
    result: ResourceReading
    file: KeptFile | null
    /** The title of a file an agent showed, which has no row of kept work. */
    title?: string
    /** Null unless the read is a picture or PDF and `draw` was given. */
    drawing: ResourceDrawing | null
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
    const result = await read(resourceId)
    if (!opensOn(result)) return result
    const draw = options.draw
    const drawn =
      result.ok && result.text === null && (result.form === 'image' || result.form === 'pdf')
    const drawing = drawn && draw !== undefined ? await draw(resourceId) : null
    if (asked !== opens) return result
    reading.value = { resourceId, result, drawing, ...told }
    if (result.ok && (drawing === null || drawing.ok)) attention?.opened(resourceId, at)
    return result
  }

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

  return { showing: reading, open, openOrSay, takeBack, close }
}
