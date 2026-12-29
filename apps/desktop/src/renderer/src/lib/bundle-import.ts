import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import type { ClientApi } from '../../../shared/client-api'
import type { ImportedBundle } from '../../../shared/runtime-ipc'
import { readableError } from './session-record'

/**
 * What a restore did, in one sentence. The host says whether we had it already and whether the
 * file is newer than what we hold; that newer half is reported rather than taken in.
 */
export function restoredSays(result: ImportedBundle): string {
  if (!result.ok) return result.reason
  if (result.behind) return 'This file is newer than your copy. Nothing changed.'
  return result.already
    ? 'You already have this conversation.'
    : `Restored ${result.events} entries. Read only; can’t be resumed.`
}

export function useBundleImport(client: Pick<ClientApi, 'sessions'>, load: () => Promise<void>) {
  const bundlePath = ref('')
  const restoring = ref(false)
  const currentRestore = shallowRef<{ outcome: Ref<ImportedBundle | null> } | null>(null)
  const restored = computed(() => currentRestore.value?.outcome.value ?? null)
  function clearRestored(): void {
    currentRestore.value = null
  }

  // A path edit detaches the attempt, which can still finish and refresh the Library.
  watch(bundlePath, clearRestored, { flush: 'sync' })

  /**
   * ⛔ **Restore, then RE-READ the list** — for the same reason `checkHomes` does: what landed is the
   * store's to report. A surface that added its own row would be describing a conversation from the
   * file it just read instead of from the database that now holds it, and those are free to differ.
   */
  async function restoreBundle(): Promise<void> {
    const path = bundlePath.value.trim()
    if (path === '' || restoring.value) return
    restoring.value = true
    const outcome = ref<ImportedBundle | null>(null)
    currentRestore.value = { outcome }
    try {
      const result = await client.sessions.importBundleFile({ path })
      outcome.value = result
      // Only on success: a refusal changed nothing, and re-reading two thousand rows to prove it
      // would be work with no answer in it.
      if (result.ok) await load()
    } catch (error) {
      // The command itself failed — a store error, not a file the person chose. Said in the same
      // place as every other outcome, so there is no path where the button appears to do nothing.
      outcome.value = { ok: false, reason: readableError(error) }
    } finally {
      restoring.value = false
    }
  }

  return { bundlePath, restoring, restored, restoreBundle, clearRestored }
}
