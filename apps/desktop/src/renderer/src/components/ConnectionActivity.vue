<script setup lang="ts">
import type { ConnectionUsage } from '../composables/useConnectionUsage'
import { usageWindowLine } from '../lib/usage-limit'
import PreviousAccount from './PreviousAccount.vue'
import ProviderLimitLines from './ProviderLimitLines.vue'
import UsageWindows from './UsageWindows.vue'

/**
 * What a connection reports of its own limits, or one line in the usage panel's words. Absent
 * until the running list is read: the line is held and nothing is said. Above it, who still uses
 * the account its login had before.
 */
const props = defineProps<{ group?: ConnectionUsage | undefined; clock: number }>()
</script>

<template>
  <div class="usage" data-cy="connection-usage">
    <template v-if="props.group">
      <PreviousAccount
        v-if="props.group.connectionId !== null && props.group.onThePreviousAccount.size > 0"
        :connection-id="props.group.connectionId"
        :count="props.group.onThePreviousAccount.size"
      />
      <p v-if="props.group.windows.length === 0 && props.group.atItsLimit === null" class="none">
        {{ props.group.noWindows }}
      </p>
      <ProviderLimitLines :usage="null" :at-its-limit="props.group.atItsLimit" />
      <UsageWindows
        v-if="props.group.windows.length > 0"
        :readings="props.group.windows.map((window) => window.reading)"
        :lines="props.group.windows.map((window) => usageWindowLine(window.reading, props.clock))"
        :clock="props.clock"
        focusable
      />
    </template>
  </div>
</template>

<style scoped>
.usage {
  min-height: 1.5em;
  font-size: var(--type-caption);
}
.none {
  margin: 0;
  color: var(--muted);
  line-height: 1.5;
}
/* Two windows side by side, where the usage panel's width asks for more. */
.usage :deep(.usage-windows.beside) {
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
}
</style>
