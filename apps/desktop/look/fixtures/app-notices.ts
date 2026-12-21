import type { TranscriptEvent } from '../../src/shared/conversation-events'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { paneProps, record, type Mounted } from '../../test/dom/harness'
import type { LookStage } from '../capture'

/**
 * 🎨 **A conversation with the app's own notices in it** — a WhatsApp message a plugin passed on, a
 * reply that is done, one that is blocked on a person, a piece the app says was closed, and a
 * question a person answered (fake data only).
 */
const notice = (appNotice: string, text: string): TranscriptEvent =>
  ({ type: 'user_turn', text, attribution: 'app_authored', appNotice }) as never

const reply = (label: string, piece: string, outcome: string, text: string, act = false) =>
  ({
    type: 'user_turn',
    relayedFrom: 'sess_ada',
    relayedFromProfile: 'ada',
    text,
    work: {
      piece,
      label,
      owner: 'sess_ada',
      state: 'answered',
      outcome,
      ...(act ? { needsUserAction: true } : {}),
    },
  }) as never

const EVENTS: TranscriptEvent[] = [
  { type: 'status', state: 'idle' } as never,
  {
    type: 'user_turn',
    text: 'Ask Ada to plan the Sunday lunch, and watch the family group.',
  } as never,
  notice(
    'a-plugin-message',
    'From the WhatsApp plugin:\n\nNadia in Family: we will be four more on Sunday, two of them vegetarian.',
  ),
  {
    type: 'assistant_message',
    text: 'Noted: four more guests, two vegetarian. I told Ada.',
  } as never,
  reply(
    'W1.7',
    'work_7',
    'done',
    'The shopping list is ready: starters, two mains with a vegetarian option, and a dessert.',
  ),
  reply(
    'W1.8',
    'work_8',
    'blocked',
    'The bakery needs a deposit before it takes the order. Someone has to pay it; I cannot.',
    true,
  ),
  notice(
    'a-piece-it-gave-closed',
    'W1.9 · Book a table was closed by the conversation that gave it.',
  ),
  {
    type: 'user_turn',
    text: 'A person answered the question you asked about W1.\n\nYou asked: **Which dessert?**\n\nanswer: The lemon tart.',
    attribution: 'app_authored',
    appNotice: 'an-answer-to-a-question',
    answeredQuestion: { requestId: 'req_dessert', answeredBy: null, answer: 'The lemon tart.' },
  } as never,
  {
    type: 'assistant_message',
    text: 'Lemon tart it is. The deposit is the one thing left for you.',
  } as never,
  { type: 'status', state: 'idle' } as never,
]

export function appNoticesConversation(stage: LookStage): Mounted {
  return stage.mount(
    ConversationPane,
    paneProps({
      record: record(EVENTS),
      drawerOpen: false,
      held: ['sess_ada'],
      ownAgent: 'BroBot',
    }),
  )
}
