import type { DocumentForm, ResourceRole } from './documents'

export type WorkFileGroup = 'brief' | 'result' | 'attachments' | 'working'

export function workFileGroup(
  file: { readonly role: ResourceRole; readonly form: DocumentForm | null },
  returned: boolean | null,
): WorkFileGroup | null {
  if (file.role === 'made' && returned === null) return null
  if (file.role === 'made' && !returned) return 'working'
  return file.form === 'markdown' || file.form === 'page'
    ? file.role === 'input'
      ? 'brief'
      : 'result'
    : 'attachments'
}
