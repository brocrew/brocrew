<script setup lang="ts">
import type { UnwrapNestedRefs } from 'vue'
import type { useConversationOverlays } from '../composables/useConversationOverlays'
import type { PathsHere } from '../composables/useMessagePaths'
import type { useToolRowControls } from '../composables/useToolRowControls'
import type { ConversationPaneProps } from '../lib/conversation-pane-props'
import ChildWorkViewer from './ChildWorkViewer.vue'
import ConversationRunPopup from './ConversationRunPopup.vue'
import ImageViewer from './ImageViewer.vue'
import OverlayHost from './OverlayHost.vue'
import ToolAnswerViewer from './ToolAnswerViewer.vue'

defineProps<{
  overlays: UnwrapNestedRefs<ReturnType<typeof useConversationOverlays>>
  paths: PathsHere | null
  tools: ReturnType<typeof useToolRowControls>
  transcript: ConversationPaneProps['record']['transcript']
  canReadToolAnswers: boolean
  canOpenOutput: boolean
  canOpenChild: boolean
  onReadChildState?: ConversationPaneProps['onReadChildState']
  onSendToChild?: ConversationPaneProps['onSendToChild']
}>()
</script>

<template>
  <!-- Surfaces without a side panel still open images in the shared overlay. -->
  <OverlayHost v-if="overlays.openFor" label="Image" @close="overlays.closeImage">
    <ImageViewer
      :path="overlays.openFor.path"
      :prompt="overlays.openFor.prompt"
      @close="overlays.closeImage"
    />
  </OverlayHost>

  <ConversationRunPopup
    :overlays="overlays"
    :paths="paths"
    :tools="tools"
    :can-open-child="canOpenChild"
    :can-open-output="canOpenOutput"
  />

  <OverlayHost
    v-if="overlays.outputFor"
    label="Workflow output"
    @close="overlays.closeWorkflowOutput"
  >
    <ChildWorkViewer
      :output="overlays.outputFor.result"
      :label="overlays.outputFor.workflow"
      @close="overlays.closeWorkflowOutput"
    />
  </OverlayHost>

  <!-- Keep the pane's input sheet in its existing place in the overlay order. -->
  <slot />

  <!-- What one tool answered (462), on the same paper and through the same host as the two above. -->
  <OverlayHost v-if="overlays.answerFor" label="Tool answer" @close="overlays.closeToolAnswer">
    <ToolAnswerViewer
      :name="overlays.answerFor.name"
      :answer="overlays.answerFor.answer"
      :can-ask="canReadToolAnswers || overlays.answerFor.answer !== null"
      :paths="paths"
      :short-form="overlays.answerFor.shortForm"
      :call="overlays.answerFor.call"
      @close="overlays.closeToolAnswer"
    />
  </OverlayHost>

  <!-- What one sub-agent did (112), on the same paper and through the same host. -->
  <OverlayHost
    v-if="overlays.childFor"
    label="What a sub-agent did"
    @close="overlays.closeChildWork"
  >
    <ChildWorkViewer
      :result="overlays.childFor.result"
      :run="
        overlays.childFor.agentId
          ? transcript.subAgentCards.get(overlays.childFor.agentId)?.run
          : undefined
      "
      :label="overlays.childFor.label"
      :agent="overlays.childFor.agentId"
      :on-refresh="overlays.refreshChildWork"
      :on-read-state="onReadChildState"
      :on-send="onSendToChild"
      @close="overlays.closeChildWork"
    />
  </OverlayHost>
</template>
