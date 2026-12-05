/**
 * The one thing a provider is given about a connection. The connections layer builds it; the
 * provider starts its program with it and neither chooses a connection nor reads a key or sign-in.
 */
export interface PreparedConnection<Start = unknown> {
  readonly connectionId: string
  /** Changes whenever this connection's key or sign-in changes; model lists and running lives key on it. */
  readonly revision: number
  readonly folder: string
  /** What the program is started with. Typed by the provider's runtime adapter; passed on unread. */
  readonly start: Start
}
