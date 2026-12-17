import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import builderTools from '../../apps/desktop/build/builder-tools.mjs'

// release.yml's recovery draft step, run against a `gh` that answers as GitHub does. The job runs
// on Linux and the fake `gh` is a POSIX script, so these cases skip on Windows.

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const jobs = builderTools.loadYaml(
  readFileSync(join(repo, '.github/workflows/release.yml'), 'utf8'),
).jobs
const SOURCE = 'a'.repeat(40)
const TAG_OBJECT = 'b'.repeat(40)

// It logs each call. The git data endpoints answer from GH_ANSWERS; the commits endpoint refuses
// a `tags/…` ref. A release list holds no earlier draft, and a created draft is found by its id.
const FAKE_GH = `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs')
const args = process.argv.slice(2)
appendFileSync(process.env.GH_CALLS, JSON.stringify(args) + '\\n')
const line = args.join(' ')
const answers = JSON.parse(readFileSync(process.env.GH_ANSWERS, 'utf8'))
if (answers[line] !== undefined) process.stdout.write(answers[line])
else if (line.startsWith('release create')) process.exit(0)
else {
  process.stderr.write('gh: No commit found for SHA (HTTP 422)\\n')
  process.exit(1)
}
`

const itOnPosix = it.skipIf(process.platform === 'win32')
const roots = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** Runs the step with a tag that points at `tagged`, annotated or not; its status and calls. */
function draft({ tagged = SOURCE, annotated = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'recovery-draft-'))
  roots.push(root)
  writeFileSync(join(root, 'gh'), FAKE_GH, { mode: 0o755 })
  // The step runs the repository's own scripts from its working folder, which it also writes to.
  mkdirSync(join(root, 'scripts'))
  for (const name of ['beta-release.mjs', 'tag-commit.mjs']) {
    copyFileSync(join(repo, 'scripts', name), join(root, 'scripts', name))
  }
  const releases = 'api --paginate repos/brocrew/brocrew/releases --jq'
  const draftsOnly = `${releases} .[] | select(.draft and .tag_name == "v0.2.71") | .id`
  const everyone = `${releases} .[] | select(.tag_name == "v0.2.71") | .draft`
  writeFileSync(
    join(root, 'answers.json'),
    JSON.stringify({
      'api repos/brocrew/brocrew/git/ref/tags/v0.2.71': JSON.stringify({
        object: annotated ? { type: 'tag', sha: TAG_OBJECT } : { type: 'commit', sha: tagged },
      }),
      [`api repos/brocrew/brocrew/git/tags/${TAG_OBJECT}`]: JSON.stringify({
        object: { type: 'commit', sha: tagged },
      }),
      'release view --repo brocrew/brocrew --json tagName --jq .tagName': 'v0.2.55\n',
      [everyone]: '',
      [draftsOnly]: '777\n',
      'api repos/brocrew/brocrew/releases/777 --jq [.assets[] | {id, name, size}] | tojson': '[]\n',
    }),
  )
  const env = {
    ...process.env,
    PATH: `${root}:${process.env.PATH}`,
    GH_CALLS: join(root, 'calls'),
    GH_ANSWERS: join(root, 'answers.json'),
    GITHUB_OUTPUT: join(root, 'output'),
    GH_TOKEN: 'a-token',
    REPO: 'brocrew/brocrew',
    VERSION: '0.2.71',
    RELEASE_SOURCE: SOURCE,
    RECOVERY_PREDECESSOR: 'v0.2.55',
    BROCREW_WINDOWS_SIGNED: 'true',
  }
  writeFileSync(env.GH_CALLS, '')
  const step = jobs.recover.steps.find((one) => one.id === 'draft')
  const result = spawnSync('bash', ['-c', step.run], { cwd: root, env, encoding: 'utf8' })
  const calls = readFileSync(env.GH_CALLS, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).join(' '))
  return { status: result.status, stderr: result.stderr, calls }
}

describe('the recovery draft step checks the version tag against the signed source', () => {
  itOnPosix('follows an annotated tag to its commit and drafts the release', () => {
    const run = draft()
    expect(run.stderr).toBe('')
    expect(run.status).toBe(0)
    expect(run.calls.filter((call) => call.startsWith('release create'))).toHaveLength(1)
  })

  itOnPosix('stops before drafting when the tag is at another commit', () => {
    const run = draft({ tagged: 'f'.repeat(40) })
    expect(run.status).not.toBe(0)
    expect(run.calls.some((call) => call.startsWith('release create'))).toBe(false)
  })
})
