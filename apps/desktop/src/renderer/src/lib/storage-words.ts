import { allProviderNames, type ProviderNameLookup } from './provider-name-list'
import type {
  StorageEntry,
  FolderStayed,
  KeptWhy,
  StorageError,
  StorageOverview,
  StoragePartId,
} from '../../../shared/storage'
import { clockTime, clockTimeFrom } from '../../../shared/clock'
import { localDayStartAt, localFields, sameLocalDay } from '../../../shared/local-time'
import { binWord, platformHere } from './this-computer'
export function storageParts(
  nameOf: ProviderNameLookup,
): Readonly<Record<StoragePartId, { name: string; meaning: string; colour: string }>> {
  return {
    workspace: {
      name: 'Workspace',
      meaning: 'Files your agents made and project folders',
      colour: '#5276a6',
    },
    'provider-conversations': {
      name: 'Provider conversations',
      get meaning() {
        return `${allProviderNames(nameOf)} conversation history for each agent`
      },
      colour: '#7b68a2',
    },
    'agent-output': {
      name: 'Agent output',
      meaning: 'Logs and results from finished work',
      colour: '#4e8c84',
    },
    database: { name: 'Database', meaning: 'Conversations, work and memory', colour: '#b08142' },
    backups: { name: 'Backups', meaning: 'Copies made before updates', colour: '#a65f72' },
    plugins: {
      name: 'Plugins',
      meaning: 'Installed plugins, catalogues and their data',
      colour: '#6d858f',
    },
    cache: { name: 'Cache', meaning: 'Files BroCrew can rebuild', colour: '#8b9460' },
    'other-app-data': {
      name: 'Other app data',
      meaning: 'Settings and remaining app files',
      colour: '#8d7889',
    },
    'other-workspaces': {
      name: 'Other workspaces',
      meaning: 'Other known workspaces and their plugins',
      colour: '#7b8b72',
    },
    'app-resources': {
      name: 'Attachments',
      meaning: 'Files kept from your conversations',
      colour: '#98999d',
    },
    'temp-files': {
      name: 'Temporary files',
      meaning: 'Agents’ throwaway files, deleted after 7 unused days',
      colour: '#5b9a6f',
    },
    'tool-caches': {
      name: 'Developer tool caches',
      meaning: 'Not BroCrew’s files. Not counted above.',
      colour: '#a08a6a',
    },
  }
}
/** Beside a temp item that was not deleted. */
export const STORAGE_KEPT_WHY: Readonly<Record<KeptWhy, string>> = {
  unsaved: 'Has unsaved work',
  unsure: 'May have unsaved work',
}
export const storageKept = (count: number): string =>
  count === 1 ? '1 kept: unsaved work' : `${count} kept: unsaved work`
export function storageSize(bytes: number | null, partial = false): string {
  if (bytes === null) return 'Unavailable'
  if (bytes < 1024) return `${Math.max(0, partial ? Math.floor(bytes) : Math.round(bytes))} B`
  const divisor = bytes < 1024 ** 2 ? 1024 : bytes < 1024 ** 3 ? 1024 ** 2 : 1024 ** 3
  const unit = divisor === 1024 ? 'KiB' : divisor === 1024 ** 2 ? 'MiB' : 'GiB'
  const amount = bytes / divisor
  return `${(partial ? Math.floor(amount * 10) / 10 : amount).toFixed(1)} ${unit}`
}
export function storageFigure(bytes: number | null, partial = false): string {
  return `${partial && bytes !== null ? 'At least ' : ''}${storageSize(bytes, partial)}`
}
export function storageEntrySize(entry: StorageEntry): string {
  return entry.isLink ? 'Link' : storageFigure(entry.bytes, entry.partial)
}
/** When the page was measured, and in the same line why a figure is only a lower bound. */
export function storageMeasured(overview: StorageOverview, now: number): string {
  const at = overview.measuredAt
  const when = sameLocalDay(at, now) ? `today, ${clockTime(at)}` : clockTimeFrom(at, now)
  if ((!overview.partial && !overview.error) || !saidWithTheTime(overview)) {
    return `Measured ${when}`
  }
  const limit = overview.error === 'limit' || overview.parts.some((part) => part.error === 'limit')
  return `Measured ${when} · ${limit ? 'reached its limit' : 'some sizes missing'}`
}
/** A limit or a missing size belongs on the time's line; any other failure keeps its own words. */
export function saidWithTheTime(overview: StorageOverview): boolean {
  return (
    overview.parts.some((part) => part.bytes !== null) &&
    (overview.error === undefined || overview.error === 'limit')
  )
}
export function storageError(error: StorageError): string {
  switch (error) {
    case 'outside-data':
    case 'linked-path':
      return 'This folder cannot be opened safely from BroCrew’s storage folders.'
    case 'limit':
      return 'Measurement reached its limit.'
    case 'busy':
      return 'Storage is busy. Try again in a moment.'
    case 'cancelled':
      return 'The storage measurement was cancelled.'
    case 'not-directory':
      return 'This item is not a folder.'
    case 'invalid-location':
      return 'This folder is no longer available.'
    default:
      return 'Storage could not be read. Try again.'
  }
}
/** Why a folder the person chose stayed where it is, and what to do. */
export const folderStayed = (why: FolderStayed): string =>
  ({
    'in-use': 'In use. Close what uses it and try again.',
    changed: 'Changed just now. Look again.',
    'no-room': `Doesn’t fit in the ${binWord(platformHere())}.`,
    refused: `Couldn’t move it to the ${binWord(platformHere())}.`,
  })[why]
/** When something in a folder last changed, by the days on this computer's calendar. */
export function changedWhen(at: number, now: number): string {
  const day = (time: number): number => {
    const { year, month, date } = localFields(time)
    return localDayStartAt(year, month, date)
  }
  const days = Math.max(0, Math.round((day(now) - day(at)) / 86_400_000))
  if (days === 0) return 'changed today'
  if (days === 1) return 'changed yesterday'
  if (days < 14) return `changed ${days} days ago`
  if (days < 60) return `changed ${Math.floor(days / 7)} weeks ago`
  return `changed ${Math.floor(days / 30)} months ago`
}
export const foldersOf = (count: number): string => (count === 1 ? '1 folder' : `${count} folders`)
