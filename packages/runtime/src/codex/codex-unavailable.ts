/**
 * Codex's missing or unusable program, as a type, so callers choose the wording by type and never by
 * matching message text. Its message is meant for a person. `ClaudeUnavailableError` is the same
 * fact for Claude.
 */
export class CodexUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CodexUnavailableError'
  }
}
