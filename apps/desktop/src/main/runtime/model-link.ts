import type {
  LaunchEffortReader,
  ModelLinkLogger,
  ModelLinkReader,
  UnrecordedLaunch,
} from '../database/index'
import type { SessionStore } from '../db/session-store'

/**
 * How long the ledger read may take before the link is given up. A cold read of a very large
 * workspace takes well under a minute; past this a worker is taken to be stuck.
 */
const MODEL_LINK_DEADLINE_MS = 5 * 60_000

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
    private readonly deadlineMs: number = MODEL_LINK_DEADLINE_MS,
  ) {}

  /**
   * Rejects when the link fails or its read outlasts the deadline: nothing is recorded and the
   * marker stays unset, so the next start links again. Whoever waits on it is let go either way.
   */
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

  /** Stops a read in flight; settles once its worker has exited. */
  async close(): Promise<void> {
    await this.reader?.close()
  }

  private async record(logProgress: ModelLinkLogger): Promise<void> {
    const skipped = (): void => logProgress('conversation model link: already done, skipped')
    if (this.store.modelsWereLinked()) return skipped()
    const startedAt = performance.now()
    logProgress('conversation model link: started')
    const launches =
      this.reader === undefined
        ? this.store.unrecordedLaunches()
        : await this.readBeforeTheDeadline(this.reader)
    const done = this.store.linkUnrecordedModels(launches, this.readLaunchEffort)
    if (done === undefined) return skipped()
    const elapsedMs = Math.round(performance.now() - startedAt)
    logProgress(
      `conversation model link: finished, linked ${done.fromReports} from provider reports, ` +
        `${done.fromLaunches} from launch records, ${done.leftUnnamed} left unnamed, in ${elapsedMs} ms`,
    )
    if (done.fromReports + done.fromLaunches > 0) this.linked()
  }

  /** The reader's answer, or a rejection after the deadline, with its worker stopped. */
  private async readBeforeTheDeadline(
    reader: ModelLinkReader,
  ): Promise<readonly UnrecordedLaunch[]> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('the model link read did not answer in time'))
        // A worker that cannot be stopped does not change the error the waiters and the log get.
        void Promise.resolve()
          .then(() => reader.close())
          .catch(() => {})
      }, this.deadlineMs)
    })
    try {
      return await Promise.race([reader.read(), late])
    } finally {
      clearTimeout(timer)
    }
  }
}
