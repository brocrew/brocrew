import type {
  LaunchEffortReader,
  ModelLinkLogger,
  ModelLinkReader,
} from '../database/session-models'
import type { SessionStore } from '../db/session-store'

/**
 * The once-only link of older conversations to the model their ledger names. Its slow read of the
 * ledger goes through `reader` off the main thread; what it finds is recorded in one short
 * transaction with the done marker, so a quit while it reads records nothing.
 */
export class ModelLink {
  private running: Promise<void> | null = null

  constructor(
    private readonly store: Pick<
      SessionStore,
      'modelsWereLinked' | 'unrecordedLaunches' | 'linkUnrecordedModels' | 'whatItRunsOn'
    >,
    private readonly reader: ModelLinkReader | undefined,
    private readonly readLaunchEffort: LaunchEffortReader,
    private readonly linked: () => void,
  ) {}

  /** Rejects when the link fails; the marker stays unset, so the next start links again. */
  link(logProgress: ModelLinkLogger): Promise<void> {
    const linking = this.record(logProgress)
    const ended = (): void => {
      if (this.running === running) this.running = null
    }
    const running = linking.then(ended, ended)
    this.running = running
    return linking
  }

  /**
   * While the link is running and `conversation` has no model yet, the promise of its end: only
   * then is it known whether the ledger names its model, so a send or reopen waits rather than ask
   * for a pair or start unnamed. Null when there is nothing to wait for, so no turn is spent.
   */
  after(conversation: string): Promise<void> | null {
    const running = this.running
    return running === null || this.store.whatItRunsOn(conversation)?.model !== null
      ? null
      : running
  }

  close(): void {
    this.reader?.close()
  }

  private async record(logProgress: ModelLinkLogger): Promise<void> {
    const skipped = (): void => logProgress('conversation model link: already done, skipped')
    if (this.store.modelsWereLinked()) return skipped()
    const startedAt = performance.now()
    logProgress('conversation model link: started')
    const launches = await (this.reader?.read() ?? this.store.unrecordedLaunches())
    const done = this.store.linkUnrecordedModels(launches, this.readLaunchEffort)
    if (done === undefined) return skipped()
    const elapsedMs = Math.round(performance.now() - startedAt)
    logProgress(
      `conversation model link: finished, linked ${done.fromReports} from provider reports, ` +
        `${done.fromLaunches} from launch records, ${done.leftUnnamed} left unnamed, in ${elapsedMs} ms`,
    )
    if (done.fromReports + done.fromLaunches > 0) this.linked()
  }
}
