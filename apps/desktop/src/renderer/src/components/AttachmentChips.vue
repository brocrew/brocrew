<script lang="ts">
export const MISSING_ON_RESTORE = 'File missing. Remove it to send.'
</script>

<script setup lang="ts">
import type { FolderSize } from '../../../shared/runtime-ipc-parts/resources'
import { folderAmount } from '../../../shared/folder-copy-words'
import type { HandedPath } from '../../../shared/attachment-contracts'

import { computed, reactive, ref } from 'vue'
import CopyButton from './CopyButton.vue'
import PathFailure from './PathFailure.vue'

import { assetUrl } from '../../../shared/asset-url'
import { pathTail } from '../../../shared/path-tail'
import { isPastedImage, pastedImageLabel } from '../../../shared/pasted-images'
import { useClientMessagePaths, type PathsHere } from '../composables/useMessagePaths'

const props = defineProps<{
  attachments: readonly (HandedPath | string)[]
  paths?: PathsHere | null
  presentation?: 'staged' | 'queued' | 'delivered'
  cwd?: string
  folderSizes?: ReadonlyMap<string, FolderSize>
  /** Where the picture at a place is read, on a page that shows it and can't open a file. */
  pictureUrl?: (at: number) => string
}>()
const emit = defineEmits<{ detach: [path: string] }>()
const fallback = useClientMessagePaths(() => props.paths?.sessionId ?? null)
const opener = computed(() => props.paths ?? fallback.value)
const failedImages = reactive(new Set<string>())
const arrived = reactive(new Set<string>())
const failure = ref<string | null>(null)

const entries = computed(() =>
  props.attachments.map((value, at) => {
    const path = typeof value === 'string' ? value : value.path
    const kind = typeof value === 'string' ? null : value.kind
    const pasted = kind === 'file' && isPastedImage(path)
    const name = pasted
      ? pastedImageLabel(typeof value === 'string' ? undefined : value.pasted)
      : pathTail(path) || path
    const image = kind === 'file' && /\.(png|jpe?g|webp|gif)$/i.test(path)
    const url = image ? props.pictureUrl?.(at) : undefined
    return {
      path,
      kind,
      pasted,
      name,
      outsideCwd: typeof value !== 'string' && value.outsideCwd,
      missing: typeof value !== 'string' && value.missing === true,
      copyNote: typeof value === 'string' ? undefined : value.copyNote,
      image,
      shown: url === undefined || failedImages.has(url) ? null : url,
    }
  }),
)
type Entry = (typeof entries.value)[number]
const chips = computed(() => entries.value.filter((entry) => entry.shown === null))
/** A sent file opens where its page can open files. */
const opens = computed(() => !props.presentation && !props.pictureUrl)

const name = (handed: Entry): string =>
  props.presentation === 'delivered' ? handed.path : handed.name
const tooltip = (handed: Entry): string =>
  handed.path + (handed.outsideCwd ? '\nOutside this conversation’s folder' : '')
const hook = (handed: Entry): string => {
  if (props.presentation === 'delivered') return 'what-the-model-got-attached'
  const prefix =
    props.presentation === 'staged' ? '' : props.presentation === 'queued' ? 'queued-' : 'user-'
  return `${prefix}attached-${handed.kind}`
}

async function open(handed: Entry): Promise<void> {
  failure.value = null
  const said = opener.value
    ? await opener.value.press(handed.path, handed.kind === 'directory' ? 'folder' : 'file')
    : 'This window can’t open attachments.'
  if (said !== undefined) failure.value = said
}
</script>

<template>
  <div
    v-if="entries.length"
    class="attachments"
    :class="presentation"
    data-attachment-chips
    :data-cy="
      presentation === 'queued'
        ? 'queued-attachments'
        : presentation
          ? undefined
          : 'user-attachments'
    "
  >
    <template v-for="handed in entries" :key="handed.path">
      <figure v-if="handed.shown" class="picture" data-cy="sent-picture">
        <img
          :src="handed.shown"
          :class="{ arrived: arrived.has(handed.path) }"
          alt=""
          loading="lazy"
          decoding="async"
          @load="arrived.add(handed.path)"
          @error="failedImages.add(handed.shown)"
        />
        <figcaption>{{ handed.name }}</figcaption>
      </figure>
    </template>
    <span v-if="presentation !== 'staged' && chips.length" class="by">This app attached</span>
    <ul
      v-if="chips.length"
      class="chips"
      aria-label="Attachments"
      :data-cy="presentation === 'staged' ? 'composer-attachments' : undefined"
    >
      <li
        v-for="handed in chips"
        :key="handed.path"
        class="chip"
        :class="{ named: pictureUrl }"
        data-cy="attachment-chip"
        :data-kind="handed.kind"
        :data-pasted="String(handed.pasted)"
      >
        <component
          :is="opens ? 'button' : 'span'"
          :type="opens ? 'button' : undefined"
          class="open"
          :data-cy="opens ? 'attachment-open' : undefined"
          :title="tooltip(handed)"
          :aria-label="opens ? `Open ${name(handed)}` : undefined"
          @click="opens && open(handed)"
        >
          <img
            v-if="opens && handed.image && !failedImages.has(handed.path)"
            class="thumbnail"
            :src="assetUrl(handed.path)"
            alt=""
            loading="lazy"
            decoding="async"
            @error="failedImages.add(handed.path)"
          />
          <svg v-else-if="!pictureUrl" class="icon" aria-hidden="true">
            <use
              :href="
                handed.kind === 'directory'
                  ? '#i-folder'
                  : handed.pasted || (!presentation && handed.image)
                    ? '#i-image'
                    : '#i-file'
              "
            />
          </svg>
          <span class="filename" :title="handed.path" :data-cy="hook(handed)">{{
            name(handed)
          }}</span>
        </component>
        <em
          v-if="presentation === 'staged' && !cwd?.trim()"
          class="mark"
          data-cy="attached-no-folder"
          >no folder yet</em
        >
        <em
          v-else-if="(presentation === 'staged' || presentation === 'queued') && handed.outsideCwd"
          class="mark"
          :data-cy="presentation === 'staged' ? 'attached-outside' : 'queued-attached-outside'"
          >outside</em
        >
        <em
          v-if="presentation === 'staged' && handed.missing"
          class="mark missing"
          data-cy="attached-missing"
          :title="MISSING_ON_RESTORE"
          >missing</em
        >
        <span v-if="folderSizes?.has(handed.path)" class="mark" data-cy="folder-size">{{
          folderAmount(folderSizes.get(handed.path)!)
        }}</span>
        <button
          v-if="presentation === 'staged'"
          type="button"
          class="copy"
          :title="handed.pasted ? 'Don’t send the image you pasted' : `Don’t send ${handed.path}`"
          :data-cy="`detach-${handed.kind}`"
          @click="emit('detach', handed.path)"
        >
          ×
        </button>
        <CopyButton
          v-if="!presentation"
          icon
          :text="handed.path"
          :label="`Copy path for ${name(handed)}`"
          refused="That path didn't copy. Try copying it again."
          class="copy"
          data-cy="attachment-copy"
        />
      </li>
    </ul>
    <p
      v-for="entry in entries.filter((one) => one.copyNote)"
      :key="`note:${entry.path}`"
      class="message-path-failure"
      data-cy="folder-copy-note"
    >
      {{ entry.copyNote }}
    </p>
    <PathFailure :why="failure" data-cy="attachment-failure" />
  </div>
</template>

<style scoped>
.attachments {
  margin-top: var(--space-3);
  min-width: 0;
}
.by {
  display: block;
  color: var(--faint);
  font-size: var(--type-caption);
  margin-bottom: var(--space-2);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  list-style: none;
  margin: 0;
  padding: 0;
}
.chip {
  display: flex;
  align-items: center;
  max-width: 100%;
  min-width: 0;
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius);
  background: var(--panel);
  overflow: hidden;
}
.open,
:deep(.copy) {
  display: flex;
  align-items: center;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--text-soft);
  padding: var(--space-3);
}
.open {
  min-width: 0;
  gap: var(--space-3);
  text-align: left;
}
:deep(.copy) {
  flex: 0 0 auto;
  align-self: stretch;
  color: var(--muted);
}
button.open:hover,
:deep(.copy:hover) {
  background: var(--accent-fill);
  color: var(--accent-text);
}
.open:focus-visible,
:deep(.copy:focus-visible) {
  outline: var(--focus-ring-width) solid var(--accent);
  outline-offset: calc(-1 * var(--focus-ring-width));
}
/* A page that can't open it shows only its name, as a picture's. */
.chip.named {
  border: 0;
  background: transparent;
}
.chip.named .open {
  padding: 0;
  color: var(--muted);
}
.chip.named .filename {
  max-width: none;
  overflow-wrap: anywhere;
  white-space: normal;
}
/* Most have this height before they have come, so the words around them stay where they are; a wide
   or a small one is lower once it is there. */
.picture {
  margin: 0 0 var(--space-4);
}
.picture img {
  display: block;
  max-width: 100%;
  height: 200px;
  border-radius: var(--radius);
}
.picture img.arrived {
  height: auto;
  max-height: 200px;
}
.picture figcaption {
  margin-top: var(--space-2);
  color: var(--muted);
  font-size: var(--type-small);
  overflow-wrap: anywhere;
}
.filename {
  min-width: 0;
  max-width: 24ch;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--type-small);
}
.icon {
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
}
.thumbnail {
  width: 36px;
  height: 36px;
  object-fit: cover;
  flex: 0 0 auto;
  border-radius: var(--radius);
}

.staged,
.queued,
.delivered {
  margin-top: 0;
}

.queued,
.delivered {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
}

.attachments:is(.queued, .delivered) .by {
  margin: 0;
}

.attachments:is(.staged, .queued, .delivered) .chip {
  gap: 1px;
}

.staged {
  grid-column: 1 / -1;
}

.attachments:is(.staged, .queued, .delivered) .open,
.staged :deep(.copy) {
  padding: 0 var(--space-2);
  line-height: 1.15;
}

.attachments:is(.staged, .queued, .delivered) .icon {
  width: 12px;
  height: 12px;
}

.delivered {
  align-items: center;
  line-height: 1.1;
}

.delivered .filename {
  max-width: none;
  font-family: var(--font-mono);
}

.mark {
  flex: none;
  color: var(--faint);
  font-size: var(--type-caption);
  font-style: normal;
}

.missing {
  color: var(--danger);
}
</style>
