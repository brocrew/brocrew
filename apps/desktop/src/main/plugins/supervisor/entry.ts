// Self-contained standalone Node entry. Electron never owns the global process tree.
import { dirname } from 'node:path'
import { createPluginNodeHost } from '../node-host'
import { removeOtherRuntimes, resumePluginNodeRuntime } from '../node-runtime'
import { sourceBytes, digest } from '../node-host-files'
import { writeReceipt } from '../../../../resources/plugin-host/receipts.mjs'
import { PluginSupervisor } from './owner'
import { createSupervisedPluginHost } from './node-host'
import { bootstrapPluginLifecycle } from '../lifecycle/bootstrap'
import { pluginStartupStderr } from '../startup-failure'
import { LaunchConfig } from './launch-format'
import { checkedSharedDataOwner } from '../shared-data'
import { previousRunsProvenStopped } from './recovery-proof'
import { recordDrainTrace } from './drain-trace'
import { openLog, serviceLogFile } from '../../logging/log'
import { PluginSupervisorError, ownerDiagnosticLine } from './protocol'
import { pluginHostRoot } from '../root-layout'

export async function runPluginSupervisor(configPath: string, expectedDigest: string) {
  const bytes = await sourceBytes(configPath, 1024 * 1024)
  if (!/^[a-f0-9]{64}$/.test(expectedDigest) || digest(bytes) !== expectedDigest)
    throw new Error('unavailable')
  const config = LaunchConfig.parse(JSON.parse(bytes.toString('utf8')))
  openLog(serviceLogFile(config.root), { console: false, sync: true })
  if (config.sharedDataOwner)
    checkedSharedDataOwner(config.sharedDataOwner, pluginHostRoot(config.root))

  const runtime = await resumePluginNodeRuntime(config.runtime)
  const receipts = dirname(configPath)
  const owner = await PluginSupervisor.start({
    root: config.root,
    workspaceRoots: config.workspaceRoots,
    lifecycle: Boolean(config.lifecycle),
    // Cover quit and reopen or an app update. Real update duration has not been measured.
    idleGraceMs: 10 * 60_000,
    recoverPrevious: async (previous) => {
      if (await previousRunsProvenStopped(config.root, config.runtime.directory)) return true
      throw new PluginSupervisorError('cleanup-pending', {
        diagnostic: {
          phase: previous?.phase ?? 'missing',
          stage: 'recovery',
          probe: 'no-answer',
          reason: 'proof-pending',
        },
      })
    },
    traceDrain: recordDrainTrace,
    // Retain the failed record; guardians reap on disconnect and the next owner recovers it.
    onBlocked: () => {
      void stop()
    },
  })
  // Copies left by earlier releases: this owner holds the fence and no earlier run is alive.
  void removeOtherRuntimes(config.runtime.directory)
  const host = createPluginNodeHost({
    root: pluginHostRoot(config.root),
    runtime,
    sharedDataOwner: config.sharedDataOwner,
  })
  const service = createSupervisedPluginHost(owner, host)
  const reportFailure = (error: unknown) => {
    const message =
      error instanceof Error && error.name !== 'ZodError'
        ? error.message
        : 'Invalid plugin service configuration'
    console.error(pluginStartupStderr(message) ?? 'Plugin service failed')
  }
  let startupFailed = false
  let stopping: Promise<void> | undefined
  function stop(): Promise<void> {
    return (stopping ??= (async () => {
      let drained = false
      try {
        drained = await owner.shutdown()
      } catch (error) {
        reportFailure(error)
      }
      try {
        const stopped = await host.stop()
        process.exit(!startupFailed && drained && stopped.exited ? 0 : 1)
      } catch (error) {
        reportFailure(error)
        process.exit(1)
      }
    })())
  }
  process.on('SIGTERM', () => {
    void stop()
  })
  process.on('SIGINT', () => {
    void stop()
  })
  void owner.closed.then(stop)
  try {
    writeReceipt(receipts, 'service.json', { format: 1, ready: true, pid: process.pid })
  } catch (error) {
    // The listener already owns the fence. Drain it before reporting a failed start.
    startupFailed = true
    reportFailure(error)
    await stop()
    throw error
  }
  if (config.lifecycle) {
    const bootstrap = async () => {
      while (!owner.acceptsStarts()) await new Promise((resolve) => setTimeout(resolve, 10))
      await bootstrapPluginLifecycle({
        root: config.root,
        workspaceRoots: config.workspaceRoots,
        owner,
        host,
        plan: config.lifecycle!,
      })
      writeReceipt(receipts, 'lifecycle.json', { format: 1, ready: true })
    }
    void bootstrap().catch((error) => {
      reportFailure(error)
      void stop()
    })
  }
  return { owner, service }
}
if (typeof require !== 'undefined' && require.main === module) {
  void runPluginSupervisor(process.argv[2]!, process.argv[3]!).catch((error) => {
    console.error(
      pluginStartupStderr(
        error instanceof PluginSupervisorError && error.diagnostic
          ? ownerDiagnosticLine(error.diagnostic)
          : error instanceof Error && error.name !== 'ZodError'
            ? error.message
            : 'Invalid plugin service configuration',
      ) ?? 'Plugin service failed',
    )
    process.exitCode = 1
  })
}
