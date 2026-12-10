import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import { basename, join } from 'node:path'
import { isPlainRecord } from '@brobot2/runtime/wire-values'
import {
  EMPTY,
  merge,
  type Discovery,
  type DiscoveredSession,
  type SkippedSession,
  type ProviderDescription,
} from '../../adopt/discovery-types'
/**
 * The cwd is read from inside the file: `claudeProjectDirName` maps every non-alphanumeric
 * character to `-`, so the folder name cannot be mapped back to a cwd.
 */
function discoverClaudeSessions(home: string, profileId: string): Discovery {
  const projects = join(home, 'projects')
  if (!existsSync(projects)) return EMPTY

  return merge(
    ...readdirSync(projects, { withFileTypes: true })
      .filter((entry) => isDirectory(join(projects, entry.name), entry))
      .map((entry) => discoverClaudeProject(join(projects, entry.name), profileId)),
  )
}

function discoverClaudeProject(dir: string, profileId: string): Discovery {
  const found: DiscoveredSession[] = []
  const skipped: SkippedSession[] = []

  for (const file of readdirSync(dir).filter((name) => name.endsWith('.jsonl'))) {
    const path = join(dir, file)
    const sessionId = basename(file, '.jsonl')
    const skip = (reason: string): void => void skipped.push({ provider: 'claude', path, reason })

    let header: ClaudeHeader
    try {
      header = readClaudeHeader(path)
    } catch (cause) {
      skip(`could not be read: ${cause instanceof Error ? cause.message : String(cause)}`)
      continue
    }

    if (header.cwd === null) {
      skip('no record in it names a working directory, and resume needs one to find the session')
      continue
    }
    if (header.sessionId !== null && header.sessionId !== sessionId) {
      skip(`the file is named ${sessionId} but its records name ${header.sessionId}`)
      continue
    }

    const stat = statSync(path)
    found.push({
      provider: 'claude',
      sessionId,
      cwd: header.cwd,
      profileId,
      updatedAt: stat.mtimeMs,
      // Birth time stands in for the session start; it can read 0, hence the mtime fallback.
      createdAt: stat.birthtimeMs || stat.mtimeMs,
      path,
    })
  }

  return { found, skipped }
}

/** Dirent.isDirectory() is false for a symlink, so a linked project folder is stat'ed. */
function isDirectory(
  path: string,
  entry: { isDirectory(): boolean; isSymbolicLink(): boolean },
): boolean {
  if (entry.isDirectory()) return true
  if (!entry.isSymbolicLink()) return false
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

interface ClaudeHeader {
  cwd: string | null
  sessionId: string | null
}

/** Bytes to scan for a working directory before giving up on the file. */
const HEADER_BUDGET_BYTES = 1024 * 1024

/**
 * Reads in chunks and stops at the first record with a non-empty cwd; transcripts can be huge.
 */
function readClaudeHeader(path: string): ClaudeHeader {
  const fd = openSync(path, 'r')
  try {
    const chunk = Buffer.alloc(64 * 1024)
    // A cwd can contain any character, and a multi-byte one straddling a chunk boundary would
    // decode to garbage — the decoder holds the partial sequence until the rest arrives.
    const decoder = new StringDecoder('utf8')
    let pending = ''
    let sessionId: string | null = null
    let consumed = 0

    for (;;) {
      const read = readSync(fd, chunk, 0, chunk.length, null)
      const end = read === 0 || consumed >= HEADER_BUDGET_BYTES
      consumed += read
      pending += end ? decoder.end() : decoder.write(chunk.subarray(0, read))

      const lines = pending.split('\n')
      // Hold back the trailing piece: before the last read it may be a partial line.
      pending = end ? '' : (lines.pop() ?? '')

      for (const line of lines) {
        if (line.trim() === '') continue
        let record: unknown
        try {
          record = JSON.parse(line)
        } catch {
          continue // one unreadable line is not a broken transcript
        }
        if (!isPlainRecord(record)) continue // nor is one line that parses but is no record
        const said = record['sessionId']
        if (typeof said === 'string' && sessionId === null) sessionId = said
        const cwd = record['cwd']
        if (typeof cwd === 'string' && cwd !== '') return { cwd, sessionId: sessionId ?? null }
      }

      if (end) return { cwd: null, sessionId }
    }
  } finally {
    closeSync(fd)
  }
}

/** The shape of the SDK call we use, named here so a test can stand in for it without the SDK. */
export type ListClaudeSessions = () => Promise<
  { sessionId: string; summary?: string; customTitle?: string; firstPrompt?: string }[]
>

/**
 * Captions for sessions in the user's own Claude home, keyed by session id. listSessions() takes no
 * home option and uses CLAUDE_CONFIG_DIR or ~/.claude, so per-profile homes do not appear.
 * A failure loses only captions; the sessions come from the filesystem scan.
 */
export async function claudeHomeDescriptions(
  listSessions?: ListClaudeSessions,
): Promise<Map<string, ProviderDescription>> {
  const described = new Map<string, ProviderDescription>()
  try {
    const list = listSessions ?? (await import('@anthropic-ai/claude-agent-sdk')).listSessions
    for (const session of await list()) {
      described.set(session.sessionId, {
        // The user's own title (customTitle) wins over the SDK's derived summary.
        title: session.customTitle ?? session.summary ?? '',
        preview: session.firstPrompt ?? '',
      })
    }
  } catch {
    return described
  }
  return described
}

export const discovery = {
  discover: discoverClaudeSessions,
  userHome,
  descriptions: claudeHomeDescriptions,
}

function userHome(env: NodeJS.ProcessEnv, defaultHome: () => string): string {
  const override = env['CLAUDE_CONFIG_DIR']
  return typeof override === 'string' && override !== '' ? override : join(defaultHome(), '.claude')
}
