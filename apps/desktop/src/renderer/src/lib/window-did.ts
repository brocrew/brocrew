import { nextTick } from 'vue'
import type { WindowDid } from '../../../shared/asked-of-window'

/** How something the assistant asked of the window ended. */
export const did = (says: string): WindowDid => ({ done: true, says })
export const not = (says: string): WindowDid => ({ done: false, says })

/** The keyboard stays in the box it was in: the assistant acted, and nobody pressed anything. */
export async function keepingTheKeyboard<Did>(act: () => Promise<Did>): Promise<Did> {
  const keyboard = document.activeElement
  const said = await act()
  await nextTick()
  const now = document.activeElement
  if (
    keyboard instanceof HTMLElement &&
    now !== keyboard &&
    !now?.matches('input, textarea') &&
    keyboard.matches('input, textarea') &&
    keyboard.checkVisibility()
  )
    keyboard.focus({ preventScroll: true })
  return said
}
