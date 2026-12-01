import type { RuntimeHostDeps } from '../host-dependencies'
import type { ProcessMemory, RunningState } from '../../../shared/runtime-ipc'
import { NOT_LISTED_JUST_NOW } from '../process-listing'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { SessionSlot } from './session-slot'

/** What ProcessMemoryReads reaches in RuntimeHost, each read only when called. */
interface ProcessMemoryReadsHost {
  slots(): Map<string, SessionSlot>
  nameByItsWork(conversation: string): string
  runningStateOf(sessionId: string): RunningState
}

type ProcessMemoryReadsDeps = Pick<RuntimeHostDeps, 'readProcessMemory'>

/** Reading what the conversations' provider processes hold, and naming them. */
export class ProcessMemoryReads {
  constructor(
    private readonly readDeps: () => ProcessMemoryReadsDeps,
    private readonly host: ProcessMemoryReadsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): ProcessMemoryReadsDeps {
    return this.readDeps()
  }

  /**
   * ⚑ **Whose agent each of these processes is** — for the memory line that names the agents
   * holding the most (`memory-watch.ts`): a process that is a conversation's provider
   * ({@link SessionHandle.providerPid}) by what a sentence calls that conversation
   * ({@link nameByItsWork}). ⛔ **On no window wire and no toolset**, and asked only when that line
   * is written; it lists nothing — the pids are the line's own. ⚠️ A name that cannot be read is
   * left out, and the line says the process instead.
   */
  whoseAgentsAre(pids: readonly number[]): ReadonlyMap<number, string> {
    const wanted = new Set(pids)
    const named = new Map<number, string>()
    for (const [conversation, slot] of this.host.slots()) {
      const pid = slot.session?.handle.providerPid
      if (pid === undefined || !wanted.has(pid)) continue
      try {
        named.set(pid, this.host.nameByItsWork(conversation))
      } catch (error) {
        console.warn(`runtime host could not name ${conversation}: ${errorMessage(error)}`)
      }
    }
    return named
  }

  /** ⚑ **D-018 · {@link processMemory}'s one read** — the pids at this instant, then one `ps`. */
  async measureProcessMemory(): Promise<ProcessMemory> {
    const whose = new Map<number, string>()
    for (const [conversation, slot] of this.host.slots()) {
      if (this.host.runningStateOf(conversation) === 'not-running') continue
      const pid = slot.session?.handle.providerPid
      if (pid !== undefined) whose.set(pid, conversation)
    }
    const read = this.deps.readProcessMemory
    if (read === undefined || whose.size === 0) return { conversations: [] }
    let bytesOf: ReadonlyMap<number, number>
    try {
      bytesOf = await read([...whose.keys()])
    } catch (error) {
      // ⛔ No figure could be read, and that is the answer: an empty list alone would say that
      // none of these conversations runs.
      console.warn(`runtime host could not read its conversations' memory: ${errorMessage(error)}`)
      return { conversations: [], unmeasured: NOT_LISTED_JUST_NOW }
    }
    return {
      conversations: [...whose].flatMap(([pid, conversation]) => {
        const bytes = bytesOf.get(pid)
        return bytes === undefined ? [] : [{ conversation, bytes }]
      }),
    }
  }
}
