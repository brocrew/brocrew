import type { KeptRulePolicy, ProviderAuthPolicy } from '@brobot2/runtime/provider-module'
import type { InstructionPolicy } from './knowledge-policy'
import type { MemoryPolicy } from './memory-policy'
import type { SkillPolicy } from './skill-policy'
import type { SnapshotPolicy } from './snapshot-policy'
import type { ProviderDefinition } from './transcript-policy'

export interface ProviderKnowledge {
  readonly instructions: InstructionPolicy
  readonly memory: MemoryPolicy
  readonly snapshot: SnapshotPolicy
  readonly keptRules: KeptRulePolicy
  readonly skills: SkillPolicy
}

/**
 * Everything the app knows about a provider without building anything. Each adapter keeps one such
 * object; the registry's tables and the adapter's bound module read it.
 */
export interface ProviderFacts extends ProviderDefinition, ProviderKnowledge {
  readonly authPolicy: ProviderAuthPolicy
}

/** The facts a bound module carries, as the same objects. */
export function moduleFacts(facts: ProviderFacts) {
  const { authPolicy, transcripts, discovery, instructions, memory, snapshot, skills, keptRules } =
    facts
  return {
    authPolicy,
    transcripts,
    discovery,
    instructions,
    memory,
    snapshot,
    skills,
    keptRules,
  }
}
