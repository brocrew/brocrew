import type { PersonDocument } from '../../../shared/person-documents'
import { clockTime } from '../../../shared/clock'
import { localFields, localFormat } from '../../../shared/local-time'
import { dayWord } from './recent-activity'

export const DOCUMENT_GONE = 'File not found. Ask the agent.'

const dayFormat = localFormat({ day: 'numeric', month: 'short' })
const dayAndYearFormat = localFormat({ day: 'numeric', month: 'short', year: 'numeric' })
/** Words that stay on one line, so a row breaks at its dots. */
const whole = (words: string): string => words.replace(/\s/g, '\u00a0')

/** "at 3:28 PM" today, "yesterday at 3:28 PM", or "on" its date, with the year unless it is this one. */
function moment(at: number, now: number): string {
  const day = dayWord(at, now)
  if (day !== null) return `${day === 'Today' ? '' : 'yesterday '}at ${whole(clockTime(at))}`
  const thisYear = localFields(at).year === localFields(now).year
  return `on ${whole((thisYear ? dayFormat : dayAndYearFormat)(at))}`
}

/** A document's last line: who showed it and when, and when the file last changed or where it is. */
export function documentSays(
  one: Pick<PersonDocument, 'updatedAt' | 'server' | 'shownAt' | 'opens' | 'path'>,
  shownBy: string | null,
  now = Date.now(),
): string {
  const shown = `Shown${shownBy === null ? '' : ` by ${shownBy}`} ${moment(one.shownAt, now)}`
  // Without a preview, where it is on its server is all the window can offer.
  if (one.server !== null)
    return `${shown} · ${whole(`On ${one.server}`)}${one.opens === 'nowhere' ? `: ${one.path}` : ''}`
  // A file is saved before it is shown, so only a later change is an update.
  return one.updatedAt === null || one.updatedAt <= one.shownAt
    ? shown
    : `${shown} · ${whole(`Updated ${moment(one.updatedAt, now).replace(/^(at|on) /, '')}`)}`
}
