import assert from 'node:assert/strict'
import path from 'node:path'
import { createHash } from 'node:crypto'

export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const demand = assert.ok
export const listProfilesPrompt = 'Ask Chrome for its enabled profiles.'
export const once = (text, before, after) => {
  demand(text.split(before).length === 2)
  return text.replace(before, after)
}
import { readOwnedFile } from './owned-files.mjs'
import { JOURNEY_PLUGINS, LIST_REQUEST, pluginSetFailure } from './expected-plugins.mjs'
export const readFile = (file, maximum = 16 * 1024 * 1024) => readOwnedFile(file, maximum)
export function below(root, child) {
  const relative = path.relative(root, child)
  return (
    relative !== '' &&
    !path.isAbsolute(relative) &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`)
  )
}
// The version of the newest published release, from its tag (`vX.Y.Z`), which the workflow reads
// once per run from GitHub's latest release, as release.yml finds its predecessor. The app under
// test is built with it, as a release build stamps its tag's version, so the public list's app
// floors are judged as a current app meets them.
export function releaseVersion(tag) {
  const match = /^v(\d+\.\d+\.\d+)$/.exec(tag ?? '')
  demand(match)
  return match[1]
}
// The tested commit is the app under test, built as the newest published release, on a hosted
// runner.
export function hosted(env = process.env, platform = process.platform, arch = process.arch) {
  demand(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted')
  demand(
    env.GITHUB_REPOSITORY === 'brocrew/brocrew' &&
      ['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME),
  )
  demand((platform === 'darwin' && arch === 'arm64') || (platform === 'win32' && arch === 'x64'))
  return {
    role: platform === 'darwin' ? 'mac' : 'windows',
    workflow: '.github/workflows/plugin-review.yml',
  }
}
export function networkReceipt(net) {
  demand(
    net && Object.keys(net).sort().join(',') === 'archiveMeasurements,archives,hops,list,synthetic',
  )
  demand(/^[a-f0-9]{64}$/.test(net.list))
  demand(net.synthetic === false)
  demand(Array.isArray(net.archiveMeasurements) && net.archives === net.archiveMeasurements.length)
  let target
  for (const a of net.archiveMeasurements) {
    demand(Object.keys(a).sort().join(',') === 'bytes,cpu,id,os,sha256,version')
    demand(Number.isSafeInteger(a.bytes) && a.bytes > 0 && /^[a-f0-9]{64}$/.test(a.sha256))
    if (target) demand(target === a.os + '/' + a.cpu)
    target = a.os + '/' + a.cpu
  }
  const ids = net.archiveMeasurements.map((a) => a.id)
  const [os, cpu] = (target ?? '').split('/')
  const setFailure = pluginSetFailure(os, cpu, ids)
  if (setFailure) throw new Error(setFailure)
  const requests = [LIST_REQUEST, ...ids]
  demand(Array.isArray(net.hops) && net.hops.length >= 4 && net.hops.length <= 32)
  for (const hop of net.hops) {
    demand(Object.keys(hop).sort().join(',') === 'host,request,status')
    demand(requests.includes(hop.request))
    demand(
      [
        'raw.githubusercontent.com',
        'github.com',
        'release-assets.githubusercontent.com',
        'objects.githubusercontent.com',
      ].includes(hop.host),
    )
    demand([200, 301, 302, 303, 307, 308].includes(hop.status))
  }
  for (const key of requests)
    demand(net.hops.filter((h) => h.request === key).at(-1)?.status === 200)
  return net
}
/** Quit stops the idle service by itself, within a bound. */
export function serviceReceipt(service) {
  demand(
    service &&
      Object.keys(service).sort().join(',') ===
        'goneBoundMs,goneMs,heldWhileRunning,noLeaseAfterQuit,stoppedBy',
  )
  demand(service.stoppedBy === 'stopped by Quit, not by expiry')
  demand(service.heldWhileRunning === true && service.noLeaseAfterQuit === true)
  demand(service.goneBoundMs === 60000)
  demand(
    Number.isInteger(service.goneMs) &&
      service.goneMs >= 0 &&
      service.goneMs <= service.goneBoundMs,
  )
  return service
}
export function receipt(value) {
  demand(value?.schema === 1 && value.scope === 'synthetic-v2-review')
  demand(value.publicBinary === false && value.publication === false)
  demand(value.packageSha256 === null || /^[a-f0-9]{64}$/.test(value.packageSha256))
  demand(value.cleanup?.directClosed === true && value.cleanup?.twoEmptySamples === true)
  serviceReceipt(value.service)
  for (const id of JOURNEY_PLUGINS) {
    const p = value.plugins?.[id]
    demand(
      p &&
        [
          'review',
          'cancelZeroInstalls',
          'staleRefused',
          'confirmed',
          'running',
          'configured',
          'removed',
          'nativeDetailsMatched',
        ].every((k) => p[k] === true),
    )
  }
  demand(
    ['agentToolAnswered', 'concurrentWorkspaces', 'restartRetained', 'reinstallRetained'].every(
      (key) => value.plugins.chrome[key] === true,
    ),
  )
  networkReceipt(value.unmodifiedNetwork)
  demand(
    value.unmodifiedNetwork.archiveMeasurements.every(
      (a) => a.os === value.measurement?.platform && a.cpu === value.measurement?.arch,
    ),
  )
  demand(value.platformMeasured === true && value.packageSha256 !== null)
  demand(value.plugins.whatsapp.bridgeObserved === true)
  return value
}
