/** One lookup for a card's anchor and its later answer or closure. */
export const CARD_TARGET = {
  index: 'events_card_target_idx',
  term: "type IN ('permission_request', 'user_input_request', 'question_asked', 'user_turn', 'message_queued', 'message_unqueued', 'user_decision', 'request_resolved', 'question_withdrawn', 'question_recipient_ended', 'question_ended_with_its_piece')",
  key: `CASE WHEN json_valid(payload) THEN CASE
    WHEN type IN ('permission_request', 'user_input_request', 'request_resolved') THEN json_extract(payload, '$.id')
    WHEN type IN ('user_turn', 'message_queued') THEN json_extract(payload, '$.label')
    WHEN type = 'message_unqueued' THEN json_extract(payload, '$.messageId')
    ELSE json_extract(payload, '$.requestId') END END`,
  category: `CASE
    WHEN type IN ('permission_request', 'user_input_request', 'question_asked') THEN 0
    WHEN type IN ('user_turn', 'message_queued') THEN 1
    WHEN type = 'user_decision' THEN 2
    WHEN type = 'message_unqueued' THEN 4 ELSE 3 END`,
} as const
