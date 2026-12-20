import type { UsageWindowDetails } from '../../shared/usage-window'
import type { ProviderConfigLayout } from '@brobot2/runtime'
import type { ProviderProgramStanding } from '../../shared/runtime-ipc'
import type {
  TranscriptPolicy as PortableTranscript,
  DiscoveryPolicy as PortableDiscovery,
  ProviderChildWorkRequest as PortableChildRequest,
} from '@brobot2/runtime/provider-module'
import type { DesktopProviderValues } from './desktop-values'

export type TranscriptPolicy = PortableTranscript<DesktopProviderValues>
type DiscoveryPolicy = PortableDiscovery<DesktopProviderValues>
export type ProviderChildWorkRequest = PortableChildRequest<DesktopProviderValues>

export interface ProviderDefinition {
  usageWindow(window: string): UsageWindowDetails
  signInKey(profileId: string): string
  signInConflict(holder: string, asked: string): Error
  readonly config: ProviderConfigLayout
  readonly deletionWords: readonly (readonly [string, string])[]
  readonly launch: {
    readonly freshTimeoutMs: number
    readonly resumeTimeoutMs: number
    readonly effortFromSettings?: (settings: unknown) => string | null
  }
  readonly workspaceInstructionFile: string
  /** How a version of its program stands against the versions tested; absent with no tested range. */
  programStanding?(version: string): ProviderProgramStanding
  readonly transcripts: TranscriptPolicy
  readonly discovery: DiscoveryPolicy
}
