import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import DocumentBody from '../../src/renderer/src/components/DocumentBody.vue'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { aWaitingPageWithMarkdown } from '../../test/dom/a-waiting-page-with-markdown'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { paneProps, record } from '../../test/dom/harness'
import { crop, boxOf, scene } from '../capture'
import { wearTheme } from '../fixtures/themes'

const CHECKLIST = [
  '# Moving the library',
  '',
  'What is done and what is left:',
  '',
  '- [x] Count the shelves',
  '- [ ] Pack the books',
  '  - [x] **Novels**, with a list in every box',
  '  - [ ] Maps and old newspapers, which are larger than the boxes and go flat between two boards so that no corner is bent on the way',
  '    - [ ] Order the boards',
  '- [ ] Book the van',
  '- An ordinary line, with its bullet',
  '',
  '1. [x] Ask the neighbours',
  '2. [ ] Hand back the keys',
].join('\n')

const QUESTION = [
  '**Shall I book the van?** This is where we are:',
  '',
  '- [x] Count the shelves',
  '- [ ] Pack the books',
  '  - [x] Novels',
].join('\n')

/** A checklist in the preview, in an answer and in a question, in two dark themes and a light one. */
scene('checklist', async (stage) => {
  const width = Math.floor(stage.width / 2) - 24
  const paper = stage.mount(DocumentBody, { source: CHECKLIST, filename: 'moving.md' }, { width })
  const answer = stage.mount(
    ConversationPane,
    paneProps({
      record: record([{ type: 'assistant_message', text: CHECKLIST } as TranscriptEvent]),
    }),
    { width },
  )
  answer.host.style.cssText += `;position:fixed;left:${width + 36}px;top:0`
  for (const look of ['classic', 'crew-night', 'defined'] as const) {
    applyTheme(null)
    if (look !== 'classic') wearTheme(look)
    await nextTick()
    await crop(`checklist-preview-${look}`, boxOf(paper.host))
    await crop(`checklist-answer-${look}`, boxOf(answer.q('transcript')))
  }
  const question = await aWaitingPageWithMarkdown(width, stage.height, false, false, QUESTION)
  question.host.style.cssText += ';position:fixed;left:0;top:0'
  await nextTick()
  await crop('checklist-question-defined', boxOf(question.q('question-card')))
})
