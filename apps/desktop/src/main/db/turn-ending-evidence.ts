export const TURN_ENDING_EVIDENCE_INDEX = 'events_last_turn_ending_idx'
export const TURN_ENDING_EVIDENCE_TERM =
  "type IN ('turn', 'error', 'work_interrupted', 'user_decision', 'provider_turn') AND turn_id IS NOT NULL"
