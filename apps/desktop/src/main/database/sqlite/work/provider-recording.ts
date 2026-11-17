import type { SessionStore } from '../../../db/session-store'
import type { WorkRecording } from '../../work-recording'
import { createSqliteWorkEventWriter, type LiveWorkOrdinalOwner } from './update-work'

export function createSqliteProviderRecordingCommand(
  store: SessionStore,
  now: () => number,
  conversation: string,
  liveRecording: LiveWorkOrdinalOwner,
): Pick<WorkRecording, 'recordProviderEvent'> {
  const write = createSqliteWorkEventWriter(store, now, liveRecording)
  return {
    async recordProviderEvent({ minimumOrdinal, event, at }) {
      const { result, allocatedOrdinal } = write({
        owner: { conversation, minimumOrdinal, state: 'live' }, event,
      }, { at })
      return result.is === 'failed' ? { ...result, allocatedOrdinal } : result
    },
  }
}
