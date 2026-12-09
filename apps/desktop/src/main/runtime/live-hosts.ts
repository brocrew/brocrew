/**
 * Startup repair (clearOrphanBuilds, settleOrphanRuns) assumes nothing is running at construction.
 * The single-instance lock rules out a second app, not a second RuntimeHost in one process,
 * so the repair asks this directory what other live hosts hold. Live hosts are read directly,
 * not through a stored owner stamp, because a stamp can outlive its owner.
 * A host never leaves: a derive started before quit can finish after closeAll returns
 * (whileBuilding clears `building` in its finally), and leaving would hide that write.
 * The leave exists so tests can remove stand-ins.
 */

export interface LiveHost {
  /**
   * Identity only, hence `object`. Session ids repeat across databases, so a host excludes
   * only work held by hosts over the same ledger. Ledgers are compared by object, so two
   * stores over one file count as two ledgers. Comparing paths would merge every `:memory:`.
   */
  readonly ledger: object
  /**
   * Includes sessions still starting, not just registered ones, and in-flight rebuilds,
   * which no slot names.
   */
  workInFlight(): Iterable<string>
}

/**
 * Module-level because it models the process. Hosts over other ledgers are in here too
 * and are filtered out by ledger when asked.
 */
const directory = new Set<LiveHost>()

/**
 * The returned leave is safe to call twice. RuntimeHost joins before its startup repair
 * and drops the leave (see top of file).
 */
export function joinLiveHosts(host: LiveHost): () => void {
  directory.add(host)
  return () => {
    directory.delete(host)
  }
}

export function workRunningElsewhere(self: LiveHost): ReadonlySet<string> {
  const elsewhere = new Set<string>()
  for (const host of directory) {
    if (host === self || host.ledger !== self.ledger) continue
    for (const id of host.workInFlight()) elsewhere.add(id)
  }
  return elsewhere
}
