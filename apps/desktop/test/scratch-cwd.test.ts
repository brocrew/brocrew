import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { profileHome } from '../src/main/profiles'
import { agentFolder, checkSessionCwd, resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { expandHome } from '../src/main/expand-home'

describe('resolveSessionCwd', () => {
  let userData: string

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-cwd-'))
  })

  afterEach(() => {
    rmSync(userData, { recursive: true, force: true })
  })

  it("defaults to the profile's own home, shared by that profile's conversations", () => {
    const cwd = resolveSessionCwd(userData, 'reviewer')

    expect(cwd).toBe(profileHome(userData, 'reviewer'))
    expect(statSync(cwd).isDirectory()).toBe(true)
    // Windows uses access lists; chmod does not supply POSIX permission bits.
    if (process.platform !== 'win32') expect(statSync(cwd).mode & 0o777).toBe(0o700)
    // Same directory for the profile's next conversation, another for another profile.
    expect(resolveSessionCwd(userData, 'reviewer')).toBe(cwd)
    expect(resolveSessionCwd(userData, 'writer')).toBe(profileHome(userData, 'writer'))
  })

  it('gives a new conversation a folder of its own, named by its address and never one that is there', () => {
    const home = profileHome(userData, 'reviewer')
    expect(resolveSessionCwd(userData, 'reviewer', '', 'W52')).toBe(join(home, 'W52'))
    expect(resolveSessionCwd(userData, 'reviewer', undefined, 'W3.7')).toBe(join(home, 'W3.7'))
    writeFileSync(join(home, 'W52', 'plan.md'), 'kept')
    expect(resolveSessionCwd(userData, 'reviewer', undefined, 'W52')).toBe(join(home, 'W52-2'))
    // A folder somebody names still wins.
    expect(resolveSessionCwd(userData, 'reviewer', userData, 'W53')).toBe(userData)
  })

  it('keeps answers in the profile’s folder for the folders it chose, and for no named one', () => {
    const home = profileHome(userData, 'reviewer')
    const own = ['W52', 'W52', 'W3.7'].map((one) =>
      resolveSessionCwd(userData, 'reviewer', undefined, one),
    )
    for (const cwd of [home, ...own]) expect(agentFolder(userData, 'reviewer', cwd)).toBe(home)
    for (const cwd of [
      join(home, 'work'),
      userData,
      join(own[0]!, 'deeper'),
      join(userData, 'W52'),
    ])
      expect(agentFolder(userData, 'reviewer', cwd), cwd).toBeUndefined()
  })

  it('accepts an existing directory', () => {
    // OUTSIDE `userData`, because that is where a real working directory lives. ⚑ `726` · R92: a
    // folder inside `userData` is accepted too now (071's refusal is gone) — see the describe below.
    const elsewhere = mkdtempSync(join(tmpdir(), 'brobot2-cwd-elsewhere-'))
    try {
      expect(resolveSessionCwd(userData, 'sess_3', elsewhere)).toBe(elsewhere)
    } finally {
      rmSync(elsewhere, { recursive: true, force: true })
    }
  })

  it('expands a home-relative path', () => {
    expect(resolveSessionCwd(userData, 'sess_4', '~')).toBe(homedir())
  })

  it('on Windows, expands a home-relative path written with a backslash', () => {
    // `~\work` is how a Windows shell spells it, and a path in a message is read so already.
    const realPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    try {
      expect(expandHome('~\\work')).toBe(join(homedir(), 'work'))
    } finally {
      Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })
    }
  })

  describe("the app's own data is a working directory like any other (`726` · R92, was 071)", () => {
    it('🔴 726 · R92 — the provider homes, and `userData` itself, are accepted as a cwd', () => {
      // A cwd inside BroBot’s data directory is admitted; there is no separate
      // credential-root scan or location guard.
      const homes = join(userData, 'provider-homes', 'default', 'default', 'codex')
      mkdirSync(homes, { recursive: true })
      expect(resolveSessionCwd(userData, 'sess_7', homes)).toBe(homes)
      expect(resolveSessionCwd(userData, 'sess_7', join(userData, 'provider-homes'))).toBe(
        join(userData, 'provider-homes'),
      )
      expect(resolveSessionCwd(userData, 'sess_7', userData)).toBe(userData)
      // ⚑ **The CONTROL: the rules that are not about WHERE still answer there.** A missing folder
      // inside `userData` is said missing, and a file is still not a directory.
      expect(() =>
        resolveSessionCwd(userData, 'sess_7', join(userData, 'provider-homes', 'nope')),
      ).toThrow(/cwd does not exist/)
      const file = join(userData, 'a-file')
      writeFileSync(file, 'x')
      expect(() => resolveSessionCwd(userData, 'sess_7', file)).toThrow(/cwd is not a directory/)
    })

    it("permits the profile's home and anything under it, by name as well as by default", () => {
      const workspace = resolveSessionCwd(userData, 'reviewer')
      expect(workspace).toBe(profileHome(userData, 'reviewer'))
      // Asked for BY NAME, not just as the default: a user who types the home's path gets the
      // same answer as one who types nothing.
      expect(resolveSessionCwd(userData, 'sess_9', workspace)).toBe(workspace)
      const nested = join(workspace, 'a-project')
      mkdirSync(nested, { recursive: true })
      expect(resolveSessionCwd(userData, 'sess_10', nested)).toBe(nested)
    })
  })
})

describe('the verdict the folder picker shows (076 §3)', () => {
  /**
   * ⚠️ **The point of these is that there is ONE rule, not two.**
   *
   * 076 §3 asks for 071's refusals to be readable at choose-time instead of arriving as a failed
   * launch minutes later. The tempting way to do that is a second check in the picker, phrased for
   * a human — and that is the shape of defect this project keeps paying for: two statements of one
   * rule, the friendlier one drifting, and the drift landing in the check the launch runs. So
   * `resolveSessionCwd` is now a thin `throw` over `checkSessionCwd`, and what is asserted here is
   * that the two cannot disagree.
   */
  // ⚑ `726` · R92 removed the app-data refusal, so the corpus lost its `provider-homes` and
  // `userData itself` cases: both are accepted now, by the picker and the launch alike.
  const cases = (root: string) => [
    { what: 'a path that does not exist', path: join(root, 'nope') },
    { what: 'a file', path: join(root, 'file.txt') },
  ]

  it('refuses exactly what the launch refuses, with exactly the same sentence', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'brobot-cwd-verdict-'))
    const root = mkdtempSync(join(tmpdir(), 'brobot-cwd-outside-'))
    writeFileSync(join(root, 'file.txt'), 'x')

    for (const { what, path } of cases(root)) {
      const verdict = checkSessionCwd(path)
      expect(verdict.ok, what).toBe(false)
      if (verdict.ok) throw new Error('unreachable')
      // The launch's message and the picker's are the SAME string, because they are the same
      // string — not because two authors agreed. This is what stops one of them going stale.
      let thrown = ''
      try {
        resolveSessionCwd(userData, 'sess_1', path)
      } catch (error) {
        thrown = error instanceof Error ? error.message : String(error)
      }
      expect(thrown, what).toBe(verdict.reason)
      // And it names the path, because a refusal a user cannot act on is only half a refusal.
      expect(verdict.reason).toContain(path)
    }
  })

  it('accepts what the launch accepts, and returns the resolved path', async () => {
    // Paired with the refusals above: a check that only ever said "no" would satisfy every
    // assertion in the previous test while being useless.
    const userData = mkdtempSync(join(tmpdir(), 'brobot-cwd-verdict-ok-'))
    const root = mkdtempSync(join(tmpdir(), 'brobot-cwd-outside-ok-'))
    const verdict = checkSessionCwd(root)
    expect(verdict.ok).toBe(true)
    if (!verdict.ok) throw new Error('unreachable')
    expect(verdict.path).toBe(resolveSessionCwd(userData, 'sess_1', root))

    // The profile's home is the default folder, and the picker has to agree — refusing it there
    // would make the default folder unpickable.
    const home = profileHome(userData, 'brobot')
    mkdirSync(home, { recursive: true })
    expect(checkSessionCwd(home).ok).toBe(true)
  })

  it('treats a blank path as "choose something", not as the default', async () => {
    // `resolveSessionCwd` reads blank as "use the profile's home", which is right for a LAUNCH —
    // the field is optional. It is not right for a picker verdict: nothing was chosen, so there is
    // nothing to approve, and returning the home would tell the user they had picked it.
    const userData = mkdtempSync(join(tmpdir(), 'brobot-cwd-blank-'))
    const verdict = checkSessionCwd('   ')
    expect(verdict.ok).toBe(false)
    if (verdict.ok) throw new Error('unreachable')
    expect(verdict.reason).toContain('choose a folder')
    // …while the launch still defaults, unchanged.
    expect(resolveSessionCwd(userData, 'brobot', '   ')).toBe(profileHome(userData, 'brobot'))
  })
})
