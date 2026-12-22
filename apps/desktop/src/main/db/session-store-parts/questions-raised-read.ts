import type { AppDatabase, AppStatement } from '../connection'
import { QUESTIONS_COVER_INDEX, QUESTIONS_COVER_TERM } from '../fold-cover-indexes'
import { inTheSchema } from '../statements'
import { FOLD_TERM } from '../fold-index'
import { WORKER_KEEPS_ITS_HINT } from '../optional-indexes'

/**
 * The questions raised in a ledger: the provider's `user_input_request` rows and this app's
 * `question_asked` rows. Read from the covering index when the database has one, so a cold first
 * list walks them in one pass and not one random table row at a time (card 1573); otherwise
 * through the kind index, as before. Each row is taken once into `raised`: a question's row is
 * larger than an index entry holds in its page, and the fifteen JSON reads below each fetched it
 * again from the index's overflow pages, which took twice as long warm as reading the table.
 */
export function prepareQuestionsRaised(db: AppDatabase): AppStatement {
  const reading = inTheSchema(db, 'index', QUESTIONS_COVER_INDEX.name)
    ? { index: QUESTIONS_COVER_INDEX.name, term: QUESTIONS_COVER_TERM }
    : { index: 'events_kind_owner_idx', term: FOLD_TERM }
  const selectQuestionsRaised = db.prepare(
    `${WORKER_KEEPS_ITS_HINT}WITH raised AS MATERIALIZED (
       SELECT ordinal, type, json_valid(payload) AS readable,
              CASE WHEN json_valid(payload) THEN payload ELSE '{}' END AS payload
         FROM events
   INDEXED BY ${reading.index}
        WHERE ${reading.term} AND session_id = ? AND generation = ?
          AND type IN ('user_input_request', 'question_asked')
          AND ordinal > ?)
     SELECT COALESCE(json_extract(payload, '$.id'), json_extract(payload, '$.requestId')) AS id,
            -- The kind of the field the id above was read from.
            CASE WHEN json_extract(payload, '$.id') IS NOT NULL THEN json_type(payload, '$.id')
                 ELSE json_type(payload, '$.requestId') END AS idIs,
            json_type(payload, '$.prompt') AS promptIs,
            json_type(payload, '$.questions') AS questionsIs,
            json_type(payload, '$.piece') AS pieceIs,
            json_type(payload, '$.passedUpFrom') AS passedUpFromIs,
            json_type(payload, '$.context') AS contextIs,
            type AS type,
            json_extract(payload, '$.prompt') AS prompt,
            json_extract(payload, '$.questions') AS questions,
            json_extract(payload, '$.piece') AS piece,
            -- 611 · the two fields a PASSED-UP question carries (HO-088 3.2). SQL NULL for every
            -- row that is not one, which is every row written before 611 and every question an
            -- agent raised itself -- the same absence piece already answers with.
            -- (No backticks in this template literal: it is one, and a backtick ends it.)
            json_extract(payload, '$.passedUpFrom') AS passedUpFrom,
            json_extract(payload, '$.context') AS context,
            json_extract(payload, '$.move') AS move,
            json_extract(payload, '$.action') AS action,
            json_extract(payload, '$.files') AS files,
            -- 671 · R18: which rows were torn, and where, so the reader COUNTS them.
            ordinal AS ordinal,
            readable AS readable
       FROM raised
      ORDER BY ordinal`,
  )
  return selectQuestionsRaised
}
