import { MAX_PERMISSION_DETAIL_CHARS } from './events'

/**
 * Text this app did not write may carry terminal escapes. Escape sequences (7- and 8-bit CSI, OSC,
 * DCS/SOS/PM/APC, other ESC sequences) are removed, control characters become spaces, bidi marks
 * go. ESC plus one byte 0x40-0x5F becomes a space, so it cannot join two words.
 */
/* eslint-disable no-control-regex -- the escapes and the control characters ARE the subject */
const TERMINAL_ESCAPE =
  /(?:\u001B\[|\u009B)[0-?]*[ -/]*[@-~]|(?:\u001B\]|\u009D)[^\u0007\u001B\u009C]*(?:\u0007|\u009C|\u001B\\)?|(?:\u001B[PX^_]|[\u0090\u0098\u009E\u009F])[^\u001B\u009C]*(?:\u009C|\u001B\\)?|\u001B[ -/]*[0-~]/g
const C1_IN_SEVEN_BITS = /^\u001B[@-_]$/
const CONTROL_OR_REORDERING =
  /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g
/* eslint-enable no-control-regex */

/**
 * null when not a string, empty after cleaning, or longer than MAX_PERMISSION_DETAIL_CHARS.
 * Too-long text is dropped rather than cut, so no sentence ends where this app chose.
 */
export function wordsForACard(said: unknown): string | null {
  if (typeof said !== 'string') return null
  const cleaned = said
    .replace(TERMINAL_ESCAPE, (escape) => (C1_IN_SEVEN_BITS.test(escape) ? ' ' : ''))
    .replace(CONTROL_OR_REORDERING, (one) => (one <= '\u009F' ? ' ' : ''))
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned === '' || cleaned.length > MAX_PERMISSION_DETAIL_CHARS) return null
  return cleaned
}
