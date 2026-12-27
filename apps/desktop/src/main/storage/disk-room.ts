import { execFile } from 'node:child_process'

/** Under this much room the window says so: 5 GiB, the unit the Storage page writes. */
export const NEARLY_FULL_BYTES = 5 * 1024 ** 3

/** macOS's own figure for what it could make free for something that matters. */
const MAC_ROOM = `function run(argv) {
  ObjC.import('Foundation')
  const value = Ref()
  $.NSURL.fileURLWithPath(argv[0]).getResourceValueForKeyError(
    value,
    $.NSURLVolumeAvailableCapacityForImportantUsageKey,
    null,
  )
  return String(ObjC.unwrap(value[0]))
}`

/**
 * A Mac deletes some things by itself when room is needed, and does not count their space as free.
 * Null where there is no such figure.
 */
export function macRoom(path: string, platform = process.platform): Promise<number | null> {
  if (platform !== 'darwin') return Promise.resolve(null)
  return new Promise((resolve) => {
    execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', MAC_ROOM, path],
      { timeout: 10_000 },
      (error, printed) => {
        const bytes = Number.parseInt(printed, 10)
        resolve(error || Number.isNaN(bytes) ? null : bytes)
      },
    )
  })
}

function moreUsableRoom(bytes: number, offered: number | null): number {
  return Math.max(bytes, offered ?? 0)
}

/**
 * The free room a person can use. `room` is nothing where a system has no figure of its own, and
 * on a volume it cannot speak for it is no help, so the larger of the two counts.
 */
export async function usableFreeBytes(
  free: () => Promise<number | null>,
  room: () => Promise<number | null>,
): Promise<number | null> {
  const [bytes, offered] = await Promise.all([free(), room()])
  return bytes === null ? null : moreUsableRoom(bytes, offered)
}

/** The system's figure is asked for only when the plain one says the disk is nearly full. */
export async function diskNearlyFull(
  free: () => Promise<number | null>,
  room: () => Promise<number | null>,
): Promise<boolean | null> {
  const bytes = await free()
  if (bytes === null) return null
  if (bytes >= NEARLY_FULL_BYTES) return false
  return moreUsableRoom(bytes, await room()) < NEARLY_FULL_BYTES
}
