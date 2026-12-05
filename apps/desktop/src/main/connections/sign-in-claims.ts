import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ProviderSignIn } from '@brobot2/runtime/provider-module'
import type { ProviderAuthOps } from '../providers/auth-operations'
import { claimResource, type ResourceClaim } from './held-resources'

/** What a provider says of its sign-in port: which sign-ins share it, and the refusal. */
export interface SignInPorts {
  key(provider: Provider, profileId: string): string
  conflict(provider: Provider, holder: string, profileId: string): Error
}

/** A sign-in admitted to its port and folder, not yet started. */
export interface AdmittedSignIn {
  /** Starts the program. The claims go once the flow is cancelled and has really ended. */
  start(signal: AbortSignal, connection?: ProviderConnection): Promise<ProviderSignIn>
  /** Lets go when nothing was started; once a flow was cancelled, that cancel decides. */
  release(): void
}

/** The program's own login, where every gesture that writes it holds the folder it writes. */
export type ProgramLogin = Omit<ProviderAuthOps, 'signIn'> & {
  /** Refuses at once, before anything opens, while another gesture holds the port or folder. */
  claimSignIn(provider: Provider, profileId: string): AdmittedSignIn
}

/**
 * One admission for every gesture that can change what is signed in to a home (265 §2): refused,
 * never queued. The refusal names the gesture that holds the home, never the path.
 */
function claimFolder(
  ops: ProviderAuthOps,
  provider: Provider,
  profileId: string,
  gesture: string,
): ResourceClaim {
  const claimed = claimResource(`credential:${ops.credentialHome(provider, profileId)}`, gesture)
  if (!claimed.ok) {
    throw new Error(
      `this profile's ${provider} sign-in is already being changed — ${claimed.holder} is in ` +
        `progress — so ${gesture} was not started. Wait for that to finish and try again.`,
    )
  }
  return claimed.claim
}

export function claimedProgramLogin(ops: ProviderAuthOps, ports: SignInPorts): ProgramLogin {
  return {
    // Member by member: what is given may be an object whose methods are on its prototype.
    credentialHome: (...ask) => ops.credentialHome(...ask),
    check: (...ask) => ops.check(...ask),
    ...(ops.probe === undefined ? {} : { probe: (...ask) => ops.probe!(...ask) }),
    ...(ops.hasNewerCopy === undefined
      ? {}
      : { hasNewerCopy: (...ask) => ops.hasNewerCopy!(...ask) }),
    claimSignIn(provider, profileId) {
      // The port first (257 §1): its refusal names the profile holding the browser flow.
      const port = claimResource(`oauth:${ports.key(provider, profileId)}`, profileId)
      if (!port.ok) throw ports.conflict(provider, port.holder, profileId)
      let folder: ResourceClaim
      try {
        folder = claimFolder(ops, provider, profileId, 'a sign-in')
      } catch (error) {
        port.claim.release()
        throw error
      }
      const release = (after?: Promise<unknown>): void => {
        port.claim.release(after)
        folder.release(after)
      }
      return {
        async start(signal, connection) {
          const flow = await (connection === undefined
            ? ops.signIn(provider, profileId, signal)
            : ops.signIn(provider, profileId, signal, connection))
          return {
            authUrl: flow.authUrl,
            completed: flow.completed,
            // Held until the program has really gone, not until a caller stops waiting (293 §2).
            cancel() {
              const ended = flow.cancel()
              release(ended)
              return ended
            },
          }
        },
        release: () => release(),
      }
    },
    async reprovision(...gesture) {
      const folder = claimFolder(ops, gesture[0], gesture[1], 'a re-copy')
      try {
        return await ops.reprovision(...gesture)
      } finally {
        folder.release()
      }
    },
    async replaceARefusedCopy(...gesture) {
      let folder: ResourceClaim
      try {
        folder = claimFolder(ops, gesture[0], gesture[1], 'a refused copy’s replacement')
      } catch {
        // A person's gesture already changing that home leaves it alone.
        return 'not-tried'
      }
      try {
        return await ops.replaceARefusedCopy(...gesture)
      } finally {
        folder.release()
      }
    },
  }
}
