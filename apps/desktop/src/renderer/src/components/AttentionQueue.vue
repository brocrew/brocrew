<script setup lang="ts">
import CardJumpButton from './CardJumpButton.vue'
import { agoWords } from '../lib/clock'
import type { PermissionDecision, UserInputResponse } from '../../../shared/runtime-ipc'
import {
  permissionOutcomes,
  permissionShortcutFor,
  shortcutFor,
  type AttentionDecision,
  type AttentionRequest,
} from '../lib/attention'
import { LIMIT_WORDS } from '../lib/user-input-offer'
import ConversationRow from './ConversationRow.vue'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import PermissionCard from './PermissionCard.vue'
import QuestionCard from './QuestionCard.vue'

/**
 * **Everything that needs you, in one place** (205, from 195 H3).
 *
 * ⛔ **The rows are `attention.ts`'s projection and this file adds no facts to them.** Every string
 * here comes off an `AttentionRequest`; nothing is derived a second time, so this surface and the
 * card it points at cannot come to describe one request differently.
 *
 * ## ⚠️ Six facts, and the discipline is that there are only six
 *
 * `195` H3: *"They cannot see the requested action, scope, available decisions, age, or an answer
 * control."* So each row says **which conversation · what kind · what is asked · the scope · how
 * long · what is on offer** — and stops. `031`'s rule is the constraint that shapes the whole
 * layout: *a paragraph nobody reads is worse than nothing*, and six rows that each need reading are
 * the same failure. The ask is one line; the scope is lines that wrap only when they must; the age
 * is three words.
 *
 * ## 🔴 481 · *what is on offer* now says what each offer DOES, and that is not a seventh fact
 *
 * ⛔ **Criterion 20 holds on every surface a person can answer from** (HO-030 §2), and the
 * reason is habit rather than coverage: *"An inconsistent explanation is worse than a uniformly
 * absent one, because it trains the reader out of looking."* ⚑ **This surface is the one where
 * that costs most** — it is criterion 17's own, *everything waiting on him in one place*, so a
 * person who clears a backlog from here would meet the press every time and the sentence never.
 *
 * ⚠️ **The sentence belongs to the sixth fact, not beside it.** *What is on offer* was a row of
 * words a person had to already know the meaning of; `Cancel` versus `Deny` is a fact about the
 * ACT — one of them asks the whole turn to stop (⚑ `730`, R81: except a Cancel that cannot, which
 * says only that the request is cancelled) — and `031`'s constraint is satisfied by the
 * consequence being quiet and under the word, not by leaving it out.
 *
 * ⛔ **Nothing here composes it.** {@link whatThisAnswerDoes} is the same call `PersonsQueue`
 * makes; this file still adds no facts to its rows.
 */

const props = defineProps<{
  requests: AttentionRequest[]
  /** The clock the ages are measured against — passed so a test can hand it a fixed one. */
  now: number
}>()

const emit = defineEmits<{
  /** Answer without leaving this surface. */
  decide: [request: AttentionRequest, decision: AttentionDecision]
  /** Go to the card itself, where the full disclosure and the richer controls are. */
  open: [request: AttentionRequest]
}>()

/**
 * ⛔ **The age, or the honest absence of one** (086).
 *
 * `at` is null when the fold had no clock — a replayed conversation whose events carried no time,
 * or a synthetic one. It renders as *"no time recorded"*, never as "just now" and never as a zero,
 * because `195`'s *"age"* is the argument for this whole surface and an invented one would undo it.
 */
function age(request: AttentionRequest): string {
  return request.at === null ? 'no time recorded' : agoWords(request.at, props.now)
}
const cast = useWhoCalledWhom()
/** The computer the conversation runs on, named where it is not this one. */
function serverOf(request: AttentionRequest): string | undefined {
  return cast.listedConversations.value?.find((one) => one.sessionId === request.sessionId)?.server
}

function permission(request: AttentionRequest, decision: PermissionDecision): void {
  const offered = permissionShortcutFor(request.decisions, decision.outcome)
  if (offered) emit('decide', request, offered)
}

function answer(request: AttentionRequest, response: UserInputResponse): void {
  const offered = shortcutFor(request.decisions, response)
  if (offered) emit('decide', request, offered)
}
</script>

<template>
  <div class="attention-live" data-wired="true" data-cy="attention-live">
    <ol class="attention-rows">
      <li
        v-for="request in props.requests"
        :key="request.key"
        class="attention-request bb-raised-item"
        :data-cy="`attention-request-${request.sessionId}`"
        :data-kind="request.kind"
      >
        <!-- WHICH conversation, and WHAT KIND — 203's word, not a second reading of it. -->
        <header class="request-head">
          <!-- ⚑ **D-017b · no BEING**: a plate never says whether a provider process runs (`05`
               rule 5) — the need is the fact this row is about. -->
          <ConversationRow
            form="compact"
            id-prefix="attention"
            :row="{
              id: request.key,
              facets: { needing: request.kind },
              plateLabel: request.where,
              head: 'plain',
              title: request.where,
              status: {
                provider: request.provider,
                server: serverOf(request),
                standing: 'waiting',
                word: request.standing,
                tail: request.who ? [request.who] : [],
              },
            }"
            :cy="{
              title: 'attention-where',
              provider: 'attention-provider',
              word: 'attention-standing',
              tail: 'attention-who',
            }"
          />
          <!-- HOW LONG it has been waiting. A wait of 63 seconds is why this is on the row. -->
          <span class="request-age" data-cy="attention-age">{{ age(request) }}</span>
        </header>

        <PermissionCard
          v-if="request.card?.kind === 'permission'"
          :item="request.card"
          :own-agent="request.who"
          :provider="request.provider"
          :queue-sent="request.sent"
          :queue-outcomes="permissionOutcomes(request.decisions)"
          bare
          @decide="(_, decision) => permission(request, decision)"
        />
        <QuestionCard
          v-else-if="request.card?.kind === 'userInput'"
          :item="request.card"
          :own-agent="request.who"
          :path-session-id="request.sessionId"
          :queue-sent="request.sent"
          :queue-offers="request.decisions"
          compact
          fold
          @respond="(_, response) => answer(request, response)"
        />
        <p v-if="request.hasACommander" class="request-warn" data-cy="attention-has-a-commander">
          Another agent can send work. Only you can approve actions.
        </p>
        <div class="request-tail">
          <span v-if="request.sent" class="request-limit" data-cy="attention-sent">
            answer sent — waiting for the conversation to settle
          </span>
          <span v-else-if="request.limit" class="request-limit" data-cy="attention-limit">
            {{ LIMIT_WORDS[request.limit] }}
          </span>
          <CardJumpButton
            class="request-open"
            :target="{ kind: 'question', requestId: request.requestId }"
            :session-id="request.sessionId"
            label="Open"
            :data-cy="`attention-open-${request.sessionId}`"
            @activate="emit('open', request)"
          />
        </div>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.attention-live {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}

.attention-rows {
  display: flex;
  min-height: 0;
  flex-direction: column;
  padding: 0;
  margin: 0;
  gap: var(--space-4);
  list-style: none;
  overflow-y: auto;
}

.request-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.request-age {
  margin-left: auto;
  color: var(--faint);
  font-size: var(--type-caption);
  white-space: nowrap;
}

.request-warn {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-caption);
}
.request-tail {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.request-open {
  margin-left: auto;
  padding: var(--space-2) var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--panel);
  color: var(--text);
  cursor: pointer;
  font-size: var(--type-caption);
}

.request-limit {
  color: var(--faint);
  font-size: var(--type-caption);
}
</style>
