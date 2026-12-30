import { computed, shallowRef, watch } from 'vue'
import {
  aSurfaceMayOpenADocument,
  type ResourceDrawer,
  type ResourceReader,
} from '../lib/opening-a-document'
import type { KeptFile, ResourceDrawing, ResourceReading } from '../../../shared/runtime-ipc'

/** Owns the file shown by one surface, regardless of how that surface presents it. */
export function useOpenDocument(options: {
  read?: ResourceReader
  draw?: ResourceDrawer
  scope?: string
}) {
  const reading = shallowRef<{
    scope: string | undefined
    resourceId: string
    result: ResourceReading
    file: KeptFile | null
    /** Null unless the read is a picture or PDF and `draw` was given. */
    drawing: ResourceDrawing | null
  } | null>(null)

  /** ⚑ Which open is the latest, so an answer that lands after a later press is dropped. */
  let opens = 0

  const showing = computed(() =>
    reading.value !== null && reading.value.scope === options.scope ? reading.value : null,
  )

  watch(
    () => options.scope,
    () => {
      close()
    },
  )

  /**
   * Scope is captured before the await, so a late read is not shown on the surface it lands on.
   */
  async function open(resourceId: string, file: KeptFile | null = null): Promise<void> {
    const read = options.read
    if (!aSurfaceMayOpenADocument(read)) return
    const scope = options.scope
    const asked = ++opens
    const result = await read(resourceId)
    const draw = options.draw
    const drawn =
      result.ok && result.text === null && (result.form === 'image' || result.form === 'pdf')
    const drawing = drawn && draw !== undefined ? await draw(resourceId) : null
    if (asked !== opens) return
    reading.value = { scope, resourceId, result, file, drawing }
  }

  function close(): void {
    opens++
    reading.value = null
  }

  return { showing, open, close }
}
