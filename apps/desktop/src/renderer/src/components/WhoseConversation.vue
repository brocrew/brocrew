<script setup lang="ts">
/** Which conversation the phone's header stands over, and whose: its number, then its agent. */
defineProps<{ address?: string; agentName?: string }>()
</script>

<template>
  <span v-if="address" class="header-address">{{ address }} ·</span>
  <span v-if="agentName" class="header-agent-name">{{ agentName }} ·</span>
</template>

<style scoped>
/* The number tells two conversations with one title apart, so it stays whole; the name gives way. */
.header-address {
  flex: none;
  opacity: 0.76;
  white-space: nowrap;
}

.header-agent-name {
  overflow: hidden;
  min-width: 0;
  max-width: 50%;
  flex: 0 99 auto;
  color: inherit;
  opacity: 0.76;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
