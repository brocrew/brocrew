import { defineComponent, h, ref, type Component, type Ref } from 'vue'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { createAttachmentBook, NEW_CONVERSATION } from '../../src/renderer/src/lib/drafts'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../../src/renderer/src/lib/launch-choices'
import type { CreateSessionInput } from '../../src/shared/runtime-ipc'

/**
 * The front door under a frame that owns what `RuntimeScreen` owns: the draft, the attachments and
 * the launch choices. `props` adds each test file's own props on every render, last, so a file's
 * `over` still wins.
 *
 * ⚠️ **The choices are held by the FRAME, not by the component** (435) — which is where
 * `RuntimeScreen` holds them, and for the reason `LaunchChoices` gives: this surface is torn down
 * whenever a conversation opens over it. A test that let the component own them would be driving a
 * shape the app does not have.
 */
export function frontDoorFrame(
  name: string,
  props: (choices: Ref<LaunchChoices>) => Record<string, unknown>,
) {
  const started: CreateSessionInput[] = []
  const words = ref('work through the ticket')
  const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
  const book = createAttachmentBook()
  const Frame = defineComponent({
    name,
    setup() {
      return () =>
        h(NewConversation as Component, {
          busy: false,
          error: null,
          draft: words.value,
          handing: book.handing(NEW_CONVERSATION),
          choices: choices.value,
          onStart: (input: CreateSessionInput) => started.push(input),
          'onUpdate:draft': (text: string) => (words.value = text),
          'onUpdate:choices': (next: LaunchChoices) => (choices.value = next),
          ...props(choices),
        })
    },
  })
  return { Frame, started, choices }
}
