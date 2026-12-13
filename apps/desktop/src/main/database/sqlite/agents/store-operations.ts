import type {
  LaunchEffortReader,
  ModelsLinked,
  SessionModelReading,
  UnrecordedLaunch,
} from '../../session-models'

export interface SessionModelsStore {
  modelsWereLinked(): boolean
  /** The slow ledger read of the link, on this connection; production reads it off the main thread. */
  unrecordedLaunches(): UnrecordedLaunch[]
  /**
   * Records what the launch read found, with the done marker, in one transaction; undefined when
   * the marker was already set.
   */
  linkUnrecordedModels(
    launches: readonly UnrecordedLaunch[],
    readLaunchEffort: LaunchEffortReader,
  ): ModelsLinked | undefined
  setModel(sessionId: string, model: string | null, connectionId?: string): void
  setReasoningEffort(sessionId: string, effort: string | null): void
  aPersonSetItsModelOrEffort(sessionId: string, at: number): void
  setReportedModel(sessionId: string, model: string | null, effort: string | null): void
  whatItRunsOn(sessionId: string): SessionModelReading | null
}
