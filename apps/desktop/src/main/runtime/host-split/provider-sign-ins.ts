import { type Provider, type ProviderConnection } from '@brobot2/shared'
import type { ProviderSignInResult } from '../../../shared/runtime-ipc'
import { type ReprovisionOutcome, transientSetupFailureOf } from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { providerDefinitions, type AdmittedSignIn } from '../../providers/index'
import type { RuntimeHostDeps } from '../host-dependencies'

/** What ProviderSignIns reaches in RuntimeHost, each read only when called. */
interface ProviderSignInsHost {
  providerLoginChanged(provider: Provider, profileId?: string): void
  forgetModels(provider: Provider, connectionId?: string): void
  runSignIn(
    admitted: AdmittedSignIn,
    provider: Provider,
    profileId: string,
    key: string,
    connection: ProviderConnection,
  ): Promise<ProviderSignInResult>
}

type ProviderSignInsDeps = Pick<RuntimeHostDeps, 'door'>

/** A person's own steps with a provider's sign-in: copying the machine's into a profile again, and signing in. */
export class ProviderSignIns {
  constructor(
    private readonly readDeps: () => ProviderSignInsDeps,
    private readonly host: ProviderSignInsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): ProviderSignInsDeps {
    return this.readDeps()
  }

  async reprovisionProviderAuth(
    provider: Provider,
    profileId: string,
    connectionId?: string,
  ): Promise<ReprovisionOutcome> {
    const connection = this.theConnectionAGestureMeans(provider, connectionId)
    try {
      return await this.recopy(provider, profileId, connection)
    } catch (error) {
      const shortage = transientSetupFailureOf(error)
      if (shortage === null) throw error
      console.warn(`runtime host did not re-copy a sign-in: ${errorMessage(error)}`)
      throw new Error(
        shortage === 'EMFILE'
          ? 'Your machine sign-in was not copied: BroCrew had too many files open. Quit and reopen BroCrew, then copy it again.'
          : 'Your machine sign-in was not copied: this machine ran short of open files, processes or memory. Close an app you are not using, or quit and reopen BroCrew, then copy it again.',
        { cause: error },
      )
    } finally {
      this.host.providerLoginChanged(provider, profileId)
    }
  }

  private async recopy(
    provider: Provider,
    profileId: string,
    connection: ProviderConnection,
  ): Promise<ReprovisionOutcome> {
    const ops = this.deps.door.programLogin
    if (!ops) throw new Error('this app build cannot re-copy provider sign-ins')
    try {
      return await ops.reprovision(provider, profileId, connection)
    } finally {
      this.host.forgetModels(provider, connection.id)
    }
  }

  /** A gesture that names no connection is about the provider's sign-in, never a key. */
  private theConnectionAGestureMeans(
    provider: Provider,
    connectionId: string | undefined,
  ): ProviderConnection {
    const { door } = this.deps
    const named = connectionId ?? [...door.reachedByTheProgramLogin(provider)][0]
    return door.chosen(provider, named)
  }

  async signInProvider(
    provider: Provider,
    profileId: string,
    connectionId?: string,
  ): Promise<ProviderSignInResult> {
    const connection = this.theConnectionAGestureMeans(provider, connectionId)
    const ops = this.deps.door.programLogin
    if (!ops) throw new Error('this app build cannot start provider sign-ins')
    const key = providerDefinitions[provider].signInKey(profileId)
    // Claim before the first await or opening a browser.
    const admitted = ops.claimSignIn(provider, profileId)
    let result: ProviderSignInResult
    try {
      result = await this.host.runSignIn(admitted, provider, profileId, key, connection)
    } finally {
      // Only a path that started nothing still holds the claims here.
      admitted.release()
    }
    // One that was cancelled or failed leaves open conversations on the login they had.
    if (result.success) this.host.providerLoginChanged(provider, profileId)
    return result
  }
}
