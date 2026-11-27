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
const heads = git(
  'for-each-ref',
  '--format=%(objectname) %(refname:strip=3)',
  'refs/remotes/origin',
)
/** Main as it stands while this job runs: a later push may have taken the work out again. */
const mainNow = git('rev-parse', 'refs/remotes/origin/main')
/** `git` for a question whose "no" is exit status 1. */
const asks = (...args) => {
  try {
    return git(...args)
  } catch (error) {
    if (error.status === 1) return null
    throw error
  }
}
/**
 * The push could have carried this branch's work: the tip is a commit the push landed, or the
 * branch forked from main as it stood before the push. A branch cut from the new main, such as a
 * gate with its own marker commit, carried nothing to it.
 */
const carriedBy = (tip) => {
  if (asks('merge-base', '--is-ancestor', tip, after) !== null) return true
  const fork = asks('merge-base', tip, after)
  return fork !== null && asks('merge-base', '--is-ancestor', fork, before) !== null
}
/** A branch's work is in `commit` when merging it there changes nothing: landed as is or squashed. */
const holds = (commit, tip) =>
  asks('merge-tree', '--write-tree', commit, tip) === git('rev-parse', `${commit}^{tree}`)

console.log(`Landing range ${before}..${after}`)
for (const line of heads.split('\n').filter(Boolean)) {
  const [tip, branch] = line.split(' ')
  if (KEPT_KINDS.test(branch) || held.has(branch)) continue
  if (!carriedBy(tip) || !holds(after, tip) || holds(before, tip) || !holds(mainNow, tip)) continue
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
