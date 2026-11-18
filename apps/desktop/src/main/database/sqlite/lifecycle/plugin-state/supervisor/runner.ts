// Self-contained standalone Node entry. Electron never owns the global process tree.
import { dirname, join } from 'node:path'
import { createPluginNodeHost } from '../../../../../plugins/node-host'
import { resumePluginNodeRuntime } from '../../../../../plugins/node-runtime'
import { sourceBytes, digest } from '../../../../../plugins/node-host-files'
import { writeReceipt } from '../../../../../../../resources/plugin-host/receipts.mjs'
import { PluginSupervisor } from './owner'
import { createSupervisedPluginHost } from './node-host'
import { bootstrapPluginLifecycle } from '../lifecycle/bootstrap'
import { pluginStartupStderr } from '../../../../../plugins/startup-failure'
import { LaunchConfig } from '../../../../../plugins/supervisor/launch-format'
import { checkedSharedDataOwner } from '../../../../../plugins/shared-data'
import { previousRunsProvenStopped } from '../../../../../plugins/supervisor/recovery-proof'
import { recordDrainTrace } from '../../../../../plugins/supervisor/drain-trace'
import { openLog, serviceLogFile } from '../../../../../logging/log'
import { PluginSupervisorError } from '../../../../../plugins/supervisor/protocol'

export async function startPluginSupervisor(configPath: string, expectedDigest: string) {
  const bytes = await sourceBytes(configPath, 1024 * 1024)
  if (!/^[a-f0-9]{64}$/.test(expectedDigest) || digest(bytes) !== expectedDigest)
    throw new Error('unavailable')
  const config = LaunchConfig.parse(JSON.parse(bytes.toString('utf8')))
  openLog(serviceLogFile(config.root), { console: false, sync: true })
  if (config.sharedDataOwner)
    checkedSharedDataOwner(config.sharedDataOwner, join(config.root, 'host'))

  const runtime = await resumePluginNodeRuntime(config.runtime)
  const receipts = dirname(configPath)
  const owner = await PluginSupervisor.start({
    root: config.root,
    workspaceRoots: config.workspaceRoots,
    lifecycle: Boolean(config.lifecycle),
    recoverPrevious: async (previous) => {
      if (await previousRunsProvenStopped(config.root, { previous })) return true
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
  const host = createPluginNodeHost({
    root: join(config.root, 'host'),
    runtime,
    browserExecutable: config.browserExecutable,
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
        process.exit(drained && stopped.exited ? 0 : 1)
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
  writeReceipt(receipts, 'service.json', { format: 1, ready: true, pid: process.pid })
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
