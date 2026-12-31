import type { AuthState } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'

/** Drops, from every state, the two facts that say whether a key or a sign-in is behind it. */
type WithoutCredentialMode<State> = State extends unknown
  ? Omit<State, 'login' | 'loginBehindTheKey'>
  : never

/**
 * What a connection's key or sign-in can do now. Never carries a key or a token, nor which of the
 * two it is: a screen draws the connection's kind as data and does not branch on it.
 */
export type ConnectionStatus = WithoutCredentialMode<AuthState>

/** One set-up connection, as pickers and the Connections panel list it. */
export interface ConnectionView {
  readonly id: string
  readonly provider: Provider
  /** The id of its {@link ConnectionKindView}. */
  readonly kind: string
  readonly name: string
  readonly description?: string | null
  readonly status: ConnectionStatus
  readonly fields?: Readonly<Record<string, string>>
  /** A server's connection: the SSH host its agents run on. */
  readonly host?: string
  /** When a key connection's key was saved. */
  readonly savedAt?: number
  /** What a start with nothing picked runs on; one of a provider's connections at most. */
  readonly isDefault?: true
}

/**
 * What a screen offers on a connection. `sign-in` is the program's sign-in controls: they say what
 * this app can start there, and draw that connection's `check` themselves.
 */
type ConnectionAction = 'check' | 'sign-in' | 'replace-key' | 'rename' | 'remove'

/** The words for a connection that can't run: nothing usable there, or what is there was refused. */
export interface AttentionWords {
  readonly absent: string
  readonly stale: string
}

/** One field a kind asks for when a connection is added or changed. */
export interface KindField {
  readonly name: string
  readonly label: string
  /** What an empty field shows. */
  readonly placeholder?: string
  /** What it held before, offered while typing. */
  readonly suggestions?: readonly string[]
  /** What the field holds as a new connection's form opens. */
  readonly initial?: string
  /** Typed hidden, and never sent back to a screen. */
  readonly secret: boolean
}

/** A kind of connection a provider offers, as data a screen draws without knowing the kind. */
export interface ConnectionKindView {
  readonly id: string
  readonly label: string
  readonly fields: readonly KindField[]
  /** The kind is set up through the program's own sign-in. */
  readonly signIn: boolean
  /**
   * The kind's built-in connection, set up or not: what a first sign-in names, and the row the
   * first key fills.
   */
  readonly connectionId?: string
  /** What its connections offer, in the order a screen draws them. */
  readonly actions: readonly ConnectionAction[]
  /** A line under the form that adds one. */
  readonly note?: string
  /** A link to help: beside the note in its add form, and on a server's row beside its command. */
  readonly help?: { readonly label: string; readonly url: string }
  /** What checking one of its keys costs is not known, so its form says nothing of it. */
  readonly checkCostUnsaid?: true
  /** Its own status words. "Ready", "Couldn't check" and "Not checked" are every kind's. */
  readonly attention: AttentionWords
}
