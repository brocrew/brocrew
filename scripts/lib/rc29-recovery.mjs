const release = {
  tag: 'v0.2.41',
  source: 'e2664a0cd66a2717bb44699d61cc45aed1a59b54',
  run: 46428844049,
  attempt: 1,
  windows: 15383862601,
  mac: 15384873188,
}
const predecessor = {
  tag: 'v0.2.40',
  source: '64fa24d2a2c231e44460b90f5de7ecb82d51a207',
}
const upgrade = {
  run: 46431399855,
  attempt: 1,
  branch: 'main',
  source: '9b022aa9868ff0bb6346773609a7d19154f242ad',
}

function requireEvidence(ok, issue) {
  if (!ok) throw new Error(issue)
}

function successfulJob(jobs, name) {
  const job = jobs.find((entry) => entry.name === name)
  requireEvidence(job?.conclusion === 'success', `${name} must succeed.`)
  return job
}

function successfulStep(job, name) {
  requireEvidence(
    job.steps?.some((step) => step.name === name && step.conclusion === 'success'),
    `${job.name}: ${name} must succeed.`,
  )
}

function originalArtifact(artifact, id, platform) {
  return (
    artifact.id === id &&
    artifact.expired === false &&
    artifact.name === `release-${platform}-${release.attempt}` &&
    artifact.workflow_run?.id === release.run &&
    artifact.workflow_run?.head_sha === release.source
  )
}

export async function verifyRc29Runs(github, repo) {
  const { actions, repos } = github.rest
  for (const { tag, source } of [release, predecessor]) {
    const { data: commit } = await repos.getCommit({ ...repo, ref: `tags/${tag}` })
    requireEvidence(commit.sha === source, `${tag} must resolve to ${source}.`)
  }

  async function readRun(expected, filename, event, branch, conclusion) {
    const { data: workflow } = await actions.getWorkflow({ ...repo, workflow_id: filename })
    const { data: run } = await actions.getWorkflowRun({ ...repo, run_id: expected.run })
    requireEvidence(
      run.id === expected.run &&
        run.workflow_id === workflow.id &&
        run.event === event &&
        run.head_branch === branch &&
        run.head_sha === expected.source &&
        run.status === 'completed' &&
        run.conclusion === conclusion &&
        run.run_attempt === expected.attempt,
      `Run ${expected.run} does not have the required identity and result.`,
    )
    return github.paginate(actions.listJobsForWorkflowRunAttempt, {
      ...repo,
      run_id: expected.run,
      attempt_number: expected.attempt,
    })
  }

  const original = await readRun(release, 'release.yml', 'push', release.tag, 'failure')
  for (const name of [
    'What this tag releases',
    'No name the repo must not carry',
    'Large fictional workspace at the production worker heap',
    'Build for the Mac (Developer ID, notarized, Apple silicon)',
  ])
    successfulJob(original, name)
  successfulStep(successfulJob(original, 'Build for Windows (NSIS, x64)'), 'Set up CodeSignTool')
  // windows-upgrade is a reusable workflow, so its checkout-level jobs are prefixed.
  requireEvidence(
    original.some(
      ({ name, conclusion }) => name === 'Upgrade test on the Mac' && conclusion === 'failure',
    ),
    'The original Mac upgrade failure must be retained.',
  )
  successfulStep(
    successfulJob(original, "Upgrade test on Windows / Windows, from the tester's beta to the candidate"),
    'Install the beta, make data with it, install the candidate over it, and check',
  )

  const corrected = await readRun(
    upgrade,
    'upgrade-path.yml',
    'workflow_dispatch',
    upgrade.branch,
    'success',
  )
  successfulJob(corrected, 'Bind reused files to their original release')
  successfulJob(corrected, 'Candidate large-workspace worker regression')
  successfulStep(
    successfulJob(corrected, "Mac, from the tester's beta to the candidate"),
    'Upgrade three workspaces using the original signed Mac files',
  )
  for (const [platform, id] of [
    ['windows', release.windows],
    ['macos', release.mac],
  ]) {
    const { data } = await actions.getArtifact({ ...repo, artifact_id: id })
    requireEvidence(
      originalArtifact(data, id, platform),
      `Original ${platform} artifact ${id} is unavailable or different.`,
    )
  }
  return {
    tag: release.tag,
    source: release.source,
    version: release.tag.slice(1),
    predecessor: predecessor.tag,
    originalRun: release.run,
    originalArtifacts: `${release.windows},${release.mac}`,
    correctedRun: upgrade.run,
    correctedAttempt: upgrade.attempt,
  }
}

export function verifyRc29UpgradeReceipt({ binding }) {
  requireEvidence(
    binding?.harnessSource === upgrade.source &&
      binding.candidateSource === release.source &&
      binding.candidateVersion === release.tag.slice(1) &&
      binding.predecessorSource === predecessor.source &&
      binding.windowsPredecessor === predecessor.tag &&
      binding.macPredecessor === predecessor.tag &&
      binding.originalRun?.id === release.run &&
      binding.originalRun.head_sha === release.source &&
      binding.originalRun.head_branch === release.tag &&
      binding.artifacts?.length === 2 &&
      binding.artifacts.some((artifact) =>
        originalArtifact(artifact, release.windows, 'windows'),
      ) &&
      binding.artifacts.some((artifact) => originalArtifact(artifact, release.mac, 'macos')),
    'The Mac receipt did not attest to these original artifacts and upgrade sources.',
  )
}

export function verifyRc29UpgradeSummaries(windows, mac) {
  requireEvidence(
    windows.passed === true &&
      windows.result === 'passed' &&
      windows.sourceSha === release.source &&
      windows.harnessSource === release.source &&
      windows.betaTag === predecessor.tag &&
      windows.failures?.length === 0,
    'The original Windows upgrade summary must pass on the selected source and predecessor.',
  )
  requireEvidence(
    mac.success === true &&
      mac.result === 'passed' &&
      mac.runId === String(upgrade.run) &&
      mac.harnessSource === upgrade.source &&
      mac.from?.source === predecessor.source &&
      mac.to?.source === release.source &&
      mac.workspaceCount === 3 &&
      mac.workspaces?.length === 3 &&
      mac.workspaces.every((workspace) => workspace.verified === true),
    'The Mac upgrade summary must pass on the selected source and three workspaces.',
  )
}
