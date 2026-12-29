export const REQUEST_MARKER = '## My request for Codex:'

/** The tail the CLI appends to a preamble it sends without a request. */
const ENVIRONMENT_CLOSE = '</environment_context>'

/** Matches structure rather than a tag list, so wrappers Codex adds later are caught too. */
const WHOLLY_WRAPPED = /^\s*<([a-zA-Z][a-zA-Z0-9_-]*)(?:\s[^>]*)?>[\s\S]*<\/\1>\s*$/

/**
 * `<image …></image>` alone is a person attaching a picture; treating it as harness would drop
 * their only message.
 */
const PERSON_AUTHORED_TAGS = new Set(['image'])

/** The CLI's own instruction preamble, which it sometimes sends without an `<environment_context>` tail, so rule 3 alone does not cover it. */
const AGENTS_HEADING = '# AGENTS.md instructions'

/**
 * Codex records who wrote each block in metadata `content_item_kinds`: `user.*` is the person,
 * anything else the harness. Where every kind is the person's, no text rule applies, so a
 * separator or a `<note>…</note>` they quote stays theirs. All the harness's overrides rules 3-5.
 */
const isTyped = (kind: unknown): boolean => typeof kind === 'string' && kind.startsWith('user.')

function recordedKinds(metadata: unknown): readonly unknown[] | null {
  if (typeof metadata !== 'object' || metadata === null) return null
  const kinds = (metadata as Record<string, unknown>)['content_item_kinds']
  return Array.isArray(kinds) && kinds.length > 0 ? kinds : null
}

export interface CodexMessageParts {
  /** True when any part of this line was put there by the harness rather than typed. */
  injected: boolean
  /** What the person said, or `null` when they said nothing. */
  said: string | null
}

/**
 * `role` is the raw value off the line, so an unrecognised role counts as harness (rule 1).
 * `metadata` is the line's raw `internal_chat_message_metadata_passthrough`.
 */
export function splitCodexMessage(
  role: unknown,
  text: string,
  metadata?: unknown,
): CodexMessageParts {
  // 1. Any role but `user`.
  if (role !== 'user') return { injected: true, said: null }

  // Codex's own record of who wrote it (see {@link isTyped}).
  const kinds = recordedKinds(metadata)
  if (kinds?.every(isTyped)) return { injected: false, said: text }

  // 2. The CLI's own separator: everything above it is ambient, everything below it is the ask.
  const marker = text.indexOf(REQUEST_MARKER)
  if (marker !== -1) {
    const said = text.slice(marker + REQUEST_MARKER.length).trim()
    // `injected` is what is above the marker, not the marker's presence: a message of only the
    // separator and the prompt has no preamble to keep.
    return { injected: text.slice(0, marker).trim() !== '', said: said === '' ? null : said }
  }

  // A mix falls through to the text rules.
  if (kinds?.every((kind) => !isTyped(kind))) return { injected: true, said: null }

  // 3 · A preamble with the environment block appended and no request attached.
  if (text.trimEnd().endsWith(ENVIRONMENT_CLOSE)) return { injected: true, said: null }

  // 4 · One element, wrapping the whole message — see {@link WHOLLY_WRAPPED}.
  const wrapper = WHOLLY_WRAPPED.exec(text)
  if (wrapper !== null && !PERSON_AUTHORED_TAGS.has(wrapper[1]!.toLowerCase())) {
    return { injected: true, said: null }
  }

  // 5 · The instruction preamble that arrived without an environment block behind it.
  if (text.trimStart().startsWith(AGENTS_HEADING)) return { injected: true, said: null }

  return { injected: false, said: text }
}
