import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const [before, after] = process.argv.slice(2)
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
git('cat-file', '-e', `${before}^{commit}`)
git('cat-file', '-e', `${after}^{commit}`)
git('merge-base', '--is-ancestor', before, after)
const held = new Set(
  readFileSync(new URL('./retained-gate-heads.txt', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/),
)
/** Long-lived kinds this workflow never retires, whatever main holds. */
const KEPT_KINDS = /^(HEAD$|main$|release\/|source\/|recover\/)/
/** A branch younger than this may still be in use (a running gate, a fresh copy): leave it. */
const SETTLED_SECONDS = 60 * 60
const heads = git(
  'for-each-ref',
  '--format=%(objectname) %(committerdate:unix) %(refname:strip=3)',
  'refs/remotes/origin',
)
/** `git` for a question whose "no" is exit status 1. */
const asks = (...args) => {
  try {
    return git(...args)
  } catch (error) {
    if (error.status === 1) return null
    throw error
  }
}
const contains = (commit, tip) => asks('merge-base', '--is-ancestor', tip, commit) !== null
/** Main as it stands now, read again before each deletion: a later push may take work out. */
const mainNow = () => {
  git('fetch', '--no-tags', '--quiet', 'origin', '+refs/heads/main:refs/remotes/origin/main')
  return git('rev-parse', 'refs/remotes/origin/main')
}
/** A branch's work is in `commit` when merging it there changes nothing: landed as is or squashed. */
const holds = (commit, tip) =>
  asks('merge-base', tip, commit) !== null &&
  asks('merge-tree', '--write-tree', commit, tip) === git('rev-parse', `${commit}^{tree}`)
/** A gate head this push landed as is: retired at once, as this workflow always did. */
const landedGate = (branch, tip) =>
  branch.startsWith('gate/prepare-') && contains(after, tip) && !contains(before, tip)
/**
 * Any other branch whose own work main holds, once it has settled. A branch that is only a point in
 * main's history, such as a fresh ref at a main commit, has no work of its own and is left alone.
 */
const landedWork = (tip, committedAt, main) =>
  Date.now() / 1000 - Number(committedAt) >= SETTLED_SECONDS &&
  !contains(main, tip) &&
  holds(main, tip)

console.log(`Landing range ${before}..${after}`)
const scanned = git('rev-parse', 'refs/remotes/origin/main')
for (const line of heads.split('\n').filter(Boolean)) {
  const [tip, committedAt, branch] = line.split(' ')
  if (KEPT_KINDS.test(branch) || held.has(branch)) continue
  const gate = landedGate(branch, tip)
  if (!gate && !landedWork(tip, committedAt, scanned)) continue
  // The re-check, right before this deletion: main may have moved since the scan.
  if (!gate && !landedWork(tip, committedAt, mainNow())) {
    console.log(`Main moved, kept ${branch} ${tip}`)
    continue
  }
  const ref = `refs/heads/${branch}`
  try {
    git('push', '--porcelain', `--force-with-lease=${ref}:${tip}`, 'origin', `:${ref}`)
    console.log(`Retired ${branch} ${tip}`)
  } catch (error) {
    const current = git('ls-remote', '--heads', 'origin', ref).split(/\s/)[0]
    if (current === tip) throw error
    console.log(`${current ? 'Moved, kept' : 'Already absent'} ${branch} ${current}`)
  }
}
