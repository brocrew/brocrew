import type { Provider } from '@brobot2/shared'
import type { RemoteLink, RemoteOperation } from '@brobot2/shared/remote-link'
import type {
  AgentRuntime,
  ProviderRuntimeContext,
  SessionHandle,
  StartOptions,
  TurnProvenance,
} from '../runtime'
import type { SessionRef } from '../session-ref'
import { remoteMethods, sessionState } from './state'
import { toolsOnServer, type RemoteTools } from './tools'
import { remoteFailure } from './errors'

interface TurnRequest {
  key: string
  provider: Provider
  options: StartOptions
  ref?: SessionRef
  tools?: RemoteTools
}

/** Live handles belong to the service, so ending an SSH session never stops a turn. */
export function turnOperations(deps: {
  runtimeFor(provider: Provider): AgentRuntime
  afterStart?(provider: Provider, options: StartOptions): unknown
}) {
  const sessions = new Map<string, SessionHandle>()
  const launching = new Map<string, AbortController>()
  const waits = new Map<string, { key: string; release(): void }>()
  return {
    running: () =>
      [...sessions.values()].filter(
        (one) => one.status() !== 'idle' && one.status() !== 'ended' && one.status() !== 'errored',
      ).length,
    bind(link: RemoteLink): void {
      const operation = (name: string, run: RemoteOperation) =>
        link.handle(name, async (args) => {
          try {
            return await run(args, link)
          } catch (error) {
            throw remoteFailure(error)
          }
        })
      const launch = async (raw: unknown, resume: boolean) => {
        const { key, provider, options, ref, tools } = raw as TurnRequest
        const runtime = deps.runtimeFor(provider)
        const controller = new AbortController()
        launching.set(key, controller)
        const context: ProviderRuntimeContext = {
          ...options,
          signal: controller.signal,
          agentTools: toolsOnServer(link, key, tools),
        }
        let handle: SessionHandle
        try {
          handle = resume
            ? await runtime.resume(ref!, context)
            : await runtime.start({ ...options, ...context })
        } finally {
          launching.delete(key)
        }
        sessions.set(key, handle)
        const tell = (extra: object) =>
          link.tell(`event:${key}`, { state: sessionState(handle), ...extra })
        void (async () => {
          try {
            for await (const event of handle.events()) tell({ event })
            tell({ ended: true })
          } catch (error) {
            if (error instanceof Error) tell({ error: error.message })
          }
        })()
        return { state: sessionState(handle), facts: deps.afterStart?.(provider, options) }
      }
      operation('turn.start', (raw) => launch(raw, false))
      operation('turn.resume', (raw) => launch(raw, true))
      operation('turn.cancel', (raw) => launching.get((raw as { key: string }).key)?.abort())
      operation('turn.wait', (raw) => {
        const { key, wait, waiting } = raw as { key: string; wait: string; waiting: boolean }
        if (waiting) {
          const handle = sessions.get(key)
          if (!handle) throw new Error('The server conversation is gone.')
          waits.set(wait, { key, release: handle.waitForAPerson() })
        } else {
          waits.get(wait)?.release()
          waits.delete(wait)
        }
      })
      operation('turn.call', async (raw) => {
        const { key, method, args } = raw as {
          key: string
          method: (typeof remoteMethods)[number]
          args: unknown[]
        }
        const handle = sessions.get(key)
        if (!handle) throw new Error('The server conversation is gone.')
        if (!remoteMethods.includes(method) || typeof handle[method] !== 'function')
          throw new Error(`No such session operation: ${method}`)
        let value: unknown
        if (method === 'send') {
          value = await handle.send(
            args[0] as string,
            (args[1] as TurnProvenance | null) ?? undefined,
            () => {
              link.tell(`event:${key}`, { state: sessionState(handle), accepted: args[2] })
            },
          )
        } else {
          // JSON writes an omitted positional argument as null; these methods take undefined.
          const parameters = args.map((one) => (one === null ? undefined : one))
          value = await Reflect.apply(
            handle[method] as (...args: unknown[]) => unknown,
            handle,
            parameters,
          )
        }
        if (method === 'close') {
          sessions.delete(key)
          for (const [id, wait] of waits) {
            if (wait.key === key) {
              wait.release()
              waits.delete(id)
            }
          }
        }
        return { value, state: sessionState(handle) }
      })
    },
  }
}
