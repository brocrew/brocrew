/** What an agent has written down, under every provider's home, and which of its files may be amended. */
import { isInside as within } from '@brobot2/shared/paths'
import { existsSync, statSync } from 'node:fs'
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

/**
 * ⛔ **One reader per provider, as an exhaustive table** — the rail that makes a third provider a
 * COMPILE error rather than an empty popup.
 *
 * ⚑ **This is what `MEMORY_STORE_STATE` deliberately has no *we cannot read this provider* word
 * for.** A fifth state standing in the future would be a line no mutation can kill
 * (`a-line-no-mutation-can-kill-is-not-carrying-its-rule`), and the planted-future value it would
 * be is exactly the shape standing rule 12 warns about — *"standing in the future stops working
 * when the future arrives."* 🔴 A `Record<Provider, …>` cannot go short, so the question arrives
 * with the provider.
 *
 * ⚠️ **The values are `instructions.ts`' own functions**, not wrappers: a wrapper is a second place
 * for the store's shape to be decided.
 */
const STORE_READER = Object.fromEntries(
  SUPPORTED_PROVIDERS.map((provider) => [provider, providerKnowledge[provider].memory.readStore]),
) as Readonly<Record<Provider, (providerHome: string) => AgentMemoryStoreRead>>

/**
 * ⛔ **The order the stores are reported in** — derived from the reader table's own keys, never a
 * second list.
 *
 * ⚠️ **`Object.keys` is typed `string[]`**, so the cast is the one place this file admits the
 * language cannot express what the table already guarantees. ⚑ A `Provider` that is missing from
 * `STORE_READER` cannot compile, so a key that is here is a provider and a provider that exists is
 * a key.
 */
export const PROVIDERS = Object.keys(STORE_READER) as readonly Provider[]

/** What a caller must hand this module so it never has to spell a path scheme of its own. */
export interface AgentMemoryInputs {
  /** The identity, already folded by the caller — this module does no name folding. */
  readonly profileId: string
  /**
   * ⛔ **Where one provider's home for this profile WOULD be** — the host's own
   * `providerHomePath` seam, which is `deriveProviderHome` and touches nothing.
   *
   * ⚠️ **A seam rather than a join, for `RuntimeHostDeps.providerHomePath`'s own reason**: the
   * layout under `userData` is the app layer's business, and a module that learned to spell
   * `default/<profile>/<provider>` would be a second copy of it.
   */
  readonly homeOf: (provider: Provider) => string
  /**
   * ⛔ **The managed root every provider home lives under** — `<userData>/provider-homes`, or
   * `null` for a host that has no data directory of ours.
   *
   * 🔴 **`null` makes every entry unamendable rather than every entry amendable.** ⚠️ A host that
   * cannot say where the root is cannot check containment, and the direction that fails closed is
   * the one that refuses. ⛔ A default root guessed here would make every containment claim pass.
   */
  readonly homesRoot: string | null
}

/** What {@link readAgentMemory} answers — the stores, and the moment the walk was asked for. */
export interface AgentMemoryStoresRead {
  readonly stores: readonly AgentMemoryStore[]
  readonly readAt: number
}

/**
 * 🔴 **What this agent has written down, under every provider, right now.**
 *
 * ⛔ **Every provider, never only the configured one.** `setAgentProvider` has been able to move an
 * identity since `433`, and the home it moved away from still holds what the agent wrote there;
 * `AgentIdentity.provider` is also nullable, so a reading scoped to *the* provider would have to
 * invent an answer for *nobody has said*. ⚑ A store with nothing in it costs one `existsSync`.
 *
 * ⚠️ **`readAt` is stamped on the ASK, above the first syscall** —
 * `stamp-a-measurement-when-you-ask-not-when-it-answers`, and `readClaudeAgentMemory`'s own
 * `lookedAt` one layer down. ⛔ Taken at the end it would date a directory listing with the moment
 * the last file finished, and the only mistake an early stamp can make is telling a person their
 * edit might just have missed the look — the answer that sends somebody to look again.
 */
export function readAgentMemory(inputs: AgentMemoryInputs): AgentMemoryStoresRead {
  const readAt = Date.now()
  const stores = PROVIDERS.map((provider) => storeFor(provider, inputs, rootsOf(inputs)))
  return { stores, readAt }
}

/**
 * 🔴 **F093 · C8 b — one PAGE of what this agent has written down, under every provider** — the
 * agent-input popup's read of memory, past the launch readers' twenty files.
 *
 * ⚑ {@link readAgentMemory}'s walk, page by page: each store's fixed files on page one, then its topic
 * files or notes after the last one the page before went through ({@link readAgentMemoryPage}), with
 * each store's `total` and where its next page goes on from. ⚑ The same amendable check and the same
 * states.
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
      ...modified(item.path),
    }))
    const state = stateOf(entries, paged)
    // ⚑ A page asked past the last topic file or note of a store that holds some is not a store
    // nothing was written in. ⛔ Page one never is: an empty index there is nothing written.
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

function modified(path: string): { modifiedAt?: number } {
  const stats = statSync(path, { throwIfNoEntry: false })
  return stats === undefined ? {} : { modifiedAt: stats.mtimeMs }
}

/**
 * ⛔ **The managed root in both spellings, or `null` for a host that cannot name one.**
 *
 * ⚑ **Resolved ONCE for a whole walk**, not once per entry: `realPath` walks the filesystem, and
 * the root does not move between two providers of one reading. ⚠️ Both spellings, because the
 * lexical and the real spelling answer different arms of {@link amendable} and only one of them
 * costs a syscall.
 */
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
  // ⛔ **The HOME, not the memory directory** — `no-home` is *this agent has never run on this
  // provider* and only the home can say that. ⚠️ `existsSync` follows links, which is the right
  // answer here for the same reason it is in `readCodexAgentMemory`: a home pointed at another
  // disk is a home, and a dangling one is not.
  if (!existsSync(home)) {
    return { provider, state: 'no-home', dir: null, entries: [], refused: [] }
  }
  const read = STORE_READER[provider](home)
  const entries: AgentMemoryEntry[] = read.memory.map((item) => ({
    ...item,
    amendable: amendable(item.path, item.link, root),
    ...modified(item.path),
  }))
  // ⚑ **W4.177 — and, as a page would say it, how many there are and where the next page starts**:
  // this read lists the store's fixed files and its first topic files or notes, as page one does.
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
 * ⛔ **Which of the four launch-read words is true of this store** — and each is true of nothing
 * else. ⚑ The paged read adds a fifth, `past-the-last-page`, itself ({@link readAgentMemoryPaged}).
 *
 * ⚠️ **`unreadable` is asked BEFORE `nothing-written`**, and the order is the whole point: a store
 * whose every file was declined has an empty list, and answering *"hasn't written anything down
 * yet"* about it would be a wall of refusals rendering as an empty state, which the store states'
 * own argument, enforced here rather than left to a reader.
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
 * 🔒 **May a person change this entry — asked in TWO arms, both required** (`EXT-015` §5).
 *
 * ⛔ **The LEXICAL arm, on the path this app DERIVED, and it is answered with no syscall.** A store
 * file is inside the managed root by construction, so this arm is what catches a derivation that
 * stopped being one — `placeResource`'s own first arm.
 *
 * ⛔ **The REAL arm, on the bytes the reader actually opened, and it is what catches a SYMLINK.**
 * ⚑ `readMemoryStore` follows links deliberately and sets {@link InjectedInstruction.link} to where
 * it really went; a `memory/MEMORY.md -> ~/.claude/CLAUDE.md` passes the first arm and fails this
 * one. 🔴 **That case is the whole reason this function exists**: `EXT-015` §5 is *"never
 * `~/.claude` and never `~/.codex`"*, and following the link on a WRITE is exactly how this app
 * would reach one.
 *
 * ## ⚠️ Both sides are resolved by the same authority, which is the case half
 *
 * ⛔ **`realpath` does not canonicalise case** (`realpath-does-not-canonicalise-case`) and APFS is
 * case-insensitive, so a string compare between two spellings of one directory is not a containment
 * check. ⚑ {@link realPath} is `realpathSync.native` — the FILESYSTEM's own spelling — and both
 * sides go through it, which is `placeResource`'s *two answers from one authority*.
 *
 * ## ⛔ The missing-path policy, stated because `372` says every caller must state its own
 *
 * **A path this app cannot resolve is REFUSED.** ⚠️ {@link realPath} has no null to return: it
 * falls back to the lexical spelling, which then compares against a REAL root it cannot match, so
 * the answer is `false`. ⚑ That is the right direction for an allow-list of exactly one tree.
 */
function amendable(path: string, link: string | undefined, root: ManagedRoot | null): boolean {
  if (root === null) return false
  if (!within(root.lexical, resolve(path))) return false
  return within(root.real, realPath(link ?? path))
}
