const MATCH_JOB = 'Linux CI source'
const SHA = /^[0-9a-f]{40}$/

// These are the check names in ci.yml. A renamed or added job must be accounted for before reuse.
const FULL_SUITE = [
  'plugins',
  'engine:check',
  'notices:check',
  'typecheck',
  'lint',
  'format:check',
  'db:check',
  ...Array.from({ length: 8 }, (_, index) => `test ${index + 1}/8`),
  ...Array.from({ length: 4 }, (_, index) => `dom (in groups) ${index + 1}/4`),
]

// Check suite head_sha names the PR head. The checkout step names the synthetic merge commit
// used by the tests, and the PR it came from even after GitHub deletes the head branch.
function testedCheckout({ jobs, total_count: count }, pullNumber) {
  if (jobs.length !== count) return null
  const checks = jobs.filter(({ name }) => name !== MATCH_JOB)
  const names = new Set(checks.map(({ name }) => name))
  if (checks.length !== FULL_SUITE.length || FULL_SUITE.some((name) => !names.has(name))) {
    return null
  }
  const prefix = `Checkout for PR ${pullNumber} (`
  const revisions = new Set()
  for (const check of checks) {
    if (check.conclusion !== 'success') return null
    const step = check.steps?.find(({ name }) => name.startsWith(prefix))
    const sha = step?.name.slice(prefix.length, -1)
    if (step?.conclusion !== 'success' || !step.name.endsWith(')') || !SHA.test(sha ?? '')) {
      return null
    }
    revisions.add(sha)
  }
  return revisions.size === 1 ? [...revisions][0] : null
}

/** @public Loaded by actions/github-script in the CI workflow. */
export async function testedLinuxRun(github, context, workflowId) {
  const { repo, eventName, ref, sha } = context
  const branch = ref.replace(/^refs\/heads\//, '')
  let pullNumber = 0
  let head = sha
  let event
  if (eventName === 'push') {
    const { data: associated } = await github.rest.repos.listPullRequestsAssociatedWithCommit({
      ...repo,
      commit_sha: sha,
    })
    const merged = associated.filter(
      (pr) => pr.merged_at && pr.merge_commit_sha === sha && pr.base.ref === branch,
    )
    if (merged.length !== 1) return null
    pullNumber = merged[0].number
    head = merged[0].head.sha
    event = 'pull_request'
  } else if (eventName !== 'schedule') {
    return null
  }

  const { data } = await github.rest.actions.listWorkflowRuns({
    ...repo,
    workflow_id: workflowId,
    head_sha: head,
    status: 'success',
    ...(event ? { event } : { branch }),
    per_page: 10,
  })
  const treeOf = async (commit_sha) =>
    (await github.rest.git.getCommit({ ...repo, commit_sha })).data.tree.sha

  const eligibleEvents = event ? [event] : ['push', 'schedule', 'workflow_dispatch']
  let targetTree
  for (const run of data.workflow_runs) {
    if (run.conclusion !== 'success' || !eligibleEvents.includes(run.event)) continue
    const { data: jobs } = await github.rest.actions.listJobsForWorkflowRun({
      ...repo,
      run_id: run.id,
      filter: 'latest',
      per_page: 100,
    })
    const tested = testedCheckout(jobs, pullNumber)
    if (!tested) continue
    if (tested === sha) return run
    // The daily safety run requires a full run on this main commit, even for a content-identical
    // new commit. A successful reuse job is deliberately never counted as a full run.
    if (eventName === 'schedule') continue
    targetTree ??= await treeOf(sha)
    if ((await treeOf(tested)) === targetTree) return run
  }
  return null
}
