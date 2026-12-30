import type { ServerState } from '@brobot2/shared/remote-server'
import type { AgentRuntime } from '@brobot2/runtime'

/** What one provider does on a server: gets itself ready, and says whether it can work. */
export interface AgentHostProvider {
  /** Ask after any other checks whether the currently saved sign-in was refused. */
  readiness(refused: () => boolean): Promise<ServerState>
  /** Tells the saved sign-in from any other; null where none is saved in a file. */
  savedSignIn?(): string | null
  models(): Promise<unknown>
  runtime?(): AgentRuntime
}

export interface AgentHostFacts {
  readonly user: string
  /** Whether systemd keeps this account's services running after it logs out. */
  readonly lingerOn: (user: string) => Promise<boolean>
}

/**
 * What the server is: the provider's own answer, with the one thing the service itself needs.
 * Every admin step is joined into one line and one command.
 */
export async function agentHostReadiness(
  provider: AgentHostProvider,
  { user, lingerOn }: AgentHostFacts,
  refused: () => boolean = () => false,
): Promise<ServerState> {
  const lingers = await lingerOn(user).catch(() => undefined)
  const answer = await provider.readiness(refused)
  if (answer.state === 'cannot-connect') return answer
  const steps: ServerState[] = answer.state === 'needs-admin' ? [answer] : []
  if (lingers === false) {
    steps.unshift({
      state: 'needs-admin',
      reason: 'The service stops when you log out.',
      command: `sudo loginctl enable-linger ${user}`,
    })
  }
  if (steps.length === 0) return answer
  return {
    state: 'needs-admin',
    reason: 'The server needs one admin command.',
    command: steps.map((step) => step.command).join(' && '),
    ...(answer.version === undefined ? {} : { version: answer.version }),
  }
}
