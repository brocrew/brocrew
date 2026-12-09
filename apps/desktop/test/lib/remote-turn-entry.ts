import { FakeRuntime } from '@brobot2/runtime/testing'
import type { StartOptions, ResumeOptions, SessionRef } from '@brobot2/runtime'
import { runServer, systemDeps } from '../../src/server/command'
import { dirname } from 'node:path'
import { serverAgentFolders } from '../../src/server/agent-folders'

// The real service and transport with a scripted model; no account or credential is used.
const runtime = new FakeRuntime('codex')
const wrap = async (options: StartOptions | ResumeOptions, ref?: SessionRef) => {
  const handle = ref
    ? await runtime.resume(ref, options)
    : await runtime.start(options as StartOptions)
  const send = handle.send.bind(handle)
  handle.send = async (text, origin, accepted) => {
    if (text === 'hold') handle.holdNextTurn()
    if (text === 'brocrew-tool') {
      const answer = await options.agentTools!.tools[0]!.call({ from: 'server' })
      text = answer.text
    }
    if (text.startsWith('brocrew-file:')) {
      const answer = await options.agentTools!.tools[1]!.call({
        resources: [text.slice('brocrew-file:'.length)],
      })
      text = answer.text
    }
    return send(text, origin, accepted)
  }
  return handle
}
const provider = {
  readiness: async () => ({ state: 'ready' as const, reason: 'Stand-in is ready.' }),
  models: () => runtime.listModels({ providerHome: '/unused' }),
  runtime: () => ({
    provider: 'codex' as const,
    start: (options: StartOptions) => wrap(options),
    resume: (ref: SessionRef, options: ResumeOptions) => wrap(options, ref),
    listModels: runtime.listModels.bind(runtime),
  }),
}

await runServer(
  process.argv.slice(2),
  systemDeps({ codex: provider }, serverAgentFolders(dirname(process.argv[1]!))),
)
