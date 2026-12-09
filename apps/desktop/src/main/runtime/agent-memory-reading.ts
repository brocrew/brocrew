/** What an agent has written down, under every provider's home, and which of its files may be amended. */
import { isInside as within } from '@brobot2/shared/paths'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { SUPPORTED_PROVIDERS, type Provider } from '@brobot2/shared'
import { providerKnowledge } from '../providers/index'
import type {
  AgentMemoryEntry,
  AgentMemoryStore,
  MemoryStoreState,
} from '../../shared/agent-memory'
import {
  memoryStoreCounts,
  readAgentMemoryPage,
  realPath,
  type AgentMemoryStoreRead,
} from './instructions'

const STORE_READER = Object.fromEntries(
  SUPPORTED_PROVIDERS.map((provider) => [provider, providerKnowledge[provider].memory.readStore]),
) as Readonly<Record<Provider, (providerHome: string) => AgentMemoryStoreRead>>

/** Report order follows SUPPORTED_PROVIDERS. */
export const PROVIDERS = Object.keys(STORE_READER) as readonly Provider[]

/** What a caller must hand this module so it never has to spell a path scheme of its own. */
export interface AgentMemoryInputs {
  readonly profileId: string
  /** The host's providerHomePath, so the home layout under userData is spelled in one place. */
  readonly homeOf: (provider: Provider) => string
  /** `null` makes every entry unamendable: without a root, containment cannot be checked. */
  readonly homesRoot: string | null
}

/** What {@link readAgentMemory} answers — the stores, and the moment the walk was asked for. */
export interface AgentMemoryStoresRead {
  readonly stores: readonly AgentMemoryStore[]
  readonly readAt: number
}

/**
 * Reads every provider's store, not only the configured one: an identity can change
 * provider and the old home keeps its notes.
 */
export function readAgentMemory(inputs: AgentMemoryInputs): AgentMemoryStoresRead {
  const readAt = Date.now()
  const stores = PROVIDERS.map((provider) => storeFor(provider, inputs, rootsOf(inputs)))
  return { stores, readAt }
}

/**
 * One page of each provider's store: fixed files on the first page, then topic files or
 * notes after `after`.
 */
export function readAgentMemoryPaged(
  inputs: AgentMemoryInputs,
  page: { readonly after: string | null; readonly limit: number },
): AgentMemoryStoresRead {
  const readAt = Date.now()
  const root = rootsOf(inputs)
  const stores = PROVIDERS.map((provider): AgentMemoryStore => {
    const home = inputs.homeOf(provider)
    if (!existsSync(home)) {
      return {
        provider,
        state: 'no-home',
        dir: null,
        entries: [],
        refused: [],
        total: 0,
        nextAfter: null,
      }
    }
    const paged = readAgentMemoryPage(provider, home, page.after, page.limit)
    const entries: AgentMemoryEntry[] = paged.memory.map((item) => ({
      ...item,
      amendable: amendable(item.path, item.link, root),
    }))
    const state = stateOf(entries, paged)
    // A page past the end of a store that holds entries is not "nothing written".
    const pastTheEnd = paged.pastTheEnd && paged.total > 0
    return {
      provider,
      state: state === 'nothing-written' && pastTheEnd ? 'past-the-last-page' : state,
      dir: paged.dir,
      entries,
      refused: paged.refused,
      total: paged.total,
      nextAfter: paged.nextAfter,
    }
  })
  return { stores, readAt }
}

/** Both spellings: amendable checks the derived path lexically and the opened file's real path. */
function rootsOf(inputs: AgentMemoryInputs): ManagedRoot | null {
  if (inputs.homesRoot === null) return null
  return { lexical: resolve(inputs.homesRoot), real: realPath(inputs.homesRoot) }
}

interface ManagedRoot {
  readonly lexical: string
  readonly real: string
}

function storeFor(
  provider: Provider,
  inputs: AgentMemoryInputs,
  root: ManagedRoot | null,
): AgentMemoryStore {
  const home = inputs.homeOf(provider)
  // The home, not the memory directory: a home with no memory yet is not `no-home`.
  // existsSync follows links, so a dangling home counts as missing.
  if (!existsSync(home)) {
    return { provider, state: 'no-home', dir: null, entries: [], refused: [] }
  }
  const read = STORE_READER[provider](home)
  const entries: AgentMemoryEntry[] = read.memory.map((item) => ({
    ...item,
    amendable: amendable(item.path, item.link, root),
  }))
  const { total, nextAfter } = memoryStoreCounts(provider, home)
  return {
    provider,
    state: stateOf(entries, read),
    dir: read.dir,
    entries,
    refused: read.refused,
    total,
    nextAfter,
  }
}

/**
 * `unreadable` is checked before `nothing-written`, so a store whose every file was
 * refused does not show as empty.
 */
function stateOf(
  entries: readonly AgentMemoryEntry[],
  read: AgentMemoryStoreRead,
): MemoryStoreState {
  if (entries.length > 0) return 'read'
  if (read.refused.length > 0) return 'unreadable'
  return 'nothing-written'
}

/**
 * Two checks: the derived path must be lexically under the managed root, and the file
 * actually read (`link ?? path`) must be really under it, which catches a symlink out of
 * the managed homes. realPath uses the filesystem's spelling on both sides.
 */
function amendable(path: string, link: string | undefined, root: ManagedRoot | null): boolean {
  if (root === null) return false
  if (!within(root.lexical, resolve(path))) return false
  return within(root.real, realPath(link ?? path))
}
