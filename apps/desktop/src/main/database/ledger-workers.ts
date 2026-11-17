export type WorkerTerminalFact =
  | { readonly birth: string; readonly status: 'complete'; readonly terminal: string }
  | { readonly birth: string; readonly status: 'failed'; readonly cause: unknown }

export interface LedgerWorkerReading {
  workerTerminals(births: readonly string[]): Promise<readonly WorkerTerminalFact[]>
}
