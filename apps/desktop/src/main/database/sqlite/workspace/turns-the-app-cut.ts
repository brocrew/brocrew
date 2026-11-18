import type { CutsKept as CutStorage } from '../../../turns-the-app-cut-file'
import type { WorkspaceServiceRead } from './service-read'
import { createCutsOwner, type CutOwnerStore } from './cuts-owner'
import { join } from 'node:path'
import { providerSchema } from '@brobot2/shared'
import type { AppDatabase } from '../lifecycle/connection'
import {
  MAX_CUT_CONVERSATIONS,
  NOT_CONTINUED_BECAUSE,
  TURNS_THE_APP_CUT_FILE,
} from '../../../turns-the-app-cut-file'
import type {
  CutRecord,
  CutsKept,
  KeptCuts,
  LifeRecord,
  NotContinuedBecause,
} from '../../workspace'
import { importSideFile, objectIn } from './side-file-import'

export function turnsTheAppCutIn(database: AppDatabase): CutStorage {
  const cuts = database.prepare('SELECT id, record FROM cut_turn')
  const lives = database.prepare('SELECT conversation_id AS id, record FROM cut_life')
  const rows = (statement: typeof cuts) =>
    Object.fromEntries(
      (statement.all() as { id: string; record: string }[]).map(({ id, record }) => [
        id,
        JSON.parse(record) as unknown,
      ]),
    )
  return {
    read: () => ({
      lives: rows(lives) as Record<string, LifeRecord>,
      cuts: rows(cuts) as Record<string, CutRecord>,
    }),
    write: database.transaction((kept: KeptCuts) => replaceCuts(database, kept)),
  }
}

export function createSqliteTurnsTheAppCut(
  database: AppDatabase,
  store: CutOwnerStore,
  services: Pick<WorkspaceServiceRead, 'pieceToContinue'>,
  now: () => number,
): CutsKept {
  const storage = turnsTheAppCutIn(database)
  return createCutsOwner(storage.read, storage.write, store, services, now)
}

function replaceCuts(database: AppDatabase, kept: KeptCuts): void {
  database.prepare('DELETE FROM cut_turn').run()
  database.prepare('DELETE FROM cut_life').run()
  const cut = database.prepare('INSERT INTO cut_turn (id, record, at) VALUES (?, ?, ?)')
  const life = database.prepare(
    'INSERT INTO cut_life (conversation_id, record, since) VALUES (?, ?, ?)',
  )
  for (const [id, one] of Object.entries(kept.cuts)) cut.run(id, JSON.stringify(one), one.at)
  for (const [id, one] of Object.entries(kept.lives)) life.run(id, JSON.stringify(one), one.since)
  database
    .prepare(
      'DELETE FROM cut_turn WHERE id NOT IN (SELECT id FROM cut_turn ORDER BY at DESC LIMIT ?)',
    )
    .run(MAX_CUT_CONVERSATIONS)
  database
    .prepare(
      `DELETE FROM cut_life WHERE conversation_id NOT IN
       (SELECT conversation_id FROM cut_life ORDER BY since DESC LIMIT ?)`,
    )
    .run(MAX_CUT_CONVERSATIONS)
}

/** Old keyed/double-digest tags supply no evidence of the account now launching. */
const legacyIdentity = (identity: unknown): boolean =>
  typeof identity === 'string' && /^[a-z]+(?:-launch)?:[0-9a-f]{32}$/.test(identity)

const CUT_STATES = ['pending', 'starting', 'queued', 'sent']

/**
 * Imports `turns-the-app-cut.json` from `userData` once. A cut or life it cannot use is skipped,
 * which authorizes nothing; a life on a legacy identity is skipped and a cut's legacy `expected`
 * becomes `null`, so neither can prove the account now launching.
 */
export function importTurnsTheAppCutFile(database: AppDatabase, userData: string): void {
  importSideFile(database, join(userData, TURNS_THE_APP_CUT_FILE), (said) => {
    const whole = objectIn(said)
    const number = (value: unknown): value is number =>
      typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    const text = (value: unknown): value is string => typeof value === 'string' && value !== ''
    const lives: Record<string, LifeRecord> = {}
    for (const [id, row] of Object.entries(objectIn(whole['lives']))) {
      const { since, identity, generation, launched } = objectIn(row)
      if (
        [since, generation, launched].every(number) &&
        text(identity) &&
        !legacyIdentity(identity)
      )
        lives[id] = { since, identity, generation, launched } as LifeRecord
    }
    const cuts: Record<string, CutRecord> = {}
    for (const [id, row] of Object.entries(objectIn(whole['cuts']))) {
      const r = objectIn(row)
      const ended = objectIn(r['state'])['ended']
      const stateKnown =
        CUT_STATES.includes(r['state'] as string) ||
        NOT_CONTINUED_BECAUSE.includes(ended as NotContinuedBecause)
      if (
        !stateKnown ||
        !providerSchema.safeParse(r['provider']).success ||
        !['quit', 'crash', 'program', 'limit'].includes(r['kind'] as string) ||
        ![r['turn'], r['profile'], r['noticeId']].every(text) ||
        ![r['generation'], r['cutAt'], r['at']].every(number) ||
        typeof r['aPersonStartedIt'] !== 'boolean' ||
        !(r['expected'] === null || text(r['expected']))
      )
        continue
      cuts[id] = {
        ...r,
        expected: legacyIdentity(r['expected']) ? null : r['expected'],
      } as CutRecord
    }
    replaceCuts(database, { lives, cuts })
  })
}
