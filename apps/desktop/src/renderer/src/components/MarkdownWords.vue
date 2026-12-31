<script setup lang="ts">
import { computed, type Directive } from 'vue'
import { renderChatMarkdown, renderChatMarkdownAsWritten } from '../lib/markdown'
import { headingLinkPressed } from '../lib/heading-links'
import { documentClicked, documentsNamedIn } from '../lib/the-documents-a-reply-names'
import { useClientMessagePaths, usePathsIn, type PathsHere } from '../composables/useMessagePaths'

const props = defineProps<{
  text: string
  compact?: boolean
  clamped?: boolean
  streaming?: boolean
  lead?: string
  paths?: PathsHere | null
  sessionId?: string
  documents?: readonly string[]
  /** The words of this conversation's own agent, who may name a file of its folder by name alone. */
  ownWords?: boolean
}>()
const emit = defineEmits<{ openDocument: [resourceId: string] }>()
const here = useClientMessagePaths(
  () => props.sessionId ?? null,
  () => !props.streaming && !props.paths && !!props.sessionId,
)
const html = computed(() => renderChatMarkdown(props.text, props.lead, props.streaming).trimEnd())
const pathsHere = (): PathsHere | null => (props.streaming ? null : (props.paths ?? here.value))
// Paths are read as written, so Copy and Open keep a backslash the shown words drop.
const written = computed(() => {
  if (!pathsHere()) return ''
  if (!props.text.includes('\\')) return html.value
  return renderChatMarkdownAsWritten(props.text, props.lead).trimEnd()
})
const marked = usePathsIn(
  pathsHere,
  () => [written.value],
  () => props.ownWords === true,
)
const rendered = computed(() =>
  props.streaming
    ? html.value
    : marked.mark(documentsNamedIn(html.value, props.documents ?? []), written.value),
)

// The browser reads through the first paragraph of a loose item to choose the
// direction of the list. Later paragraphs and nested lists choose independently.
const vReadingDirection: Directive<HTMLElement, string> = (el, { value, oldValue }) => {
  if (value === oldValue) return
  const literals = 'pre, code, .message-path:not(.message-web), .md-task-box'
  for (const literal of el.querySelectorAll(literals)) {
    literal.setAttribute('dir', 'ltr')
  }
  if (props.compact) return
  const blocks = el.querySelectorAll('p, ul, ol, blockquote, h1, h2, h3, h4, h5, h6, th, td')
  for (const block of blocks) {
    if (!block.matches(':is(li, blockquote) > p:first-child')) block.setAttribute('dir', 'auto')
  }
}

function clicked(event: MouseEvent): void {
  // Links keep their own action when these words are inside a navigable preview.
  if (event.target instanceof Element && event.target.closest('.md-chat a, .md-chat button'))
    event.stopPropagation()
  if (headingLinkPressed(event)) return
  const resource = documentClicked(event.target)
  if (resource === null) return marked.clicked(event)
  event.preventDefault()
  emit('openDocument', resource)
}
</script>

<template>
  <div
    class="markdown-words"
    :dir="compact ? 'auto' : undefined"
    :class="{ compact, clamped }"
    @click="clicked"
  >
    <!-- eslint-disable-next-line vue/no-v-html -- the shared chat renderer disables author HTML. -->
    <div
      :key="compact ? 'preview' : 'full'"
      v-reading-direction="rendered"
      class="md-chat"
      v-html="rendered"
    ></div>
    <p
      v-if="marked.failure.value"
      class="message-path-failure"
      role="status"
      data-cy="message-path-failure"
    >
      {{ marked.failure.value }}
    </p>
  </div>
</template>

<style scoped>
.markdown-words {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
  white-space: normal;
}

.md-chat {
  white-space: normal;
}

.markdown-words.compact .md-chat,
.markdown-words.compact :deep(.md-chat :is(p, ul, ol, li, blockquote, hr)),
.markdown-words.compact :deep(.md-chat :is(h1, h2, h3, h4, h5, h6)),
.markdown-words:is(.compact, .clamped) :deep(.md-chat :is(pre, table, thead, tbody, tr, th, td)) {
  display: inline;
}

/* A line clamp counts text lines, not table rows or scrolling blocks. */
.markdown-words.clamped :deep(.md-chat :is(pre, th, td)) {
  border: 0;
  padding-block: 0;
}

.markdown-words.clamped :deep(.md-chat pre) {
  white-space: pre-wrap;
}

.markdown-words.compact,
.markdown-words.compact .md-chat,
.markdown-words.compact :deep(.md-chat *) {
  white-space: nowrap;
}

/* All items stand on one line here, so there is no bullet's place to move a box to. */
.markdown-words.compact :deep(.md-task-marker) {
  margin-inline-start: 0;
}

.markdown-words.compact :deep(br) {
  display: none;
}
</style>
