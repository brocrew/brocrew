import { ref, type Ref } from 'vue'
import type { ClientApi } from '../../../shared/client-api'
import type { ArchiveOutcome } from '../../../shared/conversation-archive'
import type { ImportedFromHome, LibraryEntry, RebuiltLedger } from '../../../shared/runtime-ipc'
import {
  archiveConversation,
  restoreConversation,
  type ArchiveBridge,
} from '../lib/archive-and-delete'
import { readableError } from '../lib/session-record'

/** What the library's row actions need from the page that hosts them. */
interface RowActionHost {
  api: Pick<ClientApi, 'sessions'>
  nameOfProvider: (provider: LibraryEntry['provider']) => string | undefined
  /** Read the rows again, so a row's new state comes from the store. */
  reload: () => Promise<void>
  /** These conversations were archived from a row. */
  archived: (conversations: readonly string[]) => void
}

/** Import, rebuild, archive and restore from a library row, with each row's busy flag and outcome. */
export function useLibraryRowActions({
  api: selectedClientApi,
  nameOfProvider,
  reload: load,
  archived,
}: RowActionHost) {
  /**
   * The outcome of the last import, keyed by `entry.id` — which is the PROVIDER's identity and does
   * not change when the conversation becomes one we hold. It used to be our row id, which is null
   * until the import lands: the key moved at exactly the moment the outcome arrived, so a successful
   * import silently dropped its own confirmation while a failed one kept it.
   */
  type LibraryOutcome = ImportedFromHome & { goneProvider?: LibraryEntry['provider'] }
  const outcomes = ref<Record<string, LibraryOutcome>>({})
  /** Which rows have an import in flight, so a row cannot be pressed twice into the same queue. */
  const importing = ref<Record<string, boolean>>({})
  /**
   * The same, for a rebuild (065) — a SECOND map rather than one shared "busy" flag, because a row can
   * legitimately be offered both and they are different questions: import brings the bytes in, rebuild
   * re-reads the bytes already here.
   */
  const rebuilding = ref<Record<string, boolean>>({})

  /**
   * One import or rebuild on a row: one at a time. The outcome goes into the map as it is after the
   * await, so outcomes other rows gained meanwhile are kept, and the rows are read again so the row's
   * own state comes from the store, not from what the button assumed. A failure is the row's outcome.
   */
  async function runOutcome(
    busy: Ref<Record<string, boolean>>,
    entry: LibraryEntry,
    sessionId: string | null,
    run: () => Promise<LibraryOutcome>,
  ): Promise<void> {
    if (busy.value[entry.id]) return
    busy.value = { ...busy.value, [entry.id]: true }
    try {
      const outcome = await run()
      outcomes.value = { ...outcomes.value, [entry.id]: outcome }
      await load()
    } catch (e) {
      outcomes.value = {
        ...outcomes.value,
        [entry.id]: { outcome: 'unreadable', sessionId, readable: false, note: readableError(e) },
      }
    } finally {
      busy.value = { ...busy.value, [entry.id]: false }
    }
  }

  /**
   * Import one conversation out of a provider home.
   *
   * Whatever comes back is shown as itself. "Already imported" is an outcome the host names, not a
   * failure — a row that reported it as an error would send someone looking for a bug in a working
   * import.
   */
  function importEntry(entry: LibraryEntry): Promise<void> {
    const { provider, providerSessionId } = entry
    if (providerSessionId === null) return Promise.resolve()
    return runOutcome(importing, entry, null, () =>
      selectedClientApi.sessions.importUserHomeSession({ provider, providerSessionId }),
    )
  }

  /**
   * Rebuild one conversation's transcript from its provider's file (065). Offered only where the
   * contract says it is worth offering — see {@link behind}.
   */
  function rebuildEntry(entry: LibraryEntry): Promise<void> {
    const { recordId, provider: originalProvider } = entry
    if (recordId === null) return Promise.resolve()
    return runOutcome(rebuilding, entry, recordId, async () => {
      const result = await selectedClientApi.sessions.rebuildLedger({ sessionId: recordId })
      return {
        ...rebuildReading(result, originalProvider),
        sessionId: recordId,
        readable: result.status?.present ?? false,
      }
    })
  }

  /**
   * What a rebuild's ending says on the row, decided once: its tone, its one line (none of them is
   * "error"; see {@link RebuiltLedger}) and, for a missing file, the provider to name as the row is
   * drawn. The rebuild's own words ride the surface the import already uses, not a second one.
   *
   * ⚠️ **Three tones, not two.** `imported` reads as success, `up-to-date` as ordinary, `unreadable`
   * as a warning, and the split is by *did something go wrong*, not by *did it rebuild*: "BroCrew is
   * shutting down, so nothing was started" and a session that is already whole are both the system
   * working, and painting them like a fault would make a reader believe the colour over the sentence.
   */
  function rebuildReading(
    result: RebuiltLedger,
    provider: LibraryEntry['provider'],
  ): Pick<LibraryOutcome, 'outcome' | 'note' | 'goneProvider'> {
    const ordinary = (note: string) => ({ outcome: 'up-to-date' as const, note })
    const warned = (note: string) => ({ outcome: 'unreadable' as const, note })
    switch (result.outcome) {
      case 'imported':
        return { outcome: 'imported', note: 'Read again from its file.' }
      case 'still-writing':
        return { outcome: 'still-writing', note: 'Still being written. Try again later.' }
      case 'skipped':
        return ordinary('Nothing to rebuild.')
      case 'recorded':
        return ordinary('Keeping the fuller recorded transcript.')
      case 'in-use':
        return ordinary('Open now; rebuild after closing.')
      case 'refused':
        return ordinary('BroCrew is shutting down, so nothing was started.')
      case 'stopped':
        return ordinary('Stopped part-way. The previous transcript is untouched; try again.')
      case 'superseded':
        // ⛔ **`superseded` reads as ordinary and NOT as a failure** (293 §4). Another writer promoted
        // a different generation from the same file, so the conversation the reader is looking at
        // is whole — this pass simply lost the flip, which is the system working.
        return ordinary('Rebuilt elsewhere just now.')
      case 'failed': {
        const failure = result.status?.failure ?? 'unknown'
        return warned(`It could not be rebuilt: ${failure}. The previous transcript is untouched.`)
      }
      case 'nothing-readable':
        return warned('Its file holds no readable conversation, so nothing was replaced.')
      case 'unknown-session':
        return warned('There is no record of that conversation here any more.')
      case 'gone':
        return { ...warned(goneNote('The provider')), goneProvider: provider }
    }
  }

  function goneNote(name: string): string {
    return `${name}’s file is gone. Can’t rebuild.`
  }

  function outcomeNote(outcome: LibraryOutcome | undefined): string | undefined {
    return outcome?.goneProvider === undefined
      ? outcome?.note
      : goneNote(nameOfProvider(outcome.goneProvider) ?? 'The provider')
  }

  /**
   * Rows read again: a refusal of an action the row now shows done, archived elsewhere for an
   * Archive or back for a Restore, is no longer true of the row, so it goes.
   */
  function forgetSettledRefusals(entries: readonly LibraryEntry[]): void {
    const archivedNow = new Map(entries.map((entry) => [entry.id, entry.archivedAt !== undefined]))
    const keep = (refused: Record<string, string>, settled: (archived: boolean) => boolean) =>
      Object.fromEntries(
        Object.entries(refused).filter(([id]) => {
          const archived = archivedNow.get(id)
          return archived === undefined || !settled(archived)
        }),
      )
    archiveRefused.value = keep(archiveRefused.value, (archived) => archived)
    restoreRefused.value = keep(restoreRefused.value, (archived) => !archived)
  }

  /** A restore in flight, and main's words when it refused one, by row. */
  const bringingBack = ref<Record<string, boolean>>({})
  const restoreRefused = ref<Record<string, string>>({})

  /** Rows whose archive is under way, and what main said when it refused one. */
  const archiving = ref<Record<string, boolean>>({})
  const archiveRefused = ref<Record<string, string>>({})

  const sessionCalls: Pick<ArchiveBridge, 'archiveConversation' | 'restoreConversation'> = {
    archiveConversation: (input) => selectedClientApi.sessions.archiveConversation(input),
    restoreConversation: (input) => selectedClientApi.sessions.restoreConversation(input),
  }

  /** One archive or restore on a row: one press at a time, a success told on before the reload. */
  async function runOnRow(
    pending: { busy: Ref<Record<string, boolean>>; refused: Ref<Record<string, string>> },
    entry: LibraryEntry,
    run: (bridge: typeof sessionCalls, sessionId: string) => Promise<ArchiveOutcome>,
    told?: (done: Extract<ArchiveOutcome, { done: true }>) => void,
  ): Promise<void> {
    if (entry.recordId === null || pending.busy.value[entry.id]) return
    pending.busy.value = { ...pending.busy.value, [entry.id]: true }
    pending.refused.value = Object.fromEntries(
      Object.entries(pending.refused.value).filter(([id]) => id !== entry.id),
    )
    try {
      const outcome = await run(sessionCalls, entry.recordId)
      if (!outcome.done) {
        pending.refused.value = { ...pending.refused.value, [entry.id]: outcome.refusal }
        return
      }
      told?.(outcome)
      await load()
    } finally {
      pending.busy.value = { ...pending.busy.value, [entry.id]: false }
    }
  }

  /** Archive a recorded conversation and every helper below it, from its row. */
  const archiveEntry = (entry: LibraryEntry): Promise<void> =>
    runOnRow({ busy: archiving, refused: archiveRefused }, entry, archiveConversation, (done) =>
      archived(done.conversations),
    )

  /** Bring an archived conversation and its archived tree back to the lists. */
  const restoreEntry = (entry: LibraryEntry): Promise<void> =>
    runOnRow({ busy: bringingBack, refused: restoreRefused }, entry, restoreConversation)

  return {
    outcomes,
    importing,
    rebuilding,
    bringingBack,
    restoreRefused,
    archiving,
    archiveRefused,
    importEntry,
    rebuildEntry,
    archiveEntry,
    restoreEntry,
    outcomeNote,
    forgetSettledRefusals,
  }
}
