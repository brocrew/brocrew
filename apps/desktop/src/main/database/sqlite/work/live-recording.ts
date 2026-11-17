import type { SessionStore } from '../../../db/session-store'
import type { WorkCommands } from '../../work'
import type { WorkRecording } from '../../work-recording'
import { createSqliteWorkUpdateCommand, type LiveWorkOrdinalOwner } from './update-work'
import { createSqliteProviderRecordingCommand } from './provider-recording'

export function createSqliteWorkRecordingFactory(
  store: SessionStore,
  now: () => number = Date.now,
): Pick<WorkCommands, 'beginWorkRecording'> {
  return {
    async beginWorkRecording({ conversation, previousOrdinal }) {
      const stamp = store.lastOrdinalWrite(conversation)
      let observed = stamp?.ordinal === previousOrdinal ? stamp : undefined
      const liveRecording: LiveWorkOrdinalOwner = {
        take(minimumOrdinal) {
          let ordinal = minimumOrdinal
          const current = store.lastOrdinalWrite(conversation)
          if (observed !== current) {
            try {
              ordinal = store.atomically(() => Math.max(ordinal, store.nextOrdinal(conversation)))
            } catch (cause) {
              return { is: 'failed', cause }
            }
            if (current !== undefined) observed = current
          }
          return { is: 'allocated', ordinal }
        },
        remember(ordinal) {
          const current = store.lastOrdinalWrite(conversation)
          if (current?.ordinal === ordinal) observed = current
        },
      }
      const commands = createSqliteWorkUpdateCommand(store, now, liveRecording)
      const provider = createSqliteProviderRecordingCommand(store, now, conversation, liveRecording)
      const recording: WorkRecording = {
        recordProviderEvent(input) {
          return provider.recordProviderEvent(input)
        },
        recordOrdinaryWorkChange({ minimumOrdinal, event }) {
          return commands.recordOrdinaryWorkChange({
            owner: { conversation, minimumOrdinal, state: 'live' }, event,
          })
        },
        recordHeldWordEnding({ minimumOrdinal, event }) {
          return commands.recordHeldWordEnding({
            owner: { conversation, minimumOrdinal, state: 'live' }, event,
          })
        },
        recordHeldWords({ minimumOrdinal, event }) {
          return commands.recordHeldWords({
            owner: { conversation, minimumOrdinal, state: 'live' }, event,
          })
        },
        recordQuestionRow({ minimumOrdinal, event }) {
          return commands.recordQuestionRow({
            owner: { conversation, minimumOrdinal, state: 'live' }, event,
          })
        },
        recordScheduledWork({ minimumOrdinal, event }) {
          return commands.recordScheduledWork({
            owner: { conversation, minimumOrdinal, state: 'live' }, event,
          })
        },
        recordWorkUpdate({ owner, ...update }) {
          return commands.recordWorkUpdate({
            ...update, owner: { ...owner, conversation, state: 'live' },
          })
        },
      }
      return recording
    },
  }
}
