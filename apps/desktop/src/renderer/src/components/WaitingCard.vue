<script lang="ts">
import type { AttentionRequest } from '../lib/attention'
import type { providersNotChosenIn } from '../lib/agent-store'

/**
 * One card Waiting on you draws: which component draws it (`from`), its key, and when it began
 * waiting (`null` when no clock was kept).
 */
export type WaitingCardEntry = { readonly key: string; readonly at: number | null } & (
  | { readonly from: 'live'; readonly request: AttentionRequest }
  | { readonly from: 'not-chosen'; readonly agent: ReturnType<typeof providersNotChosenIn>[number] }
  | {
      readonly from:
        'persons' | 'ask' | 'server' | 'todo' | 'incidents' | 'recoveries' | 'stalled' | 'stopped'
    }
)
</script>

<script setup lang="ts">
import type { AgentIdentities } from '../../../shared/runtime-ipc'
import type { AttentionDecision } from '../lib/attention'
import type { WaitingList } from '../lib/lists-behind'
import AttentionQueue from './AttentionQueue.vue'
import InstructionAsks from './InstructionAsks.vue'
import McpServerRequests from './McpServerRequests.vue'
import PersonsQueue from './PersonsQueue.vue'
import WaitingProviderChoice from './WaitingProviderChoice.vue'
import WorkWaits from './WorkWaits.vue'

defineProps<{
  one: WaitingCardEntry
  /** The list the card is in; a person's decision draws as a question or an approval by it. */
  list: WaitingList
  clock: number
  agents: AgentIdentities | null
}>()
const emit = defineEmits<{
  decide: [request: AttentionRequest, decision: AttentionDecision]
  openRequest: [request: AttentionRequest]
  openAgent: [profileSlug: string]
}>()
</script>

<template>
  <AttentionQueue
    v-if="one.from === 'live'"
    :requests="[one.request]"
    :now="clock"
    @decide="(request, decision) => emit('decide', request, decision)"
    @open="(request) => emit('openRequest', request)"
  />
  <PersonsQueue
    v-else-if="one.from === 'persons'"
    :part="list === 'approvals' ? 'approvals' : 'questions'"
    :only="one.key"
  />
  <PersonsQueue
    v-else-if="one.from === 'stalled' || one.from === 'stopped'"
    part="work"
    :only="one.key"
  />
  <InstructionAsks v-else-if="one.from === 'ask'" :only="one.key" />
  <McpServerRequests v-else-if="one.from === 'server'" :only="one.key" />
  <WorkWaits v-else-if="one.from === 'todo'" part="todos" :only="one.key" />
  <WorkWaits
    v-else-if="one.from === 'incidents' || one.from === 'recoveries'"
    :part="one.from"
    :only="one.key"
  />
  <WaitingProviderChoice
    v-else-if="one.from === 'not-chosen'"
    :agent="one.agent"
    :identities="agents"
    @open="(slug) => emit('openAgent', slug)"
  />
</template>
