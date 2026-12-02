// A release run whose builds were signed but whose own upgrade test failed on a harness fault is
// published from its original signed files, once corrected upgrade runs pass on those same files.
// GitHub's "Re-run failed jobs" cannot do this: a rerun uses the workflow and scripts frozen at the
// release tag's commit, so a harness fixed on main is never picked up. A flaky failure still takes
// a plain rerun, not this path.
const RECOVERY_REF = /^refs\/tags\/(v\d+\.\d+\.\d+)-mac-signing-check\.recovery$/
const MAC_JOB = "Mac, from the tester's beta to the candidate"
const WINDOWS_JOB = "Windows, from the tester's beta to the candidate"
const MAC_STEP = 'Upgrade three workspaces using the original signed Mac files'
const WINDOWS_STEP = 'Install the beta, make data with it, install the candidate over it, and check'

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

function runId(value, label) {
  requireEvidence(/^[1-9]\d*$/.test(String(value ?? '')), `${label} must be a run ID.`)
  return Number(value)
}

export async function verifyRecoveryRuns(github, repo, inputs) {
  const { actions, repos } = github.rest
  const tag = RECOVERY_REF.exec(inputs.ref ?? '')?.[1]
  requireEvidence(tag, `${inputs.ref} is not a vX.Y.Z-mac-signing-check.recovery tag.`)
  const originalId = runId(inputs.originalRun, 'The original release run')
  const macId = runId(inputs.macUpgradeRun, 'The Mac upgrade run')
  const windowsId = inputs.windowsUpgradeRun
    ? runId(inputs.windowsUpgradeRun, 'The Windows upgrade run')
    : null
  const { data: tagged } = await repos.getCommit({ ...repo, ref: `tags/${tag}` })
  const source = tagged.sha
  const { data: latest } = await repos.getLatestRelease(repo)
  const predecessor = latest.tag_name
  requireEvidence(predecessor !== tag, `${tag} is already the latest published release.`)
  const { data: before } = await repos.getCommit({ ...repo, ref: `tags/${predecessor}` })

  async function readRun(id, filename, identity) {
    const { data: workflow } = await actions.getWorkflow({ ...repo, workflow_id: filename })
    const { data: run } = await actions.getWorkflowRun({ ...repo, run_id: id })
    requireEvidence(
      run.id === id &&
        run.workflow_id === workflow.id &&
        run.event === identity.event &&
        run.head_branch === identity.branch &&
        (identity.sha === undefined || run.head_sha === identity.sha) &&
        run.status === 'completed' &&
        run.conclusion === identity.conclusion,
      `Run ${id} does not have the required identity and result.`,
    )
    const jobs = await github.paginate(actions.listJobsForWorkflowRunAttempt, {
      ...repo,
      run_id: id,
      attempt_number: run.run_attempt,
    })
    return { run, jobs }
  }

  const original = await readRun(originalId, 'release.yml', {
    event: 'push',
    branch: tag,
    sha: source,
    conclusion: 'failure',
  })
  for (const name of [
    'What this tag releases',
    'No name the repo must not carry',
    'Large fictional workspace at the production worker heap',
    'Build for the Mac (Developer ID, notarized, Apple silicon)',
  ])
    successfulJob(original.jobs, name)
  successfulStep(
    successfulJob(original.jobs, 'Build for Windows (NSIS, x64)'),
    'Set up CodeSignTool',
  )
  requireEvidence(
    original.jobs.some(
      ({ name, conclusion }) => name === 'Upgrade test on the Mac' && conclusion === 'failure',
    ),
    "The original run's Mac upgrade test must be there and have failed.",
  )
  const attempt = original.run.run_attempt
  const { data: listing } = await actions.listWorkflowRunArtifacts({
    ...repo,
    run_id: originalId,
    per_page: 100,
  })
  const artifacts = ['windows', 'macos'].map((platform) => {
    const named = listing.artifacts.filter((one) => one.name === `release-${platform}-${attempt}`)
    requireEvidence(
      named.length === 1 &&
        boundArtifact(named[0], named[0].id, platform, attempt, originalId, source),
      `The original run must keep exactly one unexpired release-${platform}-${attempt} of its own.`,
    )
    return named[0]
  })

  const upgrade = { event: 'workflow_dispatch', branch: 'main', conclusion: 'success' }
  const mac = await readRun(macId, 'upgrade-path.yml', upgrade)
  successfulJob(mac.jobs, 'Bind reused files to their original release')
  successfulJob(mac.jobs, 'Candidate large-workspace worker regression')
  successfulStep(successfulJob(mac.jobs, MAC_JOB), MAC_STEP)
  let windows = { run: original.run, prefix: 'Upgrade test on Windows / ' }
  if (windowsId !== null) {
    windows = { ...(await readRun(windowsId, 'upgrade-path.yml', upgrade)), prefix: '' }
    successfulJob(windows.jobs, 'Bind reused files to their original release')
  } else windows.jobs = original.jobs
  successfulStep(successfulJob(windows.jobs, `${windows.prefix}${WINDOWS_JOB}`), WINDOWS_STEP)

  return {
    tag,
    source,
    version: tag.slice(1),
    predecessor,
    predecessorSource: before.sha,
    originalRun: originalId,
    originalAttempt: attempt,
    originalArtifacts: artifacts.map((one) => one.id).join(','),
    macRun: macId,
    macAttempt: mac.run.run_attempt,
    macHarness: mac.run.head_sha,
    windowsRun: windows.run.id,
    windowsAttempt: windows.run.run_attempt,
    windowsHarness: windows.run.head_sha,
  }
}

function boundArtifact(artifact, id, platform, attempt, run, source) {
  return (
    artifact.id === id &&
    artifact.expired === false &&
    artifact.name === `release-${platform}-${attempt}` &&
    artifact.workflow_run?.id === run &&
    artifact.workflow_run?.head_sha === source
  )
}

/** A corrected run's original-assets.json binding names exactly this release's original files. */
export function verifyUpgradeReceipt({ binding }, verified, platform) {
  const [windows, mac] = verified.originalArtifacts.split(',').map(Number)
  const bound = (one, id, platform) =>
    boundArtifact(
      one,
      id,
      platform,
      verified.originalAttempt,
      verified.originalRun,
      verified.source,
    )
  requireEvidence(
    binding?.harnessSource === verified[`${platform}Harness`] &&
      binding.candidateSource === verified.source &&
      binding.candidateVersion === verified.version &&
      binding.predecessorSource === verified.predecessorSource &&
      binding.windowsPredecessor === verified.predecessor &&
      binding.macPredecessor === verified.predecessor &&
      binding.originalRun?.id === verified.originalRun &&
      binding.originalRun.head_sha === verified.source &&
      binding.originalRun.head_branch === verified.tag &&
      binding.artifacts?.length === 2 &&
      binding.artifacts.some((one) => bound(one, windows, 'windows')) &&
      binding.artifacts.some((one) => bound(one, mac, 'macos')),
    `The ${platform} receipt did not attest to these original artifacts and upgrade sources.`,
  )
}

export function verifyUpgradeSummaries(windows, mac, verified) {
  requireEvidence(
    windows.passed === true &&
      windows.result === 'passed' &&
      windows.sourceSha === verified.source &&
      windows.harnessSource === verified.windowsHarness &&
      windows.betaTag === verified.predecessor &&
      windows.failures?.length === 0,
    'The Windows upgrade summary must pass on this source and predecessor.',
  )
  requireEvidence(
    mac.success === true &&
      mac.result === 'passed' &&
      mac.runId === String(verified.macRun) &&
      mac.harnessSource === verified.macHarness &&
      mac.from?.source === verified.predecessorSource &&
      mac.to?.source === verified.source &&
      mac.workspaceCount === 3 &&
      mac.workspaces?.length === 3 &&
      mac.workspaces.every((workspace) => workspace.verified === true),
    'The Mac upgrade summary must pass on this source and three workspaces.',
  )
}
