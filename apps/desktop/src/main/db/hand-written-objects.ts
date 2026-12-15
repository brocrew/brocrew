import type { AppDatabase } from './connection'

export const HAND_WRITTEN_OBJECTS: readonly {
  readonly type: 'index' | 'trigger'
  readonly name: string
  /** It enforces a rule (a unique partial index, a guard trigger), rather than speeding reads. */
  readonly guards: boolean
}[] = [
  { type: 'index', name: 'events_kind_owner_idx', guards: false },
  { type: 'index', name: 'events_work_piece_idx', guards: false },
  { type: 'index', name: 'events_error_idx', guards: false },
  { type: 'index', name: 'events_fold_idx', guards: false },
  { type: 'index', name: 'events_ancestry_tool_idx', guards: false },
  { type: 'index', name: 'events_ancestry_agent_idx', guards: false },
  { type: 'index', name: 'events_ancestry_dispatch_idx', guards: false },
  { type: 'index', name: 'events_human_final_idx', guards: false },
  { type: 'index', name: 'events_human_prompt_idx', guards: false },
  { type: 'index', name: 'events_instruction_ask_idx', guards: false },
  { type: 'index', name: 'events_inventory_idx', guards: false },
  { type: 'index', name: 'events_mcp_request_idx', guards: false },
  { type: 'index', name: 'events_provider_clear_idx', guards: false },
  { type: 'index', name: 'events_request_routed_idx', guards: false },
  { type: 'index', name: 'events_turn_opening_idx', guards: false },
  { type: 'index', name: 'events_work_idx', guards: false },
  { type: 'index', name: 'events_queued_message_idx', guards: false },
  { type: 'index', name: 'identity_memory_amendment_one_pending_uq', guards: true },
  { type: 'index', name: 'identity_method_change_pending_uq', guards: true },
  { type: 'index', name: 'work_one_root_per_conversation_uq', guards: true },
  { type: 'index', name: 'work_parent_number_uq', guards: true },
  { type: 'index', name: 'work_root_number_uq', guards: true },
  { type: 'index', name: 'provider_usage_reading_connection_uq', guards: true },
  { type: 'index', name: 'provider_usage_reading_legacy_uq', guards: true },
  { type: 'index', name: 'provider_usage_read_on_connection_uq', guards: true },
  { type: 'index', name: 'provider_usage_read_on_legacy_uq', guards: true },
  { type: 'index', name: 'scheduled_work_due_idx', guards: false },
  { type: 'trigger', name: 'skill_version_no_update', guards: true },
  { type: 'trigger', name: 'skill_version_no_delete', guards: true },
]

const present = (db: AppDatabase, type: string, name: string): boolean =>
  db.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?').get(type, name) !==
  undefined

/** Names every hand-written index and trigger that is missing; only a migration restores one. */
export function warnAboutMissingHandWrittenObjects(
  db: AppDatabase,
  warn: (line: string) => void = console.warn,
): void {
  if (db.readonly) return
  for (const one of HAND_WRITTEN_OBJECTS)
    if (!present(db, one.type, one.name))
      warn(
        one.guards
          ? `database: ${one.type} ${one.name} is missing; the rule it enforces is not enforced until a migration restores it`
          : `database: ${one.type} ${one.name} is missing; reads that use it take the slower way`,
      )
}
