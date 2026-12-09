import { readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { LocalZone, RuleDay, ZoneChange, ZoneRule } from '../shared/local-time'
import { errorMessage } from '@brobot2/runtime/wire-values'

/**
 * The Mac's time zone, read in main from the zone file the system clock uses and handed to
 * shared/local-time.ts. Not this runtime's own zone data, which can be older than the Mac's.
 * TZ, when set, is read as a zone name under /usr/share/zoneinfo (a leading ':' dropped,
 * empty means UTC); an absolute path or a name with a '..' segment is refused, and a name
 * with no file fails to read.
 * A file this parser does not accept throws.
 */

/** The link the system clock reads; changing the Mac's zone re-points it. */
const THE_SYSTEMS_ZONE = '/etc/localtime'

const LOOK_AT_THE_ZONE_MS = 30_000

const ZONE_FILES = '/usr/share/zoneinfo'

/** TZif header size: magic, version, 15 reserved bytes, six 32-bit counts. */
const HEADER_BYTES = 44

/** What an empty TZ, or a bare ':', names. */
const UTC: LocalZone = { before: 0, changes: [], rule: { standard: 0, daylight: null } }

/**
 * Reads the zone now and every LOOK_AT_THE_ZONE_MS, calling `moved` when a read finds a
 * different zone; returns a getter for the zone held.
 * Uses an unref'd timer instead of a file watcher because an open watcher delays quit.
 * A failed read warns once until a read succeeds; a failed first read leaves null, a failed
 * later read keeps the zone held.
 */
export function keepTheSystemZone(moved: (zone: LocalZone) => void): () => LocalZone | null {
  let held: LocalZone | null = null
  let said = false
  const read = (): LocalZone | null => {
    try {
      const zone = readTheSystemZone()
      said = false
      return zone
    } catch (error) {
      if (!said) {
        console.warn(
          held === null
            ? `the system's time zone could not be read (${errorMessage(error)}), so times are said in this app's own zone data`
            : `the system's time zone could not be read again (${errorMessage(error)}), so times are said in the zone it read before`,
        )
      }
      said = true
      return null
    }
  }
  held = read()
  const readAgain = (): void => {
    const zone = read()
    if (zone === null || (held !== null && sameZone(zone, held))) return
    held = zone
    moved(zone)
  }
  setInterval(readAgain, LOOK_AT_THE_ZONE_MS).unref()
  return () => held
}

/**
 * The computer's zone read once, with nothing watched: for a window that only shows times, which
 * reads it again when it asks again. Null when it cannot be read.
 */
export function readTheSystemZoneNow(): LocalZone | null {
  try {
    return readTheSystemZone()
  } catch {
    return null
  }
}

function sameZone(a: LocalZone, b: LocalZone): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * TZ's name (leading ':' dropped) under ZONE_FILES, else /etc/localtime; refuses an
 * absolute TZ or one with a '..' segment.
 */
function readTheSystemZone(): LocalZone {
  const tz = process.env.TZ
  if (tz === undefined) return zoneOfFile(readFileSync(THE_SYSTEMS_ZONE))
  const name = tz.startsWith(':') ? tz.slice(1) : tz
  if (name === '') return UTC
  if (isAbsolute(name) || name.split('/').includes('..')) {
    throw new Error(`a TZ that is not a zone name: ${tz}`)
  }
  return zoneOfFile(readFileSync(join(ZONE_FILES, name)))
}

interface Counts {
  readonly utc: number
  readonly std: number
  readonly leap: number
  readonly times: number
  readonly types: number
  readonly chars: number
}

function countsAt(bytes: Buffer, at: number): Counts {
  if (bytes.length < at + HEADER_BYTES || bytes.toString('latin1', at, at + 4) !== 'TZif') {
    throw new Error('not a zone file')
  }
  return {
    utc: bytes.readUInt32BE(at + 20),
    std: bytes.readUInt32BE(at + 24),
    leap: bytes.readUInt32BE(at + 28),
    times: bytes.readUInt32BE(at + 32),
    types: bytes.readUInt32BE(at + 36),
    chars: bytes.readUInt32BE(at + 40),
  }
}

/**
 * A TZif file of version 2 or 3 (RFC 8536): its 64-bit block's changes, each with the
 * offset of the type it selects, type 0's offset before the first, and its footer's rule
 * after the last (null for an empty footer). Leap seconds are refused.
 */
function zoneOfFile(bytes: Buffer): LocalZone {
  const first = countsAt(bytes, 0)
  const version = bytes.toString('latin1', 4, 5)
  if (version !== '2' && version !== '3') {
    throw new Error('a zone file of a version other than 2 or 3')
  }
  const second =
    HEADER_BYTES +
    first.times * 5 +
    first.types * 6 +
    first.chars +
    first.leap * 8 +
    first.std +
    first.utc
  const { utc, std, leap, times, types, chars } = countsAt(bytes, second)
  if (leap > 0) throw new Error('a zone file that counts leap seconds')
  if (types === 0) throw new Error('a zone file with no local time')
  const timesAt = second + HEADER_BYTES
  const kindsAt = timesAt + times * 8
  const typesAt = kindsAt + times
  const footerAt = typesAt + types * 6 + chars + std + utc
  if (bytes.length <= footerAt || bytes[footerAt] !== 0x0a) throw new Error('a zone file cut short')
  const offsetOf = (type: number): number => {
    if (type >= types) throw new Error('a zone file that names a local time it does not hold')
    return bytes.readInt32BE(typesAt + type * 6) * 1000
  }
  const changes: ZoneChange[] = []
  for (let each = 0; each < times; each += 1) {
    const at = Number(bytes.readBigInt64BE(timesAt + each * 8)) * 1000
    if (at <= (changes[changes.length - 1]?.at ?? Number.NEGATIVE_INFINITY)) {
      throw new Error('a zone file whose changes are out of order')
    }
    changes.push({ at, offset: offsetOf(bytes[kindsAt + each] ?? types) })
  }
  const footerEnd = bytes.indexOf(0x0a, footerAt + 1)
  if (footerEnd < 0) throw new Error('a zone file cut short')
  const footer = bytes.toString('latin1', footerAt + 1, footerEnd)
  return { before: offsetOf(0), changes, rule: footer === '' ? null : ruleOf(footer) }
}

/**
 * A zone file's footer, a POSIX rule `std offset [dst [offset],start[/time],end[/time]]`,
 * names plain or quoted (`<+00>`), rule times up to +-167 hours (TZif's extension).
 * POSIX offsets count west of UTC; this returns east. Only the `Mm.w.d` day form is read,
 * and a daylight name with no rules is refused.
 */
function ruleOf(text: string): ZoneRule {
  let at = 0
  const refused = (): Error => new Error(`a zone rule this app does not read: ${text}`)
  const name = (): void => {
    if (text[at] === '<') {
      const close = text.indexOf('>', at)
      if (close < 0) throw refused()
      at = close + 1
      return
    }
    const letters = /^[A-Za-z]{3,}/.exec(text.slice(at))
    if (letters === null) throw refused()
    at += letters[0].length
  }
  const duration = (hoursAtMost: number): number => {
    const read = /^([+-]?)(\d{1,3})(?::(\d{1,2}))?(?::(\d{1,2}))?/.exec(text.slice(at))
    if (read === null || Number(read[2]) > hoursAtMost) throw refused()
    at += read[0].length
    const seconds = (Number(read[2]) * 60 + Number(read[3] ?? 0)) * 60 + Number(read[4] ?? 0)
    return (read[1] === '-' ? -seconds : seconds) * 1000
  }
  const day = (): RuleDay => {
    const read = /^,M(\d{1,2})\.([1-5])\.([0-6])/.exec(text.slice(at))
    const month = Number(read?.[1])
    if (read === null || month < 1 || month > 12) throw refused()
    at += read[0].length
    let time = 2 * 3_600_000
    if (text[at] === '/') {
      at += 1
      time = duration(167)
    }
    return { month, week: Number(read[2]), weekday: Number(read[3]), time }
  }
  name()
  const standard = 0 - duration(24)
  if (at === text.length) return { standard, daylight: null }
  name()
  const offset = text[at] === ',' ? standard + 3_600_000 : 0 - duration(24)
  const starts = day()
  const ends = day()
  if (at !== text.length) throw refused()
  return { standard, daylight: { offset, starts, ends } }
}
