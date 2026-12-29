<script setup lang="ts">
import type { UnwrapNestedRefs } from 'vue'
import type { useConversationOverlays } from '../composables/useConversationOverlays'
import type { PathsHere } from '../composables/useMessagePaths'
import type { useToolRowControls } from '../composables/useToolRowControls'
import OverlayHost from './OverlayHost.vue'
import PlanEntry from './PlanEntry.vue'
import RunInput from './RunInput.vue'
import SheetShell from './SheetShell.vue'
import ToolEntry from './ToolEntry.vue'
import WorkflowEntry from './WorkflowEntry.vue'

defineProps<{
  overlays: Pick<
    UnwrapNestedRefs<ReturnType<typeof useConversationOverlays>>,
    | 'workflowFor'
    | 'planFor'
    | 'toolFor'
    | 'backgroundFor'
    | 'runCopy'
    | 'runFrom'
    | 'closePanelRun'
    | 'canReadToolAnswer'
    | 'openChildWork'
    | 'openWorkflowOutput'
    | 'openToolAnswer'
  >
  paths: PathsHere | null
  tools: ReturnType<typeof useToolRowControls>
  canOpenChild: boolean
  canOpenOutput: boolean
}>()
</script>

<template>
  <!-- Workflow documents use the same overlay chrome and Markdown and Raw views. -->
  <OverlayHost
    v-if="overlays.workflowFor || overlays.planFor || overlays.toolFor || overlays.backgroundFor"
    :label="overlays.workflowFor ? 'Workflow' : overlays.planFor ? 'Checklist' : 'Run'"
    @close="overlays.closePanelRun"
  >
    <SheetShell glyph="↳" style="--sheet-width: 780px" @close="overlays.closePanelRun">
      <template #header
        ><strong>{{
          overlays.workflowFor ? 'Workflow' : overlays.planFor ? 'Checklist' : 'Run'
        }}</strong></template
      >
      <template #body>
        <RunInput
          v-if="overlays.backgroundFor"
          :pending-output="
            !('outcome' in overlays.backgroundFor && overlays.backgroundFor.outcome) &&
            !('unfinished' in overlays.backgroundFor && overlays.backgroundFor.unfinished) &&
            overlays.runCopy.background.running.some(
              (work) => work.id === overlays.backgroundFor?.id,
            )
          "
          :text="overlays.backgroundFor.run?.input"
          :progress="overlays.backgroundFor.run?.progress"
          :result="overlays.backgroundFor.run?.result"
        />
        <PlanEntry v-if="overlays.planFor?.kind === 'plan'" :item="overlays.planFor" embedded />
        <ToolEntry
          v-if="overlays.toolFor?.kind === 'tool'"
          :key="overlays.toolFor.callId"
          :item="overlays.toolFor"
          :paths="paths"
          opened
          :tail="tools.tailFor(overlays.toolFor.callId)"
          :can-watch="tools.canWatchCommands.value"
          :output-capability="tools.outputCapability.value"
          :background-output-capability="tools.backgroundOutputCapability.value"
          :can-stop="tools.canStopBackgroundWork.value"
          :stopping="tools.stoppingCall(overlays.toolFor.callId)"
          :can-read-answer="overlays.canReadToolAnswer(overlays.toolFor.callId, overlays.runFrom)"
          :can-open-child="canOpenChild"
          :can-open-output="canOpenOutput"
          @open-child="overlays.openChildWork"
          @open-output="overlays.openWorkflowOutput"
          @watch="tools.onWatchCommand"
          @stop="tools.onStopCommand"
          @open-answer="
            (callId, name) => {
              const from = overlays.runFrom
              overlays.closePanelRun()
              void overlays.openToolAnswer(callId, name, from)
            }
          "
        />
        <WorkflowEntry
          v-if="overlays.workflowFor"
          embedded
          :run="overlays.workflowFor"
          :paths="paths"
          opened
          :can-open-child="canOpenChild"
          :can-open-output="canOpenOutput"
          @open-child="overlays.openChildWork"
          @open-output="overlays.openWorkflowOutput"
        />
      </template>
    </SheetShell>
  </OverlayHost>
</template>
