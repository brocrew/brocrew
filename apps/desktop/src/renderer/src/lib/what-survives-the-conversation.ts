/** Which of the two lifetimes a fact belongs to. */
export type Subject = 'conversation' | 'agent'

/** The second line states the test in plain words, not a term like "session-scoped". */
export const SUBJECT_WORDS: Record<Subject, { readonly title: string; readonly says: string }> = {
  conversation: {
    title: 'this conversation',
    says: 'Closing it takes these with it, not its files.',
  },
  agent: {
    title: 'this agent',
    says: 'These are still here after it closes.',
  },
}
