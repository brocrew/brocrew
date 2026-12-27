import { createApp, defineComponent, h, nextTick, reactive, shallowRef } from 'vue'
import ConversationPane from './components/ConversationPane.vue'
import IconSprite from './components/IconSprite.vue'
import './components/MessageLinks.vue'
import './assets/base.css'
import { createSessionRecord, acceptEvent } from './lib/session-record'
import { createAttachmentBook, draftKey } from './lib/drafts'
import { mapWorkflowEvents } from '../../../test/panel-run.fixture'
import type { TranscriptEvent } from '../../../shared/conversation-events'
import { createdSession } from '../../../test/lib/created-session'
import { wearTheme } from '../../../look/fixtures/themes'

const time = 1_797_000_000_000
const hand = createAttachmentBook()
const record = shallowRef<ReturnType<typeof createSessionRecord>>()
const paragraph = 'The test crew checked the notes and compared the two versions. The written results describe what changed and where to look for the source. '
const passage = Array.from({ length: 3 }, () => paragraph).join('').slice(0, 360)

function accept(target: ReturnType<typeof createSessionRecord>, event: TranscriptEvent) {
  const ordinal = target.nextOrdinal
  acceptEvent(target, { sessionId: target.sessionId, ordinal, at: time + ordinal * 1000, event })
}

function arrive(target: ReturnType<typeof createSessionRecord>, index: number, seed: boolean) {
  const sender = index % 6
  const words = seed ? passage : 'The new notes are ready to read.'
  accept(target, index % 5 === 0
    ? { type: 'assistant_message', text: words }
    : { type: 'user_turn', text: words, relayedFrom: 'reporter-' + sender })

}

Object.assign(window, {
  async seedTranscript({ size, kind }: { size: number; kind: string }) {
    const target = createSessionRecord('sample-conversation')
    target.meta = createdSession({ sessionId: target.sessionId })
    target.phase = 'open'
    for (let index = 0; index < size; index++) arrive(target, index, true)
    if (kind === 'delta') {
      accept(target, { type: 'assistant_delta', text: 'The report starts here.' })
    }
    if (kind === 'tool') {
      for (const event of mapWorkflowEvents()) accept(target, event)
    }
    record.value = reactive(target)
    await nextTick()
  },
  async changeTranscript({ kind, index }: { kind: string; index: number }) {
    const active = record.value
    if (!active) throw new Error('Seed the transcript first.')
    if (kind === 'delta') {
      accept(active, { type: 'assistant_delta', text: ' Report fragment ' + index + '.' })
    } else if (kind === 'tool') {
      accept(active, {
        type: 'workflow_run',
        taskId: 'map-review',
        toolUseId: 'workflow-call',
        name: 'Review the map',
        phases: [{ index: 1, title: 'Read the reports' }],
        agents: [{ agentId: 'checker', label: 'Checking the reports', phaseIndex: 1, state: 'running' }],
        usage: { tokens: index + 1, toolCalls: index + 1, ms: index * 1000 },
        source: 'task_progress',
      })
    } else {
      arrive(active, active.nextOrdinal, false)
    }
    await nextTick()
  },
})
wearTheme('brocrew')
createApp(defineComponent({
  setup: () => () => h('main', {
    style: 'height:100vh;display:flex;flex-direction:column;background:var(--bg)',
  }, [
    h(IconSprite),
    record.value && h(ConversationPane, {
      record: record.value,
      desktopActions: false,
      drawerOpen: false,
      cwd: '/fixture',
      draft: '',
      capabilities: null,
      handing: hand.handing(draftKey(record.value.sessionId)),
    }),
  ]),
})).mount('#app')
