import type { StartFailure } from '../../src/shared/recovery'

/** Every reason a start can fail, for tests that walk them all. */
export const START_FAILURES: readonly StartFailure[] = [
  'not-the-only-app-on-this-folder',
  'database-unreadable',
  'checkpoint-failed',
  'migration-failed',
  'replaced-outside',
  'recovery-unreadable',
  'restore-failed',
  'start-failed',
]
