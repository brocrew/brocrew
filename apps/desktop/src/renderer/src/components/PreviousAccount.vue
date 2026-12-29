<script setup lang="ts">
import { computed, ref } from 'vue'
import { useClientProviders } from '../client-provider/injection'

/**
 * How many of a connection's agents only their background commands keep on the account its login had
 * before, and the press that moves them. Drawn while there are any, wherever the connection is.
 */
const props = defineProps<{ connectionId: string; count: number }>()

const providers = useClientProviders()
const moving = ref(false)
const failed = ref(false)
const says = computed(() =>
  props.count === 1
    ? { who: '1 agent', does: 'still uses the previous account.' }
    : { who: `${String(props.count)} agents`, does: 'still use the previous account.' },
)

async function move(): Promise<void> {
  moving.value = true
  failed.value = false
  try {
    failed.value =
      (await providers.moveToTheCurrentAccount({ connectionId: props.connectionId })) === 0
  } catch {
    failed.value = true
  } finally {
    moving.value = false
  }
}
</script>

<template>
  <div class="previous-account" role="status" data-cy="previous-account">
    <div class="says">
      <p>
        <strong>{{ says.who }}</strong> {{ says.does }}
      </p>
      <p class="cost">
        {{ failed ? 'Couldn’t move them. Try again.' : 'Moving ends their background commands.' }}
      </p>
    </div>
    <button
      type="button"
      class="bb-button"
      data-cy="previous-account-move"
      :disabled="moving"
      @click="move"
    >
      {{ moving ? 'Moving…' : 'Move them now' }}
    </button>
  </div>
</template>

<style scoped>
.previous-account {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  margin: var(--space-4) 0;
  padding: var(--space-4) var(--space-5);
  border: var(--border-width) solid var(--waiting);
  border-radius: var(--radius-sm);
  background: var(--waiting-bg);
}

.says {
  flex: 1 1 14rem;
  min-width: 0;
}

.says p {
  margin: 0;
}

.cost {
  color: var(--muted);
  font-size: var(--type-caption);
}

.bb-button {
  flex: none;
}
</style>
