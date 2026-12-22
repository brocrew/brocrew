import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { browserEnvironment } from '../src/shared/browser/browser-environment.js'
import { chromeChoice, chromeExecutable } from '../src/shared/browser/chrome-executable.js'
import { browserChoice, launchTarget } from '../src/shared/browser/launchConfig.js'
import { removeTempHome } from '../../shared/test/remove-temp-home.js'

const account = 'C:\\Users\\Fern'
const privateHome = 'C:\\Plugin\\private'
const local = path.win32.join(account, 'AppData', 'Local')
const env = {
  SystemDrive: 'C:',
  HOME: privateHome,
  USERPROFILE: privateHome,
  APPDATA: path.win32.join(privateHome, 'AppData', 'Roaming'),
  LOCALAPPDATA: path.win32.join(privateHome, 'AppData', 'Local'),
}
const executable = (root: string) =>
  path.win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')
/** Plain files, files that are links, and files whose real path is somewhere else. */
function disk(files: string[], { links = [] as string[], elsewhere = [] as string[] } = {}) {
  const there = (name: unknown) => {
    if (![...files, ...links, ...elsewhere].includes(String(name)))
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    return String(name)
  }
  vi.spyOn(fs.promises, 'lstat').mockImplementation((async (name: unknown) => {
    const link = links.includes(there(name))
    return { isFile: () => !link, isSymbolicLink: () => link }
  }) as unknown as typeof fs.promises.lstat)
  vi.spyOn(fs.promises, 'realpath').mockImplementation((async (name: unknown) =>
    elsewhere.includes(String(name))
      ? 'E:\\Elsewhere\\chrome.exe'
      : String(name)) as unknown as typeof fs.promises.realpath)
  vi.spyOn(fs.promises, 'stat').mockImplementation((async (name: unknown) => {
    there(name)
    return { isFile: () => true }
  }) as unknown as typeof fs.promises.stat)
  return vi.spyOn(fs, 'statSync').mockImplementation((name) => {
    there(name)
    return { isFile: () => true } as fs.Stats
  })
}
function user() {
  return vi.spyOn(os, 'userInfo').mockReturnValue({
    uid: 1000,
    gid: 1000,
    username: 'Fern',
    shell: '',
    homedir: account,
  })
}
afterEach(() => vi.restoreAllMocks())

it.each(['C:\\Program Files', 'C:\\Program Files (x86)', local])(
  'discovers Chrome in %s despite a private plugin HOME',
  (root) => {
    user()
    const stat = disk([executable(root)])
    expect(chromeExecutable(env, 'win32')).toBe(executable(root))
    expect(stat.mock.calls.map(([name]) => String(name))).not.toContain(
      executable(env.LOCALAPPDATA),
    )
    expect(launchTarget(browserChoice('chrome', chromeExecutable(env, 'win32')))).toEqual({
      executablePath: executable(root),
    })
  },
)
it('honors declared Program Files roots before the account-local installation', () => {
  user()
  const files = [executable('D:\\Programs64'), executable('E:\\Programs32'), executable(local)]
  const stat = disk(files)
  expect(
    chromeExecutable(
      {
        ...env,
        ProgramW6432: 'D:\\Programs64',
        ProgramFiles: 'D:\\Ignored',
        'ProgramFiles(x86)': 'E:\\Programs32',
      },
      'win32',
    ),
  ).toBe(files[0])
  expect(stat).toHaveBeenCalledTimes(1)
})
it('uses ProgramFiles when ProgramW6432 is absent and the system drive when both are absent', () => {
  user()
  disk([executable('D:\\Programs'), executable('E:\\Program Files')])
  expect(chromeExecutable({ ...env, ProgramFiles: 'D:\\Programs' }, 'win32')).toBe(
    executable('D:\\Programs'),
  )
  expect(chromeExecutable({ ...env, SystemDrive: 'E:' }, 'win32')).toBe(
    executable('E:\\Program Files'),
  )
})
it('keeps an injected executable authoritative without probing another installation', () => {
  const stat = disk([])
  const info = user()
  expect(
    chromeExecutable({ ...env, BROCREW_CHROME_EXECUTABLE: 'Z:\\Chosen\\chrome.exe' }, 'win32'),
  ).toBe('Z:\\Chosen\\chrome.exe')
  expect(stat).not.toHaveBeenCalled()
  expect(info).not.toHaveBeenCalled()
})
it('skips directories and leaves the existing Chrome channel fallback when nothing is installed', () => {
  user()
  vi.spyOn(fs, 'statSync').mockReturnValue({ isFile: () => false } as fs.Stats)
  expect(chromeExecutable(env, 'win32')).toBeUndefined()
  expect(launchTarget(browserChoice('chrome', chromeExecutable(env, 'win32')))).toEqual({
    channel: 'chrome',
  })
})
/** The environment when the app hands over the person's own Local AppData. */
const handedOver = (localAppData: string) => ({
  ...env,
  ProgramW6432: 'C:\\Program Files',
  'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  BROCREW_PLUGIN_USER_LOCALAPPDATA: localAppData,
})
const moved = 'D:\\Moved\\Local'
const opens = (folder: string, environment: NodeJS.ProcessEnv = handedOver(folder)) =>
  chromeChoice(environment, 'win32').find!()
it("keeps looking only in the usual folders when the app hands over no folder of the person's", () => {
  user()
  disk([executable(local)], { links: [executable('C:\\Program Files')] })
  expect(chromeExecutable(env, 'win32')).toBe(executable('C:\\Program Files'))
  expect(chromeChoice(env, 'win32').find).toBeUndefined()
  expect(fs.promises.lstat).not.toHaveBeenCalled()
})
it.each(['C:\\Program Files', 'C:\\Program Files (x86)', moved])(
  'takes a plain install in %s from the folders handed over, without reading the account',
  async (root) => {
    const info = user()
    disk([executable(root)])
    expect(await opens(moved)).toBe(executable(root))
    expect(info).not.toHaveBeenCalled()
  },
)
it('prefers a plain install to a linked or redirected one for every user', async () => {
  user()
  disk([executable(moved)], {
    links: [executable('C:\\Program Files')],
    elsewhere: [executable('C:\\Program Files (x86)')],
  })
  expect(await opens(moved)).toBe(executable(moved))
})
it.each([
  ['on a network share', '\\\\server\\share\\Local', 'plain'],
  ['reached through a link', moved, 'links'],
  ['reached through another folder', moved, 'elsewhere'],
])('passes over a handed-over folder %s for the usual folders', async (_how, folder, kind) => {
  user()
  const there = [executable(folder)]
  const found = (also: string[]) =>
    disk(kind === 'plain' ? [...there, ...also] : also, {
      links: kind === 'links' ? there : [],
      elsewhere: kind === 'elsewhere' ? there : [],
    })
  found([executable(local)])
  expect(await opens(folder)).toBe(executable(local))
  vi.restoreAllMocks()
  user()
  found([])
  expect(await opens(folder)).toBeUndefined()
})
it('still uses a linked install when no install is plain', async () => {
  user()
  disk([], { links: [executable('C:\\Program Files (x86)')] })
  expect(await opens('')).toBe(executable('C:\\Program Files (x86)'))
})
it('never waits for a very slow disk while starting, and opens the install once the disk answers', async () => {
  vi.useFakeTimers()
  try {
    const info = user()
    const sync = disk([executable('C:\\Program Files')])
    let answer = () => {}
    const slow = new Promise<void>((resolve) => (answer = resolve))
    vi.mocked(fs.promises.lstat).mockImplementation((async () => {
      await slow
      return { isFile: () => true, isSymbolicLink: () => false }
    }) as unknown as typeof fs.promises.lstat)
    const choice = chromeChoice(handedOver(moved), 'win32')
    expect(sync).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
    let opened: string | undefined
    const opening = choice.find!().then((found) => (opened = found))
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    expect(opened).toBeUndefined()
    answer()
    await opening
    expect(opened).toBe(executable('C:\\Program Files'))
    expect(fs.promises.lstat).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})
it.runIf(process.platform === 'win32')(
  'prefers a plain install to one reached through a junction, on this Windows',
  async () => {
    const base = fs.realpathSync.native(
      fs.mkdtempSync(path.win32.join(os.tmpdir(), 'fictional-installs-')),
    )
    try {
      for (const root of ['behind-junction', 'plain']) {
        const file = executable(path.win32.join(base, root))
        fs.mkdirSync(path.win32.dirname(file), { recursive: true })
        fs.writeFileSync(file, 'fictional')
      }
      fs.symlinkSync(
        path.win32.join(base, 'behind-junction'),
        path.win32.join(base, 'junction'),
        'junction',
      )
      const environment = {
        ...process.env,
        BROCREW_CHROME_EXECUTABLE: undefined,
        ProgramW6432: path.win32.join(base, 'junction'),
        'ProgramFiles(x86)': path.win32.join(base, 'plain'),
        BROCREW_PLUGIN_USER_LOCALAPPDATA: '',
      }
      expect(await opens('', environment)).toBe(executable(path.win32.join(base, 'plain')))
    } finally {
      await removeTempHome(base)
    }
  },
)
it('keeps the existing channel choice on linux', () => {
  const stat = disk([])
  expect(chromeExecutable(env, 'linux')).toBeUndefined()
  expect(stat).not.toHaveBeenCalled()
})

const mac = path.posix.join('/Users/fern', 'Applications')
const macChrome = (root: string) =>
  path.posix.join(root, 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome')
function macUser() {
  return vi.spyOn(os, 'userInfo').mockReturnValue({
    uid: 501,
    gid: 20,
    username: 'fern',
    shell: '',
    homedir: '/Users/fern',
  })
}
it.each(['/Applications', mac])(
  'discovers Chrome in %s on a Mac despite a private plugin HOME',
  (root) => {
    macUser()
    disk([macChrome(root)])
    const found = chromeExecutable({ HOME: '/Plugin/private' }, 'darwin')
    expect(found).toBe(macChrome(root))
    expect(launchTarget(browserChoice('chrome', found))).toEqual({ executablePath: found })
  },
)
it('prefers the system Applications folder to the account one on a Mac', () => {
  macUser()
  const stat = disk([macChrome('/Applications'), macChrome(mac)])
  expect(chromeExecutable({ HOME: '/Plugin/private' }, 'darwin')).toBe(macChrome('/Applications'))
  expect(stat).toHaveBeenCalledTimes(1)
})
it('leaves the Chrome channel choice on a Mac with no Chrome installed', () => {
  macUser()
  disk([])
  expect(chromeExecutable({ HOME: '/Plugin/private' }, 'darwin')).toBeUndefined()
  expect(launchTarget(browserChoice('chrome', undefined))).toEqual({ channel: 'chrome' })
})
it('keeps the system install and the Chrome channel when the account cannot be read on a Mac', () => {
  vi.spyOn(os, 'userInfo').mockImplementation(() => {
    throw new Error('fictional: no such account')
  })
  disk([macChrome('/Applications')])
  expect(chromeExecutable({ HOME: '/Plugin/private' }, 'darwin')).toBe(macChrome('/Applications'))
  disk([])
  expect(chromeExecutable({ HOME: '/Plugin/private' }, 'darwin')).toBeUndefined()
})
it('keeps an injected executable authoritative on a Mac', () => {
  const stat = disk([macChrome('/Applications')])
  const info = macUser()
  expect(chromeExecutable({ BROCREW_CHROME_EXECUTABLE: '/Chosen/chrome' }, 'darwin')).toBe(
    '/Chosen/chrome',
  )
  expect(stat).not.toHaveBeenCalled()
  expect(info).not.toHaveBeenCalled()
})
it('gives only the browser a copy of the real Windows account roots', () => {
  user()
  const before = { ...env }
  expect(browserEnvironment(env, 'win32')).toEqual({
    ...env,
    HOME: account,
    USERPROFILE: account,
    APPDATA: path.win32.join(account, 'AppData', 'Roaming'),
    LOCALAPPDATA: local,
  })
  expect(env).toEqual(before)
})
it('preserves the existing non-Windows browser HOME behavior', () => {
  user()
  expect(browserEnvironment(env, 'darwin')).toEqual({ ...env, HOME: account })
})
