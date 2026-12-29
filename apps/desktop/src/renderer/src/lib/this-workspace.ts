import { ref } from 'vue'
import type { WorkspacesClient } from '../../../shared/workspaces'

/** This workspace's name since it was renamed here; the app says its name only as it starts. */
export const renamedTo = ref<string | null>(null)

/** Renames the workspace this window is in, and answers the name as the app kept it. */
export async function renameThisWorkspace(
  workspaces: WorkspacesClient,
  path: string,
  name: string,
): Promise<{ done: true; name: string } | { done: false; refusal: string }> {
  const renamed = await workspaces.rename({ path, name })
  if (!renamed.done) return renamed
  const rows = await workspaces.list().catch(() => [])
  renamedTo.value = rows.find(({ isThisOne }) => isThisOne)?.name ?? name
  return { done: true, name: renamedTo.value }
}
