import type { BundlePublish } from '../../shared/instruction-types'
import { lstatSync, openSync, readSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { SUPPORTED_PROVIDERS, type Provider } from '@brobot2/shared'
import { providerKnowledge } from '../providers/provider-table'
import { BUNDLE_MARKER } from './factory-text'
import { publishOwnFile } from './workspace'

/**
 * Codex reads a non-empty AGENTS.override.md in place of AGENTS.md; an empty one falls through,
 * so the marker header keeps the file non-empty. Claude gets its own name, not CLAUDE.md, which
 * the app reads as the agent's profile memory. The app reads this one back for Claude.
 */
export const BUNDLE_LEAF = Object.fromEntries(
  SUPPORTED_PROVIDERS.map((provider) => [
    provider,
    providerKnowledge[provider].instructions.bundleLeaf,
  ]),
) as Readonly<Record<Provider, string>>

/** The file is in a home the agent can write, so read only enough bytes to check the marker. */
const MARKER_PROBE_BYTES = 256

/**
 * A regular file is ours by BUNDLE_MARKER. Reject links even to marked targets: publishing would
 * replace the person's link.
 */
function isOurs(path: string): boolean {
  let stat
  try {
    stat = lstatSync(path)
  } catch {
    return true // absent — nothing to overwrite
  }
  if (!stat.isFile()) return false
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    return false
  }
  try {
    const buffer = Buffer.alloc(MARKER_PROBE_BYTES)
    const read = readSync(fd, buffer, 0, MARKER_PROBE_BYTES, 0)
    return buffer.subarray(0, read).toString('utf8').startsWith(BUNDLE_MARKER)
  } catch {
    return false
  } finally {
    try {
      closeSync(fd)
    } catch {
      // nothing was written; a failed close cannot make the answer wrong
    }
  }
}

/**
 * Written whole each time rather than compared first: the agent can change the file between a
 * read and the write. The file is the profile's, so one conversation's text goes elsewhere.
 */
export function publishProfileBundle(
  provider: Provider,
  providerHome: string,
  text: string,
): BundlePublish {
  const name = BUNDLE_LEAF[provider]
  const publish = profileBundleAt(provider, providerHome, text)
  if (!publish.ok) return publish
  publishOwnFile(providerHome, name, text, 'this profile’s own folder')
  return publish
}

/**
 * What publishProfileBundle would answer, writing nothing; used for a look that does not launch.
 */
export function profileBundleAt(
  provider: Provider,
  providerHome: string,
  text: string,
): BundlePublish {
  const path = join(providerHome, BUNDLE_LEAF[provider])
  if (!isOurs(path)) return { ok: false, path, reason: 'unmanaged-override' }
  return { ok: true, path, bytes: Buffer.byteLength(text, 'utf8') }
}
