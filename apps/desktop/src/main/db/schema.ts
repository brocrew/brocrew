import { sql, type SQL } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core'
import { RESOURCE_ROLES } from '../../shared/documents'
import { FOLD_TYPE_LIST } from './fold-index'
import { HUMAN_CONTEXT_TERM, HUMAN_FINAL_TERM } from './human-answer-index'
import { ANCESTRY_ACCESS, ANCESTRY_HAS_DISPATCH } from './work-ancestry-index'

/** A SQL list of string literals, e.g. `'none', 'any'` — for a CHECK over a closed vocabulary. */
function oneOf(words: readonly string[]): SQL {
  return sql.raw(words.map((word) => `'${word.replaceAll("'", "''")}'`).join(', '))
}

/** The CHECK kept on a retired agent_identity column, so the stored schema stays as it was. */
function retiredChoiceCheck(column: AnySQLiteColumn, words: readonly string[]): SQL {
  return sql`${column} IS NULL OR ${column} IN (${oneOf(words)})`
}

export const agentIdentity = sqliteTable(
  'agent_identity',
  {
    /** `aid:<folded slug>`, from `agentIdentityRowId` (shared/identity.ts). */
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    displayName: text('display_name'),
    /** `maxDepth` through `canWriteRules` are retired: no code reads or writes them. */
    maxDepth: integer('max_depth'),
    canMessage: text('can_message'),
    canAssignWork: text('can_assign_work'),
    canCreateAgents: text('can_create_agents'),
    canWriteRules: text('can_write_rules'),
    provider: text('provider'),
    /** Null: a fresh start uses the connection it is asked for, else the provider's chosen one. */
    connectionId: text('connection_id').references(() => providerConnection.id),
    modelChoice: text('model_choice'),
    createdBy: text('created_by'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('agent_identity_slug_uq').on(sql`${t.slug} COLLATE NOCASE`),
    check('agent_identity_slug_folded_ck', sql`${t.slug} = lower(${t.slug})`),
    check(
      'agent_identity_max_depth_ck',
      sql`${t.maxDepth} IS NULL OR (typeof(${t.maxDepth}) = 'integer' AND ${t.maxDepth} BETWEEN 0 AND 64)`,
    ),
    check('agent_identity_can_message_ck', retiredChoiceCheck(t.canMessage, ['none', 'any'])),
    check(
      'agent_identity_can_assign_work_ck',
      retiredChoiceCheck(t.canAssignWork, ['none', 'any']),
    ),
    check(
      'agent_identity_can_create_agents_ck',
      retiredChoiceCheck(t.canCreateAgents, ['none', 'any']),
    ),
    check(
      'agent_identity_can_write_rules_ck',
      retiredChoiceCheck(t.canWriteRules, ['none', 'propose', 'relay']),
    ),
  ],
)

export const externalMcpServer = sqliteTable(
  'external_mcp_server',
  {
    /** `ems:<folded name>`, from `externalMcpServerRowId` (shared/external-mcp.ts). */
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    url: text('url').notNull(),
    /** Also the order the registry is listed in (ORDER BY registered_at, name). */
    registeredAt: integer('registered_at').notNull(),
    reach: text('reach').notNull().default('everyone'),
  },
  (t) => [
    uniqueIndex('external_mcp_server_name_uq').on(sql`${t.name} COLLATE NOCASE`),
    check('external_mcp_server_name_folded_ck', sql`${t.name} = lower(${t.name})`),
  ],
)

export const externalMcpServerGrant = sqliteTable(
  'external_mcp_server_grant',
  {
    /** Rows from earlier versions: read by `grantedServerIds`; no code writes this table. */
    id: text('id').primaryKey(),
    identityId: text('identity_id')
      .notNull()
      .references(() => agentIdentity.id, { onDelete: 'cascade' }),
    serverId: text('server_id')
      .notNull()
      .references(() => externalMcpServer.id, { onDelete: 'cascade' }),
    grantedAt: integer('granted_at').notNull(),
  },
  (t) => [
    uniqueIndex('external_mcp_server_grant_uq').on(t.identityId, t.serverId),
    index('external_mcp_server_grant_identity_idx').on(t.identityId),
  ],
)

export const appPolicy = sqliteTable(
  'app_policy',
  {
    id: text('id').primaryKey(),
    spawningEnabled: integer('spawning_enabled').notNull().default(1),
    defaultApprovalMode: text('default_approval_mode'),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [check('app_policy_singleton_ck', sql`${t.id} = 'policy'`)],
)

/**
 * A row is a provider's or one connection's, keyed by its name or its id. A provider's holds the
 * hand-added models, and the pick saved before each connection kept its own, which is never rewritten.
 */
export const providerModelSetting = sqliteTable('provider_model_setting', {
  provider: text('provider').primaryKey(),
  handAdded: text('hand_added'),
  lastModel: text('last_model'),
  lastEffort: text('last_effort'),
  updatedAt: integer('updated_at').notNull(),
})

export const providerApiKey = sqliteTable('provider_api_key', {
  provider: text('provider').primaryKey(),
  /** Retained for existing databases. Current keys live in api-keys.json. */
  sealed: text('sealed').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

/** Connection metadata only; no credential is stored in this table. */
export const providerConnection = sqliteTable(
  'provider_connection',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    authMethod: text('auth_method').notNull(),
    credentialSource: text('credential_source').notNull(),
    baseUrl: text('base_url'),
    /** The SSH host the connection's agents run on; none: this Mac. */
    sshHost: text('ssh_host'),
    enabled: integer('enabled').notNull().default(1),
    contractVersion: integer('contract_version').notNull().default(1),
  },
  (t) => [
    uniqueIndex('provider_connection_name_uq').on(t.provider, sql`${t.name} COLLATE NOCASE`),
    check('provider_connection_auth_ck', sql`${t.authMethod} IN ('sign-in', 'api-key')`),
    check(
      'provider_connection_source_ck',
      sql`(${t.authMethod} = 'sign-in' AND ${t.credentialSource} = 'provider-sign-in') OR (${t.authMethod} = 'api-key' AND ${t.credentialSource} = 'provider-api-key')`,
    ),
    check('provider_connection_enabled_ck', sql`${t.enabled} IN (0, 1)`),
    check('provider_connection_version_ck', sql`${t.contractVersion} = 1`),
  ],
)

export const providerSession = sqliteTable(
  'provider_session',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    /** Null when no connection was recorded; `linkUnrecordedConversations` fills these in later. */
    connectionId: text('connection_id').references(() => providerConnection.id),
    externalRef: text('external_ref'),
    sourceSessionIds: text('source_session_ids'),
    launchedAs: text('launched_as'),
    cwd: text('cwd').notNull(),
    status: text('status').notNull().default('idle'),
    approvalMode: text('approval_mode'),
    profileId: text('profile_id'),
    reasoningEffort: text('reasoning_effort'),
    model: text('model'),
    planMode: integer('plan_mode', { mode: 'boolean' }),
    planEndedAt: integer('plan_ended_at'),
    modelOrEffortSetByAPersonAt: integer('model_or_effort_set_by_a_person_at'),
    reportedModel: text('reported_model'),
    reportedEffort: text('reported_effort'),
    adoptedAt: integer('adopted_at'),
    restoredAt: integer('restored_at'),
    childDescent: text('child_descent'),
    agentIdentityId: text('agent_identity_id').references(() => agentIdentity.id),
    parentSessionId: text('parent_session_id').references(
      (): AnySQLiteColumn => providerSession.id,
    ),
    closedByTheQuitAt: integer('closed_by_the_quit_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    check(
      'provider_session_status_ck',
      sql`${t.status} in ('idle', 'working', 'waiting_permission', 'ended', 'errored')`,
    ),
    check(
      'provider_session_approval_mode_ck',
      sql`${t.approvalMode} is null or ${t.approvalMode} in ('ask', 'auto')`,
    ),
    index('provider_session_status_idx').on(t.status),
    index('provider_session_identity_idx').on(t.agentIdentityId),
    index('provider_session_parent_idx').on(t.parentSessionId),
    index('provider_session_parent_identity_idx').on(t.parentSessionId, t.agentIdentityId),
    index('provider_session_launched_as_idx').on(t.launchedAs),
  ],
)

export const turn = sqliteTable(
  'turn',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => providerSession.id, { onDelete: 'cascade' }),
    /** From 0: the count of existing turns at insert. */
    ordinal: integer('ordinal').notNull(),
    prompt: text('prompt').notNull(),
    openedAt: integer('opened_at').notNull(),
    /** Null while the turn is open. Moves together with {@link endReason}, by CHECK. */
    closedAt: integer('closed_at'),
    endReason: text('end_reason'),
    blockedAt: integer('blocked_at'),
    generation: integer('generation').notNull().default(0),
  },
  (t) => [
    uniqueIndex('turn_session_ordinal_uq').on(t.sessionId, t.generation, t.ordinal),
    index('turn_session_idx').on(t.sessionId),
    check(
      'turn_end_reason_ck',
      sql`${t.endReason} is null or ${t.endReason} in ('completed', 'failed', 'interrupted', 'ended', 'unknown')`,
    ),
    check('turn_closed_with_reason_ck', sql`(${t.closedAt} is null) = (${t.endReason} is null)`),
  ],
)

export const events = sqliteTable(
  'events',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => providerSession.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    type: text('type').notNull(),
    payload: text('payload', { mode: 'json' })
      .notNull()
      .default(sql`'{}'`),
    createdAt: integer('created_at').notNull(),
    turnId: text('turn_id').references(() => turn.id, { onDelete: 'set null' }),
    generation: integer('generation').notNull().default(0),
  },
  (t) => [
    uniqueIndex('events_session_ordinal_uq').on(t.sessionId, t.generation, t.ordinal),
    index('events_session_idx').on(t.sessionId),
    index('events_turn_idx').on(t.turnId),
    // Latest human prompt and its final remain two seeks after the history page moves past them.
    index('events_human_prompt_idx')
      .on(t.sessionId, t.generation, t.type, t.ordinal)
      .where(sql.raw(HUMAN_CONTEXT_TERM)),
    index('events_human_final_idx')
      .on(t.sessionId, t.generation, t.turnId, t.ordinal)
      .where(sql.raw(HUMAN_FINAL_TERM)),
    index('events_turn_opening_idx')
      .on(t.sessionId, t.generation, t.turnId, t.ordinal)
      .where(sql`${t.type} = 'user_turn'`),
    index('events_work_idx')
      .on(t.sessionId, t.ordinal)
      .where(
        sql`${t.type} IN ('work_given', 'work_replied', 'work_taken_back', 'work_retitled', 'work_status_set', 'work_rebriefed', 'work_closed')`,
      ),
    index('events_request_routed_idx')
      .on(t.sessionId, t.ordinal)
      .where(sql`${t.type} = 'request_routed'`),
    index('events_error_idx')
      .on(t.createdAt)
      .where(sql`${t.type} = 'error'`),
    index('events_instruction_ask_idx')
      .on(t.createdAt)
      .where(sql`${t.type} in ('instruction_proposed', 'instruction_settled')`),
    index('events_mcp_request_idx')
      .on(t.createdAt)
      .where(sql`${t.type} in ('mcp_server_requested', 'mcp_server_request_settled')`),
    index('events_provider_clear_idx')
      .on(t.createdAt)
      .where(sql`${t.type} = 'provider_limit_clear'`),
    index('events_fold_idx')
      .on(t.sessionId, t.generation, t.ordinal)
      .where(sql`${t.type} IN (${sql.raw(FOLD_TYPE_LIST)})`),
    ...Object.values(ANCESTRY_ACCESS).map((access) =>
      index(access.index)
        .on(
          t.sessionId,
          t.generation,
          sql.raw(access.expression),
          ...(access.index === 'events_ancestry_agent_idx' ? [sql.raw(ANCESTRY_HAS_DISPATCH)] : []),
          t.ordinal,
        )
        .where(sql.raw(access.term)),
    ),
    index('events_inventory_idx')
      .on(t.sessionId, t.generation, t.ordinal)
      .where(sql`${t.type} = 'tool_inventory'`),
  ],
)

export const derivedGeneration = sqliteTable('derived_generation', {
  sessionId: text('session_id')
    .primaryKey()
    .references(() => providerSession.id, { onDelete: 'cascade' }),
  active: integer('active').notNull(),
  normalizerVersion: integer('normalizer_version').notNull(),
  /** How many of the provider's lines the active generation was read from. */
  derivedThrough: integer('derived_through').notNull(),
  /** The generation currently being built beside the active one, or null when none is. */
  building: integer('building'),
  highest: integer('highest').notNull(),
  failure: text('failure'),
  updatedAt: integer('updated_at').notNull(),
})

export const work = sqliteTable(
  'work',
  {
    /** `work_<uuid>` — `newWorkId`. */
    id: text('id').primaryKey(),
    /** The piece this one was given under, or NULL: a root. */
    parentId: text('parent_id').references((): AnySQLiteColumn => work.id),
    /** Its number under its parent, or among the roots — from {@link workSequence}, never reused. */
    number: integer('number').notNull(),
    /** The conversation whose ledger holds this piece's life — fixed for good. */
    ownerSessionId: text('owner_session_id')
      .notNull()
      .references(() => providerSession.id),
    givenBySessionId: text('given_by_session_id').references(() => providerSession.id),
    /**
     * Required on a piece (CHECK), possibly NULL on a root; later titles are `work_retitled` rows.
     */
    title: text('title'),
    /** As given. NULL only on a root. */
    brief: text('brief'),
    /** The folder the give asked for, as asked, or NULL when it named none. */
    folder: text('folder'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    check('work_number_ck', sql`${t.number} >= 1`),
    check(
      'work_a_root_is_given_by_a_person_ck',
      sql`${t.parentId} IS NOT NULL OR ${t.givenBySessionId} IS NULL`,
    ),
    check(
      'work_a_piece_has_a_title_and_a_brief_ck',
      sql`${t.parentId} IS NULL OR (${t.title} IS NOT NULL AND ${t.brief} IS NOT NULL)`,
    ),
    uniqueIndex('work_parent_number_uq')
      .on(t.parentId, t.number)
      .where(sql`${t.parentId} IS NOT NULL`),
    uniqueIndex('work_root_number_uq')
      .on(t.number)
      .where(sql`${t.parentId} IS NULL`),
    uniqueIndex('work_one_root_per_conversation_uq')
      .on(t.ownerSessionId)
      .where(sql`${t.parentId} IS NULL`),
    index('work_owner_idx').on(t.ownerSessionId),
    index('work_given_by_idx').on(t.givenBySessionId),
  ],
)

export const workSequence = sqliteTable(
  'work_sequence',
  {
    /** A parent's `work.id`, or `ROOTS_SCOPE`. */
    scope: text('scope').primaryKey(),
    /** The last number handed out in this scope. Starts at 1; only ever goes up. */
    last: integer('last').notNull(),
  },
  (t) => [check('work_sequence_last_ck', sql`${t.last} >= 1`)],
)

export const workResource = sqliteTable(
  'work_resource',
  {
    /** `res_<32 hex>` — `newResourceId`. */
    id: text('id').primaryKey(),
    workId: text('work_id')
      .notNull()
      .references(() => work.id),
    /** One of {@link RESOURCE_ROLES}, and the CHECK below is what closes it. */
    role: text('role').notNull(),
    title: text('title'),
    /** What the one who added it said it holds, or NULL when nothing was said. */
    summary: text('summary'),
    /** The file's name: the last segment of its kept path `<sha256>/<name>` (`keptFilePath`). */
    name: text('name').notNull(),
    /** Lower-case hex of the bytes as they were kept. */
    sha256: text('sha256').notNull(),
    bytes: integer('bytes').notNull(),
    /** The conversation that added it, or NULL: a person. */
    addedBySessionId: text('added_by_session_id').references(() => providerSession.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    check('work_resource_role_ck', sql`${t.role} IN (${oneOf(RESOURCE_ROLES)})`),
    check(
      'work_resource_sha256_ck',
      sql`length(${t.sha256}) = 64 AND ${t.sha256} NOT GLOB '*[^0-9a-f]*'`,
    ),
    check('work_resource_bytes_ck', sql`${t.bytes} >= 0`),
    index('work_resource_work_idx').on(t.workId),
  ],
)

export const identityInstruction = sqliteTable(
  'identity_instruction',
  {
    /** `ins:<folded slug>:<version>`, from `ownInstructionsRowId` (shared/identity.ts). */
    id: text('id').primaryKey(),
    identityId: text('identity_id')
      .notNull()
      .references(() => agentIdentity.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    text: text('text').notNull(),
    wroteIt: text('wrote_it').notNull(),
    author: text('author', { mode: 'json' }),
    by: text('by', { mode: 'json' }).notNull(),
    conversationId: text('conversation_id').references(() => providerSession.id, {
      onDelete: 'set null',
    }),
    /** What the agent said when it asked — a CLAIM, and null for a version a person wrote. */
    said: text('said'),
    broughtBack: integer('brought_back'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('identity_instruction_identity_idx').on(t.identityId, t.version),
    uniqueIndex('identity_instruction_version_uq').on(t.identityId, t.version),
    check('identity_instruction_version_ck', sql`${t.version} >= 1`),
    check(
      'identity_instruction_wrote_it_ck',
      sql`${t.wroteIt} in ('a-person', 'an-agents-proposal', 'relayed-from-user', 'its-creator', 'an-agent-direct')`,
    ),
    check(
      'identity_instruction_creator_is_first_ck',
      sql`${t.wroteIt} <> 'its-creator' or ${t.version} = 1`,
    ),
    check(
      'identity_instruction_brought_back_ck',
      sql`${t.broughtBack} is null or (${t.broughtBack} >= 1 and ${t.broughtBack} < ${t.version})`,
    ),
    check(
      'identity_instruction_person_said_nothing_ck',
      sql`${t.wroteIt} <> 'a-person' or (${t.conversationId} is null and ${t.said} is null)`,
    ),
  ],
)

/** The last rules change displayed to a person for this identity. */
export const identityInstructionSeen = sqliteTable(
  'identity_instruction_seen',
  {
    identityId: text('identity_id')
      .primaryKey()
      .references(() => agentIdentity.id, { onDelete: 'cascade' }),
    seenThrough: integer('seen_through').notNull().default(0),
  },
  (t) => [check('identity_instruction_seen_version_ck', sql`${t.seenThrough} >= 0`)],
)

export const identityMemoryAmendment = sqliteTable(
  'identity_memory_amendment',
  {
    /** `mem:<folded slug>:<seq>` — derived. See `memoryAmendmentRowId`. */
    id: text('id').primaryKey(),
    identityId: text('identity_id')
      .notNull()
      .references(() => agentIdentity.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    provider: text('provider').notNull(),
    entry: text('entry').notNull(),
    /** One of `MEMORY_AMENDMENT`; the CHECK below repeats that list by hand. */
    act: text('act').notNull(),
    by: text('by', { mode: 'json' }).notNull(),
    textBefore: text('text_before'),
    textAfter: text('text_after'),
    createdAt: integer('created_at').notNull(),
    sourceId: text('source_id').references((): AnySQLiteColumn => identityMemoryAmendment.id),
    outcome: text('outcome').notNull().default('done'),
    actual: text('actual', { mode: 'json' }),
    settledBy: text('settled_by', { mode: 'json' }),
    settledAt: integer('settled_at'),
  },
  (t) => [
    index('identity_memory_amendment_identity_idx').on(t.identityId, t.seq),
    uniqueIndex('identity_memory_amendment_seq_uq').on(t.identityId, t.seq),
    uniqueIndex('identity_memory_amendment_one_pending_uq')
      .on(t.identityId)
      .where(sql`${t.outcome} = 'pending'`),
    check('identity_memory_amendment_seq_ck', sql`${t.seq} >= 1`),
    check(
      'identity_memory_amendment_act_ck',
      sql`${t.act} in ('removed', 'corrected', 'restored')`,
    ),
    check(
      'identity_memory_amendment_after_matches_act_ck',
      sql`(${t.act} = 'removed' and ${t.textBefore} is not null and ${t.textAfter} is null) or (${t.act} = 'corrected' and ${t.textBefore} is not null and ${t.textAfter} is not null) or (${t.act} = 'restored' and ${t.textBefore} is null and ${t.textAfter} is not null and ${t.sourceId} is not null)`,
    ),
    check(
      'identity_memory_amendment_source_ck',
      sql`${t.sourceId} is null or (${t.sourceId} <> ${t.id} and (${t.act} in ('removed', 'restored') or (${t.act} = 'corrected' and (${t.outcome} = 'pending' or ${t.actual} is not null))))`,
    ),
    check(
      'identity_memory_amendment_source_person_ck',
      sql`${t.sourceId} is null or (case when json_valid(${t.by}) then (coalesce(json_extract(${t.by}, '$.who'), '') IN ('a-person', 'the-app-itself', 'a-caller-this-app-cannot-name') OR (json_extract(${t.by}, '$.who') IS 'an-agent' AND json_type(${t.by}, '$.agent') IS 'text' AND length(json_extract(${t.by}, '$.agent')) > 0)) else 0 end)`,
    ),
    check(
      'identity_memory_amendment_outcome_ck',
      sql`${t.outcome} IN ('pending', 'done', 'partial', 'unchanged')`,
    ),
    check(
      'identity_memory_amendment_recovery_person_ck',
      sql`(${t.outcome} = 'done' AND ${t.actual} IS NULL AND ${t.settledBy} IS NULL AND ${t.settledAt} IS NULL) OR (CASE WHEN json_valid(${t.by}) THEN (coalesce(json_extract(${t.by}, '$.who'), '') IN ('a-person', 'the-app-itself', 'a-caller-this-app-cannot-name') OR (json_extract(${t.by}, '$.who') IS 'an-agent' AND json_type(${t.by}, '$.agent') IS 'text' AND length(json_extract(${t.by}, '$.agent')) > 0)) ELSE 0 END)`,
    ),
    check(
      'identity_memory_amendment_recovery_ck',
      sql`(
  ${t.outcome} IN ('pending', 'done') AND ${t.actual} IS NULL AND ${t.settledBy} IS NULL AND ${t.settledAt} IS NULL
) OR (
  ${t.outcome} IN ('done', 'partial', 'unchanged') AND ${t.actual} IS NOT NULL AND
  ${t.settledBy} IS NOT NULL AND ${t.settledAt} IS NOT NULL AND
  typeof(${t.settledAt}) = 'integer' AND ${t.settledAt} >= 0 AND ${t.settledAt} <= 9007199254740991 AND
  CASE WHEN json_valid(${t.actual}) THEN
    json_type(${t.actual}) IS 'object' AND
    CASE json_type(${t.actual}, '$.fingerprint')
      WHEN 'null' THEN 1
      WHEN 'text' THEN length(json_extract(${t.actual}, '$.fingerprint')) = 64 AND json_extract(${t.actual}, '$.fingerprint') NOT GLOB '*[^0-9a-f]*'
      ELSE 0
    END AND
    CASE WHEN json_type(${t.actual}, '$.unreadable') IS NULL THEN 1
      WHEN json_type(${t.actual}, '$.unreadable') IS 'true' THEN
        ${t.outcome} = 'partial' AND json_type(${t.actual}, '$.fingerprint') IS 'null'
      ELSE 0
    END
  ELSE 0 END AND
  CASE WHEN json_valid(${t.settledBy}) THEN
    json_type(${t.settledBy}) IS 'object' AND (coalesce(json_extract(${t.settledBy}, '$.who'), '') IN ('a-person', 'the-app-itself', 'a-caller-this-app-cannot-name') OR (json_extract(${t.settledBy}, '$.who') IS 'an-agent' AND json_type(${t.settledBy}, '$.agent') IS 'text' AND length(json_extract(${t.settledBy}, '$.agent')) > 0))
  ELSE 0 END
)`,
    ),
  ],
)

/** Filled once, when the table was created; read by `legacyOrdinaryStallWasReported`. */
export const workLegacyStallCut = sqliteTable('work_legacy_stall_cut', {
  sessionId: text('session_id')
    .primaryKey()
    .notNull()
    .references(() => providerSession.id, { onDelete: 'cascade' }),
  generation: integer('generation').notNull(),
  throughOrdinal: integer('through_ordinal').notNull(),
})

/** Immutable: triggers refuse updates and deletes. */
export const skillVersion = sqliteTable(
  'skill_version',
  {
    id: text('id').primaryKey(),
    skillId: text('skill_id').notNull(),
    versionKey: text('version_key').notNull(),
    metadata: text('metadata').notNull(),
    body: text('body').notNull(),
    sha256: text('sha256').notNull(),
    bytes: integer('bytes').notNull(),
    pluginId: text('plugin_id'),
    packageVersion: text('package_version'),
    packageSha256: text('package_sha256'),
    packageManifestSha256: text('package_manifest_sha256'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('skill_version_release_uq').on(t.skillId, t.versionKey),
    uniqueIndex('skill_version_owner_uq').on(t.skillId, t.id),
    index('skill_version_package_idx').on(t.pluginId, t.packageVersion),
    check(
      'skill_version_metadata_ck',
      sql`json_valid(${t.metadata}) AND length(CAST(${t.metadata} AS BLOB)) <= 8192`,
    ),
    check(
      'skill_version_bytes_ck',
      sql`typeof(${t.bytes}) = 'integer' AND ${t.bytes} BETWEEN 1 AND 65536 AND length(CAST(${t.body} AS BLOB)) = ${t.bytes}`,
    ),
    check(
      'skill_version_package_ck',
      sql`(${t.pluginId} IS NULL AND ${t.packageVersion} IS NULL AND ${t.packageSha256} IS NULL AND ${t.packageManifestSha256} IS NULL) OR (${t.pluginId} IS NOT NULL AND ${t.packageVersion} IS NOT NULL AND ${t.packageSha256} IS NOT NULL AND ${t.packageManifestSha256} IS NOT NULL)`,
    ),
  ],
)

export const skillCurrent = sqliteTable(
  'skill_current',
  {
    id: text('id').primaryKey(),
    alias: text('alias').notNull(),
    currentVersion: text('current_version').notNull(),
    active: integer('active', { mode: 'boolean' }).notNull(),
  },
  (t) => [
    uniqueIndex('skill_current_alias_uq').on(t.alias),
    foreignKey({
      columns: [t.id, t.currentVersion],
      foreignColumns: [skillVersion.skillId, skillVersion.id],
    }),
    check('skill_current_active_ck', sql`${t.active} IN (0, 1)`),
  ],
)

export const skillSelection = sqliteTable(
  'skill_selection',
  {
    identityId: text('identity_id')
      .notNull()
      .references(() => agentIdentity.id, { onDelete: 'cascade' }),
    skillId: text('skill_id')
      .notNull()
      .references(() => skillCurrent.id, { onDelete: 'cascade' }),
    choice: text('choice').notNull(),
  },
  (t) => [
    uniqueIndex('skill_selection_identity_uq').on(t.identityId, t.skillId),
    index('skill_selection_skill_idx').on(t.skillId),
    check('skill_selection_choice_ck', sql`${t.choice} IN ('default', 'on', 'off')`),
  ],
)

export const skillCatalogueState = sqliteTable(
  'skill_catalogue_state',
  {
    id: integer('id').primaryKey(),
    revision: integer('revision').notNull(),
  },
  (t) => [
    check(
      'skill_catalogue_state_ck',
      sql`${t.id} = 1 AND typeof(${t.revision}) = 'integer' AND ${t.revision} >= 0`,
    ),
  ],
)

export const identityMethodChange = sqliteTable(
  'identity_method_change',
  {
    id: text('id').primaryKey(),
    identityId: text('identity_id')
      .notNull()
      .references(() => agentIdentity.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    operation: text('operation').notNull(),
    sourceId: text('source_id').references((): AnySQLiteColumn => identityMethodChange.id),
    target: text('target').notNull(),
    files: text('files', { mode: 'json' }).notNull(),
    by: text('by', { mode: 'json' }).notNull(),
    outcome: text('outcome').notNull(),
    actual: text('actual', { mode: 'json' }),
    createdAt: integer('created_at').notNull(),
    settledBy: text('settled_by', { mode: 'json' }),
    settledAt: integer('settled_at'),
  },
  (t) => [
    uniqueIndex('identity_method_change_sequence_uq').on(t.identityId, t.seq),
    uniqueIndex('identity_method_change_pending_uq')
      .on(t.identityId)
      .where(sql`${t.outcome} = 'pending'`),
    check('identity_method_change_sequence_ck', sql`${t.seq} >= 1`),
    check(
      'identity_method_change_operation_ck',
      sql`(${t.operation} = 'delete' AND ${t.sourceId} IS NULL) OR (${t.operation} = 'undo' AND ${t.sourceId} IS NOT NULL)`,
    ),
    check(
      'identity_method_change_outcome_ck',
      sql`(${t.outcome} = 'pending' AND ${t.actual} IS NULL) OR (${t.outcome} IN ('done', 'partial') AND ${t.actual} IS NOT NULL)`,
    ),
    check(
      'identity_method_change_settlement_ck',
      sql`(${t.settledBy} IS NULL AND ${t.settledAt} IS NULL) OR (${t.settledBy} IS NOT NULL AND ${t.settledAt} IS NOT NULL AND ${t.outcome} IN ('done', 'partial') AND typeof(${t.settledAt}) = 'integer' AND ${t.settledAt} >= 0 AND ${t.settledAt} <= 9007199254740991 AND CASE WHEN json_valid(${t.settledBy}) THEN (coalesce(json_extract(${t.settledBy}, '$.who'), '') IN ('a-person', 'the-app-itself', 'a-caller-this-app-cannot-name') OR (json_extract(${t.settledBy}, '$.who') IS 'an-agent' AND json_type(${t.settledBy}, '$.agent') IS 'text' AND length(json_extract(${t.settledBy}, '$.agent')) > 0)) ELSE 0 END)`,
    ),
  ],
)

/** An identity's own notes, kept apart from its standing rules (`identityInstruction`). */
export const identityOwnNotes = sqliteTable(
  'identity_own_notes',
  {
    id: text('id').primaryKey(),
    identityId: text('identity_id')
      .notNull()
      .references(() => agentIdentity.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    text: text('text').notNull(),
    author: text('author'),
    actor: text('actor').notNull(),
    reason: text('reason').notNull(),
    restoredFromVersion: integer('restored_from_version'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('identity_own_notes_version_uq').on(t.identityId, t.version),
    check('identity_own_notes_version_ck', sql`${t.version} >= 1`),
    check(
      'identity_own_notes_text_ck',
      sql`length(${t.text}) <= 4000 AND instr(${t.text}, char(0)) = 0`,
    ),
    check(
      'identity_own_notes_reason_ck',
      sql`length(trim(${t.reason})) > 0 AND length(${t.reason}) <= 4000`,
    ),
    check(
      'identity_own_notes_restore_ck',
      sql`${t.restoredFromVersion} IS NULL OR (${t.restoredFromVersion} >= 0 AND ${t.restoredFromVersion} < ${t.version})`,
    ),
    check(
      'identity_own_notes_actor_ck',
      sql`json_valid(${t.actor}) AND coalesce(json_extract(${t.actor}, '$.who') IN ('a-person', 'an-agent', 'the-app-itself', 'a-caller-this-app-cannot-name'), 0)`,
    ),
    check(
      'identity_own_notes_author_ck',
      sql`(json_extract(${t.actor}, '$.who') IN ('a-person', 'the-app-itself', 'a-caller-this-app-cannot-name') AND ${t.author} IS NULL) OR (json_extract(${t.actor}, '$.who') = 'an-agent' AND (${t.author} IS NULL OR json_valid(${t.author})))`,
    ),
  ],
)

export const identityOwnNotesSeen = sqliteTable(
  'identity_own_notes_seen',
  {
    identityId: text('identity_id')
      .primaryKey()
      .references(() => agentIdentity.id, { onDelete: 'cascade' }),
    seenThrough: integer('seen_through').notNull().default(0),
  },
  (t) => [check('identity_own_notes_seen_ck', sql`${t.seenThrough} >= 0`)],
)

/**
 * Own notes kept one by one: a row per version of a profile's notes, with every note's id in order
 * after it, and a row per change of one note. Version numbers carry on from `identity_own_notes`,
 * whose whole pages older builds still read and write.
 */
export const identityNoteVersions = sqliteTable(
  'identity_note_versions',
  {
    id: text('id').primaryKey(),
    identityId: text('identity_id')
      .notNull()
      .references(() => agentIdentity.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    noteOrder: text('note_order').notNull(),
    author: text('author'),
    actor: text('actor').notNull(),
    reason: text('reason').notNull(),
    restoredFromVersion: integer('restored_from_version'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('identity_note_versions_uq').on(t.identityId, t.version)],
)

/** One change of one own note: its title and text as written, `text` null when removed. */
export const identityNoteChanges = sqliteTable(
  'identity_note_changes',
  {
    id: text('id').primaryKey(),
    identityId: text('identity_id')
      .notNull()
      .references(() => agentIdentity.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    noteId: text('note_id').notNull(),
    title: text('title').notNull(),
    text: text('text'),
  },
  (t) => [uniqueIndex('identity_note_changes_uq').on(t.identityId, t.version, t.noteId)],
)

/**
 * What agents put in the person's Files. Made at the start like the notes' two tables, and no
 * numbered change: it is what 0.2.93 made, so a further column needs a step of its own.
 */
export const personDocument = sqliteTable('person_document', {
  id: text('id').primaryKey(),
  connection: text('connection'),
  path: text('path').notNull(),
  title: text('title').notNull(),
  about: text('about'),
  addedAt: integer('added_at').notNull(),
})

/** Its existence tells a start that a 0.2.18-or-later build already tried the side-file import. */
export const importedSideFile = sqliteTable('imported_side_file', {
  name: text('name').primaryKey(),
})

export const archivedConversation = sqliteTable('archived_conversation', {
  conversationId: text('conversation_id').primaryKey(),
  archivedAt: integer('archived_at').notNull(),
})

export const starredConversation = sqliteTable('starred_conversation', {
  libraryId: text('library_id').primaryKey(),
})

export const signInChange = sqliteTable('sign_in_change', {
  provider: text('provider').primaryKey(),
  changedAt: integer('changed_at').notNull(),
})

export const providerUsageReading = sqliteTable(
  'provider_usage_reading',
  {
    provider: text('provider').notNull(),
    connectionId: text('connection_id'),
    window: text('window').notNull(),
    position: integer('position').notNull(),
    usedPercent: real('used_percent'),
    resetsAt: integer('resets_at'),
    at: integer('at').notNull(),
    account: text('account'),
  },
  (t) => [
    uniqueIndex('provider_usage_reading_connection_uq')
      .on(t.provider, t.connectionId, t.window)
      .where(sql`${t.connectionId} IS NOT NULL`),
    uniqueIndex('provider_usage_reading_legacy_uq')
      .on(t.provider, t.window)
      .where(sql`${t.connectionId} IS NULL`),
  ],
)

export const providerUsageWindowSeen = sqliteTable(
  'provider_usage_window_seen',
  {
    provider: text('provider').notNull(),
    window: text('window').notNull(),
    position: integer('position').notNull(),
    first: integer('first').notNull(),
    last: integer('last').notNull(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.window] })],
)

export const providerUsageReadOn = sqliteTable(
  'provider_usage_read_on',
  {
    provider: text('provider').notNull(),
    connectionId: text('connection_id'),
    tag: text('tag').notNull(),
  },
  (t) => [
    uniqueIndex('provider_usage_read_on_connection_uq')
      .on(t.provider, t.connectionId)
      .where(sql`${t.connectionId} IS NOT NULL`),
    uniqueIndex('provider_usage_read_on_legacy_uq')
      .on(t.provider)
      .where(sql`${t.connectionId} IS NULL`),
  ],
)

export const scheduleAttempt = sqliteTable('schedule_attempt', {
  conversationId: text('conversation_id').primaryKey(),
  record: text('record').notNull(),
  at: integer('at').notNull(),
})

export const scheduledWork = sqliteTable(
  'scheduled_work',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull(),
    sender: text('sender').notNull(),
    recipient: text('recipient'),
    parent: text('parent'),
    title: text('title').notNull(),
    body: text('body').notNull(),
    nextDueAt: integer('next_due_at'),
    dailyAt: text('daily_at'),
    everyHours: real('every_hours'),
    hourlyDueAt: integer('hourly_due_at'),
    lastDueAt: integer('last_due_at'),
    deliveredAt: integer('delivered_at'),
    deliveryLink: text('delivery_link'),
    wakeMessageId: text('wake_message_id'),
    reminderOccurrences: text('reminder_occurrences').notNull().default('[]'),
  },
  (t) => [
    index('scheduled_work_due_idx')
      .on(t.nextDueAt)
      .where(sql`${t.nextDueAt} IS NOT NULL`),
  ],
)

export const cutTurn = sqliteTable('cut_turn', {
  id: text('id').primaryKey(),
  record: text('record').notNull(),
  at: integer('at').notNull(),
})

export const cutLife = sqliteTable('cut_life', {
  conversationId: text('conversation_id').primaryKey(),
  record: text('record').notNull(),
  since: integer('since').notNull(),
})

export const draft = sqliteTable('draft', {
  slot: text('slot').primaryKey(),
  entry: text('entry').notNull(),
})

export const profileExecution = sqliteTable('profile_execution', {
  identityId: text('identity_id').primaryKey(),
  entry: text('entry').notNull(),
})

/** One row once how profiles run has been written; its absence is a workspace with none yet. */
export const profileExecutionState = sqliteTable(
  'profile_execution_state',
  {
    id: integer('id').primaryKey(),
    servicesOff: integer('services_off').notNull(),
  },
  (t) => [
    check('profile_execution_state_one_ck', sql`${t.id} = 1`),
    check('profile_execution_state_off_ck', sql`${t.servicesOff} IN (0, 1)`),
  ],
)
