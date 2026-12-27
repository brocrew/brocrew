import { createApp, defineComponent, h, nextTick, reactive, shallowRef } from 'vue'
import ConversationPane from './components/ConversationPane.vue'
import IconSprite from './components/IconSprite.vue'
import './components/MessageLinks.vue'
import './assets/base.css'
import { createSessionRecord, acceptEvent } from './lib/session-record'
import { createAttachmentBook, draftKey } from './lib/drafts'
import { createdSession } from '../../../test/lib/created-session'
import { wearTheme } from '../../../look/fixtures/themes'

const time = 1_797_000_000_000
const hand = createAttachmentBook()
const record = shallowRef<ReturnType<typeof createSessionRecord>>()
const paragraph = 'The test crew checked the notes and compared the two versions. The written results describe what changed and where to look for the source. '
const passage = Array.from({ length: 3 }, () => paragraph).join('').slice(0, 360)

function arrive(target: ReturnType<typeof createSessionRecord>, index: number, seed: boolean) {
  const sender = index % 6
  const words = seed ? passage : 'The new notes are ready to read.'
  acceptEvent(target, {
    sessionId: target.sessionId,
    ordinal: index,
    at: time + index * 1000,
    event: index % 5 === 0
      ? { type: 'assistant_message', text: words }
      : { type: 'user_turn', text: words, relayedFrom: 'reporter-' + sender },
  })
}

Object.assign(window, {
  async seedTranscript(size: number) {
    const target = createSessionRecord('sample-conversation')
    target.meta = createdSession({ sessionId: target.sessionId })
    target.phase = 'open'
    for (let index = 0; index < size; index++) arrive(target, index, true)
    record.value = reactive(target)
    await nextTick()
  },
  async addTranscriptLine() {
    if (!record.value) throw new Error('Seed the transcript first.')
    arrive(record.value, record.value.nextOrdinal, false)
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
