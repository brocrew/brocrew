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
    getNormalBounds() {
      return this.bounds
    },
    on(event: string, listener: () => void) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener])
    },
    emit(event: string) {
      for (const listener of listeners.get(event) ?? []) listener()
    },
  }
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
