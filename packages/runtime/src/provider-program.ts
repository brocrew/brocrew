/**
 * version is parsed from the program's --version output. When it is null, reason is a sentence for
 * a person.
 */
export type ProviderVersion =
  | { readonly version: string; readonly program: ProviderProgram }
  | { readonly version: null; readonly reason: string; readonly program?: ProviderProgram }

export type ProviderProgramFrom =
  /** The launch was given it (`--brobot-claude-code=<path>`). */
  | 'given'
  /** The copy a development checkout's dependencies carry. */
  | 'development-checkout'
  /** The provider's own installer. */
  | 'native-installer'
  | 'homebrew'
  | 'winget'
  /** Installed with npm. */
  | 'npm'
  /** Found in a searched folder, installed some other way. */
  | 'path'
  /** The copy this app carries, in a download and in a source checkout alike. */
  | 'carried'

/** A carried copy that reports its version is tested: it is the one this build was built with. */
export type ProviderProgramStanding =
  | 'tested'
  | 'older-than-tested'
  | 'newer-than-tested'
  /** No program to run was found. */
  | 'missing'
  /** Found, but its version could not be read. */
  | 'unreadable'

/** Another copy of a program on this computer, which a launch does not run. */
export interface ProviderProgramCopy {
  readonly from: ProviderProgramFrom
  readonly path: string
  readonly version: string | null
  /** One plain line the main process wrote: its version, where it came from, and its path. */
  readonly said: string
}

export interface ProviderProgramUpdate {
  readonly command: string
}

export interface ProviderProgram {
  readonly standing: ProviderProgramStanding
  /** `null` while `missing`. */
  readonly from: ProviderProgramFrom | null
  /** The installer's name in words, read when from is native-installer. */
  readonly installerLabel?: string
  /** null while missing. */
  readonly path: string | null
  /** Its parsed version, null while missing or unreadable. */
  readonly version: string | null
  /** null where this build has no tested range, such as a carried copy. */
  readonly tested: { readonly oldest: string; readonly newest: string } | null
  readonly said: string
  /** null where there is nothing for a person to install. */
  readonly help: { readonly label: string; readonly url: string } | null
  /** null where the app has no update command for how it was installed. */
  readonly update: ProviderProgramUpdate | null
  /**
   * Other runnable copies found, in search order, so a person can see why updating one changed
   * nothing.
   */
  readonly others: readonly ProviderProgramCopy[]
  /** The version before the last change seen while this app ran, or null. */
  readonly updatedFrom: string | null
}

/** A provider may run its own harness without publishing an external program version. */
export interface ProviderProgramOperations<Connection = unknown> {
  version?(connection?: Connection): Promise<ProviderVersion>
  installedPath?(): string | null
}
