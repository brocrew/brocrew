/** The part of a window the person's ordinary open needs: its page may have ended under it. */
export interface AWindowToBringBack {
  readonly webContents: { isCrashed(): boolean; reload(): void }
}

/**
 * The person's ordinary open (a Dock click, or launching the app again) brings a window back: a new
 * one when there is none, and the page again in one whose page process ended. A helper or GPU crash
 * across the Mac (27 Nov) leaves the window open with nothing in it while the main process, its
 * agents and their turns go on, and only a full Quit used to bring it back. Nothing reloads unasked.
 */
export function bringBackTheWindow(window: AWindowToBringBack | undefined, open: () => void): void {
  if (window === undefined) open()
  else if (window.webContents.isCrashed()) window.webContents.reload()
}
