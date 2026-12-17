import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const appRequire = createRequire(new URL('../../apps/desktop/package.json', import.meta.url))
const builderRequire = createRequire(appRequire.resolve('electron-builder/package.json'))
const libRequire = createRequire(builderRequire.resolve('app-builder-lib/package.json'))
const { load } = libRequire('js-yaml')
const workflow = load(readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf8'))
const script = workflow.jobs['verify-recovery'].steps.find((step) => step.id === 'runs').with.script
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor

const commit = 'a'.repeat(40)
const tagObject = 'b'.repeat(40)
const harness = 'c'.repeat(40)
const repo = { owner: 'brocrew', repo: 'brocrew' }

/**
 * Runs the recovery check against a repository that answers as GitHub does: the commits endpoint
 * refuses a `tags/…` ref, and the git data endpoints say what a tag name points at.
 */
async function check({ object, runSource = commit }) {
  let verified = null
  const github = {
    rest: {
      repos: {
        getCommit: async ({ ref }) => {
          if (ref.startsWith('tags/')) {
            throw Object.assign(new Error(`No commit found for SHA: ${ref}`), { status: 422 })
          }
          return { data: { sha: ref === 'v0.2.71' ? commit : ref } }
        },
        getLatestRelease: async () => ({ data: { tag_name: 'v0.2.55' } }),
      },
      git: {
        getRef: async ({ ref }) => {
          expect(ref).toBe('tags/v0.2.71')
          return { data: { object } }
        },
        getTag: async ({ tag_sha }) => {
          expect(tag_sha).toBe(tagObject)
          return { data: { object: { type: 'commit', sha: commit } } }
        },
      },
      actions: {
        getWorkflowRun: async ({ run_id }) => ({
          data:
            run_id === 100
              ? { id: 100, head_sha: runSource, run_attempt: 1 }
              : {
                  id: run_id,
                  path: '.github/workflows/upgrade-path.yml',
                  conclusion: 'success',
                  head_sha: harness,
                },
        }),
        listWorkflowRunArtifacts: async () => ({
          data: { artifacts: [{ id: 7, name: 'release-macos-1', expired: false }] },
        }),
      },
    },
  }
  const core = { setOutput: (_name, value) => (verified = JSON.parse(value)) }
  const context = { ref: 'refs/tags/v0.2.71-mac-signing-check.recovery', repo, sha: harness }
  const env = { ORIGINAL_RUN: '100', UPGRADE_RUN: '200' }
  await new AsyncFunction('github', 'core', 'context', 'process', script)(github, core, context, {
    env,
  })
  return verified
}

describe('the recovery check names the commit of the version tag', () => {
  it('follows an annotated tag to its commit', async () => {
    const verified = await check({ object: { type: 'tag', sha: tagObject } })
    expect(verified).toMatchObject({ tag: 'v0.2.71', source: commit, originalRun: 100 })
  })

  it('takes a lightweight tag as the commit it names', async () => {
    const verified = await check({ object: { type: 'commit', sha: commit } })
    expect(verified.source).toBe(commit)
  })

  it('refuses an original run that is for another commit', async () => {
    const object = { type: 'tag', sha: tagObject }
    await expect(check({ object, runSource: 'd'.repeat(40) })).rejects.toThrow(/not v0.2.71/)
  })
})
