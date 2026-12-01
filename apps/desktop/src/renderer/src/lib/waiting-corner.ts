import type { InjectionKey, Ref } from 'vue'
import type { AgentIdentities } from '../../../shared/runtime-ipc'
import type { AttentionDecision, AttentionRequest } from './attention'

export const WAITING_CORNER: InjectionKey<{
  total: Readonly<Ref<number>>
  requests: Readonly<Ref<AttentionRequest[]>>
  clock: Readonly<Ref<number>>
  agents: Readonly<Ref<AgentIdentities | null>>
  decide: (request: AttentionRequest, decision: AttentionDecision) => void
  openRequest: (request: AttentionRequest) => void
  openAgent: (slug: string) => void
}> = Symbol('waiting-corner')
