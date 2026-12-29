import { shallowRef } from 'vue'
import type { Provider } from '@brobot2/shared'

const OPENS_WITHIN_MS = 10_000

/** The provider whose form for a key is to open on the Providers page, and what to tell once it is. */
export const keyFormAsked = shallowRef<{
  readonly provider: Provider
  readonly opened: () => void
} | null>(null)

/** Opens it once the page is there; false where it did not open in time. */
export async function opensKeyForm(provider: Provider): Promise<boolean> {
  let late: ReturnType<typeof setTimeout> | undefined
  const opened = await new Promise<boolean>((answer) => {
    late = setTimeout(() => answer(false), OPENS_WITHIN_MS)
    keyFormAsked.value = { provider, opened: () => answer(true) }
  })
  clearTimeout(late)
  keyFormAsked.value = null
  return opened
}
