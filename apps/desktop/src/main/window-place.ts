import { readSettingsObject, updateSettingsOf, writeSettingsObject } from './update-settings'

/** A window's place on the desktop, in screen points. */
export interface WindowPlace {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The size a workspace's first window opens at; the system centres it. */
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

/** Where this workspace's window last was, from the computer's settings file, or null. */
function keptWindowPlace(file: string, workspace: string): WindowPlace | null {
  const kept = keptWindows(readSettingsObject(file))[workspace]
  return isPlace(kept) ? kept : null
}

/** Keeps where this workspace's window is now, beside every other workspace's window. */
function keepWindowPlace(file: string, workspace: string, place: WindowPlace): void {
  const settings = readSettingsObject(file)
  const { x, y, width, height } = place
  writeSettingsObject(file, {
    ...settings,
    windows: { ...keptWindows(settings), [workspace]: { x, y, width, height } },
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

/** The window calls this place needs: its bounds now, and the moves and closes to follow. */
interface PlacedWindow {
  getNormalBounds(): WindowPlace
  on(event: 'resized', listener: () => void): unknown
  on(event: 'moved', listener: () => void): unknown
  on(event: 'close', listener: () => void): unknown
}

/**
 * Where this workspace's window opens, and how it keeps its place: in the computer's settings file,
 * or a hidden launch's own, under the workspace's folder, so each workspace's window has its own.
 */
export function windowPlace(
  where: { readonly appData: string; readonly userData: string; readonly hidden: boolean },
  screenOf: (place: WindowPlace) => WindowPlace,
): { readonly bounds: Partial<WindowPlace>; follow(window: PlacedWindow): void } {
  const file = updateSettingsOf(where).file
  const kept = keptWindowPlace(file, where.userData)
  return {
    bounds: kept ? fitOnScreen(kept, screenOf(kept)) : FIRST_WINDOW_SIZE,
    follow(window) {
      const keep = (): void => {
        try {
          keepWindowPlace(file, where.userData, window.getNormalBounds())
        } catch (error) {
          console.warn(`BroCrew could not keep the window's place: ${(error as Error).message}`)
        }
      }
      window.on('resized', keep)
      window.on('moved', keep)
      window.on('close', keep)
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
