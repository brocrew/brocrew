import type { BrowserWindow, WebContents } from 'electron'
import { APP_NAVIGATE_CHANNEL } from '../shared/app-navigation'

/** Forward native history gestures to the app's own navigation history. */
export function installAppNavigation(window: Pick<BrowserWindow, 'on' | 'webContents'>): void {
  window.on('swipe', (_event, direction) => {
    if (direction === 'left') window.webContents.send(APP_NAVIGATE_CHANNEL, 'back')
    else if (direction === 'right') window.webContents.send(APP_NAVIGATE_CHANNEL, 'forward')
  })
  window.on('app-command', (_event, command) => {
    if (command === 'browser-backward') window.webContents.send(APP_NAVIGATE_CHANNEL, 'back')
    else if (command === 'browser-forward') window.webContents.send(APP_NAVIGATE_CHANNEL, 'forward')
  })
}

const ESCAPE_IN_THE_WINDOW = `(document.activeElement ?? document.body).dispatchEvent(
  new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
)`

/**
 * Hands the window an Escape pressed inside a frame of it, a saved page or a PDF: a frame keeps its
 * keys to itself, so the viewer around it could not be closed.
 */
export function installEscapeFromFrames(
  contents: Pick<WebContents, 'on' | 'mainFrame' | 'focusedFrame'>,
): void {
  contents.on('before-input-event', (_event, { type, key }) => {
    if (type !== 'keyDown' || key !== 'Escape') return
    if (contents.focusedFrame === null || contents.focusedFrame === contents.mainFrame) return
    // The window may close or load again at this moment.
    contents.mainFrame.executeJavaScript(ESCAPE_IN_THE_WINDOW).catch(() => {})
  })
}
