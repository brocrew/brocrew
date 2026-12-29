import { agentNamer, type AgentIdentityName } from './runtime-ipc'

const NAMES = new Intl.Collator('en', { sensitivity: 'base' })

/** Whether two names are the same, however their capitals and accents are written. */
export const sameName = (one: string, other: string): boolean => NAMES.compare(one, other) === 0

/** The agent with this slug, or else each one that goes by this name, written with or without its accents. */
export function agentsCalled<One extends AgentIdentityName>(
  called: string,
  identities: readonly One[],
): readonly One[] {
  const bySlug = identities.filter(({ slug }) => slug === called.toLowerCase())
  if (bySlug.length > 0) return bySlug
  const nameOf = agentNamer(identities)
  return identities.filter(({ slug }) => sameName(nameOf(slug), called))
}
