import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FIRST_WINDOW_SIZE, windowPlace, type WindowPlace } from '../src/main/window-place'

const SCREEN: WindowPlace = { x: 0, y: 25, width: 1440, height: 875 }
const SECOND_SCREEN: WindowPlace = { x: 1440, y: 0, width: 1920, height: 1080 }

let root: string
let appData: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'window-place-'))
  appData = join(root, 'app-data')
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

/** A window the person moves and closes. */
function aWindow(bounds: WindowPlace) {
  const listeners = new Map<string, (() => void)[]>()
  return {
    bounds,
    filled: undefined as 'maximized' | 'fullscreen' | undefined,
    minimized: false,
    visible: true,
    getNormalBounds() {
      return this.bounds
    },
    isVisible() {
      return this.visible
    },
    isMinimized() {
      return this.minimized
    },
    isMaximized() {
      return !this.minimized && this.filled === 'maximized'
    },
    isFullScreen() {
      return !this.minimized && this.filled === 'fullscreen'
    },
    on(event: string, listener: () => void) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener])
    },
    emit(event: string) {
      for (const listener of listeners.get(event) ?? []) listener()
    },
  }
}

/** What is asked of a window as it is shown. */
function shown(place: ReturnType<typeof windowPlace>): string[] {
  const asked: string[] = []
  place.show({
    show: () => asked.push('show'),
    maximize: () => asked.push('maximize'),
    setFullScreen: (on) => asked.push(`full screen ${on ? 'on' : 'off'}`),
  })
  return asked
}

const workspace = (name: string) => ({ appData, userData: join(root, name), hidden: false })
const onScreens =
  (...screens: WindowPlace[]) =>
  (kept: WindowPlace): WindowPlace =>
    screens.find((one) => kept.x < one.x + one.width && kept.x + kept.width > one.x) ?? screens[0]!

describe('a window comes back where it was', () => {
  it('opens at its first size, then where the person left it after a restart', () => {
    const first = windowPlace(workspace('home'), onScreens(SCREEN))
    expect(first.bounds).toEqual(FIRST_WINDOW_SIZE)
    const window = aWindow({ x: 200, y: 60, width: 1100, height: 760 })
    first.follow(window)
    window.emit('moved')
    window.bounds = { x: 120, y: 40, width: 1300, height: 820 }
    window.emit('close')
    expect(windowPlace(workspace('home'), onScreens(SCREEN)).bounds).toEqual({
      x: 120,
      y: 40,
      width: 1300,
      height: 820,
    })
  })

  it.each([
    ['maximized', 'maximize', 'unmaximize', ['maximize', 'show']],
    ['fullscreen', 'enter-full-screen', 'leave-full-screen', ['show', 'full screen on']],
  ] as const)('is %s, minimized and closed: it still knows', (filled, fills, empties, asked) => {
    const window = aWindow({ x: 200, y: 60, width: 1100, height: 760 })
    const place = () => windowPlace(workspace('home'), onScreens(SCREEN))
    place().follow(window)
    window.filled = filled
    window.emit(fills)
    window.minimized = true
    window.emit('close')
    expect(shown(place())).toEqual(asked)

    const again = aWindow(window.bounds)
    place().follow(again)
    again.emit(empties)
    again.minimized = true
    again.emit('close')
    expect(shown(place())).toEqual(['show'])
  })

  it.each([
    ['maximized', ['maximize', 'show']],
    ['fullscreen', ['show', 'full screen on']],
  ] as const)('comes back %s, and goes back to its own size from there', (filled, asked) => {
    const window = aWindow({ x: 200, y: 60, width: 1100, height: 760 })
    const first = windowPlace(workspace('home'), onScreens(SCREEN))
    expect(shown(first)).toEqual(['show'])
    first.follow(window)
    window.filled = filled
    // What a filled window on a Mac can call its own size.
    window.bounds = SCREEN
    window.emit('resized')
    window.emit('close')
    window.bounds = { x: 200, y: 60, width: 1100, height: 760 }
    const back = windowPlace(workspace('home'), onScreens(SCREEN))
    expect(back.bounds).toEqual(window.bounds)
    expect(shown(back)).toEqual(asked)
    expect(shown(windowPlace(workspace('work'), onScreens(SCREEN)))).toEqual(['show'])

    // Closed from the task bar while it is minimized, or before it was shown, it still does.
    back.follow(window)
    window.minimized = true
    window.emit('close')
    expect(shown(windowPlace(workspace('home'), onScreens(SCREEN)))).toEqual(asked)
    const early = aWindow(window.bounds)
    early.visible = false
    windowPlace(workspace('home'), onScreens(SCREEN)).follow(early)
    early.emit('close')
    expect(shown(windowPlace(workspace('home'), onScreens(SCREEN)))).toEqual(asked)

    window.minimized = false
    window.filled = undefined
    window.emit('close')
    expect(shown(windowPlace(workspace('home'), onScreens(SCREEN)))).toEqual(['show'])
  })

  it('does not grow at each start where it opens larger than asked', () => {
    const left = { x: 60, y: 60, width: 902, height: 601 }
    const first = aWindow(left)
    windowPlace(workspace('home'), onScreens(SCREEN)).follow(first)
    first.emit('close')
    for (let start = 0; start < 3; start++) {
      const place = windowPlace(workspace('home'), onScreens(SCREEN))
      expect(place.bounds).toEqual(left)
      const window = aWindow({ ...left, width: 908, height: 604 })
      place.follow(window)
      window.emit('close')
    }
    // Moved and pulled wider, it keeps what changed.
    const place = windowPlace(workspace('home'), onScreens(SCREEN))
    const window = aWindow({ ...left, width: 908, height: 604 })
    place.follow(window)
    window.bounds = { x: 90, y: 60, width: 1000, height: 604 }
    window.emit('close')
    expect(windowPlace(workspace('home'), onScreens(SCREEN)).bounds).toEqual({
      x: 90,
      y: 60,
      width: 1000,
      height: 601,
    })
  })

  it('fills a screen that still exists when its own is gone', () => {
    const window = aWindow({ x: 1600, y: 100, width: 1200, height: 800 })
    windowPlace(workspace('home'), onScreens(SCREEN, SECOND_SCREEN)).follow(window)
    window.filled = 'maximized'
    window.emit('close')
    const back = windowPlace(workspace('home'), onScreens(SCREEN))
    expect(back.bounds.x! + back.bounds.width!).toBeLessThanOrEqual(SCREEN.x + SCREEN.width)
    expect(shown(back)).toEqual(['maximize', 'show'])
  })

  it('keeps one place for each workspace', () => {
    const home = aWindow({ x: 10, y: 30, width: 900, height: 700 })
    const work = aWindow({ x: 1500, y: 100, width: 1600, height: 900 })
    windowPlace(workspace('home'), onScreens(SCREEN, SECOND_SCREEN)).follow(home)
    windowPlace(workspace('work'), onScreens(SCREEN, SECOND_SCREEN)).follow(work)
    home.emit('resized')
    work.emit('moved')
    expect(windowPlace(workspace('home'), onScreens(SCREEN, SECOND_SCREEN)).bounds).toEqual(
      home.bounds,
    )
    expect(windowPlace(workspace('work'), onScreens(SCREEN, SECOND_SCREEN)).bounds).toEqual(
      work.bounds,
    )
  })

  it('comes back whole on a screen that still exists when its screen is gone', () => {
    const window = aWindow({ x: 1600, y: 100, width: 1800, height: 1000 })
    windowPlace(workspace('home'), onScreens(SCREEN, SECOND_SCREEN)).follow(window)
    window.emit('close')
    const back = windowPlace(workspace('home'), onScreens(SCREEN)).bounds as WindowPlace
    expect(back.x).toBeGreaterThanOrEqual(SCREEN.x)
    expect(back.y).toBeGreaterThanOrEqual(SCREEN.y)
    expect(back.x + back.width).toBeLessThanOrEqual(SCREEN.x + SCREEN.width)
    expect(back.y + back.height).toBeLessThanOrEqual(SCREEN.y + SCREEN.height)
  })

  it('keeps the place in the settings file beside what is already there', async () => {
    const file = join(appData, '@brobot2', 'settings.json')
    await mkdir(join(appData, '@brobot2'), { recursive: true })
    await writeFile(file, `${JSON.stringify({ updates: { checkAutomatically: false } })}\n`)
    const window = aWindow({ x: 50, y: 50, width: 1000, height: 700 })
    windowPlace(workspace('home'), onScreens(SCREEN)).follow(window)
    window.emit('close')
    const settings = JSON.parse(await readFile(file, 'utf8'))
    expect(settings.updates).toEqual({ checkAutomatically: false })
    expect(settings.windows[join(root, 'home')]).toEqual(window.bounds)
  })

  it('a hidden launch keeps its place in its own folder, never in the computer’s settings', async () => {
    const hidden = { ...workspace('test-run'), hidden: true }
    const window = aWindow({ x: 70, y: 80, width: 1000, height: 700 })
    windowPlace(hidden, onScreens(SCREEN)).follow(window)
    window.emit('close')
    expect(windowPlace(hidden, onScreens(SCREEN)).bounds).toEqual(window.bounds)
    await expect(readFile(join(appData, '@brobot2', 'settings.json'), 'utf8')).rejects.toThrow()
  })
})
