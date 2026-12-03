import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ModelCatalogue } from '../../../shared/model-choice-contracts'
import { type AgentRuntime, didNotAnswerInTime } from '@brobot2/runtime'
import { connectionForLaunch } from '../../connections/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { modelSetupRequired } from '../launch-refusal'
import type { Launch, LaunchRegistry } from '../launch-registry'
import { profileSignInKey } from './sign-ins'
import type { RuntimeHostDeps } from '../host-dependencies'

/** What ModelProbe reaches in RuntimeHost, each read only when called. */
interface ModelProbeHost {
  launches(): LaunchRegistry
  homeCopyJobs(): ReadonlyMap<string, Promise<void>>
  rememberHomeLaunch(
    provider: Provider,
    profileId: string,
    launch: Launch,
    connectionId?: string | null,
  ): void
  howAFailureReads(error: unknown): string
}

type ModelProbeDeps = Pick<
  RuntimeHostDeps,
  'connectionFor' | 'createRuntime' | 'prepareProviderHome' | 'prepareProviderLaunch' | 'store'
>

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
    // ⚠️ **A probe is a LAUNCH** (070, from 068 finding 7), and this is the whole of that
    // finding: it spawns a real, authenticated provider child — Claude ~1.4 s, Codex ~0.6 s
    // measured, and up to fifteen seconds bounded — while `closeAll()` owned only session slots.
    // Quitting shortly after launch terminated Electron before the adapter's `finally` ran, and
    // repeated quick launches accumulated the children. It has no session id, which is exactly
    // why it needed a registry that is not about sessions.
    // ⛔ **`profileId`, not `DEFAULT_PROFILE_ID`** (257 §2). The probe runs in the SAME home a
    // session would launch in because the answer depends on it — a model list is what THIS login
    // may run — and until now that sentence was in the doc while the code named one home.
    //
    // 🔴 **682 · asked OUTSIDE the `try` below, because its failure is not a quit** (`677`'s inbox 9).
    // ⛔ It sat inside, BEFORE the launch was opened, so a Claude machine login that was unavailable —
    // `prepareProviderHome` throws `AuthUnavailableError` for Claude before any child exists — reached
    // the `launch === null` arm and was reported as `closing`: *the app is quitting*, about a person
    // who is not signed in, cached for the life of the app with no reason to give. ⚑ Now it is
    // `refused`, in the provider's own words, like every other failure to answer — except a machine
    // that ran short, said in words (`710`, {@link howAFailureReads}); the log keeps the errno.
    if (this.host.launches().closed) return { ok: false, reason: 'closing' }
    let providerHome: string
    let preparedRuntime: AgentRuntime | undefined
    let connection: ProviderConnection | undefined
    try {
      connection = connectionForLaunch(this.deps, provider, undefined, connectionId)
      const preparation = this.host.launches().open(`${provider} model home preparation`)
      try {
        preparation.signal.throwIfAborted()
        if (this.deps.prepareProviderLaunch !== undefined) {
          const prepared = await this.deps.prepareProviderLaunch(provider, profileId, connection)
          providerHome = prepared.home
          preparedRuntime = prepared.runtime
        } else {
          providerHome =
            connectionId === undefined
              ? await this.deps.prepareProviderHome(provider, profileId)
              : await this.deps.prepareProviderHome(provider, profileId, connectionId)
        }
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
        (copying = this.host
          .homeCopyJobs()
          .get(profileSignInKey(provider, profileId, connection?.id))) !== undefined
      )
        await copying
      launch = this.host.launches().open(`${provider} model probe`)
      this.host.rememberHomeLaunch(provider, profileId, launch, connection?.id)
      const runtime = preparedRuntime ?? this.deps.createRuntime(provider)
      const listing = runtime.listModels({ providerHome, signal: launch.signal })
      // Owned until the probe's own promise settles — both adapters close their child in a
      // `finally`, so that is the nearest thing to a termination receipt a probe has. Handed
      // over BEFORE the await, so a quit landing mid-probe finds it in the registry.
      //
      // ⚠️ **How near differs by provider, and the review was right to press on it.** Codex's
      // `transport.close()` is a real bounded teardown — end stdin → SIGTERM the group → SIGKILL
      // — and `listModels` awaits it, so its promise settling really does mean the child is
      // gone. Claude's `probe.close()` detaches the SDK and returns `void`; the CLI's own exit is
      // the SDK's business and there is nothing here to await. So for Claude this is *"we have
      // asked and stopped holding it"*, which is the strongest claim the pinned SDK supports.
      // Closing that gap is an SDK contract change, not something to fake with a sleep.
      this.host.launches().finish(launch, listing)
      // ⚠️ **An empty list is `ok: true` and stays that way** (310). No provider has ever answered
      // with zero rows, and if one did it would be the provider saying it has none — a fact, not a
      // silence. See {@link ModelCatalogue}; the surfaces collapse the two to one INSTRUCTION (no
      // menu) in one place, and say two different sentences.
      return { ok: true, models: await listing }
    } catch (error) {
      // A probe REFUSED by the registry never started, so it is not an unavailable model list —
      // it is a quit. Reporting it in the same sentence as a login failure would put "model list
      // unavailable" in the log for the one cause that has nothing to do with the provider.
      //
      // ⛔ **That distinction used to survive only in this comment** (310). Both arms returned
      // `null`, so the sentence the launcher could draw was the same one — which is the whole of
      // the defect this dispatch is about, present here in the file that argues against it.
      if (launch === null) return { ok: false, reason: 'closing' }
      this.host.launches().finish(launch)
      // Logged, not swallowed silently, and not surfaced as a command failure: the user's
      // experience of this is "no menu", which the free-text field already covers. A developer
      // looking for why has the reason here. A cancelled probe arrives here too, and reads
      // correctly — during a quit there is no menu because there is no app.
      //
      // ⚑ **And the provider's sentence now reaches the PERSON**, which is what 098 asked for on the
      // credential path and this path never did: a diagnostic in a log is a fact nobody in front of
      // the app can act on. 🔒 It is a message about a failed call, never a credential. ⚠️ **710 ·
      // except a machine that ran short**, whose errno stays in this log while the person reads
      // {@link howAFailureReads}' clause.
      const detail = errorMessage(error)
      console.warn(`model list for ${provider} unavailable: ${detail}`)
      // ⛔ **A probe the quit ABORTED mid-flight is `closing`, not `refused`** (310), and this line
      // is the one thing the union made newly WRONG before it was added. The comment above has said
      // since 070 that *"a cancelled probe arrives here too, and reads correctly — during a quit
      // there is no menu because there is no app"*, and under one `null` it did. Under a union it
      // would have reported a provider as having turned us down, with a sign-in remedy beside it,
      // because a quit interrupted the question. ⚑ The signal is the exact discriminator and it is
      // right here: nothing else aborts it.
      // A provider that was only too slow is marked as that; a quit that cut the probe is not.
      if (!launch.signal.aborted && didNotAnswerInTime(error)) {
        return this.aListReadTooSlowly(provider, error)
      }
      if (launch.signal.aborted) return { ok: false, reason: 'closing' }
      // 🔴 **710 · review** — a probe the machine ran short for says so, never its errno.
      return {
        ok: false,
        reason: 'refused',
        detail: this.host.howAFailureReads(error),
        ...modelSetupRequired(error),
      }
    }
  }

  /**
   * A model list its provider was too slow to give: marked, so whoever asked can make the same
   * call again without a person changing anything first.
   */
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
