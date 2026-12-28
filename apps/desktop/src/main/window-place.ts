import { readSettingsObject, updateSettingsOf, writeSettingsObject } from './update-settings'

/** A window's place on the desktop, in screen points. */
export interface WindowPlace {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** How a window fills its screen; one at a size of its own fills nothing. */
type Filled = 'maximized' | 'fullscreen'

/** Used when no valid place is kept; given no x/y, Electron centres the window. */
export const FIRST_WINDOW_SIZE = { width: 1200, height: 840 } as const

function isPlace(value: unknown): value is WindowPlace {
  if (typeof value !== 'object' || value === null) return false
  const place = value as Record<string, unknown>
  return (
    ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(place[key])) &&
    (place.width as number) > 0 &&
    (place.height as number) > 0
  )
}

function keptWindows(settings: Record<string, unknown>): Record<string, unknown> {
  const windows = settings.windows
  return typeof windows === 'object' && windows !== null && !Array.isArray(windows)
    ? (windows as Record<string, unknown>)
    : {}
}

function keptWindow(
  file: string,
  workspace: string,
): { readonly place: WindowPlace; readonly filled: Filled | undefined } | null {
  const kept = keptWindows(readSettingsObject(file))[workspace]
  if (!isPlace(kept)) return null
  const { filled } = kept as { filled?: unknown }
  return {
    place: kept,
    filled: filled === 'maximized' || filled === 'fullscreen' ? filled : undefined,
  }
}

/** The place is the window's own size, which it goes back to when it no longer fills the screen. */
function keepWindow(
  file: string,
  workspace: string,
  { x, y, width, height }: WindowPlace,
  filled: Filled | undefined,
): void {
  const settings = readSettingsObject(file)
  writeSettingsObject(file, {
    ...settings,
    windows: { ...keptWindows(settings), [workspace]: { x, y, width, height, filled } },
  })
}

/** The place moved, and shrunk if it must be, to lie wholly inside a screen's work area. */
function fitOnScreen(place: WindowPlace, area: WindowPlace): WindowPlace {
  const width = Math.min(place.width, area.width)
  const height = Math.min(place.height, area.height)
  return {
    x: Math.min(Math.max(place.x, area.x), area.x + area.width - width),
    y: Math.min(Math.max(place.y, area.y), area.y + area.height - height),
    width,
    height,
  }
}

interface PlacedWindow {
  getNormalBounds(): WindowPlace
  isVisible(): boolean
  isMinimized(): boolean
  isMaximized(): boolean
  isFullScreen(): boolean
  on(event: 'resized', listener: () => void): unknown
  on(event: 'moved', listener: () => void): unknown
  on(event: 'close', listener: () => void): unknown
  on(event: 'maximize', listener: () => void): unknown
  on(event: 'unmaximize', listener: () => void): unknown
  on(event: 'enter-full-screen', listener: () => void): unknown
  on(event: 'leave-full-screen', listener: () => void): unknown
}

interface ShownWindow {
  show(): void
  maximize(): void
  setFullScreen(on: boolean): void
}

/**
 * The place is kept in the shared settings file (a hidden launch's own update-settings.json
 * under its workspace folder), keyed by workspace folder.
 */
export function windowPlace(
  where: { readonly appData: string; readonly userData: string; readonly hidden: boolean },
  screenOf: (place: WindowPlace) => WindowPlace,
): {
  readonly bounds: Partial<WindowPlace>
  follow(window: PlacedWindow): void
  show(window: ShownWindow): void
} {
  const file = updateSettingsOf(where).file
  const kept = keptWindow(file, where.userData)
  let filled = kept?.filled
  const bounds: Partial<WindowPlace> = kept
    ? fitOnScreen(kept.place, screenOf(kept.place))
    : FIRST_WINDOW_SIZE
  return {
    bounds,
    show(window) {
      // Filling a window shows it, so it waits until the window may be seen.
      if (kept?.filled === 'maximized') window.maximize()
      window.show()
      if (kept?.filled === 'fullscreen') window.setFullScreen(true)
    },
    follow(window) {
      const opened = window.getNormalBounds()
      /**
       * On Windows a window can open some pixels larger than asked, with the text at 125 percent for
       * one. What nobody has changed since is kept as it was asked, or it would grow at each start.
       */
      const ownPlace = (): WindowPlace => {
        const now = window.getNormalBounds()
        const left = (key: keyof WindowPlace): number =>
          now[key] === opened[key] ? (bounds[key] ?? now[key]) : now[key]
        return { x: left('x'), y: left('y'), width: left('width'), height: left('height') }
      }
      // Noted while it fills nothing: a minimized one on a Mac can call the whole screen its own size.
      let own = ownPlace()
      const keep = (): void => {
        try {
          // Minimized, or not shown yet, it does not say what it comes back as.
          if (window.isVisible() && !window.isMinimized())
            filled = window.isFullScreen()
              ? 'fullscreen'
              : window.isMaximized()
                ? 'maximized'
                : undefined
          if (filled === undefined) own = ownPlace()
          keepWindow(file, where.userData, own, filled)
        } catch (error) {
          console.warn(`BroCrew could not keep the window's place: ${(error as Error).message}`)
        }
      }
      window.on('resized', keep)
      window.on('moved', keep)
      window.on('close', keep)
      // Filling a window on Windows sends neither of the first two.
      window.on('maximize', keep)
      window.on('unmaximize', keep)
      window.on('enter-full-screen', keep)
      window.on('leave-full-screen', keep)
    },
  }
}

export function windowPlaceOf(
  app: { getPath(name: 'appData' | 'userData'): string },
  screen: { getDisplayMatching(bounds: WindowPlace): { workArea: WindowPlace } },
  hidden: boolean,
): ReturnType<typeof windowPlace> {
  const where = { appData: app.getPath('appData'), userData: app.getPath('userData'), hidden }
  return windowPlace(where, (kept) => screen.getDisplayMatching(kept).workArea)
}
