import { withDeadline } from '@brobot2/runtime'

/** What an older agent host still keeps, on its way to the app. */
export interface TakingIn {
  readonly done: Promise<unknown>
  /** The conversations not met yet. */
  readonly lacking: ReadonlySet<string>
  /** Whether it refused to answer for one of them. A lost link says nothing of the program. */
  refused(): boolean
}

/** How long a check waits for it, and how long without a part of it is one try in vain. */
const WAIT_MS = 30_000
const TRIES_IN_VAIN = 3
/** More than the answers about how conversations stand: a part of what is kept has arrived. */
const A_PART = 64 * 1024

interface Fetching {
  readonly taking: TakingIn
  isOver: boolean
  inVain: number
  /** How it stood when it was last looked at. */
  at: number
  lacked: number
  had: number
}
const fetching = new Map<string, Fetching>()

/**
 * Whether an older agent host stays for what it still keeps, which would go with it. It stays while
 * something arrives, and after a lost link; one that gives nothing, or refuses, three times in a row
 * is replaced. While it is being fetched, a later check does not wait for it again.
 */
export async function staysForItsWork(
  connection: string,
  takeIn: () => TakingIn,
  /** How many bytes the connection has received so far. */
  arrived: () => number,
): Promise<boolean> {
  const before = fetching.get(connection)
  const isUnderWay = before !== undefined && !before.isOver
  const had = before?.had ?? arrived()
  const taking = isUnderWay ? before.taking : takeIn()
  const one: Fetching = isUnderWay
    ? before
    : { taking, isOver: false, inVain: 0, at: Date.now(), lacked: taking.lacking.size, had }
  let isInVain: boolean
  if (isUnderWay) isInVain = Date.now() - one.at >= WAIT_MS
  else {
    const tries = before?.inVain ?? 0
    one.inVain = tries
    fetching.set(connection, one)
    const over = taking.done.then(() => {
      one.isOver = true
      // It ended without a refusal, so the link was lost: what was silent was the line.
      if (!taking.refused()) one.inVain = Math.min(one.inVain, tries)
    })
    const ranOut = await withDeadline(over, WAIT_MS, 'the agent host').then(
      () => false,
      () => true,
    )
    isInVain = ranOut || taking.refused()
  }
  const lacking = taking.lacking.size
  if (lacking === 0) {
    fetching.delete(connection)
    return false
  }
  const brought = lacking < one.lacked || arrived() - one.had > A_PART
  if (brought || isInVain) Object.assign(one, { at: Date.now(), lacked: lacking, had: arrived() })
  one.inVain = brought ? 0 : one.inVain + (isInVain ? 1 : 0)
  if (one.inVain < TRIES_IN_VAIN) return true
  fetching.delete(connection)
  console.warn(
    `The older program of server ${connection} is replaced after ${TRIES_IN_VAIN} tries that brought nothing. Conversations that still had something there: ${lacking}.`,
  )
  return false
}
