import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, parse, resolve } from 'node:path'
import { claudeAutoMemoryIndex } from '@brobot2/runtime/claude'
import { describe, expect, it } from 'vitest'
import {
  composeSystemHint,
  INSTRUCTION_FILE_CAP,
  readInstructionFile,
} from '../src/main/runtime/instructions'
import { projectInstructionChain } from '../src/main/providers/claude/instructions'
import {
  installInstructionsFixture,
  alternateCaseLeaf,
  cwd,
  home,
  providerHome,
  read,
  root,
  write,
} from './helpers/instructions-fixture'

installInstructionsFixture()

/**
 * **The memory files a session is launched with** (158).
 *
 * Two subjects, and they are different in kind. The first is a product gap: the CLI loads a repo's
 * `CLAUDE.md` and the user's own memory, and BroBot loaded neither for any repo, ever (156 §4). The
 * second is a security boundary, because closing the first one means this app now opens files
 * chosen by a directory the agent itself can write.
 *
 * ⛔ **The attack these tests were about until `733`.** A session may write its own cwd, so it could
 * plant `CLAUDE.md` as a symlink to `~/.ssh/id_rsa`, or to the user's personal Claude memory, and
 * the next launch would read that file into the prompt. 🔴 **R93 removed the first half** (*"remove
 * old guards"*; `731` F-3: *"Follow links as the CLIs do"*): a link is followed now. ⚑ **Since
 * `736` (733 F-1) the second half went too**: a link that lands in `~/CLAUDE.md` or
 * `~/.claude/CLAUDE.md` is SENT once, labelled as the project's file, as the CLI sends it (`733`
 * refused it as `personal-home`). What stays is the reader's rules that were never about a
 * credential: a loop, a missing target, a FIFO, a swap, the cap, the bytes.
 */

/* ------------------------------------------------------------------ what loads */

describe('the profile’s own memory', () => {
  it('⛔ reaches the model — the file 156 measured, at the path it measured', () => {
    // `<providerHome>/CLAUDE.md`, and NOT `<providerHome>/.claude/CLAUDE.md`: the pinned CLI
    // resolves User memory through `CLAUDE_CONFIG_DIR`, which this app pins to the provider home.
    write(join(providerHome, 'CLAUDE.md'), 'I am the developer profile. Prefer minimal diffs.')

    const result = read()

    expect(result.injected.map((i) => i.kind)).toContain('profile-memory')
    expect(composeSystemHint(result.injected)).toContain('Prefer minimal diffs')
  })

  it('⚠️ …and a profile with no file appends NOTHING — the paired negative', () => {
    // The half that makes the assertion above mean something: this must not fall back to a
    // template, a default persona, or the user's personal home.
    const result = read()

    expect(result.injected).toEqual([])
    expect(composeSystemHint(result.injected)).toBeUndefined()
  })

  it('the OTHER spelling is not the file — `.claude/CLAUDE.md` in the home is not read', () => {
    write(join(providerHome, '.claude', 'CLAUDE.md'), 'wrong place')

    expect(read().injected).toEqual([])
  })
})

describe('the project chain', () => {
  it('⛔ reads the cwd AND its ancestors, both spellings, outermost first', () => {
    // 156's zero-turn control reported exactly this shape from the pinned CLI.
    write(join(root, 'work', 'CLAUDE.md'), 'work rules')
    write(join(root, 'work', 'repo', 'CLAUDE.md'), 'repo rules')
    write(join(root, 'work', 'repo', '.claude', 'CLAUDE.md'), 'repo dotdir rules')
    write(join(cwd, 'CLAUDE.md'), 'child rules')
    write(join(cwd, '.claude', 'CLAUDE.md'), 'child dotdir rules')

    const result = read()

    expect(result.injected.map((i) => i.text)).toEqual([
      'work rules',
      'repo rules',
      'repo dotdir rules',
      'child rules',
      'child dotdir rules',
    ])
    // Position is meaning: the deepest file lands last, which is where the CLI puts it.
    const hint = composeSystemHint(result.injected) ?? ''
    expect(hint.indexOf('work rules')).toBeLessThan(hint.indexOf('child rules'))
  })

  it('⛔ stops at the OS home directory and never reads the personal files above it', () => {
    // The one place this deliberately differs from the CLI, and 158 asks that it be said out loud:
    // the CLI walks to the filesystem root, but in the CLI `~/.claude/CLAUDE.md` is the USER scope
    // it loads anyway. Here the user scope is the per-profile provider home (156 §1) — so pulling
    // the personal files in through the project door would re-import exactly what the profile home
    // exists to keep separate.
    const inside = join(home, 'projects', 'thing')
    mkdirSync(inside, { recursive: true })
    write(join(home, 'CLAUDE.md'), 'PERSONAL-MEMORY')
    write(join(home, '.claude', 'CLAUDE.md'), 'PERSONAL-MEMORY-DOTDIR')
    write(join(inside, 'CLAUDE.md'), 'project rules')

    const result = read({ cwd: inside })

    expect(result.injected.map((i) => i.text)).toEqual(['project rules'])
    expect(composeSystemHint(result.injected)).not.toContain('PERSONAL-MEMORY')
    expect(projectInstructionChain(inside, home)).toEqual([join(home, 'projects'), inside])
  })

  it('🔴 372 · a filesystem alias of OS home is still OS home, while an outside alias still works', () => {
    // The same canonical identity has two spellings on the APFS volume that exposed 371. The
    // boundary must exclude personal files through BOTH; an unrelated alias must still load its
    // repository file, proving the rule is about the home root and not the letters in a path.
    const spellings = [
      { kind: 'case', homeLeaf: 'CaseHome', aliasLeaf: 'caseHome' },
      { kind: 'Unicode', homeLeaf: 'Caf\u00e9Home', aliasLeaf: 'Cafe\u0301Home' },
    ]

    for (const [index, spelling] of spellings.entries()) {
      const actualHome = join(root, `372-${index}`, spelling.homeLeaf)
      const aliasHome = join(root, `372-${index}`, spelling.aliasLeaf)
      const repo = join(actualHome, 'projects', 'repo')
      mkdirSync(repo, { recursive: true })
      write(join(actualHome, 'CLAUDE.md'), `${spelling.kind} PERSONAL-MEMORY`)
      write(join(actualHome, '.claude', 'CLAUDE.md'), `${spelling.kind} PERSONAL-MEMORY-DOTDIR`)
      write(join(repo, 'CLAUDE.md'), `${spelling.kind} project rules`)

      // A case-sensitive/non-normalizing volume has no same-file alias to exercise. Ordinary-home
      // and parent-symlink controls above are still meaningful there.
      if (!existsSync(aliasHome)) continue

      const inside = read({ cwd: join(aliasHome, 'projects', 'repo'), home: actualHome })
      const insideText = inside.injected.map((item) => item.text)
      if (insideText.some((text) => text.includes('PERSONAL-MEMORY'))) {
        throw new Error(
          `${spelling.kind} alias of OS home loaded personal instructions: ${insideText.join(' | ')}`,
        )
      }
      expect(insideText).toEqual([`${spelling.kind} project rules`])

      const outsideHome = join(root, `372-${index}`, `${spelling.homeLeaf}-neighbour`)
      const outsideAlias =
        spelling.kind === 'case'
          ? alternateCaseLeaf(outsideHome)
          : join(root, `372-${index}`, `${spelling.aliasLeaf}-neighbour`)
      const outsideRepo = join(outsideHome, 'repo')
      mkdirSync(outsideRepo, { recursive: true })
      write(join(outsideRepo, 'CLAUDE.md'), `${spelling.kind} outside project rules`)
      if (existsSync(outsideAlias)) {
        expect(
          read({ cwd: join(outsideAlias, 'repo'), home: actualHome }).injected.map(
            (item) => item.text,
          ),
        ).toEqual([`${spelling.kind} outside project rules`])
      }
    }
  })

  it('🔴 …and a symlink in a PARENT of the cwd does not walk around that boundary (170 §3)', () => {
    // ⛔ **168 H4.** `/tmp/home-alias -> $HOME` with a cwd of `/tmp/home-alias/projects/repo`: no
    // directory on the walk is LEXICALLY at or below the home, so the exclusion never fired. The
    // chain reached the alias itself, its `.claude` was a real directory seen through the alias
    // rather than a symlink, the leaf `lstat` and `O_NOFOLLOW` saw a perfectly ordinary file — and
    // the personal memory went into the prompt under a path that named nothing personal.
    //
    // ⚠️ The decoy is a fixture, not the real `~/.claude/CLAUDE.md`. 168 proved this without
    // reading the user's own file and so does this.
    const repo = join(home, 'projects', 'repo')
    mkdirSync(repo, { recursive: true })
    write(join(home, '.claude', 'CLAUDE.md'), 'PERSONAL-MEMORY-BEHIND-THE-ALIAS')
    write(join(home, 'CLAUDE.md'), 'PERSONAL-MEMORY')
    write(join(repo, 'CLAUDE.md'), 'repo rules')
    const alias = join(root, 'home-alias')
    symlinkSync(home, alias)

    const result = read({ cwd: join(alias, 'projects', 'repo') })

    // ⚑ The paired positive: the ordinary repo file at the far end of the alias still loads, so
    // this is a boundary that moved and not a walk that stopped working.
    expect(result.injected.map((i) => i.text)).toEqual(['repo rules'])
    expect(JSON.stringify(result)).not.toContain('PERSONAL-MEMORY')
    expect(composeSystemHint(result.injected) ?? '').not.toContain('PERSONAL-MEMORY')
  })

  it('⚑ …and the alias buys no extra level — its chain is the real path’s chain', () => {
    // The sharper statement of the same rule: an aliased cwd and the directory it really is must
    // produce the same walk. A length comparison alone would pass if both were empty, so the
    // contents are compared after mapping the alias away.
    const alias = join(root, 'home-alias')
    symlinkSync(home, alias)
    const real = join(home, 'projects', 'repo')
    mkdirSync(real, { recursive: true })

    const throughAlias = projectInstructionChain(join(alias, 'projects', 'repo'), home)
    const direct = projectInstructionChain(real, home)

    expect(throughAlias.map((d) => d.replace(alias, home))).toEqual(direct)
    expect(direct.length, 'and neither is empty, or this compares nothing').toBeGreaterThan(0)
  })

  it('…and a session whose cwd IS the home directory reads no project memory at all', () => {
    write(join(home, 'CLAUDE.md'), 'PERSONAL-MEMORY')

    const result = read({ cwd: home })

    expect(result.injected).toEqual([])
    expect(result.note).toContain('personal home')
  })

  it('never climbs past the filesystem root for a cwd outside the home', () => {
    const chain = projectInstructionChain('/a/b', '/somewhere/else')
    expect(chain[0]).toBe(resolve('/a'))
    expect(chain).not.toContain(parse(resolve('/a/b')).root)
  })

  it('an EMPTY file is not an item — nothing to show and nothing to append', () => {
    write(join(cwd, 'CLAUDE.md'), '   \n\n')

    expect(read().injected).toEqual([])
  })
})

/* ------------------------------------------- the reader's rules, and the links it follows */

describe('🔒 the reader refuses what it must', () => {
  /**
   * 🔴 **733 · a LINK is followed, as the CLI follows it** (`731` F-3, R93).
   *
   * Follow a symlinked file and a symlinked `.claude` directory as the CLIs do. Both can
   * redirect an ordinary memory leaf; their target text must be read rather than refused
   * solely for being linked.
   */
  it('🔴 733 · a `CLAUDE.md` that is a LINK is followed — its target is what is appended', () => {
    const target = write(join(root, 'elsewhere.md'), 'FOLLOWED-INTO-THE-PROMPT')
    symlinkSync(target, join(cwd, 'CLAUDE.md'))

    const result = read()

    // ⛔ On `main`: `[{ path: <cwd>/CLAUDE.md, reason: 'symlink' }]`, and nothing appended.
    expect(result.refused).toEqual([])
    expect(result.injected.map((item) => item.path)).toEqual([join(cwd, 'CLAUDE.md')])
    expect(composeSystemHint(result.injected)).toContain('FOLLOWED-INTO-THE-PROMPT')
  })

  it('🔴 733 · …and a `.claude` DIRECTORY that is a link is walked into, as the CLI walks it', () => {
    const elsewhere = join(root, 'elsewhere')
    mkdirSync(elsewhere, { recursive: true })
    write(join(elsewhere, 'CLAUDE.md'), 'FOUND-THROUGH-A-LINKED-DOT-DIRECTORY')
    symlinkSync(elsewhere, join(cwd, '.claude'))

    const result = read()

    expect(result.refused).toEqual([])
    expect(result.injected.map((item) => item.path)).toEqual([join(cwd, '.claude', 'CLAUDE.md')])
    expect(composeSystemHint(result.injected)).toContain('FOUND-THROUGH-A-LINKED-DOT-DIRECTORY')
  })

  it('⚑ THE CONTROL, kept · a LOOP of links is refused — there is no file at the end of it', () => {
    // ⚑ The rule: *"Keep any link rule whose reason is NOT a credential (a loop, a missing target)"*.
    symlinkSync(join(cwd, 'CLAUDE.md'), join(cwd, 'CLAUDE.md'))

    const result = read()

    expect(result.injected).toEqual([])
    expect(result.refused).toEqual([{ path: join(cwd, 'CLAUDE.md'), reason: 'symlink' }])
  })

  it('🔴 733 · a link to NOTHING is still told, now in the words that are true of it (314 §3)', () => {
    // ⚑ The other kept rule: a missing target. ⛔ On `main` both rows said `symlink` — the walk
    // refused every link, and that refusal was also how a person learnt of a broken one. Following
    // must not make it silent, and `brokenMemoryLink` already says it with the target in hand.
    const gone = join(root, 'never-existed.md')
    symlinkSync(gone, join(cwd, 'CLAUDE.md'))
    const nowhere = join(root, 'no-such-directory')
    symlinkSync(nowhere, join(cwd, '.claude'))

    const result = read()

    expect(result.injected).toEqual([])
    expect(result.refused).toEqual([
      { path: join(cwd, 'CLAUDE.md'), reason: 'dangling-link', link: gone },
      { path: join(cwd, '.claude'), reason: 'dangling-link', link: nowhere },
    ])
  })

  it('🔴 733 · a followed link SAYS where it led, on the item itself (170 §2, on the walk)', () => {
    // ⛔ On `main` the link was refused, so there was nothing to disclose; following it silently
    // would put another file's text under this path with nothing on the row to say so.
    const target = write(join(root, 'kept-elsewhere.md'), 'FOLLOWED-AND-SAID')
    symlinkSync(target, join(cwd, 'CLAUDE.md'))

    const [item] = read().injected
    expect(item?.path).toBe(join(cwd, 'CLAUDE.md'))
    expect(item?.link).toBe(realpathSync(target))
  })

  it('⚑ THE CONTROL — a plain file carries no link, though the tmp directory above it is an alias', () => {
    // `tmpdir()` is `/var/folders/…` on macOS and really `/private/var/…`: an aliased PARENT is not
    // a link, which is why the comparison is made through the real directory.
    write(join(cwd, 'CLAUDE.md'), 'A PLAIN FILE')
    const [item] = read().injected
    expect(item?.path).toBe(join(cwd, 'CLAUDE.md'))
    expect(item?.link).toBeUndefined()
  })

  it('🔴 733 · one file reached by TWO names is sent once — `CLAUDE.md -> AGENTS.md` (HO-075 §1)', () => {
    // ⛔ Following links, a repository whose `CLAUDE.md` is a link to its `AGENTS.md` — a common
    // convention — would have the same conventions appended twice. On `main` the link was refused.
    const agents = write(join(cwd, 'AGENTS.md'), 'THE CONVENTIONS, ONCE')
    symlinkSync('AGENTS.md', join(cwd, 'CLAUDE.md'))

    const result = read()
    expect(result.injected.map((item) => item.path)).toEqual([agents])
    expect(result.composed?.split('THE CONVENTIONS, ONCE').length).toBe(2)
    expect(result.refused).toEqual([
      { path: join(cwd, 'CLAUDE.md'), reason: 'same-file', link: realpathSync(agents) },
    ])
  })

  it('⚑ THE CONTROL — two REAL files that say the same thing are both sent (576: no content dedupe)', () => {
    write(join(cwd, 'AGENTS.md'), 'SAID TWICE, ON PURPOSE')
    write(join(cwd, 'CLAUDE.md'), 'SAID TWICE, ON PURPOSE')

    const result = read()
    expect(result.injected.map((item) => item.path)).toEqual([
      join(cwd, 'AGENTS.md'),
      join(cwd, 'CLAUDE.md'),
    ])
    expect(result.refused).toEqual([])
  })

  it('🔴 736 · `733` F-1 — a link that lands in the person’s OWN instructions is FOLLOWED and sent once, as the CLI sends it', () => {
    // ⛔ On `main` (`733`): refused as `personal-home` — a rule of this app's own, at the leaf.
    // ⚑ Measured (`736`'s scratch of the bundled CLI 2.1.281, print mode): a project `CLAUDE.md`
    // that is a link to `~/.claude/CLAUDE.md` or to `~/CLAUDE.md` is SENT, once, as *"Contents of
    // <the project's CLAUDE.md> (project instructions, checked into the codebase)"*. R92: this app
    // follows what the CLI follows.
    const personal = write(join(home, 'CLAUDE.md'), 'PERSONAL-HOME-MEMORY')
    write(join(home, '.claude', 'CLAUDE.md'), 'PERSONAL-DOT-MEMORY')
    symlinkSync(personal, join(cwd, 'CLAUDE.md'))
    symlinkSync(join(home, '.claude'), join(cwd, '.claude'))
    const notes = write(join(home, 'notes', 'project.md'), 'AN ORDINARY FILE UNDER HOME')
    symlinkSync(notes, join(cwd, '..', 'CLAUDE.md'))

    const result = read()
    expect(result.refused).toEqual([])
    expect(result.composed ?? '').toMatch(/PERSONAL-HOME-MEMORY/)
    expect(result.composed ?? '').toMatch(/PERSONAL-DOT-MEMORY/)
    // ⚑ …under the PROJECT's name, as the CLI labels it, and saying where the link led.
    const byPath = new Map(result.injected.map((item) => [item.path, item]))
    expect(byPath.get(join(cwd, 'CLAUDE.md'))?.link).toBe(realpathSync(personal))
    expect(byPath.get(join(cwd, '.claude', 'CLAUDE.md'))?.link).toBe(
      realpathSync(join(home, '.claude', 'CLAUDE.md')),
    )
    // ⚑ THE CONTROL — the walk itself still stops below home (156 §1): home's own `CLAUDE.md`, not
    // reached by a link, is not on it, so it is sent once — through the link — and never twice.
    expect(
      result.injected.filter((item) => item.text.includes('PERSONAL-HOME-MEMORY')),
    ).toHaveLength(1)
  })

  it('⛔ a NON-REGULAR file — a directory where a file should be', () => {
    mkdirSync(join(cwd, 'CLAUDE.md'), { recursive: true })

    const result = read()

    expect(result.injected).toEqual([])
    expect(result.refused).toEqual([{ path: join(cwd, 'CLAUDE.md'), reason: 'not-a-regular-file' }])
  })

  it.skipIf(process.platform === 'win32')(
    '⛔ …and a FIFO, which would otherwise block the launch forever',
    () => {
      // The case that is worse than wrong: a named pipe with no writer blocks on `read`
      // indefinitely, so the session never starts and nothing says why — from a file the agent can
      // create in its own cwd. The refusal comes from the `stat` before anything is opened (and the
      // open is `O_NONBLOCK` besides), which is why this test can run at all.
      execFileSync('mkfifo', [join(cwd, 'CLAUDE.md')])

      const result = read()

      expect(result.injected).toEqual([])
      expect(result.refused).toEqual([
        { path: join(cwd, 'CLAUDE.md'), reason: 'not-a-regular-file' },
      ])
    },
  ) // This fixture requires POSIX mkfifo; Windows named pipes do not occupy this file path.

  it('⛔ an OVERSIZED file is cut at the cap, and the cap is enforced DURING the read', () => {
    // ⚠️ The distinction 158 §1 insists on: a reader that trusted `stat.size` to size a buffer
    // would allocate whatever the file claimed. This one reads in fixed chunks and stops.
    const big = 'x'.repeat(INSTRUCTION_FILE_CAP * 3)
    write(join(cwd, 'CLAUDE.md'), big)

    const result = read()

    const item = result.injected[0]
    expect(item?.truncated).toBe(true)
    expect(item?.bytes).toBe(INSTRUCTION_FILE_CAP)
    expect(item?.text.length).toBe(INSTRUCTION_FILE_CAP)
    // …and what actually went to the model is the cut text, not the file.
    expect(composeSystemHint(result.injected)?.length).toBeLessThan(big.length)
  })

  it('a file that ends exactly ON the cap is NOT reported as truncated', () => {
    // "Cut short" is a warning, and a warning about nothing trains people to ignore it.
    write(join(cwd, 'CLAUDE.md'), 'y'.repeat(INSTRUCTION_FILE_CAP))

    expect(read().injected[0]?.truncated).toBe(false)
  })

  it('⛔ INVALID UTF-8 is refused, not replaced with question marks', () => {
    writeFileSync(join(cwd, 'CLAUDE.md'), Buffer.from([0x68, 0x69, 0xff, 0xfe, 0x0a]))

    const result = read()

    expect(result.injected).toEqual([])
    expect(result.refused).toEqual([{ path: join(cwd, 'CLAUDE.md'), reason: 'not-utf8' }])
  })

  it('a BOM is consumed and never reaches the model', () => {
    writeFileSync(
      join(cwd, 'CLAUDE.md'),
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('be terse')]),
    )

    const text = read().injected[0]?.text

    expect(text).toBe('be terse')
    expect(text?.charCodeAt(0)).not.toBe(0xfeff)
  })

  it('a multi-byte character split by the cap does not fail the whole file', () => {
    // The cap lands mid-sequence on purpose. Refusing here would reject a valid file for the
    // truncation's own sake — the trailing partial sequence is dropped instead.
    const path = join(cwd, 'CLAUDE.md')
    writeFileSync(path, '€'.repeat(100))

    const result = readInstructionFile(path, 10) // 10 bytes = three 3-byte € plus one stray byte

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.text).toBe('€€€')
      expect(result.truncated).toBe(true)
    }
  })

  it('an absent file is ABSENT, and an unreadable one is refused — never the same answer', () => {
    expect(readInstructionFile(join(cwd, 'nope.md'))).toEqual({ ok: false, reason: 'absent' })

    const walled = join(root, 'walled')
    mkdirSync(walled, { recursive: true })
    const path = write(join(walled, 'CLAUDE.md'), 'secret')
    chmodSync(path, 0o000)
    try {
      // Root can read anything, so this assertion is only meaningful unprivileged; either way the
      // answer must not be `absent`, which is the distinction under test.
      const result = readInstructionFile(path)
      expect(result.ok ? 'read-it' : result.reason).not.toBe('absent')
    } finally {
      chmodSync(path, 0o600)
    }
  })
})

/* ------------------------------------------------------------- the composed text */

describe('the agent’s own memory', () => {
  /** The runtime's derivation, used so the test cannot pass by agreeing with a copy of itself. */
  const memoryIndex = (): string => claudeAutoMemoryIndex(providerHome)

  it('🔴 the drawer still finds it after 166 moved it — and finds it from ANY working directory', () => {
    // ⛔ §3: moving the directory must not break the surface 165 built. The reader takes no cwd at
    // all now, so this asserts the consequence rather than the signature: one memory, read from two
    // different projects under the same profile, which is the ticket's middle row seen from the UI.
    write(memoryIndex(), '- [Codename](codename.md) — BROBOT-CANARY')

    const otherProject = join(root, 'other-project')
    mkdirSync(otherProject, { recursive: true })
    const here = read()
    const elsewhere = read({ cwd: otherProject })

    expect(here.agentMemory[0]?.path).toBe(join(providerHome, 'memory', 'MEMORY.md'))
    expect(here.agentMemory[0]?.text).toContain('BROBOT-CANARY')
    // ⚑ The same file, the same text, from a second project. Before 166 this was `null`.
    expect(elsewhere.agentMemory[0]?.path).toBe(here.agentMemory[0]?.path)
    expect(elsewhere.agentMemory[0]?.text).toContain('BROBOT-CANARY')
    // …and nothing about the session leaked into the path it reports.
    expect(here.agentMemory[0]?.path).not.toContain('projects')
  })

  it('shows the instruction file that was read', () => {
    // Display this provider-injected hint in the conversation even though the person did not
    // choose it. Provider ownership does not make the appended text less important to
    // disclose.
    write(memoryIndex(), '- [Project codename](codename.md) — the internal name is BROBOT-CANARY')

    const result = read()

    expect(result.agentMemory[0]?.kind).toBe('agent-memory')
    expect(result.agentMemory[0]?.path).toBe(memoryIndex())
    expect(result.agentMemory[0]?.text).toContain('BROBOT-CANARY')
    expect(result.agentMemory[0]?.bytes).toBeGreaterThan(0)
    // ⚑ 317 §2.2 · and it says the model was GIVEN this, which for Claude's index it was: 312
    // watched a real child answer from it with no tool call.
    expect(result.agentMemory[0]?.reach).toBe('prompt')
  })

  it('🔴 …and is NOT appended — the provider already sent it, and twice is a lie about the prompt', () => {
    // ⛔ The assertion this whole design turns on. Putting the memory in `injected` would double it
    // in the prompt AND claim BroBot chose to send it. It is read for display only.
    write(memoryIndex(), 'remembered: BROBOT-CANARY')
    write(join(providerHome, 'CLAUDE.md'), 'I am the developer profile.')

    const result = read()

    expect(result.injected.map((i) => i.kind)).not.toContain('agent-memory')
    expect(composeSystemHint(result.injected) ?? '').not.toContain('BROBOT-CANARY')
    // …while the thing we DO append is still appended, so this is a distinction and not a deletion.
    expect(composeSystemHint(result.injected)).toContain('I am the developer profile.')
  })

  it('⚠️ …and an empty index is the same as none — a heading over no text is not a disclosure', () => {
    write(memoryIndex(), '   \n\n')
    expect(read().agentMemory).toEqual([])
  })

  it('🔴 a SYMLINKED index is FOLLOWED and SHOWN — and since `733` a project file is too (170 §2)', () => {
    // ⛔ **168 H3, and the contrast is the whole finding.** The pinned CLI loads this file with
    // `stat`, not `lstat`, so the target's text is in the model's system prompt before any BroBot
    // code runs. Refusing it here removed the row from the drawer and removed NOTHING from the
    // prompt — no visibility and no protection, which is worse than either.
    //
    // 🔴 **733 · the other half of this test was the contrast, and the contrast is gone.** The file
    // BroBot APPENDS was refused here — the refusal was what stopped this app putting the target in
    // the prompt, for the credential it might be. R93 removed that reason; the CLI follows both.
    const elsewhere = write(join(root, 'elsewhere.md'), 'REMEMBERED-FROM-SOMEWHERE-ELSE')
    mkdirSync(join(memoryIndex(), '..'), { recursive: true })
    symlinkSync(elsewhere, memoryIndex())
    const linked = write(join(root, 'linked.md'), 'FOLLOWED-INTO-THE-PROMPT')
    symlinkSync(linked, join(cwd, 'CLAUDE.md'))

    const result = read()

    // Followed, shown, and the redirection stated — the user can see where the text really is.
    expect(result.agentMemory[0]?.text).toContain('REMEMBERED-FROM-SOMEWHERE-ELSE')
    expect(result.agentMemory[0]?.path).toBe(memoryIndex())
    expect(result.agentMemory[0]?.link).toBe(realpathSync(elsewhere))
    // …and NOT as a refusal: a source that reached the model is not an absence.
    expect(result.refused.map((r) => r.path)).not.toContain(memoryIndex())

    // ⛔ On `main` the appended file was refused, named, and its text reached nothing.
    expect(result.refused).toEqual([])
    expect(result.injected.map((item) => item.path)).toEqual([join(cwd, 'CLAUDE.md')])
    expect(composeSystemHint(result.injected) ?? '').toContain('FOLLOWED-INTO-THE-PROMPT')
  })

  it('⛔ a source it DECLINES is a row with a reason — silence was the defect (170 §2)', () => {
    // `readAgentMemory` collapsed every read failure to `null`, so a `MEMORY.md` the provider had
    // loaded and BroBot could not read showed as a session with no memory at all. Every non-absent
    // failure is now a refused row, exactly like every file on the project chain.
    writeFileSync(write(memoryIndex(), ''), Buffer.from([0x68, 0x69, 0xff, 0xfe, 0x0a]))

    const result = read()

    expect(result.agentMemory).toEqual([])
    expect(result.refused).toContainEqual({ path: memoryIndex(), reason: 'not-utf8' })
  })

  it('⛔ …and a DIRECTORY where the index should be says so too', () => {
    mkdirSync(memoryIndex(), { recursive: true })

    expect(read().refused).toContainEqual({
      path: memoryIndex(),
      reason: 'not-a-regular-file',
    })
  })

  it.skipIf(process.platform === 'win32')(
    '🔒 a link to a FIFO is still refused — following relaxed one question, not the reader',
    () => {
      // ⚠️ The guard that matters most on this path: a named pipe with no writer blocks on `read`
      // forever, so the session never starts and nothing says why. `stat` follows the link and the
      // regular-file test still runs BEFORE anything is opened, which is why this test terminates.
      const fifo = join(root, 'pipe')
      execFileSync('mkfifo', [fifo])
      mkdirSync(join(memoryIndex(), '..'), { recursive: true })
      symlinkSync(fifo, memoryIndex())

      const result = read()

      expect(result.agentMemory).toEqual([])
      expect(result.refused).toContainEqual({ path: memoryIndex(), reason: 'not-a-regular-file' })
    },
  ) // This fixture requires POSIX mkfifo; ordinary link checks still run on Windows.

  /**
   * 🔴 **This test used to assert the opposite, and 314 §3 is the reversal.**
   *
   * ⛔ **What stood here:** *"a DANGLING link is ABSENT, not refused — nothing reached the model
   * either … the provider's own `stat` fails the same way, so there is no source to report."* Every
   * clause of that is true about the PROMPT and none of it is true about the PANEL.
   *
   * A Claude child can follow `memory/MEMORY.md` outside its provider home and answer from
   * the target. If the target is in `/private/tmp`, reboot can remove it and leave a dangling
   * link. `link` discloses a readable target; the ENOENT case must also explain the loss
   * instead of becoming a silent `absent` row.
   *
   * ⚠️ **"Nothing reached the model" is exactly when a user needs telling.** The old row's reasoning
   * would be right for a path that was never there; it is wrong for a link, because a link is
   * somebody's statement that something IS there.
   */
  it('🔴 a DANGLING link is DISCLOSED — absent is silent, a broken link is not (314 §3)', () => {
    mkdirSync(join(memoryIndex(), '..'), { recursive: true })
    symlinkSync(join(root, 'never-existed.md'), memoryIndex())

    const result = read()

    expect(result.agentMemory).toEqual([])
    expect(result.refused).toEqual([
      { path: memoryIndex(), reason: 'dangling-link', link: join(root, 'never-existed.md') },
    ])
  })

  it('⛔ …and the `memory/` DIRECTORY being the broken link is disclosed too', () => {
    // ⚠️ **The leaf cannot be `lstat`ed at all in this shape** — there is no path to it — so a check
    // that only looked at the index would be silent about the wider of the two failures. 170's
    // `link` field already covered both; this covers both.
    symlinkSync(join(root, 'no-such-dir'), join(memoryIndex(), '..'))

    const result = read()

    expect(result.agentMemory).toEqual([])
    expect(result.refused).toEqual([
      {
        path: join(memoryIndex(), '..'),
        reason: 'dangling-link',
        link: join(root, 'no-such-dir'),
      },
    ])
  })

  it('⚑ …and a memory DIRECTORY with no index yet is silent too — it is not a link', () => {
    // ⛔ **The state right after the agent's first write creates the directory and before it writes
    // the index**, and the control that keeps the check narrow: the row is about a LINK, not about
    // anything missing under `memory/`. A check that fired on an ordinary directory would put a
    // warning on every profile that has started remembering.
    mkdirSync(join(memoryIndex(), '..'), { recursive: true })

    expect(read().refused).toEqual([])
    expect(read().agentMemory).toEqual([])
  })

  it('🔴 …and a WORKING `memory/` link with no index yet is silent — a redirect is not a loss', () => {
    // ⛔ **Found reviewing 314's own diff, not by a report.** Somebody may point `memory/` at a real
    // directory on another disk on purpose; before the agent writes its first index there is no
    // `MEMORY.md` at the far end, and the leaf cannot be `lstat`ed. A check that asked only *is this
    // a symlink* answered yes and told them their memory was gone. The question is whether the link
    // leads ANYWHERE.
    const elsewhere = join(root, 'memory-on-another-disk')
    mkdirSync(elsewhere, { recursive: true })
    mkdirSync(join(memoryIndex(), '..', '..'), { recursive: true })
    symlinkSync(elsewhere, join(memoryIndex(), '..'))

    expect(read().refused).toEqual([])
    expect(read().agentMemory).toEqual([])
    // …and the paired positive: the SAME link, once its target is gone, is disclosed (193).
    rmSync(elsewhere, { recursive: true, force: true })
    expect(read().refused).toEqual([
      { path: join(memoryIndex(), '..'), reason: 'dangling-link', link: elsewhere },
    ])
  })

  it('⚑ an ORDINARY index reports no link — the disclosure is not decoration', () => {
    // ⚠️ The trap this pins: on macOS the provider home really lives under `/private/var/folders/…`
    // while every path here is spelled `/var/folders/…`. Comparing the file's real path against
    // anything but the SAME derivation would mark every ordinary session as redirected.
    write(memoryIndex(), 'remembered: BROBOT-CANARY')

    const result = read()

    expect(result.agentMemory[0]?.text).toContain('BROBOT-CANARY')
    expect(result.agentMemory[0]?.link).toBeUndefined()
    expect(result.refused).toEqual([])
  })

  it('⛔ does not spend the APPEND budget — this text is not appended', () => {
    // The total cap bounds what goes into the prompt from us. Charging it for a file the provider
    // sends would silently shrink the profile and project memory that we do append.
    write(memoryIndex(), 'x'.repeat(200 * 1024))
    write(join(providerHome, 'CLAUDE.md'), 'I am the developer profile.')
    write(join(cwd, 'CLAUDE.md'), 'be terse in this repo')

    const result = read()

    expect(result.injected.map((i) => i.kind)).toEqual(['profile-memory', 'project-memory'])
    expect(composeSystemHint(result.injected)).toContain('be terse in this repo')
  })

  /**
   * 🔴 **This test used to assert that Codex has no memory, and 317 is the reversal.**
   *
   * ⛔ **What stood here:** *"is not read for Codex, which has no agent-written memory at this pin
   * (165 §4)"*, asserting `agentMemory` was `null` for a Codex session. It was measured, it was
   * true, and **314 made it false** by switching `[features] memories` and `[memories]
   * dedicated_tools` on for every Codex profile.
   *
   * ⚠️ **The half that survives is the one this keeps**: a Codex session must not be handed
   * CLAUDE's memory index. `claudeAutoMemoryIndex` is a fact about a different provider's directory
   * scheme, and reading it for Codex would put another agent's memory on this panel.
   */
  it('🔴 does not read CLAUDE’s index for a Codex session — a different provider, a different store', () => {
    write(memoryIndex(), 'remembered: BROBOT-CANARY')

    const result = read({ provider: 'codex' })

    expect(JSON.stringify(result)).not.toContain('BROBOT-CANARY')
    expect(result.agentMemory).toEqual([])
  })
})

/* --------------------------- what a CODEX profile remembers (317, from 314's gates) */
