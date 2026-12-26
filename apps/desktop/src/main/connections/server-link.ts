import type { AgentRuntime, ModelChoice } from '@brobot2/runtime'
import type { Provider, ServerTarget } from '@brobot2/shared'
import type { ServerState } from '@brobot2/shared/remote-server'
import type { ConnectionKind } from './kind'

/** The server an address leads to, and whether this connection's agents have worked there. */
export interface ServerLook {
  readonly server: string
  readonly worked: boolean
}

/** What the host asks of the server side; the host names no provider's program in it. */
export interface ServerLink {
  /** Sets up the agent host where it is missing, then asks it. Answers `cannot-connect` when it cannot. */
  check(of: ServerTarget, signal?: AbortSignal): Promise<ServerState>
  /** Stops and disables the removed connection's own service there; touches no other. */
  remove?(of: ServerTarget): Promise<void>
  /** Which server the address leads to. Refused when it can't be reached. */
  look?(of: ServerTarget): Promise<ServerLook>
  /** The models the provider's program on that server offers. Installs nothing. */
  models(of: ServerTarget, signal?: AbortSignal): Promise<ModelChoice[]>
  runtime(of: ServerTarget): AgentRuntime
  /** Whether it could not be reached just now, as far as is known without asking it. */
  notReached?(host: string): boolean
}

/**
 * The agent host as the door hands it out, with the provider's model-reading operation. The lasting
 * connection is opened by a start, not before: a server still to be set up hangs up on it at once.
 */
export function aServerRuntime(of: ServerTarget, link: ServerLink): AgentRuntime {
  return {
    provider: of.provider,
    start: (options) => link.runtime(of).start(options),
    resume: (ref, options) => link.runtime(of).resume(ref, options),
    listModels: (context) => link.models(of, context.signal),
  }
}

/** The help page for adding a server; the one place its address is written. */
const REMOTE_SERVER_HELP_URL = 'https://brocrew.app/help/remote-server'

/** The kind of connection that runs on a server, as a provider offers it. */
export function serverKind(provider: Provider): ConnectionKind<never> {
  return {
    id: `${provider}-server`,
    provider,
    label: 'Remote server',
    fields: [
      { name: 'host', label: 'Linux server', secret: false, placeholder: 'build-box or you@host' },
    ],
    note: 'Agents remember separately on each server. First run `ssh <server>` once in Terminal.',
    help: { label: 'Help', url: REMOTE_SERVER_HELP_URL },
    onAServer: true,
    prepare: async () => {
      throw new Error('A server runs its own agent host, so there is nothing to prepare here.')
    },
  }
}
