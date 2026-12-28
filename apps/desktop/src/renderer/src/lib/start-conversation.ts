import type { HandedPath } from '../../../shared/attachment-contracts'
import type { CreateSessionInput } from '../../../shared/runtime-ipc'
import type { LaunchDoor, LaunchRefused, SessionStore } from './session-store'
import { saveFirstApproval } from './first-approval'
import type { ModelLists } from './model-lists'

export type FirstMessageHome =
  /** Back on the page they were typed on — nothing opened to hold them. */
  | 'launcher'
  /** In the composer of the conversation that opened but did not manage to say them. */
  | 'conversation'
  /** Nowhere: they got out, or somebody else has already handed them back. */
  | 'nowhere'

/** Exported for tests. */
export function firstMessageBelongsTo(input: {
  /** The session that opened, or null for a launch that ended without one. */
  opened: string | null
  /** The launcher's error, or null (a cancelled launch has none). */
  launchError: string | null
  /** The session's error after the first send, or null. */
  sendError: string | null
}): FirstMessageHome {
  // Nothing opened. With a launch error, NewConversation hands the draft back itself.
  if (input.opened === null) return input.launchError === null ? 'launcher' : 'nowhere'
  return input.sendError === null ? 'nowhere' : 'conversation'
}

interface StartHooks {
  door: LaunchDoor
  approvalChosen: boolean | undefined
  saveApproval(mode: 'ask' | 'auto'): Promise<string | null>
  refused?: LaunchRefused | undefined
  /** Told of the model a person started on, which the next conversation starts on. */
  lists: Pick<ModelLists, 'picked'>
  /** The person's assistant passes the first message on. */
  viaAssistant?: true | undefined
  opened(sessionId: string): void
  restore(sessionId: string, text: string, attachments: HandedPath[]): void
}

export async function startConversation(
  store: SessionStore,
  input: CreateSessionInput,
  text: string,
  attachments: HandedPath[],
  hooks: StartHooks,
): Promise<boolean> {
  const sessionId = await store.create(input, hooks.door, hooks.refused)
  if (!sessionId) return false
  const shown = store.keepUntilShown(sessionId)
  try {
    return await openAndSend(store, sessionId, input, text, attachments, hooks)
  } finally {
    shown()
  }
}

async function openAndSend(
  store: SessionStore,
  sessionId: string,
  input: CreateSessionInput,
  text: string,
  attachments: HandedPath[],
  hooks: StartHooks,
): Promise<boolean> {
  if (hooks.door === 'front-door') {
    const refusal = await saveFirstApproval(
      sessionId,
      input.approvalMode,
      hooks.approvalChosen,
      hooks.saveApproval,
    )
    if (refusal !== null) {
      await store.close(sessionId)
      store.noteLaunchFailure(refusal)
      return false
    }
  }
  const { provider, connectionId, model, reasoningEffort } = input
  if (model !== undefined)
    hooks.lists.picked({ provider, connectionId, model, effort: reasoningEffort ?? null })
  hooks.opened(sessionId)
  // Read before the send: a phone that links again meanwhile empties this store, not the record.
  const sending = store.get(sessionId)
  // It ended meanwhile and says why itself; the words wait in its box.
  if (sending !== null && !store.isLive(sessionId)) {
    hooks.restore(sessionId, text, attachments)
    return true
  }
  const accepted = await store.send(
    sessionId,
    text,
    'now',
    attachments,
    undefined,
    hooks.viaAssistant,
  )
  const home = firstMessageBelongsTo({
    opened: sessionId,
    launchError: null,
    sendError: sending?.error ?? null,
  })
  if (home === 'conversation') hooks.restore(sessionId, text, attachments)
  return accepted || home === 'conversation'
}
