import { MESSAGE_SHAPES, RESUMED_INVENTORY_SOURCES } from '../providers/kept-chatter'

const literal = (value: string): string => `'${value.replaceAll("'", "''")}'`
/** `='a'` for one value, ` IN ('a','b')` for several, as the statements below spell them. */
const oneOf = (values: readonly string[]): string =>
  values.length === 1 ? `=${literal(values[0]!)}` : ` IN (${values.map(literal).join(',')})`

/**
 * `launched` must stay off this list: a launch row makes the question fold keep this app's
 * questions open across a stop. An `assistant_delta` goes only after its turn's message replaced
 * it ({@link streamedPieceReplacedSQL}). window-writer-stamp's triggers ignore deletes of these
 * types, other than fold types.
 */
export const HISTORY_TYPES = [
  'provider_commands',
  'tool_inventory',
  'unknown',
  'file_change',
  'thinking',
  'assistant_delta',
  'activity',
  'context_reading',
  'plan_update',
  'memory_recall',
  'memory_loaded',
  'turn_summary',
  'command_summary',
  'tool_refused',
  'instruction_changed',
  'work_sent',
  'work_reported',
  'project_proposed',
  'proposal_ended',
  'error',
] as const

export const NEWEST_ONLY: ReadonlySet<string> = new Set(['provider_commands', 'tool_inventory'])

/** Newest rows of one kind kept, for rows no kept-chatter rule covers. */
export const keptNewest = (type: string): number =>
  NEWEST_ONLY.has(type) ? 1 : type === 'unknown' ? 100 : 1000

/**
 * Where the recovery of a refused first turn starts reading: the newest user_turn, or the newest
 * work_given before it within @window; -1 when there is no user_turn. Kept-chatter rules remove
 * nothing from there on.
 */
export const recoveryReadsFromSQL = `SELECT CASE
    WHEN given.o IS NOT NULL AND given.o < opened.o AND opened.o - given.o <= @window THEN given.o
    ELSE opened.o END
  FROM (SELECT coalesce(max(ordinal), -1) AS o FROM events INDEXED BY events_kind_owner_idx
      WHERE type='user_turn' AND session_id=@session AND generation=@generation) AS opened,
    (SELECT max(ordinal) AS o FROM events INDEXED BY events_kind_owner_idx
      WHERE type='work_given' AND session_id=@session AND generation=@generation) AS given`

/**
 * A turn stopped mid-stream has no replacing assistant_message, so its streamed text is the answer
 * the person saw and stays.
 */
export const streamedPieceReplacedSQL = `SELECT 1 FROM (SELECT ordinal AS o FROM events INDEXED BY events_kind_owner_idx
    WHERE type='assistant_message' AND session_id=@session AND generation=@generation AND ordinal>@ordinal
      AND CASE WHEN json_valid(payload) THEN json_extract(payload,'$.parentToolCallId') IS NULL ELSE 0 END
    ORDER BY ordinal LIMIT 1) AS message
  WHERE NOT EXISTS (SELECT 1 FROM events INDEXED BY events_kind_owner_idx
      WHERE type IN ('turn','user_turn') AND session_id=@session AND generation=@generation
        AND ordinal>@ordinal AND ordinal<message.o)
    AND NOT EXISTS (SELECT 1 FROM events INDEXED BY events_kind_owner_idx
      WHERE type='assistant_delta' AND session_id=@session AND generation=@generation AND ordinal<message.o
        AND ordinal>(SELECT ordinal FROM events INDEXED BY events_session_ordinal_uq
          WHERE session_id=@session AND generation=@generation AND ordinal>@ordinal AND type!='assistant_delta'
          ORDER BY ordinal LIMIT 1))`

/** A row's raw provider payload, read only for a kind whose rule looks inside it. */
export const rawPayloadSQL = `SELECT json_extract(payload,'$.raw') AS raw FROM events WHERE id=?`

/**
 * A turn's stored input, which an echoed row must equal to be removed; read through the
 * turn-opening index, not by scanning the turn's rows.
 */
export const turnInputSQL = `SELECT json_extract(payload,'$.sent') AS sent, json_extract(payload,'$.text') AS text
  FROM events INDEXED BY events_turn_opening_idx
  WHERE session_id=@session AND generation=@generation AND turn_id=@turn AND type='user_turn'`

export const conversationHeadSQL = `SELECT coalesce(d.active,0) AS active, d.building AS building
  FROM provider_session s LEFT JOIN derived_generation d ON d.session_id=s.id WHERE s.id=?`

/**
 * Found in the active generation: the newest well-formed command list or inventory, and the newest
 * well-formed inventory not from a resume (its declaration).
 */
export const ANCHORS: Readonly<Record<string, readonly string[]>> = {
  provider_commands: ['command'],
  tool_inventory: ['inventory', 'declaration'],
}

/**
 * `protected`: not well-formed, or an `unknown` row that may carry a message. `malformed` rows are
 * kept even when a kept-chatter rule covers their kind.
 */
const ROW = `e.id AS id, e.generation AS g, e.ordinal AS o, e.created_at AS at, e.turn_id AS t,
    CASE WHEN e.type='unknown' AND json_valid(e.payload) THEN json_array(
      json_extract(e.payload,'$.provider'),json_extract(e.payload,'$.category'),
      coalesce(json_extract(e.payload,'$.label'),json_extract(e.payload,'$.raw.type'),'unlabelled')) ELSE '' END AS k,
    CASE WHEN e.type='unknown' AND json_valid(e.payload) THEN json_type(e.payload,'$.label')='text' ELSE 0 END AS labelled,
    CASE WHEN NOT json_valid(e.payload) THEN 1
      WHEN json_type(e.payload)!='object' OR json_extract(e.payload,'$.type') IS NOT e.type THEN 1
      WHEN e.type='unknown' AND (json_type(e.payload,'$.degradedFrom') IS NOT NULL
        OR coalesce(json_type(e.payload,'$.raw'),'missing')!='object') THEN 1
      ELSE 0 END AS malformed,
    CASE WHEN NOT json_valid(e.payload) THEN 1
      WHEN json_type(e.payload)!='object' OR json_extract(e.payload,'$.type') IS NOT e.type THEN 1
      WHEN e.type='unknown' THEN
        CASE WHEN json_type(e.payload,'$.degradedFrom') IS NOT NULL
          OR coalesce(json_type(e.payload,'$.raw'),'missing')!='object'
          OR lower(coalesce(json_extract(e.payload,'$.label'),'')) LIKE '%message%'
          OR EXISTS(SELECT 1 FROM json_tree(e.payload,'$.raw')
            WHERE key IN ('text','content','questions','delivery')
              OR (key='role' AND value${oneOf(MESSAGE_SHAPES.roles)})
              OR (key='type' AND value${oneOf(MESSAGE_SHAPES.types)})
              OR (key='phase' AND value${oneOf(MESSAGE_SHAPES.phases)})) THEN 1 ELSE 0 END
      ELSE 0 END AS protected,
    CASE WHEN e.type='tool_inventory' AND json_valid(e.payload)
      THEN coalesce(json_extract(e.payload,'$.source'),'')${oneOf(RESUMED_INVENTORY_SOURCES)} ELSE 0 END AS resumed,
    CASE WHEN e.type='error' AND json_valid(e.payload) THEN json_extract(e.payload,'$.message') END AS message,
    CASE WHEN e.type='error' AND json_valid(e.payload) THEN json_type(e.payload,'$.stall')='true' ELSE 0 END AS stall,
    CASE WHEN e.type='error' AND json_valid(e.payload) THEN coalesce(json_type(e.payload,'$.fatal'),'missing')!='false' ELSE 1 END AS fatal`

/**
 * Three walks, newest first: the active generation, then newer generations, then older ones. The
 * older walk is bounded only by its cursor, which starts at (active generation, lowest ordinal).
 */
export const historyStepsSQL = [
  `SELECT ${ROW} FROM events e INDEXED BY events_kind_owner_idx
    WHERE e.type=@type AND e.session_id=@session AND e.generation=@active AND e.ordinal<@ordinal
    ORDER BY e.ordinal DESC LIMIT @limit`,
  `SELECT ${ROW} FROM events e INDEXED BY events_kind_owner_idx
    WHERE e.type=@type AND e.session_id=@session AND e.generation>@active
      AND (e.generation,e.ordinal)<(@generation,@ordinal)
    ORDER BY e.generation DESC, e.ordinal DESC LIMIT @limit`,
  `SELECT ${ROW} FROM events e INDEXED BY events_kind_owner_idx
    WHERE e.type=@type AND e.session_id=@session AND (e.generation,e.ordinal)<(@generation,@ordinal)
    ORDER BY e.generation DESC, e.ordinal DESC LIMIT @limit`,
] as const
