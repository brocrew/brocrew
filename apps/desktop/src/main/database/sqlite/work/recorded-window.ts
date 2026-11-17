import type { SessionStore } from '../../../db/session-store'
import type { RuntimeEventMessage } from '../../../../shared/runtime-ipc'
import type { RecordedWorkObservation, WorkPublicationEntry } from '../../work'

export function createRecordedWorkProjection(
  store: SessionStore,
  recordedWindows: readonly RecordedWorkObservation[] = [],
): <T extends RuntimeEventMessage>(entry: T) => T & Pick<WorkPublicationEntry, 'recordedWindow'> {
  const observed = recordedWindows.filter((one) => one.mapPresent)
  return <T extends RuntimeEventMessage>(
    entry: T,
  ): T & Pick<WorkPublicationEntry, 'recordedWindow'> => {
    const index = observed.findIndex((one) => one.conversation === entry.sessionId)
    if (index < 0) return entry
    try {
      const provider = store.recordedOne(entry.sessionId)?.provider
      // Successful publication prunes an empty/dead captured map; a failed lookup does not.
      if (!observed[index]!.anySinkAlive) observed.splice(index, 1)
      return { ...entry, recordedWindow: { is: 'ready', provider } }
    } catch (cause) {
      return { ...entry, recordedWindow: { is: 'failed', cause } }
    }
  }
}
