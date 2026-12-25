import { readonly, ref, shallowRef } from 'vue'
import type { AgentOwnFolder, StorageBridge, TrashReply } from '../../../shared/storage'

/** What became of the folders a person moved to the Trash. */
export interface FoldersMoved {
  readonly going: readonly AgentOwnFolder[]
  /** The answer, or why there is none. */
  readonly reply: TrashReply | { readonly failed: unknown }
}

/** Held outside the page: folders go on while a person looks at another one, and are told of after. */
const moving = ref(false)
const moved = shallowRef<FoldersMoved | null>(null)

export function useFoldersOnTheirWay(storage: Pick<StorageBridge, 'trashOwnFolders'>) {
  return {
    moving: readonly(moving),
    moved: readonly(moved),
    /** Takes the result, so that it is told once. */
    take(): FoldersMoved | null {
      const result = moved.value
      moved.value = null
      return result
    },
    async move(going: readonly AgentOwnFolder[]): Promise<void> {
      if (moving.value) return
      moving.value = true
      let reply: FoldersMoved['reply']
      try {
        reply = await storage.trashOwnFolders(going.map(({ id }) => id))
      } catch (failed) {
        reply = { failed }
      }
      moving.value = false
      moved.value = { going, reply }
    },
  }
}
