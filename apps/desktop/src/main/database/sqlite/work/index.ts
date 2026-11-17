import type { SessionStore } from '../../../db/session-store'
import type { WorkCommands } from '../../work'
import { createSqliteMoveCommands } from './move-request'
import { createSqliteWorkResourceCommands } from './resources'
import { createSqlitePersonalWorkCommands } from './personal-work'
import { createSqliteMcpDecisionCommands } from './mcp-decisions'
import { createSqliteWorkUpdateCommand } from './update-work'

export function createSqliteWorkCommands(
  store: SessionStore,
  now: () => number = Date.now,
): WorkCommands {
  return {
    ...createSqliteMoveCommands(store, now),
    ...createSqliteWorkResourceCommands(store, now),
    ...createSqlitePersonalWorkCommands(store, now),
    ...createSqliteMcpDecisionCommands(store, now),
    ...createSqliteWorkUpdateCommand(store, now),
  }
}
