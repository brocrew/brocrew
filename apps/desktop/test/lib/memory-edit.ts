import {
  correctMemoryEntry,
  removeMemoryEntry,
  type AgentMemoryInputs,
  type MemoryFileResult,
  type MemoryWriteSeams,
} from '../../src/main/runtime/agent-memory'
import type { MemoryEditAct } from '../../src/shared/agent-memory'
import type { Provider } from '@brobot2/shared'

/** One edit through the file writers the memory service uses. */
export async function editMemory(
  edit: AgentMemoryInputs & {
    readonly provider: Provider
    readonly entry: string
    readonly act: MemoryEditAct
    readonly text: string
  },
  seams: MemoryWriteSeams = {},
): Promise<MemoryFileResult> {
  const selection = { ...edit, check: () => {} }
  return edit.act === 'removed'
    ? removeMemoryEntry(selection, seams)
    : correctMemoryEntry(selection, seams)
}
