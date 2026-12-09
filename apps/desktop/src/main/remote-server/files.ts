import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, posix } from 'node:path'
import { lastLineOf, serverFolder } from '@brobot2/shared/remote-server'
import { pathSaid } from '../runtime/tool-families/documents'
import { CONNECTION_OPTIONS, type SshSeams } from './ssh'

/** The server and conversation a file copy is for. `cwd` is the conversation's folder on the server. */
interface FilesTarget {
  readonly host: string
  readonly connection: string
  readonly cwd: string
}

/** A tool answer as far as the copy cares: its words, and the fields it names a path in. */
interface ToolAnswer {
  readonly text: string
  readonly structured?: Readonly<Record<string, unknown>>
}

/** What a conversation on a server does with the files attached to its turns. */
export interface HandedOnTheServer {
  /** Copies each file there, one folder of its own each. Refuses a folder; says why a copy failed. */
  copy(
    handed: readonly { readonly path: string; readonly kind: 'file' | 'directory' }[],
  ): Promise<void>
  /** The server's copy of a file {@link copy} made, newest first named; never a path of this Mac. */
  pathOf(path: string): string
}

/** A file brought from the server: an ordinary Mac file, until it is let go. */
interface BroughtFile {
  readonly path: string
  release(): void
}

/** The argument fields a BroCrew tool names files in. */
const PATH_LISTS = ['resources', 'resource_paths', 'inputs'] as const
const PATH_FIELDS = ['result_document'] as const

/** sftp reads a command line: a path in double quotes, with `\` and `"` escaped. */
const quoted = (path: string): string => `"${path.replace(/["\\]/g, '\\$&')}"`

/** A line of a batch cannot hold a line break, so a path that has one is not copied. */
function spelled(path: string): string {
  if (/[\n\r]/.test(path)) throw new Error(`not a usable file name: ${JSON.stringify(path)}`)
  return quoted(path)
}

function runSftp(
  host: string,
  commands: readonly string[],
  seams: SshSeams,
  signal?: AbortSignal,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      seams.sftpProgram ?? 'sftp',
      [...CONNECTION_OPTIONS, ...(seams.extraArgs ?? []), '-b', '-', '--', host],
      { stdio: ['pipe', 'pipe', 'pipe'], signal },
    )
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.once('error', reject)
    child.once('close', (code) => resolve({ code, stdout, stderr }))
    child.stdin.on('error', () => {})
    child.stdin.end(commands.join('\n') + '\n')
  })
}

/** What went wrong, in the words of whatever said it: ssh's own, or sftp's. */
const whyNot = (result: { stdout: string; stderr: string }): string =>
  lastLineOf(result.stderr || result.stdout)

/**
 * Files between this Mac and one server conversation, copied with the system `sftp` over the same
 * ssh settings. A copy is whole or no path is given: a put names its server path only after sftp
 * ended cleanly, and a file brought from the server is handed over only after the same.
 */
export function serverFiles(
  target: FilesTarget,
  options: { ssh?: SshSeams; signal?: AbortSignal } = {},
) {
  const seams = options.ssh ?? {}
  const { host, connection, cwd } = target

  async function put(localPath: string): Promise<string> {
    const name = basename(localPath)
    try {
      // Each put has a folder of its own, so a copy that dies half-way is never named to anyone.
      // Relative to where sftp starts, which is the account's home folder.
      const folder = `${serverFolder('.', connection).slice(2)}/files/${randomBytes(6).toString('hex')}`
      const parents = folder.split('/').map((_, i, all) => all.slice(0, i + 1).join('/'))
      const result = await runSftp(
        host,
        [
          'pwd',
          ...parents.map((parent) => `-mkdir ${quoted(parent)}`),
          `put ${spelled(localPath)} ${spelled(`${folder}/${name}`)}`,
        ],
        seams,
        options.signal,
      )
      if (result.code !== 0) throw new Error(whyNot(result))
      const home = /^Remote working directory: (.+)$/m.exec(result.stdout)?.[1]
      if (home === undefined) throw new Error('the server did not say where its home folder is')
      return `${home}/${folder}/${name}`
    } catch (error) {
      throw new Error(`Could not copy ${name} to the server: ${(error as Error).message}`, {
        cause: error,
      })
    }
  }

  async function bring(serverPath: string): Promise<BroughtFile> {
    const remote = posix.isAbsolute(serverPath) ? serverPath : posix.join(cwd, serverPath)
    const name = posix.basename(remote)
    const folder = mkdtempSync(join(tmpdir(), 'brocrew-server-file-'))
    const release = () => rmSync(folder, { recursive: true, force: true })
    const path = join(folder, name)
    try {
      const result = await runSftp(
        host,
        [`get ${spelled(remote)} ${quoted(path)}`],
        seams,
        options.signal,
      )
      if (result.code !== 0) throw new Error(whyNot(result))
    } catch (error) {
      release()
      throw new Error(`Could not copy ${remote} from the server: ${(error as Error).message}`, {
        cause: error,
      })
    }
    return { path, release }
  }

  /**
   * Runs a BroCrew tool for an agent on the server. The files it names there are brought onto this
   * Mac for the length of the call, and the path a read_document answer gives is one on the server.
   * A file that cannot be copied stops the call before the tool runs.
   */
  async function aroundToolCall<T extends ToolAnswer>(
    toolName: string,
    args: Readonly<Record<string, unknown>>,
    run: (args: Readonly<Record<string, unknown>>) => Promise<T>,
  ): Promise<T> {
    const assets = toolName === 'save_theme' && Array.isArray(args['assets']) ? args['assets'] : []
    const named = new Set<string>()
    for (const asset of assets) {
      if (typeof asset === 'object' && asset !== null && typeof asset.path === 'string') {
        named.add(asset.path)
      }
    }
    for (const field of PATH_LISTS) {
      const list = args[field]
      if (Array.isArray(list)) for (const one of list) if (typeof one === 'string') named.add(one)
    }
    for (const field of PATH_FIELDS) {
      const one = args[field]
      if (typeof one === 'string') named.add(one)
    }
    const brought = new Map<string, BroughtFile>()
    try {
      for (const one of named) brought.set(one, await bring(one))
      const swap = (one: unknown): unknown =>
        typeof one === 'string' ? (brought.get(one)?.path ?? one) : one
      const inside: Record<string, unknown> = { ...args }
      if (assets.length > 0) {
        inside['assets'] = assets.map((asset) =>
          typeof asset === 'object' && asset !== null && typeof asset.path === 'string'
            ? { ...asset, path: swap(asset.path) }
            : asset,
        )
      }
      for (const field of PATH_LISTS) {
        if (Array.isArray(args[field])) inside[field] = (args[field] as unknown[]).map(swap)
      }
      for (const field of PATH_FIELDS) if (field in args) inside[field] = swap(args[field])
      const answer = await run(inside)
      return toolName === 'read_document' ? await withServerPath(answer) : answer
    } finally {
      for (const file of brought.values()) file.release()
    }
  }

  async function withServerPath<T extends ToolAnswer>(answer: T): Promise<T> {
    const content = answer.structured?.['content']
    const local =
      typeof content === 'object' && content !== null
        ? (content as { path?: unknown }).path
        : undefined
    if (typeof local !== 'string') return answer
    const remote = await put(local)
    return {
      ...answer,
      text: answer.text.split(pathSaid(local)).join(pathSaid(remote)),
      structured: { ...answer.structured, content: { ...(content as object), path: remote } },
    }
  }

  return { put, bring, aroundToolCall }
}

/** The copies a conversation on a server hands its program, in place of the files' paths here. */
export function handedOnTheServer(
  files: Pick<ReturnType<typeof serverFiles>, 'put'>,
): HandedOnTheServer {
  const copies = new Map<string, string>()
  return {
    async copy(handed) {
      const folder = handed.find((one) => one.kind === 'directory')
      if (folder !== undefined) {
        throw new Error(`A folder cannot be copied to a server yet: ${basename(folder.path)}`)
      }
      for (const one of handed) copies.set(one.path, await files.put(one.path))
    },
    pathOf(path) {
      const copy = copies.get(path)
      if (copy === undefined) throw new Error(`${path} was not copied to the server`)
      return copy
    },
  }
}
