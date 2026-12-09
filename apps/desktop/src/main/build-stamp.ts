/**
 * Called from electron.vite.config.ts when the config loads, and the result is baked in via
 * `define`, so it describes the packaged build and changes no tracked file.
 * `dev` and `unknown` are spelled here because that config loader cannot resolve
 * @brobot2/shared; build-identity.test.ts checks them against BUILD_IS_DEV/BUILD_IS_UNRECORDED.
 */
import { execFileSync } from 'node:child_process'

/** Generous so that a heavily loaded machine does not turn a clean build into `unknown`. */
const GIT_TIMEOUT_MS = 30_000

const SHORT_SHA = 7

/** `dirty` is a separate field so consumers never derive it from `id`. */
export type BuildStamp = {
  /** A short sha, or `dev` / `unknown`. */
  id: string
  /** The full sha, or `''` when no commit describes this build. Never `undefined`. */
  commit: string
  /**
   * True when tracked files were modified at build time, so the sha does not fully describe the
   * build.
   */
  dirty: boolean
}

/** `null` means no commit is known: git could not be asked, or it named no commit. */
export type GitFacts = { commit: string; dirty: boolean } | null

/**
 * Empty `git status` output means clean, not unknown. Only tracked files count: the repo always
 * has untracked ones, so `dirty` can miss a new file the build still packages.
 */
export function readGitFacts(exec = execFileSync): GitFacts {
  const git = (args: string[]): string =>
    String(
      exec('git', args, {
        // Uses the inherited cwd: electron-vite build (under apps/desktop) and the tests (at the
        // repo root) both run inside this checkout.
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: GIT_TIMEOUT_MS,
      }),
    )
  try {
    const commit = git(['rev-parse', 'HEAD']).trim()
    // Output that is not a 40-hex sha, such as an empty repo or a warning, counts as no commit.
    if (!/^[0-9a-f]{40}$/.test(commit)) return null
    return {
      commit,
      dirty: git(['status', '--porcelain', '--untracked-files=no']).trim().length > 0,
    }
  } catch {
    return null
  }
}

/**
 * `serve` returns `dev` without reading git, because the dev server hot-reloads and a commit
 * read at startup would go stale.
 */
export function describeBuild(
  command: 'build' | 'serve',
  read: () => GitFacts = readGitFacts,
): BuildStamp {
  if (command === 'serve') return { id: 'dev', commit: '', dirty: false }
  const facts = read()
  if (facts === null) return { id: 'unknown', commit: '', dirty: false }
  return { id: facts.commit.slice(0, SHORT_SHA), commit: facts.commit, dirty: facts.dirty }
}

/**
 * The develop branch combines dev, prompts and ui, and a conflicting branch can be left out, so a
 * build of develop records each branch's tip and whether it is in HEAD's history. A missing branch
 * also records what it conflicts with (merge-tree, which leaves the working tree alone). Anything
 * git will not answer is null, and a build never fails because of it.
 */
const COMBINED_BRANCH = 'develop'
/** The branches merged into develop, in merge order. */
const COMBINED_FROM = ['dev', 'prompts', 'ui'] as const

/**
 * One branch of a combined build: held at its tip; held at an older commit of it (it moved after it
 * was merged in); or left out, and why if that can be told.
 */
export type BuildBranch =
  | { readonly name: string; readonly tip: string; readonly held: true }
  | {
      readonly name: string
      readonly tip: string
      readonly held: 'older'
      /** The newest commit of it this build holds. */
      readonly holdsUpTo: string
      /** How many of its commits are newer than that. */
      readonly behind: number
    }
  | {
      readonly name: string
      readonly tip: string
      readonly held: false
      /** The held branches its tip conflicts with; `[]` when none does; `null` when not known. */
      readonly conflictsWith: readonly string[] | null
      /** Whether its tip conflicts with this build as a whole; `null` when not known. */
      readonly conflictsWithBuild: boolean | null
    }

type Exec = typeof execFileSync

/** `true`/`false` for a git command whose exit 0/1 is the answer; anything else throws. */
function yesOrNo(exec: Exec, args: string[]): boolean {
  try {
    exec('git', args, { stdio: 'ignore', timeout: GIT_TIMEOUT_MS })
    return true
  } catch (error) {
    if ((error as { status?: unknown }).status === 1) return false
    throw error
  }
}

/**
 * True when the two commits conflict, checked with merge-tree, which writes objects but leaves the
 * working tree and index untouched; null when git would not say.
 */
function conflicts(exec: Exec, one: string, other: string): boolean | null {
  try {
    return !yesOrNo(exec, [
      'merge-tree',
      '--write-tree',
      '--no-messages',
      '--name-only',
      one,
      other,
    ])
  } catch {
    return null
  }
}

/**
 * The branches a build of {@link COMBINED_BRANCH} holds and leaves out — `null` for any other build,
 * or when git could not be asked.
 */
export function readBuildBranches(exec: Exec = execFileSync): readonly BuildBranch[] | null {
  const git = (args: string[]): string =>
    String(
      exec('git', args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: GIT_TIMEOUT_MS,
      }),
    ).trim()
  try {
    if (git(['symbolic-ref', '--quiet', '--short', 'HEAD']) !== COMBINED_BRANCH) return null
    const tips: { name: string; tip: string }[] = []
    for (const name of COMBINED_FROM) {
      let tip: string
      try {
        tip = git(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])
      } catch {
        continue // no such branch here: nothing to hold or leave out
      }
      if (/^[0-9a-f]{40}$/.test(tip)) tips.push({ name, tip })
    }
    const held = new Set(
      tips
        .filter((one) => yesOrNo(exec, ['merge-base', '--is-ancestor', one.tip, 'HEAD']))
        .map((one) => one.name),
    )
    return tips.map(({ name, tip }): BuildBranch => {
      const short = tip.slice(0, SHORT_SHA)
      if (held.has(name)) return { name, tip: short, held: true }
      const others = tips.filter((one) => held.has(one.name))
      // If its merge-base with HEAD lies on no other held branch, it was merged in at an older tip:
      // some of its commits are here and the newer ones are not.
      const shared = git(['merge-base', 'HEAD', tip])
      if (
        /^[0-9a-f]{40}$/.test(shared) &&
        !others.some((one) => yesOrNo(exec, ['merge-base', '--is-ancestor', shared, one.tip]))
      ) {
        const behind = Number(git(['rev-list', '--count', `HEAD..${tip}`]))
        if (Number.isInteger(behind)) {
          return { name, tip: short, held: 'older', holdsUpTo: shared.slice(0, SHORT_SHA), behind }
        }
      }
      const against = others.map((one) => ({ ...one, clash: conflicts(exec, one.tip, tip) }))
      return {
        name,
        tip: short,
        held: false,
        conflictsWith: against.some((one) => one.clash === null)
          ? null
          : against.filter((one) => one.clash === true).map((one) => one.name),
        conflictsWithBuild: conflicts(exec, 'HEAD', tip),
      }
    })
  } catch {
    return null
  }
}
