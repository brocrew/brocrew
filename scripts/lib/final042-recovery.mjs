const release = {
  tag: 'v0.2.42',
  source: '13156dbe5fe76a2842d2661ffbb400be84ad9a27',
  run: 46987649265,
  attempt: 1,
  windows: 15663799010,
  mac: 15663954950,
}
const predecessor = {
  tag: 'v0.2.41',
  source: 'e2664a0cd66a2717bb44699d61cc45aed1a59b54',
}
const upgrade = {
  run: 46993801573,
  attempt: 1,
  branch: 'diagnose/0242-mac-upgrade-eafa2507',
  source: 'eafa25073337c67d655d062d8b3e8a418d7bd676',
}

const windowsUpgrade = {
  run: 46999041704,
  attempt: 1,
  branch: 'diagnose/0242-windows-upgrade-88c5601d',
  source: '88c5601d0a9e229164d2576d727cceb2a0c842fa',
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

export async function verifyFinal042Runs(github, repo) {
  const { actions, repos } = github.rest
  for (const { tag, source } of [release, predecessor]) {
    const { data: commit } = await repos.getCommit({ ...repo, ref: `tags/${tag}` })
    requireEvidence(commit.sha === source, `${tag} must resolve to ${source}.`)
  }

  async function readRun(expected, filename, event, branch, conclusions) {
    const { data: workflow } = await actions.getWorkflow({ ...repo, workflow_id: filename })
    const { data: run } = await actions.getWorkflowRun({ ...repo, run_id: expected.run })
    requireEvidence(
      run.id === expected.run &&
        run.workflow_id === workflow.id &&
        run.event === event &&
        run.head_branch === branch &&
        run.head_sha === expected.source &&
        run.status === 'completed' &&
        conclusions.includes(run.conclusion) &&
        run.run_attempt === expected.attempt,
      `Run ${expected.run} does not have the required identity and result.`,
    )
    return github.paginate(actions.listJobsForWorkflowRunAttempt, {
      ...repo,
      run_id: expected.run,
      attempt_number: expected.attempt,
    })
  }

  const original = await readRun(release, 'release.yml', 'push', release.tag, ['failure'])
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
  requireEvidence(
    original.some(
      ({ name, conclusion }) =>
        name === "Upgrade test on Windows / Windows, from the tester's beta to the candidate" &&
        conclusion === 'failure',
    ),
    'The original Windows upgrade failure must be retained.',
  )

  const corrected = await readRun(
    upgrade,
    'upgrade-path.yml',
    'workflow_dispatch',
    upgrade.branch,
    ['success'],
  )
  successfulJob(corrected, 'Bind reused files to their original release')
  successfulJob(corrected, 'Candidate large-workspace worker regression')
  successfulStep(
    successfulJob(corrected, "Mac, from the tester's beta to the candidate"),
    'Upgrade three workspaces using the original signed Mac files',
  )
  // The Windows harness ref still runs its uncorrected Mac leg.
  // The independently verified Mac upgrade above supplies the Mac proof.
  const correctedWindows = await readRun(
    windowsUpgrade,
    'upgrade-path.yml',
    'workflow_dispatch',
    windowsUpgrade.branch,
    ['success', 'failure'],
  )
  successfulJob(correctedWindows, 'Bind reused files to their original release')
  successfulJob(correctedWindows, 'Candidate large-workspace worker regression')
  successfulStep(
    successfulJob(correctedWindows, "Windows, from the tester's beta to the candidate"),
    'Install the beta, make data with it, install the candidate over it, and check',
  )
  requireEvidence(
    correctedWindows.every(
      ({ name, conclusion }) =>
        conclusion === 'success' || conclusion === 'skipped' ||
        (name === "Mac, from the tester's beta to the candidate" && conclusion === 'failure'),
    ),
    'Only the Windows run’s separate Mac leg may fail.',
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
    windowsRun: windowsUpgrade.run,
    windowsAttempt: windowsUpgrade.attempt,
  }
}

export function verifyFinal042UpgradeReceipt({ binding }, platform) {
  const harness = platform === 'mac' ? upgrade : platform === 'windows' ? windowsUpgrade : null
  requireEvidence(harness !== null, 'The upgrade receipt must name Mac or Windows.')
  requireEvidence(
    binding?.harnessSource === harness.source &&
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
    'The upgrade receipt did not attest to these original artifacts and upgrade sources.',
  )
}

export function verifyFinal042UpgradeSummaries(windows, mac, processes) {
  requireEvidence(
    windows.passed === true &&
      windows.result === 'passed' &&
      windows.sourceSha === release.source &&
      windows.harnessSource === windowsUpgrade.source &&
      windows.betaTag === predecessor.tag &&
      windows.failures?.length === 0,
    'The corrected Windows upgrade summary must pass on the selected source and predecessor.',
  )
  function windowsCheck(name) {
    const found = windows.checks?.filter((item) => item.name === name)
    requireEvidence(found?.length === 1 && found[0].ok === true, name)
    return found[0].facts
  }
  const warm = windowsCheck('the final plugin owner stays warm through the idle grace')
  const stop = windowsCheck(
    'the final candidate plugin owner stopped by natural idle expiry within its grace bound',
  )
  const census = windowsCheck('the final plugin service and its children left no process after the grace')
  const finalSamples = census?.samples?.slice(-2)
  requireEvidence(
    typeof warm?.epoch === 'string' &&
      warm.epoch.length > 0 &&
      warm.phase === 'accepting' &&
      warm.observedMs >= 590_000 &&
      warm.observedMs < 600_000 &&
      stop?.epoch === warm.epoch &&
      stop.graceMs === 600_000 &&
      stop.boundMs === 660_000 &&
      stop.drainMs >= 600_000 &&
      stop.drainMs <= 660_000 &&
      stop.observedMs >= 600_000 &&
      stop.observedMs <= 660_000 &&
      processes?.epoch === warm.epoch &&
      census.boundMs === 690_000 &&
      finalSamples?.length === 2 &&
      finalSamples.every(({ rows, endedMs }) =>
        Array.isArray(rows) && rows.length === 0 && endedMs >= 600_000 && endedMs <= 690_000,
      ) &&
      JSON.stringify(processes.samples) === JSON.stringify(census.samples),
    'The Windows owner must expire naturally and leave two empty process censuses.',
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
