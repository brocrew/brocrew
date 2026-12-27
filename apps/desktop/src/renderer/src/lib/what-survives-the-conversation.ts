/** Which of the two lifetimes a fact belongs to. */
export type Subject = 'conversation' | 'agent'

/** The second line states the test in plain words, not a term like "session-scoped". */
export const SUBJECT_WORDS: Record<Subject, { readonly title: string; readonly says: string }> = {
  conversation: {
    title: 'This conversation',
    says: 'Only while this conversation is open.',
  },
  agent: {
    title: 'This agent',
    says: 'Saved for future conversations.',
  },
}
