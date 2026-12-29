<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { ASSISTANT_NOT_CHANGED, useAssistantSwitch } from '../composables/useAssistantConversation'
import { handBackOffer } from '../lib/handing-it-back'
import type { SessionHeaderProps } from '../lib/session-header-props'

const props = defineProps<{
  session: SessionHeaderProps['session']
  desktopActions: boolean
  archive?: SessionHeaderProps['archive']
}>()

const emit = defineEmits<{
  handBack: []
  delete: []
  archiveRefusal: [words: string | null]
}>()

/**
 * Reads the host's mayHandItBack rather than re-deriving it, so the button and the
 * host's own check agree.
 */
const handBack = computed(() =>
  props.desktopActions === false ? null : handBackOffer(props.session),
)

/** The assistant's conversation is switched off with its button, and not archived. */
const assistant = useAssistantSwitch()
const isAssistant = computed(
  () => props.session !== null && assistant?.conversation.value === props.session.sessionId,
)
async function switchIt(): Promise<void> {
  emit('archiveRefusal', null)
  try {
    await assistant!.turn(assistant!.isOn.value !== true)
  } catch {
    emit('archiveRefusal', ASSISTANT_NOT_CHANGED)
  }
}

const moreId = `conversation-more-${useId()}`

const menu = ref<HTMLElement | null>(null)
const archiving = ref(false)

/** The menu closes on Delete, so the dialog is opened from the button that opened the menu. */
const moreButton = ref<HTMLButtonElement | null>(null)
function askToDelete(): void {
  moreButton.value?.focus()
  emit('delete')
}

async function archiveIt(): Promise<void> {
  if (props.archive === undefined || archiving.value) return
  // Closed here: the button is disabled from now on, and a disabled button closes no menu.
  menu.value?.hidePopover()
  archiving.value = true
  emit('archiveRefusal', null)
  try {
    emit('archiveRefusal', await props.archive())
  } finally {
    archiving.value = false
  }
}
</script>

<template>
  <!-- The acts on a whole conversation, behind one press. Each is drawn only where it can act:
       Hand it back where the host allows it (`handBackOffer`), Archive and Delete… where the
       screen supplies an archive. Archive keeps everything; Delete… opens a confirmation. -->
  <template v-if="handBack || (session && props.archive)">
    <button
      ref="moreButton"
      class="icon-button"
      type="button"
      :popovertarget="moreId"
      :style="{ anchorName: `--${moreId}` }"
      aria-label="More actions"
      title="More actions"
      data-cy="conversation-more"
    >
      ⋯
    </button>
    <div
      :id="moreId"
      ref="menu"
      class="bb-menu more-menu"
      popover="auto"
      role="group"
      aria-label="More actions"
      data-cy="conversation-more-menu"
      :style="{ positionAnchor: `--${moreId}` }"
    >
      <button
        v-if="handBack"
        class="bb-menu-item"
        type="button"
        :popovertarget="moreId"
        popovertargetaction="hide"
        data-cy="hand-it-back"
        @click="emit('handBack')"
      >
        <svg class="icon"><use href="#i-revert" /></svg>{{ handBack.action }}
      </button>
      <template v-if="session && props.archive">
        <button
          v-if="isAssistant && props.desktopActions !== false"
          class="bb-menu-item"
          type="button"
          :popovertarget="moreId"
          popovertargetaction="hide"
          data-cy="switch-assistant"
          @click="switchIt"
        >
          <svg class="icon"><use href="#i-mic" /></svg
          >{{ assistant!.isOn.value ? 'Switch off the assistant' : 'Switch on the assistant' }}
        </button>
        <button
          v-if="!isAssistant"
          class="bb-menu-item"
          type="button"
          :disabled="archiving"
          title="Stop and archive; history stays in All conversations."
          data-cy="archive-conversation"
          @click="archiveIt"
        >
          <svg class="icon"><use href="#i-archive" /></svg>Archive
        </button>
        <button
          class="bb-menu-item"
          type="button"
          :popovertarget="moreId"
          popovertargetaction="hide"
          title="See what deleting this conversation would remove, and choose"
          data-cy="delete-conversation"
          @click="askToDelete"
        >
          Delete…
        </button>
      </template>
    </div>
  </template>
</template>

<style scoped src="./SessionHeaderButtons.css"></style>

<style scoped>
/* Under its ⋯, ending where the ⋯ ends. */
.more-menu {
  position: fixed;
  margin: 0;
  inset: auto;
  position-area: block-end span-inline-start;
}

.more-menu .bb-menu-item:disabled {
  cursor: default;
  opacity: 0.6;
}
</style>
