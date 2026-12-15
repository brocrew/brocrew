import { shallowRef } from 'vue'

/** Repeated presses close an open preview. Only the latest read can open one. */
export function useDiskFileReading<Key extends string | number, Result>(
  reader: () => ((key: Key) => Promise<Result>) | undefined,
) {
  const reading = shallowRef<{ readonly key: Key; readonly result: Result } | null>(null)
  let latest = 0

  function clearReading(): void {
    latest += 1
    reading.value = null
  }

  async function toggleReading(key: Key): Promise<void> {
    const read = reader()
    if (!read) return
    const wasOpen = reading.value?.key === key
    reading.value = null
    if (wasOpen) return

    const request = ++latest
    const result = await read(key)
    if (request === latest) reading.value = { key, result }
  }

  return { reading, clearReading, toggleReading }
}
