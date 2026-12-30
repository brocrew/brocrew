import { STATE_RULES } from './upgrade-path.mjs'

/**
 * The files beside the database that a recovery copy carries, in `recovery/state-files.ts`' order:
 * a test holds the two lists equal.
 */
export const STATE_FILES = [
  'skills',
  'skills-off',
  'skills-conversion.json',
  'transcript-retention.json',
  'active-theme.json',
  'dock-label.json',
  'drafts.json',
  'archived.json',
  'assistant.json',
  'sign-in-changes.json',
  'provider-usage.json',
  'schedule-attempts.json',
  'profile-execution.json',
  'pause.json',
  'left-on-servers.json',
  'speaking.json',
  'logging.json',
  'workspace.json',
  'update-settings.json',
  'workspaces.json',
]

const RETENTION = 'transcript-retention.json'
const SPEAKING = 'speaking.json'
const stringList = (value) => Array.isArray(value) && value.every((id) => typeof id === 'string')

function firstSpeakingInventory(bytes) {
  try {
    if (bytes.length > 65536) return false
    const inventory = JSON.parse(bytes.toString('utf8'))
    if (!inventory || !stringList(inventory.before) || !stringList(inventory.met)) return false
    if (!Object.keys(inventory).every((key) => ['before', 'met', 'inUse'].includes(key)))
      return false
    const plugin = inventory.inUse
    return (
      plugin === undefined ||
      (plugin !== null &&
        Object.keys(plugin).length === 3 &&
        [plugin.id, plugin.name, plugin.note].every((field) => typeof field === 'string'))
    )
  } catch {
    return false
  }
}

/** Keep existing state, allowing the retention migration and the first speaking inventory. */
export function rehearsalStateKept(name, before, after) {
  if (before == null && name === SPEAKING && Buffer.isBuffer(after)) {
    return firstSpeakingInventory(after)
  }
  if (before == null && name === RETENTION && Buffer.isBuffer(after)) {
    try {
      return after.length <= 65536 && JSON.parse(after.toString('utf8')).period === 'forever'
    } catch {
      return false
    }
  }
  if (before == null || after == null) return before == null && after == null
  if (!Buffer.isBuffer(before) || !Buffer.isBuffer(after)) return false
  if (before.equals(after)) return true
  if (name !== RETENTION) return false
  try {
    return (
      STATE_RULES[name](
        JSON.parse(before.toString('utf8')),
        JSON.parse(after.toString('utf8')),
        after.length,
      ).length === 0
    )
  } catch {
    return false
  }
}
