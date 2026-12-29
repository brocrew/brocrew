<script setup lang="ts">
import ProviderLabel from './ProviderLabel.vue'
import { nextTick, onMounted, reactive, ref, shallowRef, useId, watch } from 'vue'
import { useClientApi } from '../client-provider/injection'
import type { KeptRulesFile, KeptRules, Provider } from '../../../shared/runtime-ipc'
import { grantRulesInPlainWords, grantRulesSaid, isAToolInWords } from '../lib/permission-offer'
import { readableError } from '../lib/session-record'
import { RULES_AFTER_THE_UPDATE, STILL_HOLDS } from '../../../shared/kept-rule-words'
import { usePersistentToggle } from '../composables/usePersistentToggle'

/**
 * The rules an *Always allow* kept beyond its conversation, per provider and file by file, each with
 * a Remove: this computer's, then each server's under its name. ⚑ Read when the page opens and again
 * after each removal; a removal edits only the file the rule is kept in, and main checks the rule is
 * still there first. Each server is read by itself, so one that is off holds up no other.
 */
const props = defineProps<{
  providers: readonly Provider[]
  servers?: readonly { readonly id: string; readonly provider: Provider; readonly name: string }[]
}>()

const client = useClientApi()
const here = placeRead()
const onServers = shallowRef<
  readonly { id: string; provider: Provider; name: string; at: ReturnType<typeof placeRead> }[]
>([])
const removing = ref(false)
const section = ref<HTMLElement | null>(null)
/**
 * How many reads of this computer have failed and removals been refused, so each one is news, even
 * repeated. A server that is off or not updated yet is not: its words wait where they are.
 */
const failures = ref(0)

/** The rules kept in one place, on this computer or on the server of the connection named. */
function placeRead(connectionId?: string) {
  const kept = shallowRef<KeptRules | null>(null)
  const unread = ref<string | null>(null)
  const refused = ref<string | null>(null)
  const stillHolds = ref(false)

  async function read(): Promise<void> {
    try {
      kept.value = await (connectionId === undefined
        ? client.sessions.keptRules()
        : client.sessions.keptRules(connectionId))
      unread.value = null
    } catch (error) {
      unread.value = readableError(error)
      if (connectionId === undefined) failures.value += 1
    }
  }

  const lists = (provider: Provider, file: string, rule: string): boolean =>
    kept.value?.[provider]
      ?.find((one) => one.file === file)
      ?.rules.some((one) => one.kept === rule) ?? false

  async function remove(provider: Provider, file: string, rule: string): Promise<void> {
    removing.value = true
    refused.value = null
    stillHolds.value = false
    let atWork = false
    let unanswered = false
    let why: string | null = null
    try {
      const done = await client.sessions.removeKeptRule({
        provider,
        file,
        kept: rule,
        ...(connectionId === undefined ? {} : { connectionId }),
      })
      atWork = done.stillAtWork === true
      if (!done.removed) {
        why = `Not removed: ${done.why}`
        unanswered = done.unanswered === true
      }
    } catch (error) {
      why = `Not removed: ${readableError(error)}`
    } finally {
      await read()
      // Without an answer the list says whether the rule is gone; unread, nobody can say.
      if (unanswered && unread.value !== null) why = "Couldn't confirm that the rule is gone."
      else if (unanswered && !lists(provider, file, rule)) why = null
      if (why !== null) {
        refused.value = why
        failures.value += 1
      } else if (atWork) {
        stillHolds.value = true
        // It stands above the list, and the rule was pressed anywhere in it.
        void nextTick(() =>
          section.value
            ?.querySelector(`[data-still-holds="${connectionId ?? 'here'}"]`)
            ?.scrollIntoView({ block: 'nearest' }),
        )
      }
      removing.value = false
    }
  }
  return reactive({ kept, unread, refused, stillHolds, read, remove })
}

onMounted(() => {
  void here.read()
  watch(
    () => props.servers ?? [],
    (now) => {
      onServers.value = now.map((server) => {
        const known = onServers.value.find((one) => one.id === server.id)
        if (known) return { ...server, at: known.at }
        const at = placeRead(server.id)
        void at.read()
        return { ...server, at }
      })
    },
    { immediate: true },
  )
})

/** This computer first, then the provider's servers. */
const placesOf = (provider: Provider) => [
  { id: 'here', name: 'This computer', at: here },
  ...onServers.value.filter((server) => server.provider === provider),
]

/** A server's tool in the words of the question that kept it, its own name on pointing at it. */
const said = (rule: KeptRulesFile['rules'][number]['rule']): string =>
  isAToolInWords(rule) ? grantRulesInPlainWords([rule]).join() : grantRulesSaid([rule])

/** Whether the section is open, remembered on this computer; open the first time. */
const open = usePersistentToggle('brobot2.providers.open.kept-rules', true)
const bodyId = useId()

// A refused removal or a failed read opens the section, though it was folded: its words are inside.
watch(failures, () => (open.value = true))
</script>

<template>
  <section ref="section" class="icon-card" data-cy="kept-rules">
    <span class="icon-card-icon" aria-hidden="true"
      ><svg class="icon"><use href="#i-sliders" /></svg
    ></span>
    <h2>
      <button
        type="button"
        class="fold"
        :aria-expanded="open"
        :aria-controls="bodyId"
        data-cy="kept-rules-fold"
        @click="open = !open"
      >
        Kept rules<svg class="icon chevron" :class="{ folded: !open }" aria-hidden="true">
          <use href="#i-chevron" />
        </svg>
      </button>
    </h2>
    <div v-show="open" :id="bodyId" class="kept-body">
      <p class="about">Always allowed for this provider. Removal applies next start.</p>
      <p v-if="here.unread !== null" class="note" data-cy="kept-rules-unread">
        They could not be read just now: {{ here.unread }}
      </p>
      <p v-if="here.refused !== null" class="note" data-cy="kept-rules-refused">
        {{ here.refused }}
      </p>
      <p
        v-if="here.stillHolds"
        class="note"
        data-cy="kept-rules-still-holds"
        data-still-holds="here"
      >
        {{ STILL_HOLDS }}
      </p>
      <div
        v-for="provider in props.providers"
        :key="provider"
        class="provider"
        data-cy="kept-rules-provider"
        :data-provider="provider"
      >
        <h3><ProviderLabel :provider="provider" /></h3>
        <div
          v-for="place in placesOf(provider)"
          :key="place.id"
          class="place"
          data-cy="kept-rules-place"
        >
          <h4 v-if="placesOf(provider).length > 1">{{ place.name }}</h4>
          <template v-if="place.at !== here">
            <p v-if="place.at.unread !== null" class="note" data-cy="kept-rules-server-unread">
              <template v-if="place.at.unread !== RULES_AFTER_THE_UPDATE"
                >They could not be read just now: </template
              >{{ place.at.unread }}
            </p>
            <p v-else-if="place.at.kept === null" class="none">Checking…</p>
            <p v-if="place.at.refused !== null" class="note" data-cy="kept-rules-server-refused">
              {{ place.at.refused }}
            </p>
            <p
              v-if="place.at.stillHolds"
              class="note"
              data-cy="kept-rules-server-still-holds"
              :data-still-holds="place.id"
            >
              {{ STILL_HOLDS }}
            </p>
          </template>
          <p
            v-if="place.at.kept !== null && (place.at.kept[provider]?.length ?? 0) === 0"
            class="none"
            data-cy="kept-rules-none"
          >
            None kept.
          </p>
          <div v-for="file in place.at.kept?.[provider] ?? []" :key="file.file" class="file">
            <p class="path" data-cy="kept-rules-file">{{ file.file }}</p>
            <p v-if="file.unreadable !== undefined" class="note" data-cy="kept-rules-unreadable">
              It could not be read: {{ file.unreadable }}.
            </p>
            <p v-if="file.notEditedHere !== undefined" class="note" data-cy="kept-rules-not-here">
              Remove a rule from this file yourself: {{ file.notEditedHere }}.
            </p>
            <ul>
              <li v-for="one in file.rules" :key="one.kept" data-cy="kept-rule">
                <span
                  class="rule"
                  :title="isAToolInWords(one.rule) ? grantRulesSaid([one.rule]) : undefined"
                  >{{ said(one.rule) }}</span
                >
                <button
                  v-if="file.notEditedHere === undefined"
                  type="button"
                  class="remove danger"
                  data-cy="kept-rule-remove"
                  :aria-label="`Remove ${said(one.rule)}`"
                  :disabled="removing"
                  @click="place.at.remove(provider, file.file, one.kept)"
                >
                  Remove
                </button>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped src="./icon-card-presentation.css"></style>
<style scoped src="./fold-heading-presentation.css"></style>

<style scoped>
/* The content lays out as the section's own children, folded or not. */
.kept-body {
  display: contents;
}
h4 {
  margin: var(--space-3) 0 0;
  color: var(--text);
  font-size: var(--type-small);
  font-weight: var(--fw-medium, 500);
}
h3 {
  margin: var(--space-4) 0 0;
  color: var(--text);
  font-size: var(--type-small);
  font-weight: var(--fw-bold);
}
.about,
.note,
.none {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--type-small);
  line-height: var(--leading-relaxed);
}
.path {
  margin: var(--space-2) 0 0;
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: var(--type-caption);
  overflow-wrap: anywhere;
}
ul {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  gap: var(--space-2);
  list-style: none;
}
li {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-5);
}
.rule {
  color: var(--text);
  font-size: var(--type-small);
  overflow-wrap: anywhere;
}
.remove {
  flex: none;
}
.remove.danger {
  color: var(--danger);
}
</style>
