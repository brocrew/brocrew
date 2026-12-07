import type { PreparedConnection } from './prepared-connection'
import type { AgentRuntime } from './runtime'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ProviderAuthPolicy } from './provider-auth-policy'
import type { ProviderProgramOperations } from './provider-program'
import type {
  ProviderHostValues,
  TranscriptPolicy,
  DiscoveryPolicy,
  InstructionPolicy,
  MemoryPolicy,
  SnapshotPolicy,
  SkillPolicy,
  KeptRulePolicy,
} from './provider-policies'

/** Directory preparation is independent of a provider's credential services. */
export type ProvisionHome = (managedRoot: string, home: string) => void | Promise<void>

/** Pure state paths and profile admission, bound once without creating a folder. */
export interface ProviderHomePaths {
  readonly managedRoot: string
  readonly defaultProfile: string
  homeOf(profileId: string): string
  profiles(): string[]
  assertMayOpen(profileId: string): void
}

export interface ProviderModule<H extends ProviderHostValues, Connection = ProviderConnection> {
  readonly program?: ProviderProgramOperations<Connection>
  readonly authPolicy: ProviderAuthPolicy
  readonly transcripts: TranscriptPolicy<H>
  readonly discovery: DiscoveryPolicy<H>
  readonly instructions: InstructionPolicy<H>
  readonly memory: MemoryPolicy<H>
  readonly snapshot: SnapshotPolicy<H>
  readonly skills: SkillPolicy<H>
  readonly keptRules: KeptRulePolicy
  /**
   * A fresh runtime on one prepared connection; the program is resolved only when called, and the
   * provider reads nothing of its start.
   */
  runtimeFor(prepared: PreparedConnection): AgentRuntime
}
export type ProviderModules<H extends ProviderHostValues> = Readonly<
  Record<Provider, ProviderModule<H>>
>

export type {
  ProviderVersion,
  ProviderProgram,
  ProviderProgramFrom,
  ProviderProgramStanding,
  ProviderProgramCopy,
  ProviderProgramUpdate,
  ProviderProgramOperations,
} from './provider-program'
export type * from './prepared-connection'
export type * from './provider-auth'
export type * from './provider-auth-policy'
export type * from './provider-policies'
