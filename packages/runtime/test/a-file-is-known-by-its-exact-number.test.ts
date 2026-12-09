import {
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { codexCopyIdentityIn, fallbackSignIn, isTheSameCodexCopy } from '../src/codex/auth'
import { isTheSameFile } from '../src/internal/provider-home'

/**
 * A file is told from another by its device and its number on it, compared as the exact integers
 * the system gives. On Windows a file's number is 64 bits wide: above 2^53 two different files can
 * round to one JavaScript number, so a swap compared as numbers would pass for the same file.
 *
 * The numbers are faked: `node:fs` is wrapped so that a look at a named path, or at a descriptor
 * opened on it, reports the number a test sets, as the exact integer when asked for one and as a
 * rounded number otherwise. A name ending in `*` stands for every path that begins with it. A number
 * is the number of the file at that name: once that file is moved away, the name has none, and a
 * new file made there has its own. Every file here is fictional and made by the test.
 */

const fake = vi.hoisted(() => ({
  /** What `lstat` and `stat` of a path report as its number. */
  looked: new Map<string, bigint>(),
  /** What `fstat` of a descriptor opened on a path reports. */
  opened: new Map<string, bigint>(),
  fds: new Map<number, string>(),
  /** Opens follow a link at the path whatever they ask, as on Windows, which has no `O_NOFOLLOW`. */
  followsLinks: false,
}))

/** The value `map` holds for `path`, by its own name or by a `prefix*` name. */
function numberFor(map: ReadonlyMap<string, bigint>, path: string): bigint | undefined {
  const own = map.get(path)
  if (own !== undefined) return own
  for (const [name, value] of map) {
    if (name.endsWith('*') && path.startsWith(name.slice(0, -1))) return value
  }
  return undefined
}

vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>()
  const numbered = <T extends object>(stats: T, ino: bigint | undefined, exact: boolean): T =>
    ino === undefined
      ? stats
      : new Proxy(stats, {
          get(target, key) {
            if (key === 'ino') return exact ? ino : Number(ino)
            const value: unknown = Reflect.get(target, key, target)
            return typeof value === 'function' ? (value as () => unknown).bind(target) : value
          },
        })
  const exactly = (options: unknown): boolean =>
    typeof options === 'object' &&
    options !== null &&
    'bigint' in options &&
    options.bigint === true
  return {
    ...real,
    openSync: (...args: Parameters<typeof real.openSync>) => {
      const [, flags] = args
      const nofollow = real.constants.O_NOFOLLOW ?? 0
      if (fake.followsLinks && typeof flags === 'number') args[1] = flags & ~nofollow
      const fd = real.openSync(...args)
      fake.fds.set(fd, String(args[0]))
      return fd
    },
    renameSync: (...args: Parameters<typeof real.renameSync>) => {
      real.renameSync(...args)
      fake.looked.delete(String(args[0]))
      fake.opened.delete(String(args[0]))
    },
    closeSync: (fd: number) => {
      fake.fds.delete(fd)
      real.closeSync(fd)
    },
    lstatSync: (path: string, options?: object) =>
      numbered(
        real.lstatSync(path, options as never) as object,
        numberFor(fake.looked, String(path)),
        exactly(options),
      ),
    statSync: (path: string, options?: object) =>
      numbered(
        real.statSync(path, options as never) as object,
        numberFor(fake.looked, String(path)),
        exactly(options),
      ),
    fstatSync: (fd: number, options?: object) =>
      numbered(
        real.fstatSync(fd, options as never) as object,
        numberFor(fake.opened, fake.fds.get(fd) ?? ''),
        exactly(options),
      ),
  }
})

/** A number past 2^53, and its two neighbours: as JavaScript numbers all three are one. */
const HIGH = 2n ** 60n
const ONE = HIGH + 1n
const ANOTHER = HIGH + 2n

let root: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'brobot-exact-number-')))
  fake.looked.clear()
  fake.opened.clear()
  fake.followsLinks = false
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** A fictional Codex sign-in, of one account, refreshed at `refreshed`. */
const signIn = (token: string, refreshed: string): string =>
  JSON.stringify({
    auth_mode: 'chatgpt',
    tokens: { account_id: 'acct-fictional-a', access_token: token, refresh_token: `r-${token}` },
    last_refresh: refreshed,
  })

describe('the numbers themselves', () => {
  it('🔴 two files whose numbers differ only past 2^53 are two files', () => {
    expect(Number(ONE)).toBe(Number(ANOTHER))
    expect(isTheSameFile({ dev: 7n, ino: ONE }, { dev: 7n, ino: ANOTHER })).toBe(false)
  })

  it('the same number on the same device is the same file, and another device is not', () => {
    expect(isTheSameFile({ dev: 7n, ino: ONE }, { dev: 7n, ino: ONE })).toBe(true)
    expect(isTheSameFile({ dev: 7n, ino: ONE }, { dev: 8n, ino: ONE })).toBe(false)
  })
})

describe('the numbers this computer gives its files', () => {
  it('a file put at a name another file was moved from has another number, read either way', () => {
    const path = join(root, 'swapped.json')
    writeFileSync(path, '{"fictional":1}')
    const before = lstatSync(path, { bigint: true })
    renameSync(path, `${path}.looked-at`)
    writeFileSync(path, '{"fictional":2}')
    const after = lstatSync(path, { bigint: true })
    const fd = openSync(path, 'r')
    let opened
    try {
      opened = fstatSync(fd, { bigint: true })
    } finally {
      closeSync(fd)
    }
    const said = `before ${String(before.dev)}:${String(before.ino)}, after ${String(after.dev)}:${String(after.ino)}, opened ${String(opened.dev)}:${String(opened.ino)}`
    expect(before.ino, `this disk keeps no file numbers (${said})`).not.toBe(0n)
    expect(isTheSameFile(before, after), `the new file has the old number (${said})`).toBe(false)
    expect(isTheSameFile(after, opened), `a look and an open disagree (${said})`).toBe(true)
  })
})

describe('BroBot’s own Codex sign-in, read as a plain file', () => {
  function anOwnSignIn(): string {
    const home = join(root, 'homes', 'brobot', 'codex')
    mkdirSync(home, { recursive: true })
    const path = join(home, 'auth.json')
    writeFileSync(path, signIn('OWN', '2026-10-09T02:35:11Z'))
    return path
  }

  it('where an open follows links, the file left as it was is read', () => {
    const path = anOwnSignIn()
    fake.followsLinks = true
    expect(fallbackSignIn(path)?.toString('utf8')).toContain('OWN')
  })

  it('the same number at both looks is read', () => {
    const path = anOwnSignIn()
    fake.looked.set(path, ONE)
    fake.opened.set(path, ONE)
    expect(fallbackSignIn(path)?.toString('utf8')).toContain('OWN')
  })
})

describe('a profile’s copy of a Codex sign-in, told from another', () => {
  let helper: string
  beforeEach(() => {
    helper = join(root, 'homes', 'farah', 'codex')
    mkdirSync(helper, { recursive: true })
    writeFileSync(join(helper, 'auth.json'), signIn('DEAD', '2026-10-08T22:00:00Z'))
  })
  const theCopy = () => join(helper, 'auth.json')

  it('🔴 a copy whose number moved past 2^53 is another copy', () => {
    fake.looked.set(theCopy(), ONE)
    const before = codexCopyIdentityIn(helper)
    fake.looked.set(theCopy(), ANOTHER)
    expect(isTheSameCodexCopy(before, codexCopyIdentityIn(helper))).toBe(false)
  })

  it('the same copy, looked at twice, is the same', () => {
    fake.looked.set(theCopy(), ONE)
    expect(isTheSameCodexCopy(codexCopyIdentityIn(helper), codexCopyIdentityIn(helper))).toBe(true)
  })
})
