// This process survives a window host crash long enough to prove owned child groups have exited.
// On Windows the server is held in a job object instead of a process group (windows-job.ps1).
import { fork } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stopGroups, groupIdentity, pluginServerLaunch } from './process-groups.mjs'
import { writeReceipt } from './receipts.mjs'
import { startJobKeeper } from './windows-job.mjs'
// stderr is a pipe to the plugin service, kept as the cause when this guardian dies at start.
// If the service has gone first, a later write (a Node warning) must not end the guardian.
process.stderr.on('error', () => {})
const configPath = process.argv[2]
const config = JSON.parse(readFileSync(configPath, 'utf8'))
const receiptRoot = dirname(configPath)
const receipt = () => ({
  format: 1,
  runId: config.runId,
  pluginId: config.pluginId,
  releaseDigest: config.releaseDigest,
  guardianPid: process.pid,
  groups: [...groups],
})
const groups = new Map()
let uncertain = false
let finishing = false
let closed = false
let admitted = false
let awaiting = false
let admissionSent = false
/** The server, once forked. */
let child
let stderr = '',
  stderrTruncated = false
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/**
 * How long a stop waits for the server's own shutdown before its group or job is ended. With the
 * group's grace and kill after it, the whole stop stays inside the host's 10 s cap (node-host.ts).
 */
const SERVER_STOP_MS = 2000
function releaseEntry() {
  if (!finishing && admitted && awaiting && !admissionSent && child.connected) {
    admissionSent = true
    child.send(
      { channel: 'brocrew-plugin-node:v1', runId: config.runId, type: 'admitted' },
      () => {},
    )
  }
}
let closedResolve
const childClosed = new Promise((resolve) => {
  closedResolve = resolve
})
const send = (value) => {
  if (process.connected)
    process.send({ channel: 'brocrew-plugin-node:v1', runId: config.runId, ...value }, () => {})
}
// A first open compiles the job code, which can take tens of seconds on a cold machine.
const keeper =
  process.platform === 'win32'
    ? startJobKeeper({
        scripts: dirname(fileURLToPath(import.meta.url)),
        cache: config.keeperCache,
        openMs: 120_000,
        name: config.windowsJob?.name ?? '',
      })
    : null
/**
 * Stops the server and ends its job. The server is asked to stop over its channel, since a signal
 * on Windows ends a process at once and its own shutdown would never run; then the job is ended,
 * and it must be empty in time. The job's process count is the proof a process group gives elsewhere.
 */
async function endJob() {
  if (child?.connected)
    child.send({ channel: 'brocrew-plugin-node:v1', runId: config.runId, type: 'stop' }, () => {})
  await Promise.race([childClosed, pause(SERVER_STOP_MS)])
  const ended = await keeper.terminate()
  for (const until = performance.now() + 2000; performance.now() < until;) {
    if ((await keeper.count()) === 0) return ended
    await pause(25)
  }
  return false
}
/** Why the guardian stopped, in one closed word, kept in the run's exit receipt. */
let cause = null
async function finish(why = 'stop') {
  cause ??= why
  if (finishing) return
  finishing = true
  let exited
  if (keeper) {
    const empty = child ? await endJob() : true
    // A server the job refused is ended through this process's own handle on it.
    if (child && !closed) child.kill('SIGKILL')
    if (child) await Promise.race([childClosed, pause(2000)])
    // The keeper's exit closes its job: a stop is clean only once it has gone, even one that
    // came while the keeper was still compiling its code.
    const keeperGone = await keeper.end()
    exited = !uncertain && (!child || closed) && empty && keeperGone
  } else {
    // The server is asked first, as on Windows. A browser saves its recent data only when its
    // server closes it; the group's signal would make it quit at once and lose that data.
    if (child && !closed) child.kill('SIGTERM')
    if (child?.pid) await Promise.race([childClosed, pause(SERVER_STOP_MS)])
    await stopGroups(groups)
    await Promise.race([childClosed, pause(2000)])
    exited = !uncertain && closed && (await stopGroups(groups, 0))
  }
  await Promise.all(
    ['auth.json', 'launch.json'].map((name) => rm(join(receiptRoot, name), { force: true })),
  )
  writeReceipt(receiptRoot, 'exit.json', {
    ...receipt(),
    exited,
    cause,
    ...(keeper ? { keeperPid: keeper.pid } : {}),
    ...(keeper && openedMs === null ? { keeperFailure: keeper.reason } : {}),
  })
  try {
    writeReceipt(receiptRoot, 'stderr.json', {
      format: 1,
      runId: config.runId,
      pluginId: config.pluginId,
      cause,
      output: stderr,
      truncated: stderrTruncated,
    })
  } catch {
    // A diagnostic write must not prevent the stopped acknowledgment.
  }
  await new Promise((resolve) => {
    if (!process.connected) return resolve()
    process.send(
      { channel: 'brocrew-plugin-node:v1', runId: config.runId, type: 'stopped', exited },
      () => resolve(),
    )
  })
  process.exit(exited ? 0 : 1)
}
process.once('disconnect', () => {
  void finish('host-gone')
})
process.once('SIGTERM', () => {
  void finish('signal')
})
process.once('SIGINT', () => {
  void finish('signal')
})
process.on('message', (message) => {
  if (message?.channel !== 'brocrew-plugin-node:v1' || message.runId !== config.runId) return
  if (message.type === 'stop') void finish()
  else if (
    !finishing &&
    child?.connected &&
    ['conversation-message-reply', 'workspace-connected'].includes(message.type)
  )
    child.send(message, () => {})
  else if (
    message.type === 'admit' &&
    !finishing &&
    child &&
    groups.has(child.pid) &&
    message.pid === child.pid &&
    message.birth === groups.get(child.pid)
  ) {
    admitted = true
    releaseEntry()
  }
})
/** How long the keeper took to open its job, kept in the run's process receipt on Windows. */
let openedMs
let jobIdentity
if (keeper) {
  openedMs = await keeper.opened
  jobIdentity = openedMs === null ? null : await keeper.identity()
  // Without a job nothing may start: the refusal is closed, and nothing was left running.
  if (
    openedMs === null ||
    !jobIdentity ||
    !config.windowsJob ||
    config.windowsJob.format !== 1 ||
    config.windowsJob.name !== `Local\\BroCrew.Plugin.${config.windowsJob.nonce}` ||
    config.windowsJob.runId !== config.runId ||
    config.windowsJob.pluginId !== config.pluginId ||
    config.windowsJob.releaseDigest !== config.releaseDigest ||
    config.windowsJob.name !== jobIdentity.name
  ) {
    send({ type: 'unsupported', reason: keeper.reason })
    await finish('keeper')
  } else send({ type: 'job', openedMs })
}
if (!finishing) {
  child = fork(config.entry, [], {
    ...pluginServerLaunch(
      process.execPath,
      join(dirname(fileURLToPath(import.meta.url)), 'server.mjs'),
    ),
    cwd: config.home,
    env: process.env,
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  })
  let firstLine, errorLine
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => {
    stderr += chunk
    firstLine ??= stderr.match(/[^\r\n]*\S[^\r\n]*\r?\n/)?.[0]?.slice(0, 16384)
    errorLine ??= stderr.match(/^[\w.]*Error(?:\s*\[[^\]\n]+\])?:[^\n]*\n/m)?.[0]?.slice(0, 16384)
    stderrTruncated ||= stderr.length > 16384
    stderr = stderr.slice(-16384)
  })
  child.on('message', (message) => {
    if (message?.channel !== 'brocrew-plugin-node:v1' || message.runId !== config.runId) return
    if (message.type === 'awaiting-admission') {
      awaiting = true
      send({ type: 'awaiting-admission', serverPid: child.pid })
      releaseEntry()
      return
    }
    if (
      admissionSent &&
      !finishing &&
      message?.type === 'listening' &&
      Number.isInteger(message.port) &&
      message.port > 0 &&
      message.port <= 65535
    )
      void (keeper ? keeper.priorityClamped() : Promise.resolve(undefined)).then((clamped) =>
        send({
          type: 'listening',
          port: message.port,
          serverPid: child.pid,
          ...(keeper ? { priorityClamped: clamped } : {}),
        }),
      )
    else if (admissionSent && !finishing && message.type === 'conversation-message')
      send({ type: message.type, request: message.request, message: message.message })
    else if (message?.type === 'failed') void finish('server-failed')
  })
  child.once('error', (error) => {
    send({ type: 'server-closed', exitCode: null, signal: null, stderr: error.message })
    void finish('server-error')
  })
  child.once('close', (exitCode, signal) => {
    if (!finishing || cause === 'server-failed')
      send({
        type: 'server-closed',
        exitCode,
        signal,
        stderr: errorLine ?? firstLine ?? stderr,
        stderrOutput: stderr,
        stderrTruncated,
      })
    closed = true
    closedResolve()
    void finish('server-closed')
  })
  if (child.pid) {
    // The server waits for admission before any plugin code runs, so it has started nothing yet.
    const birth = keeper ? await keeper.assign(child.pid) : groupIdentity(child.pid)
    if (birth) groups.set(child.pid, birth)
    else uncertain = true
    if (keeper && birth) {
      // Assignment is real and durable before the server can evaluate any plugin code.
      writeReceipt(receiptRoot, 'job-ready.json', {
        ...receipt(),
        nonce: config.windowsJob.nonce,
        state: 'assigned-ready',
        job: jobIdentity,
        server: { pid: child.pid, birth },
      })
    }
    writeReceipt(receiptRoot, 'process.json', { ...receipt(), ...(keeper ? { openedMs } : {}) })
    send({ type: 'group', pid: child.pid, birth })
    if (keeper && !birth) void finish('assign-refused')
  }
}
if (!process.connected) void finish('host-gone')
