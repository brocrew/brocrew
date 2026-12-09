import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync, statSync, unlinkSync, type Stats } from 'node:fs'
import { connect, createServer, type Server } from 'node:net'
import { userInfo } from 'node:os'
import { join } from 'node:path'
// Spelled with its extension: scripts and tests load this file in plain Node.
import { workspaceKeySpelling } from './same-folder.ts'
import type {
  UpdateWorkspace,
  UpdateWorkspaceId,
  WorkspaceUpdateRequest,
} from './update-workspaces'

export interface WorkspaceUpdateConnection {
  details(): UpdateWorkspace
  receive(request: WorkspaceUpdateRequest): Promise<void>
}

/** Whether this launch holds Electron's single-instance lock for its data folder. */
export type HostGateVerdict =
  | 'sole'
  | 'taken'
  /** No lock decision is available to this caller. */
  | 'unknown'

/**
 * Bound listener startup and presence queries: a full socket backlog can leave a connection
 * pending indefinitely.
 */
const ANSWER_MS = 1500

const RETRY_ANSWER_MS = 3000

const AWAKE_STEP_MS = 100

/**
 * Calls `expire` once this process has run about `ms` while waiting, so time this main
 * thread spends frozen does not count against the peer. The final setImmediate lets reads
 * that arrived during a freeze land first. Returns a cancel function.
 */
function awakeDeadline(ms: number, expire: () => void): () => void {
  let left = Math.ceil(ms / AWAKE_STEP_MS)
  let waiting = true
  const timer = setInterval(() => {
    left -= 1
    if (left > 0) return
    clearInterval(timer)
    setImmediate(() => {
      if (waiting) expire()
    })
  }, AWAKE_STEP_MS)
  timer.unref()
  return () => {
    waiting = false
    clearInterval(timer)
  }
}

/** Presence listeners are held for the process lifetime without keeping it alive. */
const holding = new Set<Server>()

/**
 * One endpoint per data folder. Windows: a pipe named from a digest of
 * {@link workspaceKeySpelling}, so every spelling reaches one pipe. POSIX: `one-host.sock`
 * in the folder's real path (as spelled if it cannot be resolved), or, when that path exceeds
 * {@link socketPathMax} and a home is known, a digest-named socket in the
 * {@link OutsideGates} folder.
 */
export function hostGatePath(
  userData: string,
  platform: string = process.platform,
  outside: Partial<OutsideGates> = {},
): string {
  if (platform === 'win32') {
    return `\\\\.\\pipe\\brobot2-one-host-${digest(workspaceKeySpelling(userData, platform))}`
  }
  return posixGate(userData, platform, outside).public
}

/**
 * The folder comes from the OS user database's home, so launches with different HOME or
 * TMPDIR find the same socket.
 */
export interface OutsideGates {
  readonly folder: string
  readonly lstat: (path: string) => GateEntry
  /** Where a link the person made at the folder leads. */
  readonly stat: (path: string) => GateEntry
}

type GateEntry = Pick<Stats, 'uid' | 'mode' | 'isDirectory' | 'isSocket'>

/**
 * This user's {@link OutsideGates}, with a test's changes; null when the user database names no home.
 */
function outsideGates(changes: Partial<OutsideGates>, platform: string): OutsideGates | null {
  const folder = changes.folder ?? theGatesFolder(platform)
  if (folder === null) return null
  return {
    lstat: lstatSync,
    stat: statSync,
    ...changes,
    folder,
  }
}

function theGatesFolder(platform: string): string | null {
  let home: string
  try {
    home = userInfo().homedir
  } catch {
    return null
  }
  if (home === '') return null
  return platform === 'darwin'
    ? join(home, 'Library', 'Caches', 'brobot2-gates')
    : join(home, '.cache', 'brobot2-gates')
}

interface PosixGate {
  readonly public: string
  /** Non-null when the socket lives in the outside folder. */
  readonly outside: OutsideGates | null
}

function posixGate(spelled: string, platform: string, changes: Partial<OutsideGates>): PosixGate {
  const userData = onTheDisk(spelled)
  const outside = outsideGates(changes, platform)
  // Without a home for the outside folder, a name too long here is never claimed.
  if (Buffer.byteLength(join(userData, 'one-host.sock')) <= socketPathMax(platform) || !outside) {
    return {
      public: join(userData, 'one-host.sock'),
      outside: null,
    }
  }
  const stem = join(outside.folder, digest(userData))
  return {
    public: `${stem}.sock`,
    outside,
  }
}

/** The folder as it is on the disk; as spelled when that cannot be read, as for one not made yet. */
function onTheDisk(spelled: string): string {
  try {
    return realpathSync.native(spelled)
  } catch {
    return spelled
  }
}

function namesFit(gate: PosixGate, platform: string): boolean {
  return Buffer.byteLength(gate.public) <= socketPathMax(platform)
}

/**
 * Whether the outside gate folder exists as a directory, following a link the person made.
 * Create it first when `make` is set; actual filesystem errors prevent its use.
 */
function thePrivateFolder(
  outside: OutsideGates,
  make: boolean,
): 'private' | 'absent' | 'not-private' {
  if (make) {
    try {
      mkdirSync(outside.folder, { recursive: true, mode: 0o700 })
    } catch {
      return 'not-private'
    }
  }
  let seen: GateEntry
  try {
    seen = outside.lstat(outside.folder)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'absent' : 'not-private'
  }
  if (!seen.isDirectory()) {
    try {
      seen = outside.stat(outside.folder)
    } catch {
      return 'not-private'
    }
    if (!seen.isDirectory()) return 'not-private'
  }
  return 'private'
}

function atThePublicName(path: string, outside: OutsideGates): 'nothing' | 'ours' | 'not-ours' {
  try {
    const seen = outside.lstat(path)
    return seen.isSocket() ? 'ours' : 'not-ours'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'nothing' : 'not-ours'
  }
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16)
}

/** What asking a gate found. */
type Answer =
  | { kind: 'token'; token: string }
  /** Connection refused or no such name: nobody listens there. */
  | { kind: 'silent' }
  | { kind: 'unclear' }

/**
 * The error handler stays attached for the listener's lifetime: an unhandled accept error
 * would otherwise kill the process after startup.
 */
function listen(
  path: string,
  token: string,
  updates?: WorkspaceUpdateConnection,
): Promise<Server | 'in-use' | 'failed'> {
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      socket.on('error', () => {})
      if (updates === undefined) {
        socket.end(token)
        return
      }
      // The caller closes the connection. Hanging up after a deadline here would drop the request
      // of a caller whose own main thread was frozen while this reply waited to be read.
      socket.write(`${JSON.stringify({ ...updates.details(), token, updateProtocol: 1 })}\n`)
      socket.setEncoding('utf8')
      let request = ''
      socket.on('data', (chunk: string) => {
        request += chunk
        if (!request.includes('\n')) return
        socket.removeAllListeners('data')
        void Promise.resolve()
          .then(() => updates.receive(JSON.parse(request) as WorkspaceUpdateRequest))
          .then(
            () => socket.end(`${JSON.stringify({ ok: true })}\n`),
            (error: unknown) =>
              socket.end(
                `${JSON.stringify({ error: error instanceof Error ? error.message : String(error) })}\n`,
              ),
          )
      })
    })
    const settle = (answer: Server | 'in-use' | 'failed'): void => {
      clearTimeout(timer)
      resolve(answer)
    }
    const timer = setTimeout(() => {
      server.close()
      settle('failed')
    }, ANSWER_MS)
    timer.unref()
    server.on('error', (error: NodeJS.ErrnoException) => {
      settle(error.code === 'EADDRINUSE' ? 'in-use' : 'failed')
    })
    server.once('listening', () => settle(server))
    server.listen(path)
  })
}

async function ask(path: string): Promise<Answer> {
  const first = await askOnce(path, ANSWER_MS)
  if (first.kind !== 'timeout') return first
  const retry = await askOnce(path, RETRY_ANSWER_MS)
  return retry.kind === 'timeout' ? { kind: 'unclear' } : retry
}

/** Ask once, keeping a timeout distinct from an empty reply or a refused connection. */
function askOnce(path: string, timeoutMs: number): Promise<Answer | { kind: 'timeout' }> {
  return new Promise((resolve) => {
    let said = ''
    const socket = connect(path)
    const settle = (answer: Answer | { kind: 'timeout' }): void => {
      stopWaiting()
      socket.destroy()
      resolve(answer)
    }
    const stopWaiting = awakeDeadline(timeoutMs, () => settle({ kind: 'timeout' }))
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      said += chunk
      const newline = said.indexOf('\n')
      if (newline >= 0) settle({ kind: 'token', token: said.slice(0, newline) })
    })
    // A listener that closes without identifying itself leaves presence unknown.
    socket.on('end', () =>
      settle(said === '' ? { kind: 'unclear' } : { kind: 'token', token: said }),
    )
    socket.on('error', (error: NodeJS.ErrnoException) =>
      settle(
        error.code === 'ECONNREFUSED' || error.code === 'ENOENT'
          ? { kind: 'silent' }
          : { kind: 'unclear' },
      ),
    )
  })
}

/**
 * The longest a gate's socket path may be, in bytes, with room for the final NUL: macOS keeps 104
 * for it, Linux 108. A folder too long for it keeps its gate outside it (see {@link hostGatePath}).
 * A Windows pipe has no such limit.
 */
export function socketPathMax(platform: string): number {
  return platform === 'darwin' ? 103 : 107
}

/**
 * For the chooser: asks the gate as a second launch would. 'closed' when nothing listens;
 * 'unknown' when no clear answer comes, the name is too long, or the outside folder or
 * name is unusable.
 */
export async function whoIsOn(
  userData: string,
  platform: string = process.platform,
  outside: Partial<OutsideGates> = {},
): Promise<'open' | 'closed' | 'unknown'> {
  const heard = (answer: Answer): 'open' | 'closed' | 'unknown' =>
    answer.kind === 'token' ? 'open' : answer.kind === 'silent' ? 'closed' : 'unknown'
  if (platform === 'win32') return heard(await ask(hostGatePath(userData, platform)))
  const gate = posixGate(userData, platform, outside)
  if (!namesFit(gate, platform)) return 'unknown'
  if (gate.outside !== null) {
    const folder = thePrivateFolder(gate.outside, false)
    if (folder !== 'private') return folder === 'absent' ? 'closed' : 'unknown'
    const there = atThePublicName(gate.public, gate.outside)
    if (there !== 'ours') return there === 'nothing' ? 'closed' : 'unknown'
  }
  return heard(await ask(gate.public))
}

/** Publish presence only after Electron has granted ownership of this data folder. */
export async function publishWorkspacePresence(
  userData: string,
  platform: string = process.platform,
  outside: Partial<OutsideGates> = {},
  updates?: WorkspaceUpdateConnection,
): Promise<() => Promise<void>> {
  const token = randomUUID()
  let path: string
  let external = false
  if (platform === 'win32') path = hostGatePath(userData, platform)
  else {
    const gate = posixGate(userData, platform, outside)
    if (!namesFit(gate, platform)) throw new Error('The workspace presence path is too long.')
    if (gate.outside !== null) {
      if (
        thePrivateFolder(gate.outside, true) !== 'private' ||
        atThePublicName(gate.public, gate.outside) === 'not-ours'
      )
        throw new Error('The workspace presence path could not be used.')
      external = true
    }
    path = gate.public
    // Only the OS-lock owner publishes here. The prior process may have left its socket name.
    try {
      if (lstatSync(path).isSocket()) unlinkSync(path)
      else throw new Error('The workspace presence path is not a socket.')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  const bound = await listen(path, token, updates)
  if (typeof bound === 'string') throw new Error(`The workspace presence listener ${bound}.`)
  keep(bound)
  if (external) letGoAtExit(path)
  return () =>
    new Promise((resolve, reject) => {
      holding.delete(bound)
      bound.close((error) => (error ? reject(error) : resolve()))
    })
}

/**
 * Null only when nothing listens; a live workspace that does not speak update protocol 1
 * throws rather than reading as closed.
 */
export async function readWorkspaceForUpdate(
  userData: string,
  platform: string = process.platform,
  outside: Partial<OutsideGates> = {},
): Promise<UpdateWorkspace | null> {
  const answer = await ask(hostGatePath(userData, platform, outside))
  if (answer.kind === 'silent') return null
  if (answer.kind === 'token') {
    try {
      const value = JSON.parse(answer.token) as UpdateWorkspace & { updateProtocol?: number }
      if (value.updateProtocol === 1) return value
    } catch {
      // A legacy presence reply is a token rather than an update participant.
    }
  }
  throw new Error(`BroCrew could not prepare the running workspace ${userData}`)
}

/**
 * The workspace must say who it is within {@link ANSWER_MS} of this process's running time.
 * Preparation has no deadline: only a completed reply acknowledges saved drafts and teardown.
 */
export function requestWorkspaceUpdate(
  peer: UpdateWorkspaceId & Pick<UpdateWorkspace, 'name'>,
  request: WorkspaceUpdateRequest,
  platform: string = process.platform,
  outside: Partial<OutsideGates> = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = connect(hostGatePath(peer.folder, platform, outside))
    let buffer = ''
    let identified = false
    let acknowledged = false
    let refused = false
    const who = `${peer.name} (${peer.folder})`
    const stopWaiting = awakeDeadline(ANSWER_MS, () =>
      socket.destroy(new Error(`The workspace ${who} did not answer`)),
    )
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      buffer += chunk
      let newline: number
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        try {
          const value = JSON.parse(line) as UpdateWorkspace & { ok?: boolean; error?: string }
          if (!identified) {
            if (value.pid !== peer.pid || value.folder !== peer.folder) {
              throw new Error(`The workspace ${who} restarted while preparing the update`)
            }
            identified = true
            stopWaiting()
            socket.write(`${JSON.stringify(request)}\n`)
          } else {
            if (value.error !== undefined) {
              refused = true
              throw new Error(value.error)
            }
            if (value.ok !== true)
              throw new Error('The workspace did not finish preparing the update')
            acknowledged = true
            socket.end()
            resolve()
          }
        } catch (error) {
          socket.destroy(error instanceof Error ? error : new Error(String(error)))
        }
      }
    })
    socket.on('error', (error) =>
      reject(Object.assign(error, { updateRequestSent: identified && !refused })),
    )
    socket.on('close', () => {
      stopWaiting()
      if (!acknowledged)
        reject(
          Object.assign(new Error(`The workspace ${who} closed before acknowledging the update`), {
            updateRequestSent: identified && !refused,
          }),
        )
    })
  })
}

/** Which file this name refers to right now, or null when it refers to none. */
function identityOf(path: string): string | null {
  try {
    const seen = statSync(path)
    return `${String(seen.dev)}:${String(seen.ino)}`
  } catch {
    return null
  }
}

function keep(server: Server): void {
  server.unref()
  holding.add(server)
}

/** The public names outside their data folders this process holds, each with its file's identity. */
const heldOutside = new Map<string, string>()

/**
 * Removes the outside socket at exit if it is still this process's; otherwise every long
 * folder opened leaves one behind until it is opened again.
 */
function letGoAtExit(path: string): void {
  const ours = identityOf(path)
  if (ours === null) return
  if (heldOutside.size === 0) {
    process.once('exit', () => {
      for (const [name, identity] of heldOutside) {
        if (identityOf(name) === identity) tidy(name)
      }
    })
  }
  heldOutside.set(path, ours)
}

function tidy(path: string): boolean {
  try {
    unlinkSync(path)
    return true
  } catch (error) {
    // An absent socket is already clean; other filesystem failures leave cleanup unsuccessful.
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
  }
}
