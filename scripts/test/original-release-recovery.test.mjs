import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import builderTools from '../../apps/desktop/build/builder-tools.mjs'
import {
  verifyRecoveryRuns,
  verifyUpgradeReceipt,
  verifyUpgradeSummaries,
} from '../lib/original-release-recovery.mjs'

const workflow = builderTools.loadYaml(
  readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8'),
)

describe('the recovery route', () => {
  it('puts both release mutations behind the existing environment and the verification', () => {
    expect(Object.keys(workflow.on.workflow_dispatch.inputs)).toEqual([
      'original_run',
      'mac_upgrade_run',
      'windows_upgrade_run',
    ])
    expect(workflow.jobs.plan.if).toBe("github.event_name == 'push'")
    const verify = workflow.jobs['verify-recovery']
    expect(verify.permissions).toEqual({ contents: 'read', actions: 'read' })
    expect(verify.if).toContain("endsWith(github.ref, '-mac-signing-check.recovery')")
    const recovery = workflow.jobs.recover
    expect(recovery.needs).toBe('verify-recovery')
    expect(recovery.environment).toBe('release')
    const draft = recovery.steps.find((step) => step.id === 'draft')
    expect(draft.run).toBe(workflow.jobs.draft.steps.find((step) => step.id === 'draft').run)
    expect(recovery.steps.at(-1).run).toBe(workflow.jobs.publish.steps.at(-1).run)
    expect(recovery.steps.at(-1).env.RELEASE_SOURCE).toBe(draft.env.RELEASE_SOURCE)
    expect(recovery.steps.at(-1).env.RECOVERY_PREDECESSOR).toBe(draft.env.RECOVERY_PREDECESSOR)
  })
})

const repo = { owner: 'brocrew', repo: 'brocrew' }
const ref = 'refs/tags/v0.2.42-mac-signing-check.recovery'
const candidate = '13156dbe5fe76a2842d2661ffbb400be84ad9a27'
const predecessor = 'e2664a0cd66a2717bb44699d61cc45aed1a59b54'
const macHarness = 'a'.repeat(40)
const windowsHarness = 'b'.repeat(40)
const original = {
  id: 46987649265,
  workflow_id: 1,
  head_sha: candidate,
  head_branch: 'v0.2.42',
  event: 'push',
  run_attempt: 1,
  status: 'completed',
  conclusion: 'failure',
}
const upgrade = (id, sha) => ({
  id,
  workflow_id: 2,
  head_sha: sha,
  head_branch: 'main',
  event: 'workflow_dispatch',
  run_attempt: 1,
  status: 'completed',
  conclusion: 'success',
})
const macRun = upgrade(46993801573, macHarness)
const windowsRun = upgrade(46993900000, windowsHarness)
const macJob = "Mac, from the tester's beta to the candidate"
const windowsJob = "Windows, from the tester's beta to the candidate"
const macStep = 'Upgrade three workspaces using the original signed Mac files'
const windowsStep = 'Install the beta, make data with it, install the candidate over it, and check'
const job = (name, step, conclusion = 'success') => ({
  name,
  conclusion,
  steps: step ? [{ name: step, conclusion }] : [],
})
const assets = [
  [15663799010, 'release-windows-1'],
  [15663954950, 'release-macos-1'],
].map(([id, name]) => ({
  id,
  name,
  expired: false,
  workflow_run: { id: original.id, head_sha: candidate },
}))

function fixture() {
  const runs = Object.fromEntries(
    [original, macRun, windowsRun].map((run) => [run.id, structuredClone(run)]),
  )
  const tags = { 'tags/v0.2.42': candidate, 'tags/v0.2.41': predecessor }
  const latest = { tag_name: 'v0.2.41' }
  const bound = [
    job('Bind reused files to their original release'),
    job('Candidate large-workspace worker regression'),
  ]
  const jobs = {
    [original.id]: [
      job('What this tag releases'),
      job('No name the repo must not carry'),
      job('Large fictional workspace at the production worker heap'),
      job('Build for the Mac (Developer ID, notarized, Apple silicon)'),
      job('Build for Windows (NSIS, x64)', 'Set up CodeSignTool'),
      job('Upgrade test on the Mac', null, 'failure'),
      job(`Upgrade test on Windows / ${windowsJob}`, windowsStep, 'failure'),
    ],
    [macRun.id]: [...bound, job(macJob, macStep)],
    [windowsRun.id]: [...bound, job(windowsJob, windowsStep)],
  }
  const artifacts = [...structuredClone(assets), { id: 1, name: 'leak-check', expired: false }]
  const github = {
    rest: {
      actions: {
        getWorkflow: async ({ workflow_id: file }) => ({
          data: { id: file === 'release.yml' ? 1 : 2 },
        }),
        getWorkflowRun: async ({ run_id: id }) => ({ data: runs[id] }),
        listWorkflowRunArtifacts: async ({ run_id: id }) => {
          expect(id).toBe(original.id)
          return { data: { artifacts } }
        },
        listJobsForWorkflowRunAttempt: Symbol('attempt jobs'),
      },
      repos: {
        getCommit: async ({ ref: name }) => ({ data: { sha: tags[name] } }),
        getLatestRelease: async () => ({ data: latest }),
      },
    },
    paginate: async (method, { run_id: id, attempt_number: attempt }) => {
      expect(method).toBe(github.rest.actions.listJobsForWorkflowRunAttempt)
      expect(attempt).toBe(runs[id].run_attempt)
      return jobs[id]
    },
  }
  return { github, runs, tags, latest, jobs, artifacts }
}

const inputs = {
  ref,
  originalRun: String(original.id),
  macUpgradeRun: String(macRun.id),
  windowsUpgradeRun: String(windowsRun.id),
}
const verified = {
  tag: 'v0.2.42',
  source: candidate,
  version: '0.2.42',
  predecessor: 'v0.2.41',
  predecessorSource: predecessor,
  originalRun: original.id,
  originalAttempt: 1,
  originalArtifacts: '15663799010,15663954950',
  macRun: macRun.id,
  macAttempt: 1,
  macHarness,
  windowsRun: windowsRun.id,
  windowsAttempt: 1,
  windowsHarness,
}
const binding = (harnessSource) => ({
  harnessSource,
  candidateSource: candidate,
  candidateVersion: '0.2.42',
  predecessorSource: predecessor,
  windowsPredecessor: 'v0.2.41',
  macPredecessor: 'v0.2.41',
  originalRun: original,
  artifacts: assets,
})
const windowsSummary = {
  passed: true,
  result: 'passed',
  sourceSha: candidate,
  harnessSource: windowsHarness,
  betaTag: 'v0.2.41',
  failures: [],
}
const macSummary = {
  success: true,
  result: 'passed',
  runId: String(macRun.id),
  harnessSource: macHarness,
  from: { source: predecessor },
  to: { source: candidate },
  workspaceCount: 3,
  workspaces: [{ verified: true }, { verified: true }, { verified: true }],
}

describe('the recovery evidence', () => {
  it('derives the release, its original files and both corrected runs from the inputs', async () => {
    const { github } = fixture()
    await expect(verifyRecoveryRuns(github, repo, inputs)).resolves.toEqual(verified)
    expect(() =>
      verifyUpgradeReceipt({ binding: binding(macHarness) }, verified, 'mac'),
    ).not.toThrow()
    expect(() =>
      verifyUpgradeReceipt({ binding: binding(windowsHarness) }, verified, 'windows'),
    ).not.toThrow()
    expect(() => verifyUpgradeSummaries(windowsSummary, macSummary, verified)).not.toThrow()
  })

  it("takes the original run's own Windows upgrade when no Windows run is named", async () => {
    const f = fixture()
    f.jobs[original.id][6] = job(`Upgrade test on Windows / ${windowsJob}`, windowsStep)
    const answer = await verifyRecoveryRuns(f.github, repo, { ...inputs, windowsUpgradeRun: '' })
    expect(answer).toMatchObject({
      windowsRun: original.id,
      windowsAttempt: 1,
      windowsHarness: candidate,
    })
  })

  it.each([
    ['another tag', (f, i) => (i.ref = 'refs/tags/v0.2.42'), /not a vX.Y.Z-mac-signing-check/],
    ['a missing run', (f, i) => (i.macUpgradeRun = ''), /Mac upgrade run must be a run ID/],
    ['a release already latest', (f) => (f.latest.tag_name = 'v0.2.42'), /already the latest/],
    ['a moved tag', (f) => (f.tags['tags/v0.2.42'] = macHarness), /required identity/],
    ['another release run', (f, i) => (i.originalRun = String(macRun.id)), /required identity/],
    ['an unfinished run', (f) => (f.runs[macRun.id].status = 'in_progress'), /required identity/],
    ['a failed upgrade run', (f) => (f.runs[macRun.id].conclusion = 'failure'), /identity/],
    ['a harness off main', (f) => (f.runs[macRun.id].head_branch = 'other'), /identity/],
    ['a skipped Mac step', (f) => (f.jobs[macRun.id][2].steps = []), /Upgrade three.*succeed/],
    ['a skipped Windows job', (f) => f.jobs[windowsRun.id].pop(), /Windows, .* must succeed/],
    ['an unsigned build', (f) => (f.jobs[original.id][4].steps = []), /CodeSignTool must/],
    ['an expired original file', (f) => (f.artifacts[0].expired = true), /exactly one unexpired/],
    ['a missing original file', (f) => f.artifacts.splice(1, 1), /release-macos-1 of its own/],
    [
      'an original file from another run',
      (f) => (f.artifacts[1].workflow_run.id = macRun.id),
      /release-macos-1 of its own/,
    ],
    [
      'an original file from another source',
      (f) => (f.artifacts[0].workflow_run.head_sha = macHarness),
      /release-windows-1 of its own/,
    ],
    [
      'an original file with no run metadata',
      (f) => delete f.artifacts[1].workflow_run,
      /release-macos-1 of its own/,
    ],
    [
      'an original run with no Mac upgrade test',
      (f) => f.jobs[original.id].splice(5, 1),
      /Mac upgrade test must be there and have failed/,
    ],
    [
      'an original run whose Mac upgrade test passed',
      (f) => (f.jobs[original.id][5].conclusion = 'success'),
      /Mac upgrade test must be there and have failed/,
    ],
    [
      'a failed original Windows upgrade',
      (f, i) => (i.windowsUpgradeRun = ''),
      /Upgrade test on Windows .* must succeed/,
    ],
  ])('rejects %s', async (_label, change, expected) => {
    const f = fixture()
    const changed = { ...inputs }
    change(f, changed)
    await expect(verifyRecoveryRuns(f.github, repo, changed)).rejects.toThrow(expected)
  })

  it.each([
    { harnessSource: windowsHarness },
    { candidateSource: macHarness },
    { predecessorSource: candidate },
    { candidateVersion: '0.2.41' },
    { macPredecessor: 'v0.2.40' },
    { originalRun: { ...original, id: macRun.id } },
    { artifacts: [assets[0], assets[0]] },
    { artifacts: [assets[0], { ...assets[1], id: 1 }] },
    { artifacts: [assets[0], { ...assets[1], workflow_run: { id: 1, head_sha: candidate } }] },
    { artifacts: [assets[0], { ...assets[1], workflow_run: undefined }] },
  ])('rejects a receipt that binds anything else: %j', (change) => {
    expect(() =>
      verifyUpgradeReceipt({ binding: { ...binding(macHarness), ...change } }, verified, 'mac'),
    ).toThrow(/mac receipt did not attest/)
  })

  it.each([
    [{ ...windowsSummary, passed: false }, macSummary, /Windows upgrade summary/],
    [{ ...windowsSummary, harnessSource: candidate }, macSummary, /Windows upgrade summary/],
    [windowsSummary, { ...macSummary, runId: '1' }, /Mac upgrade summary/],
    [windowsSummary, { ...macSummary, workspaces: macSummary.workspaces.slice(1) }, /Mac upgrade/],
  ])('rejects a failed or foreign summary', (windows, mac, expected) => {
    expect(() => verifyUpgradeSummaries(windows, mac, verified)).toThrow(expected)
  })
})
