import type { ProviderCapabilities, ProviderConnectionCapabilities } from './provider-capabilities'
import { CLAUDE_DESCRIPTOR_DATA } from './providers/claude-descriptor-data'
import { CODEX_DESCRIPTOR_DATA } from './providers/codex-descriptor-data'
import { OPENCODE_DESCRIPTOR_DATA } from './providers/opencode-descriptor-data'

/** Static facts every registered coding-agent backend supplies. */
export interface ProviderDescriptor {
  readonly id: string
  readonly displayName: string
  readonly defaultModelByName: { readonly model: string; readonly effort: string } | null
  /** What the assistant that comes with the app runs on; null where none was tried. */
  readonly assistantModelByName: { readonly model: string; readonly effort: string } | null
  readonly debugOnly: boolean
  /** Not offered in a released build. What another build saved with it stays, and still opens. */
  readonly notPublicYet?: true
  readonly ownNotesPlacement: 'profile-bundle' | 'first-lead'
  readonly connectionKind: 'standard'
  readonly connections: ProviderConnectionCapabilities
  readonly capabilities: ProviderCapabilities
  /** The provider's own program, as a conversation's words name it. */
  readonly programName: string
  /** Whether reading its models starts that program, so the read says whether it can start. */
  readonly modelListStartsProgram: boolean
  readonly signIn: {
    /** Which running lives a change of sign-in reaches: every one, or those on that sign-in. */
    readonly changeReaches: 'every-life' | 'lives-on-the-sign-in'
    readonly changeWords: string
    readonly manualProbe: boolean
    /** Words supplied after the provider confirms its explicit sign-in check. */
    readonly manualProbeSuccess?: string
  }
  readonly apiKey: { readonly spendsToken: boolean }
  readonly words: {
    readonly providerChoice: string
    readonly interruptActionSummary: string
    readonly interruptSummary: string
    readonly stopForWords: { readonly beforeName: string; readonly afterName: string }
    readonly loginRefusal: {
      readonly key: string
      readonly signIn: string
      readonly signInAfterReopen: string
      /** Said after the refusal when its conversation has not been reopened since. */
      readonly notReopened: string
    }
  }
  readonly skillReminderPrefix: string
  readonly commandPrefix: string
  readonly defaults: { readonly conversation: boolean; readonly identity: boolean }
  readonly approval: {
    readonly autoNote: string
    readonly grantReach: 'reads' | 'writes'
    /**
     * An answer for the conversation lives in the provider's program, so it ends when that stops, as
     * it does when the agent is idle for a while. Only as `true`, where it was tried.
     */
    readonly conversationGrantEndsWithAPause?: true
    /**
     * What an answer for the conversation covers on a question about files, where no rule says it:
     * any change to those files, and deleting them.
     */
    readonly conversationGrantOnFiles?: 'the-same-files'
  }
  readonly limitClearsOnSignInChange: boolean
  /** Limit-line words only this provider writes, beside the ones every adapter writes. */
  readonly limitLines: {
    readonly phrases: readonly {
      readonly phrase: string
      readonly standing: 'stopped' | 'about-to-stop'
    }[]
    /** Where its lines name their window after the phrase: regular-expression source, group 1. */
    readonly windowPatterns: readonly string[]
  }
  readonly toolInstructionsInText: boolean
  readonly identityPreamble: boolean
  readonly contextPlacement: 'system-prompt' | 'first-message'
}

/** Declaration order is also the order used by provider pickers and aggregate values. */
export const PROVIDER_DESCRIPTORS = [
  // Source tooling reads the literal ids, display names, and defaults here.
  {
    id: 'claude',
    displayName: 'Claude',
    defaults: { conversation: false, identity: true },
    ...CLAUDE_DESCRIPTOR_DATA,
  },
  {
    id: 'codex',
    displayName: 'Codex',
    defaults: { conversation: true, identity: false },
    ...CODEX_DESCRIPTOR_DATA,
  },
  {
    id: 'opencode',
    displayName: 'OpenCode',
    defaults: { conversation: false, identity: false },
    ...OPENCODE_DESCRIPTOR_DATA,
  },
] as const satisfies readonly ProviderDescriptor[]

export type Provider = (typeof PROVIDER_DESCRIPTORS)[number]['id']

/** Set by the release workflow, the only builds that are published. */
declare const __BROCREW_RELEASE_BUILD__: boolean | undefined

const isOffered = ({ notPublicYet }: ProviderDescriptor): boolean =>
  !notPublicYet || typeof __BROCREW_RELEASE_BUILD__ === 'undefined' || !__BROCREW_RELEASE_BUILD__

/** Keep declaration order within each group, with experimental providers last when visible. */
export function visibleProviderDescriptors(
  debugMode: boolean,
  descriptors: readonly ProviderDescriptor[] = PROVIDER_DESCRIPTORS,
): readonly ProviderDescriptor[] {
  const offered = descriptors.filter(isOffered)
  const ordinary = offered.filter((descriptor) => !descriptor.debugOnly)
  return debugMode
    ? [...ordinary, ...offered.filter((descriptor) => descriptor.debugOnly)]
    : ordinary
}

export const SUPPORTED_PROVIDERS: readonly Provider[] = PROVIDER_DESCRIPTORS.map(
  (descriptor) => descriptor.id,
)

/** The providers a person or an agent can start on in this build; stored work uses them all. */
export const OFFERED_PROVIDERS: readonly Provider[] = PROVIDER_DESCRIPTORS.filter(isOffered).map(
  (descriptor) => descriptor.id,
)

/** The declaration for a validated provider id. */
export function providerDescriptor<P extends Provider>(
  provider: P,
): Extract<(typeof PROVIDER_DESCRIPTORS)[number], { readonly id: P }> {
  const descriptor = PROVIDER_DESCRIPTORS.find((item) => item.id === provider)
  if (descriptor === undefined) throw new Error(`Unknown provider: ${provider}`)
  return descriptor as Extract<(typeof PROVIDER_DESCRIPTORS)[number], { readonly id: P }>
}

function defaultProviderFor(kind: keyof ProviderDescriptor['defaults']): Provider {
  const found = PROVIDER_DESCRIPTORS.filter((descriptor) => descriptor.defaults[kind])
  if (found.length !== 1) throw new Error(`Expected one default provider for ${kind}`)
  return found[0]!.id
}

export const DEFAULT_CONVERSATION_PROVIDER = defaultProviderFor('conversation')
export const DEFAULT_IDENTITY_PROVIDER = defaultProviderFor('identity')

/** Build one value per registered provider, invoking the factory separately for each. */
export function providerRecord<T>(make: (provider: Provider) => T): Record<Provider, T> {
  return Object.fromEntries(
    PROVIDER_DESCRIPTORS.map((descriptor) => [descriptor.id, make(descriptor.id)]),
  ) as Record<Provider, T>
}

/** Select a value only after every provider has supplied an answer. */
export function providerValue<const T>(
  provider: Provider,
  values: Readonly<Record<Provider, T>>,
): T {
  return values[provider]
}
