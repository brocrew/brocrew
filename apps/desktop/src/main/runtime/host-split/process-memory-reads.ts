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
      console.warn(`runtime host could not read its conversations' memory: ${errorMessage(error)}`)
      return { conversations: [], unmeasured: NOT_LISTED_JUST_NOW }
    }
    return {
      conversations: [...whose].flatMap(([pid, conversation]) => {
        const bytes = bytesOf.get(pid)
        const currentPid = this.host.slots().get(conversation)?.session?.handle.providerPid
        if (
          bytes === undefined ||
          currentPid !== pid ||
          this.host.runningStateOf(conversation) === 'not-running'
        )
          return []
        return [{ conversation, bytes }]
      }),
    }
  }
}
