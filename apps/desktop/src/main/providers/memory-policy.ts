import type { MemoryPolicy as PortablePolicy } from '@brobot2/runtime/provider-module'
import type { DesktopProviderValues } from './desktop-values'
import type { InjectedInstruction, RefusedInstruction } from '../../shared/instruction-contracts'
import { existsSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

import type { MemoryStoreLayout } from '@brobot2/runtime/provider-module'
import type { AgentMemoryPage, MemoryCandidate } from '../../shared/instruction-types'
import {
  AGENT_MEMORY_NOTES_SHOWN,
  AGENT_MEMORY_TOTAL_CAP,
  MEMORY_PAGE_MOST,
} from '../../shared/instruction-limits'
import { readMemoryStore, realPath, safeStat, sizeOnDisk } from './instruction-io'

interface MemoryLayout {
  editableFolders(home: string): readonly string[]
  entryOrigin(
    kind: InjectedInstruction['kind'],
  ): import('../../shared/what-this-agent-was-given').GivenOrigin
  root(home: string): string
  fixed(home: string, realHome: string): MemoryCandidate[]
  notesFolder(home: string): string
  listNotes(folder: string): { names: string[]; refused: RefusedInstruction | null }
  /** The order {@link listNotes} lists names in, so a page can start after a name gone since. */
  notesOrder(a: string, b: string): number
  readonly listedKind: 'agent-memory-topic' | 'agent-memory-note'
  acceptsNote(name: string): boolean
  noteDirectory(home: string): string | null
}
export type MemoryPolicy = PortablePolicy<DesktopProviderValues>

/** Bounded paging and selection over the provider's own candidates, without reading at binding. */
export function createMemoryPolicy(
  readStore: MemoryPolicy['readStore'],
  source: MemoryLayout,
): MemoryPolicy {
  const layout: MemoryStoreLayout = {
    editableFolders: (home) =>
      source.editableFolders(home).filter((folder) => safeStat(folder)?.isDirectory() === true),
    fixedFiles: (home) => source.fixed(home, home).map((file) => file.path),
    notesFolder: source.notesFolder,
    listNotes: source.listNotes,
    acceptsNote: source.acceptsNote,
  }
  /** One page from where `start` places it in this read's own listing; `-1` is past the end. */
  const readFrom = (
    providerHome: string,
    limit: number,
    start: (names: readonly string[]) => { readonly at: number; readonly pageOne: boolean },
  ): AgentMemoryPage => {
    const realHome = realPath(providerHome)
    const dir = source.root(providerHome)
    const fixed = source.fixed(providerHome, realHome)
    const listDir = source.notesFolder(providerHome)
    const realListDir = source.notesFolder(realHome)
    const listing = source.listNotes(listDir)
    const listedKind = source.listedKind
    const { at, pageOne } = start(listing.names)
    const from = at < 0 ? listing.names.length : at
    const most = Number.isFinite(limit)
      ? Math.min(MEMORY_PAGE_MOST, Math.max(1, Math.floor(limit)))
      : AGENT_MEMORY_NOTES_SHOWN
    const onThePage = pageOne ? fixed : []
    let budget =
      AGENT_MEMORY_TOTAL_CAP - onThePage.reduce((spent, file) => spent + sizeOnDisk(file.path), 0)
    const taken: string[] = []
    for (const name of listing.names.slice(from, from + most)) {
      const cost = sizeOnDisk(join(listDir, name))
      if (taken.length > 0 && cost > budget) break
      budget -= cost
      taken.push(name)
    }
    const read = readMemoryStore([
      ...onThePage,
      ...taken.map((name) => ({
        path: join(listDir, name),
        derived: join(realListDir, name),
        kind: listedKind,
        reach: 'on-request' as const,
      })),
    ])
    const listingRefused = listing.refused
    if (listingRefused !== null && !read.refused.some((row) => row.path === listingRefused.path))
      read.refused.push(listingRefused)
    const last = taken.at(-1)
    return {
      ...read,
      dir: existsSync(dir) ? dir : null,
      total: fixed.filter((file) => existsSync(file.path)).length + listing.names.length,
      nextAfter: last !== undefined && from + taken.length < listing.names.length ? last : null,
      pastTheEnd: !pageOne && from >= listing.names.length,
      firstListed: listing.names.slice(0, AGENT_MEMORY_NOTES_SHOWN),
    }
  }
  // The page goes on after the last name the page before went through, so a file removed or added
  // since moves nothing.
  const readPage = (providerHome: string, after: string | null, limit: number): AgentMemoryPage =>
    readFrom(providerHome, limit, (names) =>
      after === null
        ? { at: 0, pageOne: true }
        : { at: names.findIndex((name) => source.notesOrder(name, after) > 0), pageOne: false },
    )
  return {
    listRevisions(home) {
      const folder = layout.notesFolder(home)
      const listed = source.listNotes(folder)
      if (listed.refused !== null) return null
      const files = [
        ...layout.fixedFiles(home).map((path) => ({ id: basename(path), path })),
        ...listed.names.map((name) => ({ id: `notes/${name}`, path: join(folder, name) })),
      ]
      try {
        return files.flatMap(({ id, path }) => {
          const stat = statSync(path, { bigint: true, throwIfNoEntry: false })
          if (!stat?.isFile()) return []
          const revision = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
          return [{ id, path, revision }]
        })
      } catch {
        return null
      }
    },
    readStore,
    layout,
    readPage,
    noteDirectory: source.noteDirectory,
    entryOrigin: source.entryOrigin,
    counts(providerHome) {
      const fixed = layout.fixedFiles(providerHome)
      const names = source.listNotes(source.notesFolder(providerHome)).names
      return {
        total: fixed.filter((path) => existsSync(path)).length + names.length,
        nextAfter:
          names.length > AGENT_MEMORY_NOTES_SHOWN
            ? (names.at(AGENT_MEMORY_NOTES_SHOWN - 1) ?? null)
            : null,
      }
    },
    select(providerHome, entry) {
      const fixed = layout.fixedFiles(providerHome)
      if (fixed.includes(entry))
        return readPage(providerHome, null, 1).memory.find((item) => item.path === entry)
      const folder = layout.notesFolder(providerHome)
      // The entry is found by its own name in the read's listing; the first one is read on page one.
      return readFrom(providerHome, 1, (names) => {
        const at = names.findIndex((name) => join(folder, name) === entry)
        return { at, pageOne: at === 0 }
      }).memory.find((item) => item.path === entry)
    },
  }
}
