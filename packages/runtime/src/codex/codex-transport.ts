import { agentGitHubEnv, buildChildEnv } from '../internal/child-env'
import {
  SpawnStdioTransport,
  type SpawnStdioOptions,
  type StdioTransport,
} from '../internal/stdio-transport'

export {
  gracefulStopMs,
  StdioExited as CodexExited,
  StdioRequestRefused as CodexRequestRefused,
  type StdioIncoming as CodexIncoming,
  type StdioTransport as CodexTransport,
} from '../internal/stdio-transport'

export type SpawnCodexOptions = Omit<SpawnStdioOptions, 'name' | 'jsonrpc'>

/** `codex app-server` over the stdio transport. It omits `jsonrpc`. */
export class SpawnCodexTransport extends SpawnStdioTransport {
  /** Taken from our own env; parsing stderr would cut a path with spaces. */
  private readonly sqliteHome: string

  constructor(command: string, args: string[], options: SpawnCodexOptions) {
    super(command, args, { ...options, name: 'codex app-server' })
    this.sqliteHome = options.env['CODEX_SQLITE_HOME'] ?? options.env['CODEX_HOME'] ?? ''
  }

  protected override notified(method: string): void {
    if (method === 'item/started') this.lookAtTheTree()
  }

  protected override closedMessage(): string {
    return 'codex transport closed'
  }

  /**
   * The sqlite startup failure is the one stderr this rewords; any other exit forwards the stderr
   * tail.
   */
  protected override exitMessage(): string {
    if (!/failed to initialize sqlite state runtime/i.test(this.stderrTail)) {
      return super.exitMessage()
    }
    const where = this.sqliteHome ? ` in ${this.sqliteHome}` : ''
    return (
      `Codex could not open its own database${where}, so it stopped before it started. ` +
      `Something else was most likely using it at that moment — try again.`
    )
  }
}

export interface CodexLaunchContext {
  /** Working directory for the session (also the app-server child's cwd). */
  cwd: string
  /** Set as CODEX_HOME and CODEX_SQLITE_HOME. */
  providerHome: string
  apiKeyBound?: boolean
  /** See {@link SpawnStdioOptions.mayOutliveTheApp}. */
  mayOutliveTheApp?: boolean
}

/** A zero-arg test factory stays assignable. */
export type TransportFactory = (context: CodexLaunchContext) => StdioTransport

/** API-key launches use Codex's ephemeral credential store. */
export function codexAppServerArgs(apiKeyBound = false): string[] {
  return apiKeyBound
    ? ['-c', 'cli_auth_credentials_store="ephemeral"', 'app-server']
    : ['app-server']
}

/** The desktop app passes an absolute path: a Finder launch has a minimal PATH without codex. */
export function createSpawnTransportFactory(command = 'codex'): TransportFactory {
  return (context: CodexLaunchContext): StdioTransport => {
    const github = agentGitHubEnv(context.providerHome)
    // Codex's shell environment policy can filter tokens inherited from the app-server.
    const shellEnv = Object.entries(github).flatMap(([key, value]) => [
      '-c',
      `shell_environment_policy.set.${key}=${JSON.stringify(value)}`,
    ])
    return new SpawnCodexTransport(
      command,
      [...codexAppServerArgs(context.apiKeyBound), ...shellEnv],
      {
        cwd: context.cwd,
        ...(context.mayOutliveTheApp && { mayOutliveTheApp: true }),
        env: buildChildEnv({
          ...github,
          CODEX_HOME: context.providerHome,
          CODEX_SQLITE_HOME: context.providerHome,
        }),
      },
    )
  }
}
