import type { HistoryWindow } from '../../../shared/runtime-ipc'
import { readOrNull } from './read-or-null'
import { prependOlder, refold } from './session-record'
import { askedQuestionItemIn, briefItemIn, type TranscriptState } from './transcript'
import { createWindow, openAt } from './transcript-window'
import type { SessionCommands } from './session-store-commands'
import type { SessionStore } from './session-store-contract'

/** What one open conversation lets the window read: command output, older rows, files, resources and child agents. */
export function createSessionReads(
  commands: Pick<SessionCommands, 'bridge' | 'forSession' | 'sessions'>,
): Pick<
  SessionStore,
  | 'readCommandOutput'
  | 'readToolAnswer'
  | 'loadOlder'
  | 'ensureTargetWindow'
  | 'readWorkflowOutput'
  | 'readInstructionSource'
  | 'readResource'
  | 'drawResource'
  | 'revealResource'
  | 'revealPath'
  | 'readConfigFile'
  | 'readChildWork'
  | 'readChildState'
  | 'sendToChild'
> {
  const { bridge, forSession, sessions } = commands
  return {
    // Not through `forSession`: this is polled, and must not mark the conversation busy.
    readCommandOutput: (sessionId, toolCallId) =>
      readOrNull(() => bridge.readCommandOutput({ sessionId, toolCallId })),

    readToolAnswer: (sessionId, toolCallId) =>
      readOrNull(() => bridge.readToolAnswer({ sessionId, toolCallId })),

    async loadOlder(sessionId) {
      const record = sessions.get(sessionId)
      if (!record || !record.window.hasOlder) return
      // Read the cursor before the await and check it after: the window can move meanwhile.
      const window = record.window
      const before = window.from
      const { ok, value: page } = await forSession(sessionId, () =>
        bridge.earlierHistory({ sessionId, before }),
      )
      if (!ok || !page) return
      const latest = sessions.get(sessionId)
      if (latest !== record || latest.window !== window || window.from !== before) return
      prependOlder(latest, page)
    },

    async ensureTargetWindow(sessionId, target, current) {
      if (!current()) return null
      const record = sessions.get(sessionId)
      if (!record) return 'missing'
      const itemIn = (transcript: TranscriptState) =>
        target.kind === 'brief'
          ? briefItemIn(transcript, target.label)
          : (transcript.requestItems.get(target.requestId) ??
            askedQuestionItemIn(transcript, target.requestId))
      const loaded = itemIn(record.transcript)
      if (loaded !== undefined) return { itemId: loaded }

      const before = record.window
      const entries = before.entries
      const liveFrom = record.liveFrom
      const stillReading = () =>
        current() &&
        sessions.get(sessionId) === record &&
        record.window === before &&
        before.entries === entries &&
        record.liveFrom === liveFrom
      let page: HistoryWindow | null
      try {
        page = await bridge.targetHistory({ sessionId, target })
      } catch {
        return stillReading() ? 'read-failed' : null
      }
      if (!stillReading()) return null
      if (page === null) return 'missing'
      const window = createWindow()
      openAt(window, page, sessionId)
      const transcript = refold(record, window.entries, null, page.toolsInForce ?? null)
      const itemId = itemIn(transcript)
      if (itemId === undefined) return 'read-failed'

      // Keep the live projection and its events while the reader sees the bounded history page.
      if (record.tail === null) record.tail = before
      window.atTail = false
      window.targeted = true
      window.behind = before.behind
      record.window = window
      record.transcript = transcript
      return { itemId }
    },

    // Ledger reads need no live session, so a recording from the library can open them too.
    // A failed channel says nothing about the file: refuse with a reason that claims nothing of it.
    async readWorkflowOutput(sessionId, taskId) {
      try {
        return await bridge.readWorkflowOutput({ sessionId, taskId })
      } catch {
        return { ok: false, reason: 'no-output' }
      }
    },

    async readInstructionSource(sessionId, index) {
      try {
        return await bridge.readInstructionSource({ sessionId, index })
      } catch {
        return { ok: false, reason: 'no-source' }
      }
    },

    async readResource(resourceId) {
      try {
        return await bridge.readResource({ resourceId })
      } catch {
        return { ok: false, reason: 'no-store' }
      }
    },

    async drawResource(resourceId) {
      try {
        return await bridge.drawResource({ resourceId })
      } catch {
        return { ok: false, reason: 'no-store' }
      }
    },

    async revealResource(resourceId) {
      try {
        return await bridge.revealResource({ resourceId })
      } catch {
        return { ok: false, reason: 'no-store' }
      }
    },

    async revealPath(sessionId, target) {
      try {
        return await bridge.revealPath({ sessionId, target })
      } catch {
        return { ok: false, reason: 'no-path' }
      }
    },

    async readConfigFile(sessionId, name) {
      try {
        return await bridge.readConfigFile({ sessionId, name })
      } catch {
        return { ok: false, reason: 'no-path' }
      }
    },

    async readChildWork(sessionId, what) {
      try {
        return await bridge.readChildWork({ sessionId, ...what })
      } catch {
        return { ok: false, reason: 'unknown-agent' }
      }
    },

    // `unreachable`: the provider was not heard from.
    async readChildState(sessionId, agentId) {
      try {
        return await bridge.readChildState({ sessionId, agentId })
      } catch {
        return { ok: false, reason: 'unreachable' }
      }
    },

    // Not retried: a send whose channel failed may already have arrived.
    async sendToChild(sessionId, agentId, text) {
      try {
        return await bridge.sendToChild({ sessionId, agentId, text })
      } catch {
        return { ok: false, reason: 'unreachable' }
      }
    },
  }
}
