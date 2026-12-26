<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { ConnectionKindView, ConnectionView } from '../../../shared/connection-views'
import { useClientProviders } from '../client-provider/injection'
import { useFocusKept } from '../composables/useFocusKept'
import { serverNotReached, SETTING_UP_SERVER } from '../lib/connection-kinds'
import type { ProviderAccess } from '../lib/provider-access'
import { readableError } from '../lib/session-record'
import CheckAgainButton from './CheckAgainButton.vue'
import CopyButton from './CopyButton.vue'
import ErrorDetails from './ErrorDetails.vue'

/**
 * The actions of a connection checked on its own, such as a server's: the line and command its
 * check reported, and what the host offers on it. Nothing of this Mac's sign-in or keys is here.
 */
const props = defineProps<{
  connection: Pick<ConnectionView, 'id' | 'provider' | 'name' | 'host'>
  /** What the host says its kind offers. */
  actions: ConnectionKindView['actions']
  /** Its kind's help, on the connection's own row. */
  help?: ConnectionKindView['help']
  /** The connection's own reading and its check. */
  access: ProviderAccess
  /** What this one draws: the server's line and command, under the status, or the buttons. */
  half: 'said' | 'actions'
}>()

const client = useClientProviders()
/** Whether it runs on a server, which its words then name. */
const onServer = computed(() => props.connection.host !== undefined)
const named = computed(() => (onServer.value ? 'server' : 'connection'))
const offers = (action: ConnectionKindView['actions'][number]) => props.actions.includes(action)
const auth = computed(() => props.access.auth.value)
const checking = computed(() => props.access.authBusy.value === 'checking')
/** The first check after a server is added also sets it up. */
const settingUp = computed(() => onServer.value && checking.value && auth.value === null)
/** The last check's answer; none while a new check runs, so an old error isn't shown as current. */
const answer = computed(() => (checking.value ? null : auth.value))
const line = computed(() => {
  if (settingUp.value) return SETTING_UP_SERVER
  const said = answer.value
  // Ready needs no line: the status label says it.
  if (said?.state === 'usable') return null
  if (said?.state === 'unknown' && said.linkFailed)
    return [serverNotReached(props.connection.name), said.hint].filter(Boolean).join(' ')
  if ((said?.state === 'absent' || said?.state === 'unknown') && said.server) return said.reason
  // The check itself failed, so the server said nothing; why is behind Details.
  if (said?.state === 'unknown') return `Couldn't check the ${named.value}. Try again.`
  return null
})
const failed = computed(() => {
  const said = answer.value
  if (said?.state !== 'unknown') return null
  return !said.server || said.linkFailed ? said.reason : (said.printed ?? null)
})
const command = computed(() => {
  const said = answer.value
  return said?.state === 'absent' || said?.state === 'unknown' ? said.command : undefined
})

/** What the server said is drawn above the models; Check again goes with it, so it is in view. */
const saysSomething = computed(() => Boolean(line.value || failed.value || command.value))

const checkAgain = ref<InstanceType<typeof CheckAgainButton> | null>(null)
// The answer can move the button to the other half, which then gives it focus.
useFocusKept(() => checking.value, { afterwards: () => checkAgain.value?.$el ?? null })

const confirming = ref(false)
const question = ref<HTMLElement | null>(null)
// What the server said is drawn above the open question, which would then slide out of view. The
// page moves only for a question the person was looking at.
watch([line, command], async () => {
  const asked = question.value
  if (asked === null) return
  const { x, y, width, height } = asked.getBoundingClientRect()
  if (!asked.contains(document.elementFromPoint(x + width / 2, y + height / 2))) return
  await nextTick()
  asked.scrollIntoView({ block: 'nearest' })
})
const removing = ref(false)
/** Why the last remove failed, in the words the app was given. */
const removeFailed = ref<string | null>(null)
async function remove(): Promise<void> {
  if (removing.value) return
  removing.value = true
  removeFailed.value = null
  try {
    await client.removeProviderConnection({
      provider: props.connection.provider,
      connectionId: props.connection.id,
    })
  } catch (error) {
    removeFailed.value = readableError(error)
  } finally {
    removing.value = false
    confirming.value = false
  }
}
</script>

<template>
  <section
    v-if="props.half === 'said'"
    v-show="saysSomething"
    class="connection-details said"
    data-cy="server-said"
  >
    <div class="part-body">
      <p v-if="line" class="line" data-cy="server-line">{{ line }}</p>
      <ErrorDetails v-if="failed" :detail="failed" />
      <div v-if="command" class="setup-command">
        <code data-cy="server-command">{{ command }}</code>
      </div>
      <div v-if="command || !settingUp" class="actions">
        <CopyButton
          v-if="command"
          :text="command"
          label="Copy command"
          copied="Copied."
          refused="Could not copy. Select the command and copy it yourself."
          data-cy="server-copy"
        />
        <!-- With the command: the help page's part on what the row asks. -->
        <a
          v-if="command && props.help"
          class="bb-button"
          :href="props.help.url"
          target="_blank"
          rel="noopener"
          data-cy="server-help"
        >
          {{ props.help.label }}
        </a>
        <CheckAgainButton
          v-if="!settingUp && offers('check')"
          ref="checkAgain"
          data-cy="server-check"
          :checking="checking"
          @check="props.access.check(true)"
        />
      </div>
    </div>
  </section>
  <section v-else class="connection-details" data-cy="server-connection">
    <div class="part-body">
      <div v-if="confirming" ref="question" class="actions" data-cy="server-remove-confirmation">
        <p class="line">
          {{
            onServer
              ? 'Remove this server? Its conversations stop until you add it again with the same address.'
              : 'Remove this connection?'
          }}
        </p>
        <button
          type="button"
          class="danger"
          data-cy="server-remove-confirm"
          :disabled="removing"
          @click="remove"
        >
          Remove
        </button>
        <button
          type="button"
          data-cy="server-remove-cancel"
          :disabled="removing"
          @click="confirming = false"
        >
          Cancel
        </button>
      </div>
      <div v-else class="actions">
        <CheckAgainButton
          v-if="offers('check') && !saysSomething"
          ref="checkAgain"
          data-cy="server-check"
          :checking="checking"
          @check="props.access.check(true)"
        />
        <!-- A set-up can be taken back with Remove; there is nothing else to change yet. -->
        <slot v-if="!settingUp" />
        <button
          v-if="offers('remove')"
          type="button"
          class="danger last"
          data-cy="server-remove"
          @click="confirming = true"
        >
          Remove
        </button>
      </div>
      <template v-if="removeFailed">
        <p class="line warn" role="alert" data-cy="server-remove-said">
          Couldn't remove the {{ named }}. Try again.
        </p>
        <ErrorDetails :detail="removeFailed" />
      </template>
    </div>
  </section>
</template>

<style scoped src="./ProviderCard.css"></style>
<style scoped>
.part-body {
  display: grid;
  gap: var(--space-4);
}
.actions .last {
  margin-left: auto;
}
.said {
  margin-bottom: var(--space-4);
}
</style>
