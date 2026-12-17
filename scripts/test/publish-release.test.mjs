import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import builderTools from '../../apps/desktop/build/builder-tools.mjs'

// release.yml's publish job, run against a `gh` that answers with supplied GitHub responses.
// The job runs on Linux, and the fake `gh` is a POSIX script, so those cases skip on Windows.

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const jobs = builderTools.loadYaml(
  readFileSync(join(repo, '.github/workflows/release.yml'), 'utf8'),
).jobs
const SHA = '271d62dd8a24c87301f25800995db02264d94e26'
const TAG_OBJECT = 'e'.repeat(40)
const ID = '445780131'
const RELEASE = `repos/brocrew/brocrew/releases/${ID}`
const ASSETS = [
  'BroCrew-Setup-0.2.27-x64.exe',
  'BroCrew-Setup-0.2.27-x64.exe.blockmap',
  'latest.yml',
  'BroCrew-0.2.27-arm64.dmg',
  'BroCrew-0.2.27-arm64.dmg.blockmap',
  'BroCrew-0.2.27-arm64-mac.zip',
  'BroCrew-0.2.27-arm64-mac.zip.blockmap',
  'latest-mac.yml',
].map((name, index) => ({ id: 300 + index, name, size: 1000 + index }))

// It logs each call and answers from GH_ANSWERS, as `gh api` does: the body on stdout, and on an
// HTTP error a line on stderr and exit status 1. A list answers the same call in turn.
const FAKE_GH = `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync } = require('node:fs')
const args = process.argv.slice(2)
const method = args.includes('PATCH') ? 'PATCH' : 'GET'
const input = method === 'PATCH' ? JSON.parse(readFileSync(0, 'utf8')) : null
const call = JSON.stringify({ args, input })
const before = existsSync(process.env.GH_CALLS) ? readFileSync(process.env.GH_CALLS, 'utf8') : ''
const turn = before.split('\\n').filter((line) => line === call).length
appendFileSync(process.env.GH_CALLS, call + '\\n')
const path = args.find((arg) => arg.startsWith('repos/'))
const answers = [].concat(JSON.parse(readFileSync(process.env.GH_ANSWERS, 'utf8'))[method + ' ' + path])
const answer = answers[Math.min(turn, answers.length - 1)]
process.stdout.write(JSON.stringify(answer.body))
if (answer.status >= 400) {
  process.stderr.write('gh: ' + answer.body.message + ' (HTTP ' + answer.status + ')\\n')
  process.exit(1)
}
`

const itOnPosix = it.skipIf(process.platform === 'win32')
const roots = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const draft = (changes = {}) => ({
  id: Number(ID),
  draft: true,
  tag_name: 'v0.2.27',
  assets: ASSETS.map((asset) => ({ ...asset, state: 'uploaded', download_count: 0 })),
  ...changes,
})
const published = (changes = {}) => ({
  status: 200,
  body: draft({
    draft: false,
    html_url: 'https://github.com/brocrew/brocrew/releases/tag/v0.2.27',
    ...changes,
  }),
})

/** Runs the publish step with these answers; its exit status, output and the calls it made. */
function publish({
  tagged = SHA,
  annotated = false,
  source,
  predecessor,
  latest = predecessor,
  release = { status: 200, body: draft() },
  patch = published(),
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'publish-release-'))
  roots.push(root)
  writeFileSync(join(root, 'gh'), FAKE_GH, { mode: 0o755 })
  writeFileSync(
    join(root, 'answers.json'),
    JSON.stringify({
      'GET repos/brocrew/brocrew/git/ref/tags/v0.2.27': {
        status: 200,
        body: {
          object: annotated ? { type: 'tag', sha: TAG_OBJECT } : { type: 'commit', sha: tagged },
        },
      },
      [`GET repos/brocrew/brocrew/git/tags/${TAG_OBJECT}`]: {
        status: 200,
        body: { object: { type: 'commit', sha: tagged } },
      },
      [`GET ${RELEASE}`]: release,
      'GET repos/brocrew/brocrew/releases/latest': { status: 200, body: { tag_name: latest } },
      [`PATCH ${RELEASE}`]: patch,
    }),
  )
  const step = jobs.publish.steps.at(-1)
  const supplied = {
    'github.token': 'a-token',
    'needs.plan.outputs.repo': 'brocrew/brocrew',
    'needs.plan.outputs.version': '0.2.27',
    'needs.draft.outputs.id': ID,
    'needs.draft.outputs.assets': JSON.stringify(ASSETS),
  }
  const env = { ...process.env, GITHUB_SHA: SHA, PATH: `${root}:${process.env.PATH}` }
  for (const [name, value] of Object.entries(step.env)) {
    env[name] = value.replace(/\$\{\{ (.+?) \}\}/g, (_, expression) => supplied[expression])
  }
  if (source) {
    env.GITHUB_SHA = 'f'.repeat(40)
    env.RELEASE_SOURCE = source
  }
  if (predecessor) env.RECOVERY_PREDECESSOR = predecessor
  Object.assign(env, { GH_CALLS: join(root, 'calls'), GH_ANSWERS: join(root, 'answers.json') })
  const result = spawnSync('bash', ['-c', step.run], { cwd: repo, env, encoding: 'utf8' })
  const calls = readFileSync(env.GH_CALLS, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, calls }
}

const READS = [
  { args: ['api', 'repos/brocrew/brocrew/git/ref/tags/v0.2.27'], input: null },
  { args: ['api', RELEASE], input: null },
]
const PUBLISH = {
  args: ['api', '--method', 'PATCH', RELEASE, '--input', '-'],
  input: { tag_name: 'v0.2.27', target_commitish: SHA, draft: false, make_latest: 'true' },
}

describe('release.yml publishes the approved draft by its id', () => {
  it('waits for the release environment, and takes the id and files the draft job recorded', () => {
    expect(jobs.publish.environment).toBe('release')
    expect(jobs.publish['runs-on']).toBe('ubuntu-latest')
    expect(jobs.publish.needs).toEqual(['plan', 'draft'])
    expect(jobs.draft.outputs).toEqual({
      id: '${{ steps.draft.outputs.id }}',
      assets: '${{ steps.draft.outputs.assets }}',
    })
    const record = jobs.draft.steps.find((step) => step.id === 'draft').run
    expect(record).toContain('select(.draft and .tag_name == \\"$tag\\") | .id')
    expect(record).toContain('[.assets[] | {id, name, size}] | tojson')
  })

  itOnPosix(
    'publishes the draft with its tag, commit and latest, after checking the tag and its files',
    () => {
      const run = publish()
      expect(run.stderr).toBe('')
      expect(run.status).toBe(0)
      expect(run.stdout).toBe('Published https://github.com/brocrew/brocrew/releases/tag/v0.2.27\n')
      expect(run.calls).toEqual([...READS, PUBLISH])
    },
  )

  itOnPosix('an annotated tag is followed to its commit before the draft is checked', () => {
    const run = publish({ annotated: true })
    expect(run.stderr).toBe('')
    expect(run.status).toBe(0)
    const tagObject = { args: ['api', `repos/brocrew/brocrew/git/tags/${TAG_OBJECT}`], input: null }
    expect(run.calls).toEqual([READS[0], tagObject, READS[1], PUBLISH])

    const moved = publish({ annotated: true, tagged: 'f'.repeat(40) })
    expect(moved.status).toBe(1)
    expect(moved.stderr).toContain(`v0.2.27 points at ${'f'.repeat(40)}, not ${SHA}`)
  })

  itOnPosix(
    'recovery checks latest after checking the signed source and the finished draft',
    () => {
      const predecessor = 'v0.2.26'
      const latestRead = { args: ['api', 'repos/brocrew/brocrew/releases/latest'], input: null }
      const current = publish({ source: SHA, predecessor })
      expect(current.status).toBe(0)
      expect(current.calls).toEqual([...READS, latestRead, PUBLISH])

      const superseded = publish({ source: SHA, predecessor, latest: 'v0.2.28' })
      expect(superseded.status).toBe(1)
      expect(superseded.stderr).toContain('latest is v0.2.28, expected v0.2.26')
      expect(superseded.calls).toEqual([...READS, latestRead])
    },
  )

  itOnPosix('a draft whose tag an edit dropped is published by id, with its tag sent again', () => {
    const untagged = draft({ tag_name: 'untagged-246ca2b9623cbca9391b' })
    const run = publish({ release: { status: 200, body: untagged } })
    expect(run.status).toBe(0)
    expect(run.calls).toEqual([...READS, PUBLISH])
  })

  itOnPosix(
    'a tag that moved, files that changed, or a draft it cannot read stop it before publishing',
    () => {
      const moved = publish({ tagged: 'f'.repeat(40) })
      expect(moved.status).toBe(1)
      expect(moved.stderr).toBe(
        `Release ${ID} was not published: v0.2.27 points at ${'f'.repeat(40)}, not ${SHA}\n`,
      )
      expect(moved.calls).toEqual(READS.slice(0, 1))

      const replaced = ASSETS.map((asset) =>
        asset.name === 'latest.yml' ? { ...asset, id: 9 } : asset,
      )
      const changed = publish({ release: { status: 200, body: draft({ assets: replaced }) } })
      expect(changed.status).toBe(1)
      expect(changed.stderr).toMatch(
        new RegExp(`^Release ${ID} was not published: its files changed since the draft job: \\[`),
      )
      expect(changed.stderr).toContain('{"id":9,"name":"latest.yml","size":1002}')
      expect(changed.calls).toEqual(READS)

      const missing = publish({ release: { status: 404, body: { message: 'Not Found' } } })
      expect(missing.stderr).toBe(
        `Release ${ID} was not published: gh api ${RELEASE} failed: gh: Not Found (HTTP 404)\n`,
      )
      expect(missing.calls).toEqual(READS)
    },
  )

  itOnPosix(
    'after a failed or unexpected publish answer, it reads the release once and says what it saw',
    () => {
      const lost = { status: 502, body: { message: 'Bad Gateway' } }
      const nowPublic = { status: 200, body: draft({ draft: false }) }
      const uncertain = publish({
        release: [{ status: 200, body: draft() }, nowPublic],
        patch: lost,
      })
      expect(uncertain.status).toBe(1)
      expect(uncertain.stderr).toBe(
        `Release ${ID} may be published: gh api ${RELEASE} failed: gh: Bad Gateway (HTTP 502); ` +
          'GitHub now reads draft: false, tag: v0.2.27\n',
      )
      expect(uncertain.calls).toEqual([...READS, PUBLISH, READS[1]])

      const unread = publish({ release: [{ status: 200, body: draft() }, lost], patch: lost })
      expect(unread.stderr).toBe(
        `Release ${ID} may be published: gh api ${RELEASE} failed: gh: Bad Gateway (HTTP 502); ` +
          `its state could not be read: gh api ${RELEASE} failed: gh: Bad Gateway (HTTP 502)\n`,
      )
      expect(unread.calls).toEqual([...READS, PUBLISH, READS[1]])

      const odd = publish({ patch: published({ draft: true, tag_name: 'untagged-1' }) })
      expect(odd.status).toBe(1)
      expect(odd.stderr).toBe(
        `Release ${ID} may be published: GitHub answered draft: true, tag: untagged-1; ` +
          'GitHub now reads draft: true, tag: v0.2.27\n',
      )
      expect(odd.calls).toEqual([...READS, PUBLISH, READS[1]])
    },
  )
})

// It logs each call. The git data endpoints answer from GH_ANSWERS; the commits endpoint refuses
// a `tags/…` ref. A release list holds no earlier draft, and a created draft is found by its id.
const FAKE_DRAFT_GH = `#!/usr/bin/env node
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

/** Runs the step with a tag that points at `tagged`, annotated or not; its status and calls. */
function recoveryDraft({ tagged = SHA, annotated = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'recovery-draft-'))
  roots.push(root)
  writeFileSync(join(root, 'gh'), FAKE_DRAFT_GH, { mode: 0o755 })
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
    RELEASE_SOURCE: SHA,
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
    const run = recoveryDraft()
    expect(run.stderr).toBe('')
    expect(run.status).toBe(0)
    expect(run.calls.filter((call) => call.startsWith('release create'))).toHaveLength(1)
  })

  itOnPosix('stops before drafting when the tag is at another commit', () => {
    const run = recoveryDraft({ tagged: 'f'.repeat(40) })
    expect(run.status).not.toBe(0)
    expect(run.calls.some((call) => call.startsWith('release create'))).toBe(false)
  })
})
