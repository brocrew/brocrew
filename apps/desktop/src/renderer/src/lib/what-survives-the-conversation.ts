/**
 * Which Info-tab facts are the conversation's (mostly gone when it closes) and which are
 * the agent's (still there after). Each surface sets data-subject on the element
 * that heads it; a fact listed here must sit under a head of its own subject.
 * Sizes are token names; pixels live in tokens.css.
 */

/** Which of the two lifetimes a fact belongs to. */
export type Subject = 'conversation' | 'agent'

/** The kind of text an element carries, which decides its size. Each element has exactly one. */
export type FactRole = 'heading' | 'entry' | 'label' | 'value' | 'prose'

/**
 * Token names, not pixels. heading, label and value all resolve to the caption
 * size; prose is one step larger; entry, the one row that navigates, takes the body size.
 */
export const ROLE_SIZE: Record<FactRole, string> = {
  heading: '--text-6xs',
  entry: '--text-base',
  label: '--text-3xs',
  value: '--text-3xs',
  prose: '--text-sm',
}

export interface FactEntry {
  /** The element's data-cy; an entry ending in `-` matches by prefix. */
  readonly cy: string
  readonly subject: Subject
  readonly role: FactRole
  /** Drawn only in some states. */
  readonly sometimes?: true
}

/**
 * Every fact the Info tab draws, and whose it is. The instructions sheet is
 * checked by exclusion: no conversation entry may appear inside it.
 */
export const WHOSE_FACT: readonly FactEntry[] = [
  /* ------------------------------------------------------- this conversation, and it ends with it */
  // A v-for family, so it is matched by prefix.
  { cy: 'session-agent-', subject: 'conversation', role: 'value', sometimes: true },
  { cy: 'session-cwd', subject: 'conversation', role: 'value' },
  { cy: 'info-note-cwd', subject: 'conversation', role: 'prose', sometimes: true },
  // This row can also show a grant another conversation kept, or one whose card the window no
  // longer holds; blanketGrants carries no lifetime, so the row's note states both.
  { cy: 'info-grants', subject: 'conversation', role: 'value', sometimes: true },
  { cy: 'info-note-grants', subject: 'conversation', role: 'prose', sometimes: true },
  // The line says a caller exists; the note says what it may do.
  { cy: 'info-has-a-commander', subject: 'conversation', role: 'prose', sometimes: true },
  { cy: 'info-note-commander', subject: 'conversation', role: 'prose', sometimes: true },

  // The provider's own id for this conversation's thread.
  { cy: 'session-ref', subject: 'conversation', role: 'value' },

  /* --------------------------------------------------------------- this agent, and it stays after */
  // The per-profile home, still on disk after the conversation closes.
  { cy: 'session-home', subject: 'agent', role: 'value' },
  { cy: 'session-profile', subject: 'agent', role: 'label' },
  { cy: 'info-note-home', subject: 'agent', role: 'prose', sometimes: true },
  // The files in that home; they outlive the conversation.
  { cy: 'session-config', subject: 'agent', role: 'value' },
  { cy: 'info-note-config', subject: 'agent', role: 'prose', sometimes: true },
  // Tools kept with Always allow; they outlive the conversation.
  { cy: 'info-kept', subject: 'agent', role: 'value', sometimes: true },
  { cy: 'info-note-kept', subject: 'agent', role: 'prose', sometimes: true },
  // The button that opens the instructions sheet.
  { cy: 'told-index-title', subject: 'agent', role: 'entry' },
  { cy: 'told-index-says', subject: 'agent', role: 'prose' },
] as const

/** The second line states the test in plain words, not a term like "session-scoped". */
export const SUBJECT_WORDS: Record<Subject, { readonly title: string; readonly says: string }> = {
  conversation: {
    title: 'this conversation',
    says: 'Closing it takes these with it.',
  },
  agent: {
    title: 'this agent',
    says: 'These are still here after it closes.',
  },
}
