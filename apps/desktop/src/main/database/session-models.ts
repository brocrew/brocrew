import type { Provider } from '@brobot2/shared'

export type LaunchEffortReader = (provider: Provider, settings: unknown) => string | null
export type ModelLinkLogger = (message: string) => void

/** A conversation with no model whose ledger names one: its newest named launch. */
export interface UnrecordedLaunch {
  readonly id: string
  readonly provider: Provider
  readonly model: string
  /** The launch's recorded settings as JSON text, or null when it recorded none. */
  readonly settings: string | null
}

/** Reads {@link UnrecordedLaunch}es without holding the thread that asks. */
export interface ModelLinkReader {
  read(): Promise<readonly UnrecordedLaunch[]>
  /** Stops a read in flight, which rejects; settles once its worker is gone. */
  close(): void | Promise<void>
}

/** What a finished link recorded. */
export interface ModelsLinked {
  readonly fromReports: number
  readonly fromLaunches: number
  readonly leftUnnamed: number
}

export interface SessionModelReading {
  readonly model: string | null
  readonly reasoningEffort: string | null
  /** When a person last changed its model or effort, or null. */
  readonly aPersonChoseItAt: number | null
  readonly reportedModel: string | null
  readonly reportedEffort: string | null
}
