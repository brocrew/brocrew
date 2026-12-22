import { defineComponent, h } from 'vue'
import QueuedMessage from '../../src/renderer/src/components/QueuedMessage.vue'
import { expandAgentCards, type Mounted } from '../../test/dom/harness'
import type { LookStage } from '../capture'

/**
 * 🎨 **Two held messages with long endings** — a stall notice a later fact took back, and a
 * relayed follow-up between two agents nobody named (fake data, the held-row tests' own words).
 */
const AT = 1_700_000_000_000
const NOBODY = 'an agent this app cannot name'

const RETRACTED = {
  kind: 'queued',
  id: 'q2',
  text: `W1.7 with ${NOBODY} is not being worked on: its turn ended with this work still open.`,
  outcome: 'retracted',
  detail: `taken back by this app before it was read, because it was no longer true: this conversation gave ${NOBODY} a new brief for that work`,
  report: { piece: 'work_7', label: 'W1.7', state: 'stalled', stalledBecause: 'turn_ended' },
  at: AT,
}

const LONG_HEADING = {
  kind: 'queued',
  id: 'q4',
  text: '/compact keep the schema notes',
  outcome: 'abandoned',
  relayed: true,
  relayedFrom: 'sess_pm',
  relayedFromProfile: 'web-frontend-pm',
  says: 'follow-up',
  detail: 'Commands take no attachments. Remove them.',
  at: AT,
}

const Rows = defineComponent({
  setup: () => () =>
    h(
      'div',
      {
        // The conversation's reading theme and ground, as the pane draws them.
        'data-chat-theme': 'light',
        style:
          'display:block;width:100%;min-height:100%;padding-top:16px;background:var(--chat-bg);color:var(--text)',
      },
      [
        h(QueuedMessage, {
          item: RETRACTED as never,
          identities: null,
          ownAgent: null,
          mayCarryOn: false,
        }),
        h(QueuedMessage, {
          item: LONG_HEADING as never,
          identities: null,
          ownAgent: 'project-manager-ledger',
          mayCarryOn: false,
        }),
      ],
    ),
})

export async function heldRows(stage: LookStage): Promise<Mounted> {
  return expandAgentCards(stage.mount(Rows, {}))
}
