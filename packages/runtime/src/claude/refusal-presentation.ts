import { providerRefusalSchema } from '../provider-refusal'

export const needsNewerClaudeCode = (model: string): string => `${model} needs newer Claude Code.`

/** Current words for a recognized Claude refusal; the diagnostic stays on the original event. */
export function refusalForDisplay(value: unknown): string | null {
  const read = providerRefusalSchema.safeParse(value)
  if (!read.success) return null
  const refusal = read.data
  switch (refusal.is) {
    case 'model-needs-a-newer-cli':
      return needsNewerClaudeCode(refusal.model)
    case 'reply-cut-at-its-output-limit':
      return `The reply was cut off at its output limit of ${refusal.limit} tokens.`
  }
}
