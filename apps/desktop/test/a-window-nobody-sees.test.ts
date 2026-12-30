import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { transformWithEsbuild } from 'vite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { INDEX, bodyAfter } from './lib/main-index-source'
import * as launchModule from '../src/main/launch-presentation'
import { bringBackTheWindow } from '../src/main/window-comes-back'
import {
  HIDDEN_LAUNCH_SWITCH,
  HIDDEN_TITLE,
  PERSONS_TITLE,
  keepOutOfSight,
  launchPresentation,
  type HideableWindow,
} from '../src/main/launch-presentation'
import {
  HIDDEN_LAUNCH_ARG,
  HIDDEN_TITLE as SCRIPTS_HIDDEN_TITLE,
} from '../../../scripts/lib/hidden-launch.mjs'

const APP_WINDOW = readFileSync(join(__dirname, '../src/main/app-window.ts'), 'utf8')
const PLACED_WINDOW = readFileSync(join(__dirname, '../src/main/placed-window.ts'), 'utf8')

class FakeWindow implements HideableWindow {
  title = 'unset'
  throttled: boolean | null = null
  readonly listeners = new Map<string, (event: { preventDefault(): void }) => void>()
  setTitle(title: string): void {
    this.title = title
  }
  on(event: 'page-title-updated', listener: (event: { preventDefault(): void }) => void) {
    this.listeners.set(event, listener)
    return this
  }
  readonly webContents = {
    setBackgroundThrottling: (allowed: boolean): void => {
      this.throttled = allowed
    },
  }
}

describe('695 §1 · the switch, and what it does to a window', () => {
  it('only the switch hides a launch — its absence is a person’s launch', () => {
    expect(launchPresentation((name) => name === HIDDEN_LAUNCH_SWITCH).hidden).toBe(true)
    expect(launchPresentation(() => false).hidden).toBe(false)
    expect(launchPresentation((name) => name === 'remote-debugging-port').hidden).toBe(false)
  })

  it('a hidden window is titled for a test, keeps that title, and runs at a shown window’s pace', () => {
    const window = new FakeWindow()
    keepOutOfSight(window)
    expect(window.title).toBe(HIDDEN_TITLE)
    expect(window.throttled).toBe(false)
    let prevented = false
    window.listeners.get('page-title-updated')?.({ preventDefault: () => (prevented = true) })
    expect(prevented, 'the page’s <title> would retitle it BroBot').toBe(true)
  })

  it('the launchers and the app spell it the same, and name the test window the same', () => {
    expect(HIDDEN_LAUNCH_ARG).toBe(`--${HIDDEN_LAUNCH_SWITCH}`)
    expect(SCRIPTS_HIDDEN_TITLE).toBe(HIDDEN_TITLE)
    expect(HIDDEN_TITLE).not.toBe(PERSONS_TITLE)
  })
})

describe('695 §1 · main/index.ts — every door a hidden launch could show itself through', () => {
  it('the presentation is read once, from the command line, and never from the environment', () => {
    expect(INDEX).toContain(
      'const presentation = launchPresentation((name) => app.commandLine.hasSwitch(name))',
    )
    expect(INDEX).not.toMatch(/process\.env\[?['"]?BROBOT_HIDDEN/)
    expect(bodyAfter('const appWindows = createAppWindows({')).toContain(
      'hidden: () => presentation.hidden',
    )
  })

  it('the window: kept out of sight when hidden, and shown on ready only when it is a person’s', () => {
    const create = bodyAfter('function createWindow(): void', APP_WINDOW)
    expect(create).toContain('if (hidden()) keepOutOfSight(window)')
    const ready = bodyAfter("window.on('ready-to-show', () =>", PLACED_WINDOW)
    expect(ready.trim()).toBe('if (!hidden) place.show(window)')
    expect(create).toMatch(/(^|\s)show:\s*false/)
    expect(create).toMatch(/(^|\s)title:\s*'BroCrew'/)
  })

  it('shows the ordinary window at ready without starting recovery-copy work', async () => {
    let shown = false
    const source = `function ready() {${bodyAfter("window.on('ready-to-show', () =>", PLACED_WINDOW)}}
ready()`
    const { code } = await transformWithEsbuild(source, 'window-copy-order.ts', { loader: 'ts' })
    const returned = runInNewContext(code, {
      hidden: false,
      window: {},
      place: {
        show: () => {
          shown = true
        },
      },
    })
    expect(shown).toBe(true)
    expect(returned).toBeUndefined()
    expect(INDEX).not.toContain('finishCapturedRecoveryCopies')
  })

  it('keeps one workspace window when the Dock activates it during startup', async () => {
    const start = bodyAfter('function start(ownership: HostGateVerdict): void')
    const alreadyOpen = 'theDataOpened = true'
    const handover = 'handOverToTheAppWindow()'
    expect(start).toContain(alreadyOpen)
    expect(start).toContain(handover)
    const startupTail = start.slice(
      start.indexOf(alreadyOpen),
      start.indexOf(handover) + handover.length,
    )
    const show = bodyAfter('function showThisStartsWindow(): void')
    const activateAt = start.indexOf("app.on('activate',")
    const watchAt = start.indexOf('appWindows.startWatching(mainThreadWork)', activateAt)
    expect(activateAt).toBeGreaterThan(-1)
    expect(watchAt).toBeGreaterThan(activateAt)
    const registerActivation = start.slice(activateAt, watchAt)
    const create = bodyAfter('function createWindow(): void', APP_WINDOW)
    const registerWindow = 'appSetupWindows.add(window.webContents)'
    expect(create).toContain(registerWindow)
    const createAndRegister = create.slice(
      0,
      create.indexOf(registerWindow) + registerWindow.length,
    )
    const { code } = await transformWithEsbuild(
      `let theDataOpened = false
       function showThisStartsWindow() {${show}}
       const appWindows = { createWindow() {${createAndRegister}} }
       ${registerActivation}
       const finishStartup = async () => {
         let finishStartupPhase = () => undefined
         ${startupTail}
       }
       deliver(finishStartup)`,
      'dock-activation-during-startup.ts',
      { loader: 'ts' },
    )
    const windows: WorkspaceWindow[] = []
    class WorkspaceWindow {
      readonly webContents = {}

      constructor() {
        windows.push(this)
      }

      static getAllWindows(): WorkspaceWindow[] {
        return windows
      }
    }
    let nameReadStarted!: () => void
    const nameRead = new Promise<void>((resolve) => (nameReadStarted = resolve))
    let finishReadingName!: (name: string) => void
    const workspaceName = new Promise<string>((resolve) => (finishReadingName = resolve))
    let activate!: () => void
    let finishStartup!: () => Promise<void>
    runInNewContext(code, {
      deliver: (run: () => Promise<void>) => (finishStartup = run),
      BrowserWindow: WorkspaceWindow,
      bringBackTheWindow,
      appSetupWindows: new WeakSet(),
      nativeTitleBarOptions: () => ({}),
      createPlacedWindow: (_hidden: boolean, options: () => object) => {
        options()
        return new WorkspaceWindow()
      },
      themes: () => null,
      phone: undefined,
      DEFAULT_THEME_BACKGROUND: '#000',
      join,
      __dirname,
      recoveryWindow: { handOverToTheAppWindow: () => undefined, showAgain: () => undefined },
      startFailed: false,
      updateReopenAtLaunch: null,
      ownership: 'sole',
      app: {
        on: (_event: 'activate', handler: () => void) => (activate = handler),
        getPath: (key: string) => '/fictional/' + key,
        getVersion: () => '0.0.0-test',
        isPackaged: true,
        commandLine: { getSwitchValue: () => '' },
      },
      hidden: () => false,
      presentation: { hidden: false },
      process: { platform: 'darwin', resourcesPath: '/fictional/resources' },
      pluginRootNow: () => '/fictional/plugins',
      pluginStartupTrace: {
        begin: () => () => undefined,
        failure: (_phase: string, error: unknown) => {
          throw error
        },
      },
      sharedDataOwner: () => false,
      defaultDataFolder: () => '/fictional/default',
      samePath: () => false,
      carefulWorkspaceName: () => {
        nameReadStarted()
        return workspaceName
      },
      buildIdentity: () => ({ id: 'test-build' }),
      pluginSupervisor: {},
      pluginController: { start: () => undefined },
    })
    const starting = finishStartup()
    expect(
      await Promise.race([nameRead.then(() => 'waiting'), starting.then(() => 'started')]),
    ).toBe('waiting')
    expect(windows).toHaveLength(0)
    activate()
    expect(windows).toHaveLength(1)
    finishReadingName('Fictional')
    await starting
    expect(windows).toHaveLength(1)
  })

  it('a second launch neither raises a hidden app nor puts a dialog on screen', () => {
    const focus = bodyAfter('focusExisting: () =>')
    expect(focus.indexOf('if (presentation.hidden)')).toBeGreaterThan(-1)
    expect(focus.indexOf('if (presentation.hidden)')).toBeLessThan(focus.indexOf('existing.show()'))
    expect(focus.indexOf('if (presentation.hidden)')).toBeLessThan(focus.indexOf('app.focus('))
    expect(bodyAfter('void runAsSoleInstance(')).not.toContain('dialog.')
  })

  it('every picker goes through the one door, and that door answers a hidden launch itself', () => {
    const pick = bodyAfter('Promise<{ canceled: boolean; filePaths: string[] }> {')
    const guard = pick.indexOf('if (presentation.hidden)')
    expect(guard).toBeGreaterThan(-1)
    expect(guard).toBeLessThan(pick.indexOf('dialog.showOpenDialog'))
    const everywhere = INDEX.split('dialog.showOpenDialog(').length - 1
    const inPick = pick.split('dialog.showOpenDialog(').length - 1
    expect(inPick).toBe(2)
    expect(everywhere).toBe(inPick)
  })

  it('a hidden launch keeps Electron’s own error box off the screen — only a hidden one', () => {
    expect(INDEX).toMatch(/if \(presentation\.hidden\) \{\n\s*process\.on\('uncaughtException'/)
    expect(INDEX.split("process.on('uncaughtException'").length - 1).toBe(1)
  })

  it('a hidden launch is not an app in the Dock or the app switcher either', () => {
    expect(bodyAfter('function start(ownership: HostGateVerdict): void')).toContain(
      'if (presentation.hidden) app.dock?.hide()',
    )
  })

  it('the bar is told which name to draw — and, on a person’s launch, which data folder', () => {
    const read = bodyAfter('function readAppInfo(): AppInfo')
    expect(read).toContain('windowTitle: windowTitleFor(presentation, dataFolder)')
    expect(read).toContain("app.getPath('userData')")
    expect(read).toContain("defaultDataFolder(app.getPath('appData'))")
  })
})

describe('724 · a window names its data folder when it is not the default', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'b2-724-'))
    mkdirSync(join(root, 'default'))
    mkdirSync(join(root, 'fe685'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const exported = launchModule as unknown as Record<string, unknown>
  const titleFor = (hidden: boolean, folder: string | null): string =>
    (exported.windowTitleFor as (p: { hidden: boolean }, f: string | null) => string)(
      { hidden },
      folder,
    )
  const folderOf = (userData: string, theDefault: string): string | null =>
    (exported.otherDataFolder as (u: string, d: string) => string | null)(userData, theDefault)

  it('🔴 a person’s launch on another folder is titled with that folder', () => {
    expect(typeof exported.windowTitleFor, 'no title that names a data folder').toBe('function')
    expect(typeof exported.otherDataFolder, 'no answer for which folder').toBe('function')
    expect(titleFor(false, folderOf(join(root, 'fe685'), join(root, 'default')))).toBe(
      'BroCrew — fe685',
    )
    expect(folderOf(join(root, 'fe685'), join(root, 'nothing-here'))).toBe('fe685')
  })

  it('⚑ the default folder is the default — by identity, whatever its spelling', (ctx) => {
    ctx.skip(process.platform !== 'darwin')
    expect(folderOf(join(root, 'default'), join(root, 'default'))).toBeNull()
    expect(titleFor(false, null)).toBe(PERSONS_TITLE)
    symlinkSync(join(root, 'default'), join(root, 'alias'))
    expect(folderOf(join(root, 'alias'), join(root, 'default'))).toBeNull()
  })

  const volumeFoldsCase = existsSync(tmpdir().toUpperCase())
  it.skipIf(!volumeFoldsCase)(
    '⚑ on a case-insensitive volume, two spellings of one folder are one',
    () => {
      expect(existsSync(join(root, 'DEFAULT'))).toBe(true)
      expect(folderOf(join(root, 'DEFAULT'), join(root, 'default'))).toBeNull()
    },
  )

  it('⚑ a hidden launch keeps the test name, on any folder', () => {
    expect(titleFor(true, 'fe685')).toBe(HIDDEN_TITLE)
    expect(titleFor(true, null)).toBe(HIDDEN_TITLE)
  })

  it('⚑ a folder name cannot hide or reorder the title, and nothing throws', () => {
    mkdirSync(join(root, 'a\u202Eb'))
    expect(folderOf(join(root, 'a\u202Eb'), join(root, 'default'))).toBe('ab')
    expect(() => folderOf('\0bad', join(root, 'default'))).not.toThrow()
    mkdirSync(join(root, '\u202E'))
    expect(folderOf(join(root, '\u202E'), join(root, 'default'))).toBe('another data folder')
  })
})
