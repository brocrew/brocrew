import type { Provider } from '@brobot2/shared'
import type { ModelCatalogue } from '../../../shared/model-choice-contracts'
import { type AgentRuntime, didNotAnswerInTime } from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { modelSetupRequired } from '../launch-refusal'
import { NOTHING_SET_UP, nothingSetUp } from '../host-connections'
import type { Launch, LaunchRegistry } from '../launch-registry'
import { profileSignInKey } from './sign-ins'
import type { RuntimeHostDeps } from '../host-dependencies'

/** What ModelProbe reaches in RuntimeHost, each read only when called. */
interface ModelProbeHost {
  launches(): LaunchRegistry
  homeCopyJobs(): ReadonlyMap<string, Promise<void>>
  rememberHomeLaunch(provider: Provider, profileId: string, launch: Launch): void
  howAFailureReads(error: unknown): string
  aListWasRead(provider: Provider, connectionId: string): void
  aListFailed(provider: Provider, connectionId: string, error: unknown): void
}

type ModelProbeDeps = Pick<RuntimeHostDeps, 'door'>

/** The provider model-list probe: a launch in the profile's own home that asks the provider which models it offers. */
export class ModelProbe {
  constructor(
    private readonly readDeps: () => ModelProbeDeps,
    private readonly host: ModelProbeHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): ModelProbeDeps {
    return this.readDeps()
  }

  async askProviderForModels(
    provider: Provider,
    profileId: string,
    connectionId?: string,
  ): Promise<ModelCatalogue> {
    if (this.host.launches().closed) return { ok: false, reason: 'closing' }
    if (connectionId === undefined && nothingSetUp(this.deps.door, provider))
      return { ok: false, reason: 'refused', detail: NOTHING_SET_UP.reason, setupRequired: true }
    let providerHome: string
    let runtime: AgentRuntime
    let askedOn: string
    try {
      const connection = this.deps.door.chosen(provider, connectionId)
      askedOn = connection.id
      const preparation = this.host.launches().open(`${provider} model home preparation`)
      try {
        preparation.signal.throwIfAborted()
        const launched = await this.deps.door.launch(connection.id, profileId)
        providerHome = launched.folder
        runtime = launched.runtime
      } finally {
        this.host.launches().finish(preparation)
      }
    } catch (error) {
      if (this.host.launches().closed) return { ok: false, reason: 'closing' }
      if (didNotAnswerInTime(error)) return this.aListReadTooSlowly(provider, error)
      console.warn(`model list for ${provider} unavailable: ${errorMessage(error)}`)
      return {
        ok: false,
        reason: 'refused',
        detail: this.host.howAFailureReads(error),
        ...modelSetupRequired(error),
      }
    }
    let launch: Launch | null = null
    try {
      let copying: Promise<void> | undefined
      while (
        (copying = this.host.homeCopyJobs().get(profileSignInKey(provider, profileId))) !==
        undefined
      )
        await copying
      launch = this.host.launches().open(`${provider} model probe`)
      this.host.rememberHomeLaunch(provider, profileId, launch)
      const listing = runtime.listModels({ providerHome, signal: launch.signal })
      this.host.launches().finish(launch, listing)
      const models = await listing
      this.host.aListWasRead(provider, askedOn)
      return { ok: true, models }
    } catch (error) {
      if (launch === null) return { ok: false, reason: 'closing' }
      this.host.launches().finish(launch)
      if (!launch.signal.aborted) this.host.aListFailed(provider, askedOn, error)
      const detail = errorMessage(error)
      console.warn(`model list for ${provider} unavailable: ${detail}`)
      if (!launch.signal.aborted && didNotAnswerInTime(error)) {
        return this.aListReadTooSlowly(provider, error)
      }
      // Emergency stop aborts it too, so a quit is told apart by its closed admission.
      if (launch.signal.aborted && this.host.launches().closed)
        return { ok: false, reason: 'closing' }
      return {
        ok: false,
        reason: 'refused',
        detail: this.host.howAFailureReads(error),
        ...modelSetupRequired(error),
      }
    }
  }

  private aListReadTooSlowly(
    provider: Provider,
    error: unknown,
  ): Exclude<ModelCatalogue, { ok: true }> {
    console.warn(`model list for ${provider} not read in time: ${errorMessage(error)}`)
    return {
      ok: false,
      reason: 'refused',
      detail: this.host.howAFailureReads(error),
      tooSlow: true,
    }
  }
}
