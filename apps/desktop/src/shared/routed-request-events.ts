export const ROUTED_REQUEST_EVENT_TYPES = [
  'request_routed',
  'user_decision',
  'request_resolved',
  'request_stranded',
  'request_interrupted',
  'work_taken_back',
  'work_closed',
  'work_replied',
  'request_escalated',
  'question_withdrawn',
  'question_ended_with_its_piece',
  'question_recipient_ended',
  'question_asked',
  'launched',
  'status',
] as const

/** The `status` states that end a conversation's provider: the only status rows the fold acts on. */
export const STATES_THAT_END_THE_PROVIDER: ReadonlySet<string> = new Set(['ended', 'errored'])
