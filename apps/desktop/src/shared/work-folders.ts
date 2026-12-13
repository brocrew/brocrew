/**
 * 🔴 **W4.189 · a give's folder, as this app used it.**
 *
 * A give can grant an existing helper conversation its work folder until that work ends, without changing its cwd.
 */

/** How this app used a give's folder. */
type GivenFolderUse =
  /** The folder a conversation the give started works in. */
  | 'working-folder'
  /** A grant on a conversation that already existed: it may also work there while the piece is open. */
  | 'grant'

/**
 * ⚑ **A give's folder, as recorded on the give** (`WorkGivenEvent.givenFolder`, `WorkSentEvent`'s
 * too) — absent on a give that named none, and on every give recorded before this build: an older
 * row's folder is never read as a grant. A give an older build recorded may also carry a `notice`;
 * it is kept as recorded and nothing reads it.
 */
export interface GivenFolder {
  /** The folder, as resolved: a relative one is read from the giver's own folder. */
  readonly folder: string
  readonly use: GivenFolderUse
  /** A default parallel-piece output folder, named separately from a native working directory. */
  readonly output?: true
}

/**
 * ⚑ **A grant a conversation holds now** (`SessionLiveness.workFolders`) — one per open piece that
 * granted a folder. `queued`: the piece's brief has not reached it yet, or the turn that carries it
 * has not started; `applied`: the turn it is in, or the last one, was started with it.
 */
export interface WorkFolderGrant {
  readonly folder: string
  readonly piece: string
  readonly label: string
  /** The conversation that gave the piece. */
  readonly givenBy: string
  readonly state: 'queued' | 'applied'
}
