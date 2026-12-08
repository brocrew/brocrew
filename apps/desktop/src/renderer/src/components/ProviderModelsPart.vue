<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { CapabilityStatus, Provider } from '../../../shared/runtime-ipc'
import { theListedRow } from '../../../shared/model-choice'
import { modelListSays, modelsStartOn } from '../lib/provider-card-says'
import type { ModelLists } from '../lib/model-lists'
import ErrorDetails from './ErrorDetails.vue'
import LoadingCards from './LoadingCards.vue'

/** A provider card's Models part: what new conversations start on, the list, and a person's own. */
const props = defineProps<{
  provider: Provider
  /** The connection whose models these are; the provider's default when not named. */
  connectionId?: string
  /** That connection reads Ready. */
  ready?: boolean
  name: string
  lists: ModelLists
  signIn: CapabilityStatus
  reprovision: CapabilityStatus
  /** The card is reading the list again after a new connection. */
  modelsRefreshing: boolean
  /** The list alone, on the page: adding and removing are in the drawer. */
  brief?: boolean
}>()

/** The answer to a person's add or remove. */
const modelSaid = ref<string | null>(null)

const held = computed(() => props.lists.held(props.provider, undefined, props.connectionId))
onMounted(() => {
  if (props.connectionId !== undefined)
    void props.lists.read(props.provider, undefined, {
      once: true,
      connectionId: props.connectionId,
    })
})
const list = computed(() => (held.value?.state === 'answered' ? held.value.list : null))
/** Whether the list is being read again: the words say so, and no Try again is offered then. */
const updating = computed(
  () => held.value?.state === 'answered' && (props.modelsRefreshing || !!held.value.refreshing),
)
/** What this connection's own list says over its rows. */
const listSays = computed(() =>
  modelListSays({
    held: held.value,
    refreshing: props.modelsRefreshing,
    name: props.name,
    signIn: props.signIn,
    reprovision: props.reprovision,
    ready: props.ready,
  }),
)

const startsOn = computed(() =>
  modelsStartOn(props.lists, props.provider, props.connectionId, props.name),
)
/** Read-only: change the last-picked pair on the new-conversation form, not app-wide. */
const startsOnWhy = computed(() => (list.value?.lastPicked != null ? '(your last pick).' : ''))

const adding = ref(false)
const addName = ref('')
const modelBusy = ref(false)

async function addModel(): Promise<void> {
  const id = addName.value.trim()
  if (id === '' || modelBusy.value) return
  // A new operation's answer is news even when its words repeat the last one's.
  modelSaid.value = null
  if (list.value !== null && theListedRow(list.value.models, id) !== undefined) {
    modelSaid.value = `“${id}” is already in ${props.name}’s list.`
    return
  }
  modelBusy.value = true
  const said = await props.lists.add(props.provider, id).finally(() => {
    modelBusy.value = false
  })
  modelSaid.value = said
  if (said === null) {
    adding.value = false
    addName.value = ''
  }
}

async function removeModel(id: string): Promise<void> {
  if (modelBusy.value) return
  modelSaid.value = null
  modelBusy.value = true
  modelSaid.value = await props.lists.remove(props.provider, id).finally(() => {
    modelBusy.value = false
  })
}

function readModelsAgain(): void {
  void props.lists.read(props.provider, undefined, { connectionId: props.connectionId })
}
</script>

<template>
  <section class="models-part" data-cy="provider-models">
    <h3 class="models-heading">Models and efforts</h3>
    <LoadingCards v-if="held === null || held.state === 'asking'" :count="2" />
    <p
      v-else-if="listSays?.message"
      class="line"
      :class="{ warn: listSays.tone === 'warn' }"
      data-cy="provider-models-said"
    >
      {{ listSays.message }}
      <strong v-if="listSays.remedy">{{ listSays.remedy }}</strong>
      <button
        v-if="!updating && (held?.state === 'unread' || list?.notAsked)"
        type="button"
        class="link"
        @click="readModelsAgain"
      >
        Try again
      </button>
    </p>
    <ErrorDetails
      v-if="listSays && 'detail' in listSays && listSays.detail"
      :detail="listSays.detail"
    />
    <p v-if="brief && list" class="line quiet" data-cy="provider-starts-on">
      Starts on {{ startsOn }}{{ startsOnWhy === '' ? '' : ` ${startsOnWhy}` }}
    </p>
    <ul v-if="list && list.models.length > 0" class="models" data-cy="provider-model-rows">
      <li
        v-for="row in list.models"
        :key="row.id"
        class="model"
        data-cy="provider-model-row"
        :data-model="row.id"
        :title="row.description ?? row.id"
      >
        <span class="model-name">
          {{ row.label }}
          <span v-if="row.resolvesTo" class="tag">→ {{ row.resolvesTo }}</span>
          <span v-if="row.addedBy === 'a-person'" class="tag">added by you</span>
        </span>
        <span class="tag model-efforts">{{
          (row.efforts ?? []).map((effort) => effort.label).join(' · ') || 'No effort levels'
        }}</span>
        <button
          v-if="row.addedBy === 'a-person' && !brief"
          class="delete"
          type="button"
          data-cy="provider-model-delete"
          :aria-label="`Delete ${row.id} from your ${name} models`"
          :disabled="modelBusy"
          @click="removeModel(row.id)"
        >
          <svg class="icon" aria-hidden="true"><use href="#i-x" /></svg>
        </button>
      </li>
    </ul>
    <p v-if="!brief && list" class="line quiet" data-cy="provider-starts-on">
      Starts on {{ startsOn }}{{ startsOnWhy === '' ? '' : ` ${startsOnWhy}` }}
    </p>
    <form v-if="adding && !brief" class="key-form" @submit.prevent="addModel">
      <input
        v-model="addName"
        type="text"
        spellcheck="false"
        data-cy="provider-model-add-name"
        :placeholder="`its id, exactly as ${name} names it`"
      />
      <button type="submit" :disabled="modelBusy || addName.trim() === ''">Add</button>
      <button type="button" @click="adding = false">Cancel</button>
    </form>
    <button
      v-else-if="!brief"
      type="button"
      class="link"
      data-cy="provider-model-add-open"
      @click="adding = true"
    >
      + Add a {{ name }} model…
    </button>
    <p v-if="modelSaid" class="line warn" role="status">{{ modelSaid }}</p>
  </section>
</template>

<style scoped src="./ProviderCard.css"></style>
