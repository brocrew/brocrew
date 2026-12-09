import { type Provider } from '@brobot2/shared'
import type { LedgerGenerations } from '../database/ledger-generations'
import { isConversation } from './transcript-types'
import type { ResolveImagePath } from './transcript-types'
import { providerDefinitions } from '../providers/index'
import type { LineChunk } from './native-file'
import { NORMALIZER_VERSION } from './normalizer'
import { errorMessage } from '@brobot2/runtime/wire-values'

/**
 * Projects a provider's file into a session's ledger. The new generation is built beside the
 * active one in bounded, cancellable batches and promoted in one small transaction only when
 * complete, so a failure or quit leaves the previous projection intact.
 * It never decides to rebuild on its own; `rebuild` is the caller's.
 */

/**
 * Where a derive reads the provider's lines: at most `maxLines` from a position, and the position to
 * carry on from. A file's position is a byte offset ({@link readLines}).
 */
export type ProviderLines = (from: number, maxLines: number) => LineChunk

export type DeriveOutcome =
  /** A projection was built and promoted. */
  | 'imported'
  /** The file holds no line of conversation. Nothing was promoted. */
  | 'nothing-readable'
  /**
   * The file was still being written (an unfinished last record, or it changed between reads).
   * Nothing was promoted; a later import can retry.
   */
  | 'still-writing'
  /** Already projected, and not a rebuild. */
  | 'skipped'
  /**
   * Asked to stop before a batch, between write slices, or just before promotion.
   * The previous projection is untouched and the next pass retries.
   */
  | 'stopped'
  /** It threw. The previous projection is untouched, and the reason is on the session's record. */
  | 'failed'
  /**
   * Built in full, but promotion was refused because another writer replaced the build first.
   * Nothing this pass wrote is readable; callers treat it as up to date, not failed.
   */
  | 'superseded'

interface DeriveTally {
  eventsWritten: number
  unreadableLines: number
}

export interface DeriveOptions {
  /** The time given to records read before the file's first timestamp. */
  fallbackAt: number
  /**
   * Caps both lines per read and rows per write transaction, because one line can fan out
   * into many rows.
   */
  batchSize?: number
  /** Counters the caller is accumulating. */
  tally?: DeriveTally
  /**
   * Turns a Codex image item's path into one safe to serve, or null.
   * When absent, image events carry no path at all.
   */
  resolveImage?: ResolveImagePath
  /**
   * Polled before each batch, between write slices and before promotion; true abandons the
   * build and leaves the previous projection active. Every production caller passes one;
   * it is optional only for tests.
   */
  cancelled?: () => boolean
  /**
   * Rebuild a session that already has a projection; imports pass false, and only the
   * `rebuildLedger` path passes true.
   */
  rebuild?: boolean
}

/** How many rows one bounded collection step deletes. See {@link LedgerGenerations.discardGeneration}. */
const DISCARD_BATCH = 2_000
const DEFAULT_DERIVE_BATCH = 2_000

/**
 * Hand the event loop back. `setImmediate` and not `await null`: a resolved promise runs on the
 * microtask queue, which is drained before any I/O or paint, so it would yield to nothing.
 */
function yieldToLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

export async function deriveLedger(
  generations: LedgerGenerations,
  sessionId: string,
  provider: Provider,
  read: ProviderLines,
  options: DeriveOptions,
): Promise<DeriveOutcome> {
  // Two producers writing one ledger would show the conversation twice, which is worse than not
  // importing at all — so a session with a projection is left alone unless a rebuild was asked for.
  if (options.rebuild !== true && (await generations.hasLedger(sessionId))) return 'skipped'

  const batchSize = options.batchSize ?? DEFAULT_DERIVE_BATCH
  const tally = options.tally ?? { eventsWritten: 0, unreadableLines: 0 }

  // Clear what an earlier attempt abandoned BEFORE starting, in bounded steps that yield, so a
  // session that fails repeatedly does not accumulate a projection's worth of dead rows per attempt.
  await collectDeadGenerations(generations, sessionId, options.cancelled)

  const generation = await generations.beginGeneration(sessionId)
  let carriedAt = options.fallbackAt
  // The file edits still awaiting a result, carried across batches exactly like `carriedAt`: a
  // `file_change` spans two records, so a batch boundary between them must not drop it.
  let carriedEdits: object | undefined
  let ordinal = 0
  let linesRead = 0
  let sawConversation = false
  let version: string | undefined

  try {
    for (let from = 0; ;) {
      // Asked BEFORE the batch, so a derive that fits in one batch is still asked.
      if (options.cancelled?.() === true) {
        // Null, not a failure: being asked to stop is not a fault.
        await generations.abandonGeneration(sessionId, generation, null)
        return 'stopped'
      }
      const chunk = read(from, batchSize)
      from = chunk.offset
      // One import is one consistent read: a file rewritten or grown between pulls leaves this
      // attempt unpublished, and the next import reads the new version whole.
      if (chunk.version !== undefined) {
        if (version !== undefined && version !== chunk.version) {
          await generations.abandonGeneration(sessionId, generation, null)
          return 'still-writing'
        }
        version = chunk.version
      }
      // Both providers terminate finished records. An observed unfinished tail leaves this
      // attempt unpublished, so the next import can read the completed record too.
      if (chunk.done && chunk.partial) {
        await generations.abandonGeneration(sessionId, generation, null)
        return 'still-writing'
      }
      const lines = chunk.lines
      linesRead += lines.length
      if (lines.length > 0) {
        // The timestamp each importer carries forward is threaded between calls — that is why a
        // batched parse equals a whole-file one.
        const parsed = providerDefinitions[provider].transcripts.parse(lines, carriedAt, {
          edits: carriedEdits,
          resolveImage: options.resolveImage,
        })
        carriedAt = parsed.lastAt
        carriedEdits = parsed.edits
        tally.unreadableLines += parsed.unreadable
        // Only the NEW entries are scanned: every earlier batch was already found to hold none.
        if (!sawConversation) {
          sawConversation = parsed.entries.some((entry) => isConversation(entry.event))
        }
        // One line can become many rows and each `appendGeneration` is one synchronous transaction,
        // so the rows are written in `batchSize` slices with a yield and a stop check between them.
        for (let start = 0; start < parsed.entries.length; start += batchSize) {
          if (start > 0) {
            await yieldToLoop()
            if (options.cancelled?.() === true) {
              await generations.abandonGeneration(sessionId, generation, null)
              return 'stopped'
            }
          }
          const slice = parsed.entries.slice(start, start + batchSize)
          await generations.appendGeneration(
            sessionId,
            generation,
            slice.map((entry) => ({
              ordinal: ordinal++,
              event: entry.event,
              at: entry.at,
            })),
          )
          tally.eventsWritten += slice.length
        }
      }

      if (chunk.done) break
      // Once per batch: better-sqlite3 is synchronous, so the batch is the real bound on how long one
      // step holds the thread, and the question that follows is at the top of the next iteration.
      await yieldToLoop()
    }
  } catch (error) {
    await generations.abandonGeneration(sessionId, generation, errorMessage(error))
    return 'failed'
  }

  if (!sawConversation) {
    // A ledger of nothing but the file's own bookkeeping is not a transcript, and promoting it would
    // leave the row claiming a conversation it cannot show.
    await generations.abandonGeneration(sessionId, generation, null)
    return 'nothing-readable'
  }

  // Checked once more right before promotion, since no event-loop turn happens between here
  // and the transaction.
  if (options.cancelled?.() === true) {
    await generations.abandonGeneration(sessionId, generation, null)
    return 'stopped'
  }
  let promoted: boolean
  try {
    promoted = await generations.promoteGeneration(sessionId, generation, {
      normalizerVersion: NORMALIZER_VERSION,
      derivedThrough: linesRead,
    })
  } catch (error) {
    // Abandon the build even when promotion throws, or the row stays marked as building;
    // then rethrow to the caller.
    await generations
      .abandonGeneration(sessionId, generation, errorMessage(error))
      .catch((cleanup: unknown) => {
        console.warn(
          `runtime session ${sessionId} kept an unfinished import: ${errorMessage(cleanup)}`,
        )
      })
    throw error
  }
  // Collected whether or not promotion succeeded: a generation that was not promoted is
  // unreachable too.
  await collectDeadGenerations(generations, sessionId, options.cancelled)
  return promoted ? 'imported' : 'superseded'
}

/**
 * Deletes generations nothing reads any more (abandoned or replaced) in bounded,
 * interruptible steps. It never fails the derive: leftover rows only cost disk.
 */
async function collectDeadGenerations(
  generations: LedgerGenerations,
  sessionId: string,
  cancelled?: () => boolean,
): Promise<void> {
  try {
    for (const dead of await generations.deadGenerations(sessionId)) {
      for (;;) {
        if ((await generations.discardGeneration(sessionId, dead, DISCARD_BATCH)) === 0) break
        await yieldToLoop()
        if (cancelled?.() === true) return
      }
    }
  } catch {
    // Deliberately swallowed — see the note above.
  }
}
