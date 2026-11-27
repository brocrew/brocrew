import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

const script = fileURLToPath(new URL('../../../scripts/retire-landed-gates.mjs', import.meta.url))
const holds = readFileSync(
  new URL('../../../scripts/retained-gate-heads.txt', import.meta.url),
  'utf8',
)
  .trim()
  .split(/\r?\n/)

it('retires landed gates at once and other branches whose work main holds once their ref has settled, and nothing fresh, unknown or taken out again', async () => {
  const root = mkdtempSync(join(tmpdir(), 'landed-gates-'))
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 'BroCrew',
    GIT_AUTHOR_EMAIL: '343827643+brocrew@users.noreply.github.com',
    GIT_COMMITTER_NAME: 'BroCrew',
    GIT_COMMITTER_EMAIL: '343827643+brocrew@users.noreply.github.com',
  }
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], {
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  const source = join(root, 'source')
  const origin = join(root, 'origin.git')
  const copy = join(root, 'copy')
  let before = ''
  let after = ''
  // GitHub's activity log, as far as this job reads it: each ref's newest entry. By default it is a
  // push that left the ref at its current tip; `other` is an entry for some other tip.
  const settledAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
  const justNow = new Date().toISOString()
  const newest = new Map<string, { at: string; type?: string; other?: true }>([
    ['carry/squashed', { at: settledAt }],
    // An old commit pushed again as a new ref a moment ago: the ref is fresh, whatever the commit.
    ['carry/fresh', { at: justNow }],
    ['gate/prepare-marker', { at: justNow }],
    ['carry/late', { at: settledAt }],
    // Settled, but only a point in main's history: no work of its own to retire.
    ['carry/at-main', { at: settledAt }],
    // Settled entries that say nothing about the ref as it is now.
    ['carry/stale-entry', { at: settledAt, other: true }],
    ['carry/deletion-entry', { at: settledAt, type: 'branch_deletion' }],
  ])
  const api = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const ref = url.searchParams.get('ref') ?? ''
    if (url.pathname !== '/repos/brocrew/brocrew/activity' || ref === 'refs/heads/carry/api-down')
      return response.writeHead(500).end()
    const entry = newest.get(ref.replace(/^refs\/heads\//, ''))
    const tip = entry?.other ? before : git(origin, 'rev-parse', ref)
    const rows = entry && [
      { ref, timestamp: entry.at, activity_type: entry.type ?? 'push', after: tip },
    ]
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify(rows ?? []))
  })
  await new Promise<void>((done) => api.listen(0, '127.0.0.1', done))
  const job = {
    ...env,
    GITHUB_API_URL: `http://127.0.0.1:${String((api.address() as AddressInfo).port)}`,
    GITHUB_REPOSITORY: 'brocrew/brocrew',
  }
  const retire = async (cwd: string): Promise<string> =>
    (await promisify(execFile)(process.execPath, [script, before, after], { cwd, env: job })).stdout
  mkdirSync(source)
  try {
    git(source, 'init', '-b', 'main')
    const commit = (text: string): string => {
      writeFileSync(join(source, 'file'), text)
      git(source, 'add', 'file')
      git(source, 'commit', '-m', text)
      return git(source, 'rev-parse', 'HEAD')
    }
    before = commit('before')
    after = commit('after')
    const unlanded = commit('unlanded')
    const on = (tree: string, parent: string, message: string): string =>
      git(source, 'commit-tree', tree, '-p', parent, '-m', message)
    // The same change as `after`, made on its own commit: what a squash landing leaves behind.
    const squashed = on(`${after}^{tree}`, before, 'squashed')
    // The same change again on other refs: a copy, a gate cut with its own marker commit, a branch
    // the activity log has no record of, and one it cannot be asked about.
    const copied = on(`${after}^{tree}`, before, 'copied')
    const marker = on(`${after}^{tree}`, after, 'marker')
    const unrecorded = on(`${after}^{tree}`, before, 'unrecorded')
    const unasked = on(`${after}^{tree}`, before, 'unasked')
    const stale = on(`${after}^{tree}`, before, 'stale')
    const deleted = on(`${after}^{tree}`, before, 'deleted')
    git(root, 'init', '--bare', '--initial-branch=main', origin)
    git(source, 'remote', 'add', 'origin', origin)
    const tips = new Map([
      ['main', after],
      ['gate/prepare-new', after],
      ['gate/prepare-old', before],
      ['gate/prepare-unlanded', unlanded],
      ['gate/prepare-moved', after],
      ['gate/prepare-absent', after],
      ['source/live', after],
      ['release/shipped', after],
      ['recover/pin', after],
      ['carry/squashed', squashed],
      ['gate/prepare-marker', marker],
      ['carry/fresh', copied],
      ['carry/at-main', after],
      ['carry/no-record', unrecorded],
      ['carry/api-down', unasked],
      ['carry/stale-entry', stale],
      ['carry/deletion-entry', deleted],
      ...holds.map((branch): [string, string] => [branch, after]),
    ])
    git(
      source,
      'push',
      'origin',
      ...[...tips].map(([branch, tip]) => `${tip}:refs/heads/${branch}`),
    )
    git(source, 'tag', 'keep-tag', after)
    git(source, 'push', 'origin', 'refs/tags/keep-tag')
    git(root, 'clone', origin, copy)
    git(origin, 'update-ref', 'refs/heads/gate/prepare-moved', unlanded, after)
    git(origin, 'update-ref', '-d', 'refs/heads/gate/prepare-absent', after)
    const output = await retire(copy)
    expect(output).toContain(`Retired gate/prepare-new ${after}`)
    expect(output).toContain(`Retired carry/squashed ${squashed}`)
    expect(output).toContain(`Pushed within the hour, kept carry/fresh ${copied}`)
    expect(output).toContain(`Pushed within the hour, kept gate/prepare-marker ${marker}`)
    expect(output).toContain(`No push time, kept carry/no-record ${unrecorded}`)
    expect(output).toContain(`No push time, kept carry/api-down ${unasked}`)
    expect(output).toContain(`No push time, kept carry/stale-entry ${stale}`)
    expect(output).toContain(`No push time, kept carry/deletion-entry ${deleted}`)
    expect(output).toContain(`Moved, kept gate/prepare-moved ${unlanded}`)
    expect(output).toContain('Already absent gate/prepare-absent')
    const remaining = new Map(
      git(origin, 'for-each-ref', '--format=%(refname:strip=2) %(objectname)', 'refs/heads')
        .split('\n')
        .map((line): [string, string] => {
          const [branch, tip] = line.split(' ')
          return [branch!, tip!]
        }),
    )
    tips.delete('gate/prepare-new')
    tips.delete('carry/squashed')
    tips.delete('gate/prepare-absent')
    tips.set('gate/prepare-moved', unlanded)
    expect(remaining).toEqual(tips)
    expect(holds).toHaveLength(18)
    expect(git(origin, 'rev-parse', 'refs/tags/keep-tag')).toBe(after)

    // Main reverts the change after the job's scan read it: the re-check before the deletion sees
    // the revert, and the settled squash, now the only place its work is, stays.
    const lateSquash = on(`${after}^{tree}`, before, 'late')
    git(source, 'push', 'origin', `${lateSquash}:refs/heads/carry/late`)
    git(copy, 'fetch', '--prune', 'origin')
    const reverted = on(`${before}^{tree}`, after, 'revert')
    git(source, 'push', '-f', 'origin', `${reverted}:refs/heads/main`)
    const late = await retire(copy)
    expect(late).toContain(`Main moved, kept carry/late ${lateSquash}`)
    expect(late).not.toContain('Retired')
    expect(git(origin, 'rev-parse', 'refs/heads/carry/late')).toBe(lateSquash)
  } finally {
    api.close()
    rmSync(root, { recursive: true, force: true })
  }
})
