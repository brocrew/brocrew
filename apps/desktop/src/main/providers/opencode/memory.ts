import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { AGENT_MEMORY_NOTES_SHOWN } from '../../../shared/instruction-limits'
import type { AgentMemoryStoreRead } from '../../../shared/instruction-types'
import { byName, memoryDirNames, readMemoryStore, realPath } from '../instruction-io'
import { createMemoryPolicy } from '../memory-policy'

/** BroCrew's own memory for an agent: OpenCode keeps none of its own. */
export const MEMORY_INDEX = 'MEMORY.md'
export const memoryDir = (home: string): string => join(home, 'memory')
const isNote = (name: string): boolean => name.endsWith('.md') && name !== MEMORY_INDEX

function listNotes(folder: string) {
  const listed = memoryDirNames(folder)
  return { names: listed.names.filter(isNote), refused: listed.refused }
}

const index = (home: string, realHome: string) => ({
  path: join(memoryDir(home), MEMORY_INDEX),
  derived: join(memoryDir(realHome), MEMORY_INDEX),
  kind: 'agent-memory' as const,
  reach: 'prompt' as const,
})

export function readOpencodeMemory(home: string): AgentMemoryStoreRead & { notes: number } {
  const dir = memoryDir(home)
  const realDir = memoryDir(realPath(home))
  const notes = listNotes(dir)
  const read = readMemoryStore([
    index(home, realPath(home)),
    ...notes.names.slice(0, AGENT_MEMORY_NOTES_SHOWN).map((name) => ({
      path: join(dir, name),
      derived: join(realDir, name),
      kind: 'agent-memory-note' as const,
      reach: 'on-request' as const,
    })),
  ])
  if (notes.refused !== null && !read.refused.some((row) => row.path === notes.refused?.path))
    read.refused.push(notes.refused)
  return { ...read, dir: existsSync(dir) ? dir : null, notes: notes.names.length }
}

export const memory = createMemoryPolicy(readOpencodeMemory, {
  editableFolders: (home) => [memoryDir(home)],
  entryOrigin: () => 'an-agent',
  root: memoryDir,
  fixed: (home, realHome) => [index(home, realHome)],
  notesFolder: memoryDir,
  listNotes,
  notesOrder: byName,
  listedKind: 'agent-memory-note',
  acceptsNote: isNote,
  noteDirectory: memoryDir,
})
