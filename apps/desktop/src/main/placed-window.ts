import { app, BrowserWindow, screen, type BrowserWindowConstructorOptions } from 'electron'
import { windowPlaceOf } from './window-place'

export function createPlacedWindow(
  hidden: boolean,
  options: () => BrowserWindowConstructorOptions,
): BrowserWindow {
  const place = windowPlaceOf(app, screen, hidden)
  const window = new BrowserWindow({ ...place.bounds, ...options() })
  place.follow(window)
  return window
}
