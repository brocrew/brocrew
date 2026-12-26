import type { ServerState } from '@brobot2/shared/remote-server'
import { SIGN_IN_REFUSED_HERE, type AgentRuntime } from '@brobot2/runtime'

/** What one provider does on a server: gets itself ready, and says whether it can work. */
export interface AgentHostProvider {
  /** `refused`: the sign-in saved here is one the provider refused. */
  readiness(refused: boolean): Promise<ServerState>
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
  refused = false,
  refusalWasSaid = false,
): Promise<ServerState> {
  const lingers = await lingerOn(user).catch(() => undefined)
  const said = await provider.readiness(refused)
  // Claude drops a saved sign-in once it is refused, and then says only that nobody is signed in.
  const answer =
    refusalWasSaid && said.state === 'not-signed-in'
      ? { ...said, reason: SIGN_IN_REFUSED_HERE }
      : said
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
