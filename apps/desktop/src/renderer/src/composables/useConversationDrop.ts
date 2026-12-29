import { ref, type Ref } from 'vue'
import type PromptComposer from '../components/PromptComposer.vue'

type DropTarget = Pick<
  InstanceType<typeof PromptComposer>,
  'onDragEnter' | 'onDragOver' | 'onDragLeave' | 'onDrop'
>

export function useConversationDrop(composer: Readonly<Ref<DropTarget | null>>) {
  /**
   * A file dropped on the conversation outside the message box goes the box's way. The box keeps its
   * own drags, so one inside it is not passed on twice.
   */
  function dragOutsideTheBox(event: DragEvent): boolean {
    const target = event.target
    if (!(target instanceof Element) || target.closest('form.composer') !== null) return false
    return target.closest('[data-cy="main-conversation"]') !== null
  }
  function dragOnTheConversation(event: DragEvent, pass: (box: DropTarget) => void) {
    if (!dragOutsideTheBox(event)) return
    if (composer.value) pass(composer.value)
  }
  /** Where the drag is now, so one surface shows the drop look: the box, or the conversation around it. */
  const dragIsOverTheConversation = ref(false)
  const dragsOnTheConversation = {
    dragenter: (event: DragEvent) => {
      dragIsOverTheConversation.value = dragOutsideTheBox(event)
      dragOnTheConversation(event, (box) => box.onDragEnter(event))
    },
    dragover: (event: DragEvent) => {
      dragIsOverTheConversation.value = dragOutsideTheBox(event)
      dragOnTheConversation(event, (box) => box.onDragOver(event))
    },
    dragleave: (event: DragEvent) => dragOnTheConversation(event, (box) => box.onDragLeave()),
    drop: (event: DragEvent) =>
      dragOnTheConversation(event, (box) => {
        event.preventDefault()
        void box.onDrop(event)
      }),
  }

  return { dragIsOverTheConversation, dragsOnTheConversation }
}
