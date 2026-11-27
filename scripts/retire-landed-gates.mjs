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
/** A branch's work is in `commit` when merging it there changes nothing: landed as is or squashed. */
const holds = (commit, tip) => {
  try {
    const tree = git('merge-tree', '--write-tree', '--allow-unrelated-histories', commit, tip)
    return tree === git('rev-parse', `${commit}^{tree}`)
  } catch (error) {
    if (error.status === 1) return false
    throw error
  }
}

console.log(`Landing range ${before}..${after}`)
for (const line of heads.split('\n').filter(Boolean)) {
  const [tip, branch] = line.split(' ')
  if (KEPT_KINDS.test(branch) || held.has(branch)) continue
  if (!holds(after, tip) || holds(before, tip)) continue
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
