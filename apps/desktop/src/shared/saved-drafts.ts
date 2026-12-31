import type { HandedPath } from './attachment-contracts'

/**
 * # What a person typed and did not send, as it crosses to disk and back
 *
 * Save every draft slot and its attached paths in the app's userData shortly after changes and on quit. Restore them to the same slots on launch. Saving never sends the draft.
 *
 * ⚠️ **The slots are `drafts.ts`' key space, carried as it is**, beside the question and to-do
 * cards' own ({@link cardDraftSlot}) and a goal being edited ({@link goalDraftSlot}): `new` for the
 * launcher and
 * `session:<id>` for a conversation, a kept-open pane's included — one slot per conversation, so a
 * draft restored under its id cannot come back in any other conversation (`019`'s rule).
 * {@link conversationOfSlot} is main's reading of that key space, and
 * `a-draft-survives-a-restart.test.ts` pins the two together.
 */

/** One slot's unsent message: its words and what is attached to it. */
export interface SavedDraft {
  /** Launcher `new`, agent launcher `new-agent:<profile>`, or conversation `session:<id>`. */
  slot: string
  /** What is typed, or `''` when only attachments are waiting. */
  text: string
  /**
   * What is attached. ⚠️ **On the way BACK, a path that is no longer there carries `missing: true`**
   * — main's caption, from the one classifier (`handed-path.ts`), so the chip can say so instead of
   * the path vanishing from the message in silence.
   */
  attached: HandedPath[]
}

/** Every slot holding something, in no particular order. */
export interface SavedDrafts {
  drafts: SavedDraft[]
  /**
   * ⚑ **Present on the book a window hands over when the QUIT asks for it** (`LAST_DRAFT_SAVE_CHANNEL`)
   * — the one main waits for. Every other save leaves it out.
   */
  last?: true
  /** Slots explicitly emptied since the previous handover; absence alone clears nothing. */
  cleared?: string[]
  /** Slots of cards the person closed: they leave what is kept, and no later save writes them. */
  retired?: string[]
}

/**
 * 🔴 **Main→renderer: the conversations are closed — hand over the book once more** (744).
 *
 * ⚑ **Sent by the quit AFTER it has closed the conversations**, because closing them is what
 * refuses a send or a start that was still in flight, and the refusal puts its words back in the
 * book: the book the window holds at this moment is the one to keep, and main waits for it
 * (until the final save finishes). ⚠️ Its own channel, like `app:closing`, because it is about the
 * application ending rather than about any conversation.
 */
export const LAST_DRAFT_SAVE_CHANNEL = 'app:last-draft-save'

/** The launcher's slot — `drafts.ts`' `NEW_CONVERSATION`, which has no conversation. */
export const LAUNCHER_SLOT = 'new'

const NEW_AGENT_SLOT = 'new-agent:'

export function newAgentDraftSlot(profileSlug: string): string {
  return `${NEW_AGENT_SLOT}${profileSlug}`
}

function isNewAgentDraftSlot(slot: string): boolean {
  return slot.startsWith(NEW_AGENT_SLOT) && slot.length > NEW_AGENT_SLOT.length
}

/** The profile a "start as agent" slot belongs to, `null` for any other slot. */
export function profileOfNewAgentSlot(slot: string): string | null {
  return isNewAgentDraftSlot(slot) ? slot.slice(NEW_AGENT_SLOT.length) : null
}

const CONVERSATION_SLOT = 'session:'
const GOAL_SLOT = 'goal:'
const ASSISTANT_SLOT = 'assistant:'
const WRITTEN_SLOT = 'written:'
const TAKEN_OUT_SLOT = 'taken-out:'

/** A conversation's current goal while a person edits it on the agent card. */
export function goalDraftSlot(sessionId: string): string {
  return `${GOAL_SLOT}${sessionId}`
}

/** What is typed for this conversation in the assistant's small window, beside its own page's draft. */
export function assistantDraftSlot(sessionId: string): string {
  return `${ASSISTANT_SLOT}${sessionId}`
}

/** The assistant's own words in a conversation's message box, as it wrote them, while they stand there. */
export function writtenDraftSlot(sessionId: string): string {
  return `${WRITTEN_SLOT}${sessionId}`
}

/** What the assistant last took out of that box again, unsent. */
export function takenOutDraftSlot(sessionId: string): string {
  return `${TAKEN_OUT_SLOT}${sessionId}`
}

/** What is said to the assistant before it has a conversation. It moves there with the first one. */
export const NEW_ASSISTANT = 'new'

/** The conversation the small window's words are for, `null` for any other slot. */
export function assistantOfSlot(slot: string): string | null {
  return slot.startsWith(ASSISTANT_SLOT) ? slot.slice(ASSISTANT_SLOT.length) : null
}

/** What is typed on a request's card: a question's answers, or a to-do's note. */
type CardDraftKind = 'answer' | 'note'

export function cardDraftSlot(kind: CardDraftKind, request: string): string {
  return `card:${kind}:${request}`
}

export function cardOfSlot(slot: string): { kind: CardDraftKind; request: string } | null {
  const found = /^card:(answer|note):(.+)$/.exec(slot)
  if (found === null) return null
  return { kind: found[1] as CardDraftKind, request: found[2]! }
}

/**
 * ⚑ **Whose slot this is**: the conversation's id, `null` for a launcher's and a card's, and
 * `undefined` for a string that is none of these — which a reader of the saved file DROPS rather than guesses at.
 */
export function conversationOfSlot(slot: string): string | null | undefined {
  if (slot === LAUNCHER_SLOT || slot === assistantDraftSlot(NEW_ASSISTANT)) return null
  if (isNewAgentDraftSlot(slot) || cardOfSlot(slot) !== null) return null
  const kind = [CONVERSATION_SLOT, GOAL_SLOT, ASSISTANT_SLOT, WRITTEN_SLOT, TAKEN_OUT_SLOT].find(
    (each) => slot.startsWith(each),
  )
  if (kind === undefined) return undefined
  const id = slot.slice(kind.length)
  return id === '' ? undefined : id
}
