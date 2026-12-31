import type { WebContents } from 'electron'

/** macOS offers ⌘Q to the page before the menu, so a frozen page would swallow it. */
export function installQuitKey(contents: Pick<WebContents, 'on'>, quit: () => void): void {
  contents.on(
    'before-input-event',
    (event, { type, key, meta, control, alt, shift, isAutoRepeat }) => {
      if (type !== 'keyDown' || key.toLowerCase() !== 'q') return
      if (!meta || control || alt || shift) return
      event.preventDefault()
      if (!isAutoRepeat) quit()
    },
  )
}
