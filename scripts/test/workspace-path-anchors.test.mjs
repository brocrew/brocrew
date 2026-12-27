import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  forbiddenRoots,
  isAncestor,
  trustedAnchor,
} from '../../apps/desktop/src/main/workspace-path-anchors.mjs'

/**
 * Each fixture uses a directory this test creates and checks before reading paths.
 */
const roots = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A fixture root, asserted into existence before it is used. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'b351-safe-'))
  roots.push(root)
  expect(existsSync(root), `the fixture root was not created: ${root}`).toBe(true)
  expect(lstatSync(root).isDirectory()).toBe(true)
  return root
}

/**
 * Never this machine's own home, nor the redirects this shell carries: a scratch home and no
 * environment, for every call that is not about them. Left out, `trustedAnchor` resolves the real
 * `~/.claude` and `~/.codex`, and any inherited `CLAUDE_CONFIG_DIR` or `CODEX_HOME`.
 */
const elsewhere = (options = {}) => ({ home: fixture(), env: {}, ...options })

describe('the anchor, which is the one directory everything else is proved against', () => {
  it.skipIf(process.platform === 'win32')(
    '⛔ an anchor owned by somebody else is refused before anything under it is walked',
    () => {
      const root = fixture()
      const anchor = trustedAnchor(root, elsewhere({ uid: process.getuid() + 1 }))
      expect(anchor.kind).toBe('refused')
      expect(anchor.why).toContain('is owned by uid')
    },
  )

  /**
   * Unit calls, not a CLI run, on purpose. Every case below names a directory it would be a
   * catastrophe to remove (the filesystem root, the checkout, the working directory); a test that
   * spawned the script against them would delete all three the day the predicate broke.
   */
  it('refuses a relative path rather than resolving it against whatever cwd happens to be', () => {
    expect(trustedAnchor('ud').kind).toBe('refused')
    expect(trustedAnchor('ud').why).toContain('not absolute')
    expect(trustedAnchor('').why).toContain('empty')
  })

  it('⛔ refuses the filesystem root', () => {
    const verdict = trustedAnchor(parse(tmpdir()).root)
    expect(verdict.kind).toBe('refused')
    expect(verdict.why).toContain(process.platform === 'win32' ? 'contains' : 'filesystem root')
  })

  it('⛔ refuses the checkout it is running from', () => {
    const root = fixture()
    const checkout = join(root, 'brobot-2')
    mkdirSync(join(checkout, 'apps'), { recursive: true })
    expect(trustedAnchor(checkout, elsewhere({ repoRoot: checkout })).why).toContain(
      'BroBot2 checkout',
    )
    expect(trustedAnchor(root, elsewhere({ repoRoot: checkout })).why).toContain('contains')
  })

  it('⛔ refuses the directory it was run from, and any directory containing it', () => {
    const root = fixture()
    const where = join(root, 'here')
    mkdirSync(where, { recursive: true })
    expect(trustedAnchor(where, elsewhere({ cwd: where })).why).toContain(
      'the directory this was run from',
    )
    expect(trustedAnchor(root, elsewhere({ cwd: where })).why).toContain(
      'the directory this was run from',
    )
  })

  it('refuses a target that is a file, and reports a missing one as absent', () => {
    const root = fixture()
    writeFileSync(join(root, 'notadir'), 'x\n')
    expect(trustedAnchor(join(root, 'notadir'), elsewhere()).why).toContain('not a directory')
    expect(trustedAnchor(join(root, 'never'), elsewhere()).kind).toBe('absent')
  })

  it('⚑ …and an ordinary userData under $HOME is trusted, so the guards above are not blanket', () => {
    const root = fixture()
    const home = join(root, 'home')
    const userData = join(home, 'Library', 'Application Support', '@brobot2', 'desktop')
    mkdirSync(userData, { recursive: true })
    const anchor = trustedAnchor(userData, {
      home,
      env: {},
      cwd: root === home ? '/' : join(root, 'cwd'),
    })
    expect(anchor.kind, anchor.why ?? '').toBe('trusted')
    expect(anchor.real.endsWith(join('@brobot2', 'desktop'))).toBe(true)
  })
})

describe('the roots a reset must never be pointed at', () => {
  const home = join(parse(tmpdir()).root, 'home', 'someone')
  const codex = join(home, '.codex')
  const claude = join(home, '.claude')
  const redirectedCodex = join(parse(tmpdir()).root, 'elsewhere', 'codex')
  const redirectedClaude = join(parse(tmpdir()).root, 'elsewhere', 'claude')
  const repo = join(parse(tmpdir()).root, 'repo')
  it('⚑ says for EACH root whether being INSIDE it is also forbidden', () => {
    const named = forbiddenRoots({
      home,
      env: { CODEX_HOME: redirectedCodex },
      repoRoot: repo,
    })
    // The home directory is the one exception, and it is load-bearing: the userData this reset
    // empties lives inside `$HOME`. A blanket rule would refuse every ordinary run.
    expect(named.find((r) => r.path === home).inside).toBe(false)
    for (const path of [codex, claude, redirectedCodex, repo]) {
      expect(
        named.find((r) => r.path === path).inside,
        `${path} should forbid being inside it`,
      ).toBe(true)
    }
  })

  it('names the home directory, both conventional provider homes, and any redirect', () => {
    const named = forbiddenRoots({
      home,
      env: { CODEX_HOME: redirectedCodex, CLAUDE_CONFIG_DIR: redirectedClaude },
      repoRoot: repo,
    }).map((root) => root.path)
    expect(named).toEqual([home, codex, claude, redirectedCodex, redirectedClaude, repo])
  })

  it('⚠️ an EMPTY redirect is not a redirect — it must not add the empty string as a root', () => {
    const named = forbiddenRoots({
      home,
      env: { CODEX_HOME: '', CLAUDE_CONFIG_DIR: '   ' },
    }).map((root) => root.path)
    expect(named).toEqual([home, codex, claude])
  })

  it('⛔ `isAncestor` appends the separator, so a sibling with a longer name is not inside', () => {
    const parent = join(parse(tmpdir()).root, 'a', 'b')
    expect(isAncestor(parent, join(parent, 'c'))).toBe(true)
    expect(isAncestor(parent, join(parse(tmpdir()).root, 'a', 'b-evil', 'c'))).toBe(false)
    expect(isAncestor(parent, parent)).toBe(false)
  })

  it('🔒 this machine really has a home directory, so the guard above is not vacuous', () => {
    expect(homedir().length).toBeGreaterThan(1)
    expect(forbiddenRoots().map((root) => root.path)).toContain(join(homedir(), '.codex'))
  })
})

describe('🔴 the two containment directions the first draft did not have', () => {
  /**
   * `realpathSync` resolves symlinks but does not canonicalise case, and macOS's default APFS volume
   * is case-insensitive. So `--dir /users/alex` resolved to `/users/alex`, which equals no forbidden
   * root, is an ancestor of none and is inside none, and `trustedAnchor` returned `trusted` on `$HOME`.
   *
   * Both branches assert something: on a case-insensitive volume the mis-cased spelling must be
   * refused; on a case-sensitive one it is a different directory and must not be refused. Skipping
   * the second would measure the machine rather than the code.
   */
  it('⛔ a differently-CASED spelling of a forbidden root is still that root', () => {
    const root = fixture()
    const home = join(root, 'Home')
    mkdirSync(join(home, 'Documents'), { recursive: true })
    writeFileSync(join(home, 'Documents', 'thesis.txt'), 'years of work\n')
    const miscased = join(root, 'home')

    const caseInsensitive = (() => {
      try {
        return lstatSync(miscased).ino === lstatSync(home).ino
      } catch {
        return false
      }
    })()

    const anchor = trustedAnchor(miscased, { home, env: {}, cwd: root })
    if (caseInsensitive) {
      expect(anchor.kind, 'a mis-cased $HOME was trusted').toBe('refused')
      expect(anchor.why).toContain('your home directory')
    } else {
      expect(anchor.kind, 'on a case-sensitive volume these are two directories').toBe('absent')
    }
    expect(readFileSync(join(home, 'Documents', 'thesis.txt'), 'utf8')).toBe('years of work\n')
  })

  it('⛔ a target INSIDE a never-touch root is refused', () => {
    const root = fixture()
    const home = join(root, 'home')
    mkdirSync(join(home, '.claude', 'projects'), { recursive: true })
    const anchor = trustedAnchor(join(home, '.claude', 'projects'), { home, env: {}, cwd: root })
    expect(anchor.kind).toBe('refused')
    expect(anchor.why).toContain("is inside the machine's conventional Claude home")
  })

  it('⛔ …and inside the checkout, which a plain `--dir apps` would reach', () => {
    const root = fixture()
    const checkout = join(root, 'brobot-2')
    mkdirSync(join(checkout, 'apps', 'desktop'), { recursive: true })
    const anchor = trustedAnchor(
      join(checkout, 'apps'),
      elsewhere({ repoRoot: checkout, cwd: root }),
    )
    expect(anchor.why).toContain('is inside the BroBot2 checkout')
  })

  /** Without this the rule above would be "refuse everything", which is not a rule. */
  it('⚑ …and a userData INSIDE $HOME is still trusted, which is every ordinary run', () => {
    const root = fixture()
    const home = join(root, 'home')
    const userData = join(home, 'Library', 'Application Support', '@brobot2', 'desktop')
    mkdirSync(userData, { recursive: true })
    const anchor = trustedAnchor(userData, { home, env: {}, cwd: root })
    expect(anchor.kind, anchor.why ?? '').toBe('trusted')
  })

  // chmod cannot make a directory unreadable to its owner on Windows.
  it.skipIf(process.platform === 'win32')(
    '⛔ a forbidden root that could not be RESOLVED refuses the run, rather than being skipped',
    () => {
      const root = fixture()
      const home = join(root, 'home')
      const locked = join(home, 'locked')
      mkdirSync(join(locked, '.codex'), { recursive: true })
      const userData = join(root, 'ud')
      mkdirSync(userData, { recursive: true })
      chmodSync(locked, 0o000)
      try {
        const anchor = trustedAnchor(userData, {
          home,
          cwd: root,
          env: { CODEX_HOME: join(locked, '.codex') },
        })
        expect(anchor.kind).toBe('refused')
        expect(anchor.why).toContain('could not be resolved')
      } finally {
        chmodSync(locked, 0o700)
      }
    },
  )

  it('⛔ a forbidden root whose read fails is refused on every platform', () => {
    const root = fixture()
    const home = join(root, 'home')
    const codex = join(home, 'private', '.codex')
    const userData = join(root, 'ud')
    mkdirSync(codex, { recursive: true })
    mkdirSync(userData)
    const actual = realpathSync.native
    vi.spyOn(realpathSync, 'native').mockImplementation((path) => {
      if (path === codex) throw Object.assign(new Error('unreadable fixture'), { code: 'EACCES' })
      return actual(path)
    })
    const answer = trustedAnchor(userData, {
      home,
      cwd: root,
      env: { CODEX_HOME: codex },
    })
    expect(answer.kind).toBe('refused')
    expect(answer.why).toContain('could not be resolved')
    expect(existsSync(userData)).toBe(true)
  })
})

describe('🔴 a never-touch folder by its other spelling is the same folder', () => {
  /**
   * macOS shows every folder on its Data volume twice: at `/`, and under the volume's own mount point
   * `/System/Volumes/Data`. `realpath(3)` returns either spelling as given, so string comparisons of
   * real paths trusted the Data-volume spelling of `~/.claude`, a folder inside or holding it, or a
   * link to any of them.
   *
   * Every never-touch folder here is a throwaway scratch home under a fixture root, with no
   * environment, reached in its Data-volume spelling. Darwin only: elsewhere there is no second spelling.
   */
  const DATA_VOLUME = '/System/Volumes/Data'

  /** A scratch home holding both provider homes, the run's own folder beside it, and `other()`. */
  function aScratchHome() {
    const root = realpathSync.native(fixture())
    const home = join(root, 'home')
    const cwd = join(root, 'cwd')
    mkdirSync(join(home, '.claude', 'projects'), { recursive: true })
    mkdirSync(join(home, '.codex'), { recursive: true })
    mkdirSync(cwd, { recursive: true })
    const other = (path) => `${DATA_VOLUME}${path}`
    // The premise, asserted: the other spelling names this very folder. If wrong, every refusal
    // below would be about some other folder.
    expect(statSync(other(root)).ino, `${other(root)} is not ${root}`).toBe(statSync(root).ino)
    return { root, home, cwd, other, base: { home, env: {}, cwd } }
  }

  it('⛔ the home, its Claude home and its Codex home, spelled the other way, are each refused as itself', (ctx) => {
    ctx.skip(process.platform !== 'darwin')
    const { home, other, base } = aScratchHome()
    expect(trustedAnchor(other(home), base).why).toContain('is your home directory')
    expect(trustedAnchor(other(join(home, '.claude')), base).why).toContain(
      "is the machine's conventional Claude home",
    )
    expect(trustedAnchor(other(join(home, '.codex')), base).why).toContain(
      "is the machine's conventional Codex home",
    )
  })

  it('⛔ …and a folder inside one, and one holding the home, spelled the other way', (ctx) => {
    ctx.skip(process.platform !== 'darwin')
    const { root, home, other, base } = aScratchHome()
    expect(trustedAnchor(other(join(home, '.claude', 'projects')), base).why).toContain(
      "is inside the machine's conventional Claude home",
    )
    expect(trustedAnchor(other(root), base).why).toContain('contains your home directory')
  })

  it('⛔ a link to the other spelling is the folder it leads to', (ctx) => {
    ctx.skip(process.platform !== 'darwin')
    const { root, home, other, base } = aScratchHome()
    symlinkSync(other(join(home, '.claude')), join(root, 'to-claude'))
    symlinkSync(other(home), join(root, 'to-home'))
    expect(trustedAnchor(join(root, 'to-claude'), base).why).toContain(
      "is the machine's conventional Claude home",
    )
    expect(trustedAnchor(join(root, 'to-home', '.claude', 'projects'), base).why).toContain(
      "is inside the machine's conventional Claude home",
    )
  })

  it('⛔ a redirect, the working directory and the checkout, each spelled one way and reached the other', (ctx) => {
    ctx.skip(process.platform !== 'darwin')
    const { root, cwd, other, base } = aScratchHome()
    const elsewhereClaude = join(root, 'elsewhere-claude')
    mkdirSync(elsewhereClaude, { recursive: true })
    const redirected = { ...base, env: { CLAUDE_CONFIG_DIR: other(elsewhereClaude) } }
    expect(trustedAnchor(elsewhereClaude, redirected).why).toContain(
      'is the CLAUDE_CONFIG_DIR this shell redirects to',
    )
    expect(trustedAnchor(cwd, { ...base, cwd: other(cwd) }).why).toContain(
      'the directory this was run from',
    )
    expect(trustedAnchor(other(root), { ...base, home: join(root, 'no-home') }).why).toContain(
      'the directory this was run from',
    )
    const checkout = join(root, 'brobot-2')
    mkdirSync(join(checkout, 'apps'), { recursive: true })
    expect(
      trustedAnchor(other(join(checkout, 'apps')), { ...base, repoRoot: checkout }).why,
    ).toContain('is inside the BroBot2 checkout')
  })

  /** Without this the rules above would be "refuse the other spelling", which is not a rule. */
  it('⚑ …and an ordinary userData inside the home, or a folder beside it, is trusted in either spelling', (ctx) => {
    ctx.skip(process.platform !== 'darwin')
    const { root, home, other, base } = aScratchHome()
    const userData = join(home, 'Library', 'Application Support', '@brobot2', 'desktop')
    const beside = join(root, 'beside')
    mkdirSync(userData, { recursive: true })
    mkdirSync(beside, { recursive: true })
    for (const target of [userData, other(userData), beside, other(beside)]) {
      const anchor = trustedAnchor(target, base)
      expect(anchor.kind, `${target}: ${anchor.why ?? ''}`).toBe('trusted')
    }
  })

  /**
   * The volume's own mount point holds every folder on it, and only the other spelling says so.
   * Walking up from the home's usual spelling never meets `/System/Volumes/Data`: the parent of a
   * folder at `/` is `/` (measured). A check only: nothing is listed or removed. The ownership rule
   * is given the mount point's own owner, so the refusal asserted holds when the reset runs as it.
   */
  it('⛔ the Data volume and the folders above it are refused as holding the home, even for their owner', (ctx) => {
    ctx.skip(process.platform !== 'darwin')
    const { base } = aScratchHome()
    for (const target of [DATA_VOLUME, '/System/Volumes', '/System']) {
      const anchor = trustedAnchor(target, { ...base, uid: lstatSync(target).uid })
      expect(anchor.kind, target).toBe('refused')
      expect(anchor.why, target).toContain('contains your home directory')
    }
  })
})
