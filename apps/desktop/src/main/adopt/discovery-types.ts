import type { Provider } from '@brobot2/shared'

/**
 * Shapes for sessions found in a provider home, and for those skipped, with the reason.
 */

import type { ProviderDescription } from '@brobot2/runtime/provider-module'
export type { ProviderDescription } from '@brobot2/runtime/provider-module'

export interface DiscoveredSession {
  provider: Provider
  /** The provider's own id: Claude's transcript file name without .jsonl, Codex's thread id. */
  sessionId: string
  /** Read from the provider's own record of the session — never derived from a path. */
  cwd: string
  /** The profile whose home it was found in; resume has to reopen in that same home. */
  profileId: string
  /** When the provider last touched it, in ms. */
  updatedAt: number
  /**
   * Start time in ms: Codex's recorded created_at; for Claude, the transcript file's
   * birth time (its mtime where the filesystem has none).
   */
  createdAt: number
  /** The session's transcript file (Claude's .jsonl, Codex's rollout_path). */
  path: string
  /**
   * Set by Codex discovery from its thread row (title, first_user_message).
   * Claude discovery leaves it unset; the library captions Claude rows from the SDK's
   * listSessions() (claudeHomeDescriptions) so no transcript is read past its header.
   */
  description?: ProviderDescription
  /**
   * Set when the provider marks the session as spawned by another
   * (Codex: source JSON, thread_source or a spawn edge).
   */
  child?: ChildDescent
}

/**
 * Every field is optional: a Codex thread can be marked as a sub-agent without
 * recording its parent or depth, and a missing parent is left blank rather than guessed.
 */
export interface ChildDescent {
  /** The session that spawned this one, when the provider records it. */
  parentSessionId?: string
  /** Spawn depth as the provider records it. */
  depth?: number
  nickname?: string
  role?: string
  agentPath?: string
}

/** Something that looks like a session but cannot be adopted, and why not. */
export interface SkippedSession {
  provider: Provider
  path: string
  reason: string
}

export interface Discovery {
  found: DiscoveredSession[]
  skipped: SkippedSession[]
}

export const EMPTY: Discovery = { found: [], skipped: [] }
export function merge(...parts: Discovery[]): Discovery {
  return {
    found: parts.flatMap((part) => part.found),
    skipped: parts.flatMap((part) => part.skipped),
  }
}
