import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { mkdir, readdir, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, posix, sep } from 'node:path'
import type { PluginCallFiles, PluginCallResult } from '@brobot2/runtime/remote'
import { lastLineOf, agentHostFolder } from '@brobot2/shared/remote-server'
import { pluginToolNotes } from '../plugins/tool-notes'
import { pathSaid } from '../runtime/tool-families/documents'
import { asALine, CONNECTION_OPTIONS, runSsh, type SshSeams } from './ssh'
import { folderCommand } from './ask'
import { folderCopyFailed } from '../../shared/folder-copy-words'
import type { FolderSize } from '../../shared/runtime-ipc-parts/resources'
import {
  clearUnpackedFolder,
  packFolder,
  unpackFolder,
  type OmittedEntries,
} from '../../node/folder-archive'

type TransferDirection = 'upload' | 'download'

const activeFolderStages = new Set<string>()

export interface FolderLocations {
  readonly staging: string
  readonly received: string
}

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
  /** Copies each attachment there, under a folder of its own. Says why a copy failed. */
  copy(
    handed: readonly { readonly path: string; readonly kind: 'file' | 'directory' }[],
  ): Promise<readonly { readonly path: string; readonly warning?: string }[]>
}

/** A file brought from the server: an ordinary Mac file, until it is let go. */
export interface BroughtFile {
  readonly path: string
  release(): void
}

/** The argument fields a BroCrew tool names files in. */
const PATH_LISTS = ['resources', 'resource_paths', 'inputs'] as const
const PATH_FIELDS = ['result_document'] as const

/** Every string in a value, however deep. */
function stringsIn(value: unknown, found: Set<string> = new Set()): Set<string> {
  if (typeof value === 'string') found.add(value)
  else if (typeof value === 'object' && value !== null)
    for (const one of Object.values(value)) stringsIn(one, found)
  return found
}

/** A value with each string that names a copied file replaced by its copy's path. */
function withCopies(value: unknown, copies: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') return copies.get(value) ?? value
  if (Array.isArray(value)) return value.map((one) => withCopies(one, copies))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([name, one]) => [name, withCopies(one, copies)]),
  )
}

/** sftp reads a command line: a path in double quotes, with `\` and `"` escaped. */
const quoted = (path: string): string => `"${path.replace(/["\\]/g, '\\$&')}"`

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

/** What sftp says of a folder named as a file, in newer versions and in older ones. */
const IT_IS_A_FOLDER = /not a regular file|non-regular file/

/**
 * Files between this Mac and one server conversation, copied with the system `sftp` over the same
 * ssh settings. A copy is whole or no path is given: a put names its server path only after sftp
 * ended cleanly, and a file brought from the server is handed over only after the same.
 */
export function serverFiles(
  target: FilesTarget,
  options: {
    ssh?: SshSeams
    signal?: AbortSignal
    folderLocations?: FolderLocations
    /** The folder this Mac's plugin host keeps for a plugin: its `files` and `downloads` are in it. */
    pluginHome?: (plugin: string) => string | undefined
  } = {},
) {
  const seams = options.ssh ?? {}
  const { host, connection, cwd } = target

  async function put(localPath: string, signal = options.signal): Promise<string> {
    const id = randomBytes(6).toString('hex')
    const name = basename(localPath)
    try {
      // Each put has a folder of its own, so a copy that dies half-way is never named to anyone.
      // Relative to where sftp starts, which is the account's home folder.
      const folder = `${agentHostFolder('.', connection).slice(2)}/files/${id}`
      const parents = folder.split('/').map((_, i, all) => all.slice(0, i + 1).join('/'))
      const result = await runSftp(
        host,
        [
          'pwd',
          ...parents.map((parent) => `-mkdir ${quoted(parent)}`),
          `put ${quoted(localPath)} ${quoted(`${folder}/${name}`)}`,
        ],
        seams,
        signal,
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

  async function bring(
    serverPath: string,
    into: string = tmpdir(),
    signal = options.signal,
  ): Promise<BroughtFile> {
    const remote = posix.isAbsolute(serverPath) ? serverPath : posix.join(cwd, serverPath)
    const name = posix.basename(remote)
    const folder = mkdtempSync(join(into, 'brocrew-server-file-'))
    const release = () => {
      try {
        rmSync(folder, { recursive: true, force: true })
      } catch {
        // A copy another program still holds (Windows) must not cost the call it was brought for.
      }
    }
    const path = join(folder, name)
    try {
      const result = await runSftp(host, [`get ${quoted(remote)} ${quoted(path)}`], seams, signal)
      if (result.code !== 0) throw new Error(whyNot(result))
    } catch (error) {
      release()
      const why = (error as Error).message
      throw new Error(
        IT_IS_A_FOLDER.test(why)
          ? `${remote} is a folder, and only single files can be copied from a server. Pack it into one file, such as a .zip, and name that.`
          : `Could not copy ${remote} from the server: ${why}`,
        { cause: error },
      )
    }
    return { path, release }
  }

  async function folderStep<T>(
    request: object,
    signal: AbortSignal | null | undefined = options.signal,
  ): Promise<T> {
    const report = await runSsh(host, folderCommand(connection), seams, {
      stdin: Buffer.from(JSON.stringify(request)),
      signal: signal ?? undefined,
    })
    if (report.code !== 0) {
      const reason = whyNot(report)
      throw new Error(
        reason.startsWith('usage: server.mjs')
          ? 'Update BroCrew on this server to copy folders.'
          : reason || 'The server did not finish copying the folder.',
      )
    }
    return JSON.parse(lastLineOf(report.stdout)) as T
  }

  const folderStages = join(
    options.folderLocations?.staging ?? join(tmpdir(), 'brocrew-folder-transfers'),
    createHash('sha256')
      .update(JSON.stringify([host, connection]))
      .digest('hex'),
  )

  async function clearStage(
    staging: string,
    id: string,
    direction: TransferDirection,
    received: string | undefined,
  ) {
    if (direction === 'download' && received !== undefined) await clearUnpackedFolder(received, id)
    // Remove the bytes even if the server is unreachable. Keep the empty directory as the receipt.
    for (const entry of await readdir(staging))
      await rm(join(staging, entry), { recursive: true, force: true })
    await folderStep({ op: 'release', id, direction }, null)
    await rmdir(staging)
  }

  async function withFolderStage<T>(
    direction: TransferDirection,
    copy: (id: string, staging: string) => Promise<T>,
    received = options.folderLocations?.received,
  ): Promise<T> {
    await mkdir(folderStages, { recursive: true, mode: 0o700 })
    for (const existing of await readdir(folderStages, { withFileTypes: true })) {
      const match = /^(upload|download)-([a-f0-9]{32})$/u.exec(existing.name)
      if (!existing.isDirectory() || match === null) continue
      const staging = join(folderStages, existing.name)
      if (activeFolderStages.has(staging)) continue
      await clearStage(staging, match[2]!, match[1] as TransferDirection, received).catch(() => {})
    }

    const id = randomBytes(16).toString('hex')
    const staging = join(folderStages, `${direction}-${id}`)
    activeFolderStages.add(staging)
    try {
      // The receipt exists before any bytes are written here or on the server.
      await mkdir(staging, { mode: 0o700 })
      try {
        return await copy(id, staging)
      } finally {
        await clearStage(staging, id, direction, received).catch(() => {})
      }
    } finally {
      activeFolderStages.delete(staging)
    }
  }

  function archiveLine(path: string): string {
    if (asALine(path) === '') throw new Error('The folder staging path cannot be copied over SFTP.')
    return quoted(path)
  }

  async function putFolder(source: string): Promise<FolderCopy> {
    try {
      return await withFolderStage('upload', async (id, staging) => {
        const local = join(staging, 'folder.tar')
        const skipped = await packFolder(source, local)
        const { archive } = await folderStep<{ archive: string }>({ op: 'reserve-upload', id })
        const result = await runSftp(
          host,
          [`put ${archiveLine(local)} ${archiveLine(archive)}`],
          seams,
          options.signal,
        )
        if (result.code !== 0) throw new Error(whyNot(result))
        const copy = await folderStep<FolderCopy>({ op: 'unpack', id, name: basename(source) })
        return { path: copy.path, omitted: together(skipped, copy.omitted) }
      })
    } catch (error) {
      throw new Error(folderCopyFailed((error as Error).message), { cause: error })
    }
  }

  const folderPath = (source: string) =>
    posix.isAbsolute(source) ? source : posix.join(cwd, source)
  const sizeOfFolder = (source: string) =>
    folderStep<FolderSize>({ op: 'size', source: folderPath(source) })

  async function bringFolder(source: string, into: string): Promise<FolderCopy> {
    return withFolderStage(
      'download',
      async (id, staging) => {
        const staged = await folderStep<{
          archive: string
          name: string
          omitted: OmittedEntries
        }>({ op: 'pack', source: folderPath(source), id })
        const archive = join(staging, 'folder.tar')
        const result = await runSftp(
          host,
          [`get ${archiveLine(staged.archive)} ${archiveLine(archive)}`],
          seams,
          options.signal,
        )
        if (result.code !== 0) throw new Error(whyNot(result))
        const copy = await unpackFolder(archive, into, staged.name, id)
        return { path: copy.path, omitted: together(staged.omitted, copy.omitted) }
      },
      into,
    )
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

  const notesOf = pluginToolNotes()

  /**
   * The files of a plugin call from an agent on the server. A file it names there, in an argument
   * the tool lists as naming files, is brought into that plugin's own `files` folder, where the
   * plugin takes an agent's files from, for the length of the call. A file the plugin saved in its
   * `downloads` folder is copied to the server, and the answer names the copy.
   */
  const pluginCalls: PluginCallFiles = {
    async given(route, tool, args, signal) {
      const home = options.pluginHome?.(route.pluginId)
      if (home === undefined) return { args, release() {} }
      const fields = (await notesOf(route)).get(tool)?.files ?? []
      const named = new Set<string>()
      for (const field of fields)
        for (const one of [args[field]].flat()) if (typeof one === 'string') named.add(one)
      if (named.size === 0) return { args, release() {} }
      const brought = new Map<string, BroughtFile>()
      const release = () => {
        for (const file of brought.values()) file.release()
      }
      try {
        for (const one of named) brought.set(one, await bring(one, join(home, 'files'), signal))
      } catch (error) {
        release()
        throw error
      }
      const copies = new Map([...brought].map(([there, here]) => [there, here.path]))
      const inside: Record<string, unknown> = { ...args }
      for (const field of fields) if (field in args) inside[field] = withCopies(args[field], copies)
      return { args: inside, release }
    },
    async returned(plugin, _tool, result, signal) {
      const home = options.pluginHome?.(plugin)
      if (home === undefined) return result
      let downloads: string
      try {
        downloads = realpathSync(join(home, 'downloads')) + sep
      } catch {
        return result
      }
      const saved = (path: string): boolean => {
        try {
          return realpathSync(path).startsWith(downloads) && statSync(path).isFile()
        } catch {
          return false
        }
      }
      const texts = (result.content ?? []).map((one) => {
        const item = one as { type?: unknown; text?: unknown } | null
        if (item?.type !== 'text' || typeof item.text !== 'string') return undefined
        try {
          return JSON.parse(item.text) as unknown
        } catch {
          return undefined
        }
      })
      const local = [...stringsIn([texts, result.structuredContent])].filter(saved)
      if (local.length === 0) return result
      const copies = new Map<string, string>()
      for (const one of local) copies.set(one, await put(one, signal))
      const names = (value: unknown) => [...stringsIn(value)].some((one) => copies.has(one))
      return {
        ...result,
        ...(result.content && {
          content: result.content.map((one, index) =>
            // Only the words that name a copied file are written again, each value whole.
            names(texts[index])
              ? { ...(one as object), text: JSON.stringify(withCopies(texts[index], copies)) }
              : one,
          ),
        }),
        ...('structuredContent' in result && {
          structuredContent: withCopies(result.structuredContent, copies),
        }),
      } satisfies PluginCallResult
    },
  }

  return { put, bring, putFolder, bringFolder, sizeOfFolder, aroundToolCall, pluginCalls }
}

export interface FolderCopy {
  readonly path: string
  readonly omitted: OmittedEntries
}

function together(first: OmittedEntries, second: OmittedEntries): OmittedEntries {
  return { count: first.count + second.count, names: [...first.names, ...second.names].slice(0, 3) }
}

export function skippedFolderEntries({ count, names }: OmittedEntries): string | undefined {
  if (count === 0) return undefined
  const shown = names.map((name) => JSON.stringify(name)).join(', ')
  return `Skipped ${count} ${count === 1 ? 'entry' : 'entries'} while copying: ${shown}${count > names.length ? ', and others' : ''}.`
}

/** The copies a conversation on a server hands its program, in place of the files' paths here. */
export function handedOnTheServer(
  files: Pick<ReturnType<typeof serverFiles>, 'put' | 'putFolder'>,
): HandedOnTheServer {
  return {
    async copy(handed) {
      const copied = []
      for (const one of handed) {
        if (one.kind === 'file') {
          copied.push({ path: await files.put(one.path) })
        } else {
          const copy = await files.putFolder(one.path)
          const warning = skippedFolderEntries(copy.omitted)
          copied.push({ path: copy.path, ...(warning === undefined ? {} : { warning }) })
        }
      }
      return copied
    },
  }
}
