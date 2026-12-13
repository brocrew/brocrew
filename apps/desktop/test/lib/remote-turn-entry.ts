import { FakeRuntime } from '@brobot2/runtime/testing'
import type { StartOptions, ResumeOptions, SessionRef } from '@brobot2/runtime'
import { runAgentHost, systemDeps } from '../../src/server/command'
import { dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { agentHostFolders } from '../../src/server/agent-folders'

// The real service and transport with a scripted model; no account or credential is used.
const runtime = new FakeRuntime('codex')
const wrap = async (options: StartOptions | ResumeOptions, ref?: SessionRef) => {
  const handle = ref
    ? await runtime.resume(ref, options)
    : await runtime.start(options as StartOptions)
  const send = handle.send.bind(handle)
  const events = handle.events.bind(handle)
  const interrupt = handle.interrupt.bind(handle)
  const status = handle.status.bind(handle)
  let calling = false
  handle.status = () => (calling ? 'working' : status())
  let slowStop = false
  handle.events = async function* () {
    for await (const event of events()) {
      if (event.type === 'assistant_message' && event.text === 'echo: result after quit')
        await delay(500)
      yield event
    }
  }
  handle.interrupt = async () => {
    if (slowStop) await delay(500)
    await interrupt()
  }
  handle.send = async (text, origin, accepted) => {
    if (text === 'hold' || text === 'hold-stop') handle.holdNextTurn()
    slowStop = text === 'hold-stop'
    if (text === 'brocrew-sleep') {
      calling = true
      accepted?.()
      accepted = undefined
      try {
        await delay(1000)
        const answer = await options.agentTools!.tools[0]!.call({ from: 'sleeping-client' })
        text = answer.text
      } finally {
        calling = false
      }
    }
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

await runAgentHost(
  process.argv.slice(2),
  systemDeps({ codex: provider }, agentHostFolders(dirname(process.argv[1]!))),
)
