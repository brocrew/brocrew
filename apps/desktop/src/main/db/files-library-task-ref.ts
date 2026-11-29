import type { FilesLibraryQuery, LibraryTaskRef } from '../../shared/files-library'

type NamedTask = { readonly label: string; readonly title: string | null }

export const clip = (text: string): string => text.slice(0, 512)
export const scopeTaskOf = (
  query: FilesLibraryQuery,
  task: (id: string) => NamedTask,
): LibraryTaskRef =>
  query.scope.type === 'task' ? taskRef(query.scope.id, task(query.scope.id)) : null
export const taskRef = (id: string, task: NamedTask): LibraryTaskRef => ({
  id,
  label: clip(task.label),
  title: task.title === null ? null : clip(task.title),
})
