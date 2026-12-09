import { openSync, readSync, closeSync, statSync } from 'node:fs'
import { z } from 'zod'
import { providerSchema, sessionStatusSchema } from '@brobot2/shared'
import { sessionRefSchema } from '@brobot2/runtime'
import { isPathSegment, PATH_SEGMENT_RULE, BUNDLE_SUFFIX } from '../../shared/runtime-ipc'
import type { SessionBundle } from './export-session'

/**
 * Reads a `.brobot-session.json` back in. A bundle can arrive from another person, so it is
 * validated against a schema here once and refused with a sentence a person can act on.
 * Everything past this module holds a validated {@link SessionBundle}.
 */

/**
 * How large a file this will read, in bytes. The file is read into one string, so past this size
 * it is refused with a sentence rather than failing on an oversized string.
 */
const MAX_BUNDLE_BYTES = 128 * 1024 * 1024

/**
 * `profileId` has no default: `importBundle` treats an explicit null (the user's own home)
 * differently from a missing field (an older bundle).
 */
const metaSchema = z.object({
  sessionId: z.string().min(1),
  sourceSessionIds: z.array(z.string().min(1)).optional(),
  provider: providerSchema,
  /**
   * Matches `sessionRefSchema`'s rules because the import serializes this ref and throws on
   * anything weaker.
   */
  ref: z.object({
    provider: providerSchema,
    sessionId: z.string().min(1),
    cwd: z.string().min(1),
    rotation: z.number().int().nonnegative().optional(),
  }),
  cwd: z.string().min(1),
  /**
   * `profileId` becomes a directory name, so it is held to the same path-segment rule as the IPC
   * boundary.
   */
  profileId: z.string().refine(isPathSegment, `must be ${PATH_SEGMENT_RULE}`).nullable().optional(),
  status: sessionStatusSchema,
  adoptedAt: z.number().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
})

const bundleSchema = z.object({
  // Checked as a NUMBER here and for membership in `importBundle`, which owns the list of shapes it
  // can read and answers `unreadable bundle version: N` — a better sentence than a schema's.
  bundleVersion: z.number(),
  meta: metaSchema,
  raw: z.object({ format: z.string(), frames: z.array(z.string()) }),
  ledger: z.array(
    z.object({
      ordinal: z.number().int().nonnegative(),
      at: z.number().optional(),
      // Shape only, not the event vocabulary, so a bundle from a newer build with unknown event
      // types still imports; `session` and `conversation_reset` are checked below.
      event: z
        .object({ type: z.string().min(1) })
        .passthrough()
        .superRefine((event, ctx) => {
          /**
           * The store serializes the ref of `session` and `conversation_reset` events and throws on
           * a malformed one; other variants are inert on import.
           */
          if (event['type'] !== 'session' && event['type'] !== 'conversation_reset') return
          if (!sessionRefSchema.safeParse(event['ref']).success) {
            ctx.addIssue({
              code: 'custom',
              message: `a ${String(event['type'])} entry does not name a conversation this app can read`,
            })
          }
        }),
    }),
  ),
})

/** A refusal always carries a sentence a person can act on, never a code. */
export type BundleRead = { ok: true; bundle: SessionBundle } | { ok: false; reason: string }

/**
 * Read and validate a bundle at `path`. Returns a refusal with a sentence instead of throwing,
 * because every failure here is a wrong file a person picked.
 */
export function readBundleFile(path: string): BundleRead {
  let size: number
  try {
    const stats = statSync(path)
    if (!stats.isFile()) return { ok: false, reason: `that is not a file: ${path}` }
    size = stats.size
  } catch {
    return { ok: false, reason: `there is no file at ${path}` }
  }
  if (size === 0) return { ok: false, reason: 'that file is empty' }
  if (size > MAX_BUNDLE_BYTES) {
    return {
      ok: false,
      reason:
        `that file is ${Math.round(size / 1024 / 1024)} MB, and BroCrew reads bundles up to ` +
        `${MAX_BUNDLE_BYTES / 1024 / 1024} MB in one piece`,
    }
  }

  let text: string
  try {
    // Reads at most the measured size into a fixed buffer, so a file that grows after the size
    // check cannot exceed the ceiling.
    const fd = openSync(path, 'r')
    try {
      const buffer = Buffer.allocUnsafe(size)
      let read = 0
      while (read < size) {
        const got = readSync(fd, buffer, read, size - read, read)
        // A short read on a regular file means it shrank underneath us; stop rather than spin.
        if (got === 0) break
        read += got
      }
      text = buffer.subarray(0, read).toString('utf8')
    } finally {
      closeSync(fd)
    }
  } catch {
    return { ok: false, reason: `that file could not be read: ${path}` }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'that is not a BroCrew session bundle — it is not even JSON' }
  }

  const result = bundleSchema.safeParse(parsed)
  if (!result.success) {
    const first = result.error.issues[0]
    const where = first && first.path.length > 0 ? ` (at ${first.path.join('.')})` : ''
    /**
     * A custom issue carries a sentence this module wrote, so show it; structural misses get the
     * generic sentence instead of Zod's wording.
     */
    if (first?.code === 'custom') {
      return { ok: false, reason: `that bundle cannot be read: ${first.message}` }
    }
    return {
      ok: false,
      reason: `that is not a BroCrew session bundle${where} — a bundle is the file Export writes, named …${BUNDLE_SUFFIX}`,
    }
  }
  // Safe because the schema checked every field; `event` is deliberately wider than the
  // `TranscriptEvent` union.
  const bundle = result.data as unknown as SessionBundle
  const disagreement = headerDisagreesWithLedger(bundle)
  if (disagreement !== null) return { ok: false, reason: disagreement }
  return { ok: true, bundle }
}

/**
 * Does the header name a different conversation than the ledger? The store sets the row's provider
 * ref from the last `session` or `conversation_reset` event, but import de-duplicates on
 * `meta.ref.sessionId`, so a mismatch could leave two rows with one ref; refuse instead of
 * choosing. Only the last event counts, since a reset legitimately changes the id.
 */
function headerDisagreesWithLedger(bundle: SessionBundle): string | null {
  let last: string | null = null
  for (const entry of bundle.ledger) {
    const event = entry.event as { type?: string; ref?: { sessionId?: unknown } }
    if (event.type !== 'session' && event.type !== 'conversation_reset') continue
    if (typeof event.ref?.sessionId === 'string') last = event.ref.sessionId
  }
  // ⚠️ A bundle whose ledger names no conversation at all is not a disagreement — an adopted or
  // derived session has no `session` event of ours, and refusing those would refuse most of them.
  if (last === null || last === bundle.meta.ref.sessionId) return null
  return (
    'that bundle disagrees with itself about which conversation it is — its header says ' +
    `${bundle.meta.ref.sessionId} and its own transcript ends on ${last}`
  )
}
