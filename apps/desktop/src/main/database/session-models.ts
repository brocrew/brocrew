import type { Provider } from '@brobot2/shared'

export type LaunchEffortReader = (provider: Provider, settings: unknown) => string | null
export type ModelLinkLogger = (message: string) => void

export interface SessionModelReading {
  readonly model: string | null
  readonly reasoningEffort: string | null
  /** When a person last changed its model or effort, or null. */
  readonly aPersonChoseItAt: number | null
  readonly reportedModel: string | null
  readonly reportedEffort: string | null
}
