import { combinedPersonsQueue } from './helpers/combined-persons-queue'
import { permissionDecisionRow, routedPermission } from './helpers/queue-fixtures'
import { routedLedgerWalk } from './helpers/routed-ledger-walk'
import { expect, test, vi } from 'vitest'
import { DesktopAttention } from '../src/main/desktop-attention'
import type { DesktopAttentionTarget } from '../src/shared/desktop-attention'
import { desktopRequestIsCurrent } from '../src/shared/desktop-attention-queue'

const describe = ({ kind }: DesktopAttentionTarget) => ({
  kind,
  title: 'W1 · Example',
  agent: 'Example agent',
})

function item(
  id: string,
  kind: 'question' | 'approval' | 'todo' = 'question',
): DesktopAttentionTarget {
  return { kind, conversation: 'conversation', id }
}

function fixture(claim?: (target: DesktopAttentionTarget) => boolean) {
  let focused = false
  let now = 0
  const close = vi.fn()
  const show = vi.fn<
    (title: string, body: string, click: () => void, closed: () => void) => () => void
  >(() => close)
  const open = vi.fn()
  const attention = new DesktopAttention(
    { canNotify: () => !focused, describe, show, open, claim },
    () => now,
  )
  attention.updateRequests([])
  return {
    attention,
    close,
    show,
    open,
    focus: () => {
      focused = true
      attention.focused()
    },
    blur: () => {
      focused = false
    },
    closeNative: () => show.mock.lastCall?.[3](),
    time: (at: number) => {
      now = at
    },
    click: () => show.mock.lastCall?.[2](),
  }
}

test('ten open items produce one notice and a click sends its announced items to the window', () => {
  const { attention, show, open, click } = fixture()
  const all = Array.from({ length: 10 }, (_, index) => item(String(index)))
  attention.updateRequests(all)
  expect(show).toHaveBeenCalledExactlyOnceWith(
    'BroCrew',
    '10 items need you.',
    expect.any(Function),
    expect.any(Function),
  )
  attention.updateRequests(all.slice(1))
  click()
  expect(open).toHaveBeenCalledExactlyOnceWith(all)
})

test('the same count can contain a new approval', () => {
  const { attention, close, show, open, time, click } = fixture()
  const approval = item('approval', 'approval')
  attention.updateRequests([item('question')])
  time(300_000)
  attention.updateRequests([approval])
  expect(close).toHaveBeenCalledOnce()
  expect(show).toHaveBeenLastCalledWith(
    'W1 · Example',
    'Example agent needs an approval.',
    expect.any(Function),
    expect.any(Function),
  )
  click()
  expect(open).toHaveBeenCalledExactlyOnceWith([approval])
})

test('an answered notification closes but a click still opens the workspace', () => {
  const { attention, close, show, open, focus, click } = fixture()
  const question = item('question')
  attention.updateRequests([question])
  attention.updateRequests([])
  expect(close).toHaveBeenCalledOnce()
  click()
  expect(open).toHaveBeenCalledExactlyOnceWith([question])
  focus()
  attention.updateRequests([item('todo', 'todo')])
  expect(show).toHaveBeenCalledOnce()
})

test('a click delivered after the system closes the notification still opens its item', () => {
  const { attention, closeNative, click, open } = fixture()
  const question = item('question')
  attention.updateRequests([question])
  closeNative()
  click()
  expect(open).toHaveBeenCalledExactlyOnceWith([question])
})

test('a reminder can arrive before the first request snapshot', () => {
  const open = vi.fn()
  const show = vi.fn()
  const attention = new DesktopAttention({ canNotify: () => true, describe, show, open })
  const reminder: DesktopAttentionTarget = {
    kind: 'reminder',
    conversation: 'conversation',
    id: 'reminder',
    dueAt: 10,
  }
  show.mockReturnValue(() => {})
  attention.updateReminders([reminder])
  expect(show).toHaveBeenCalledExactlyOnceWith(
    'W1 · Example',
    'A reminder is due.',
    expect.any(Function),
    expect.any(Function),
  )
  attention.updateRequests([item('old')])
  expect(show).toHaveBeenCalledOnce()
})

test('a question in the quiet period cannot redirect an existing reminder', () => {
  const { attention, show, open, click } = fixture()
  const reminder: DesktopAttentionTarget = {
    kind: 'reminder',
    conversation: 'conversation',
    id: 'reminder',
    dueAt: 10,
  }
  attention.updateReminders([reminder])
  attention.updateRequests([item('question')])
  expect(show).toHaveBeenCalledOnce()
  click()
  expect(open).toHaveBeenCalledExactlyOnceWith([reminder])
})

test('an hour-later question is announced even with the first still open', () => {
  const { attention, time, show, close, open, click } = fixture()
  const earlier = item('earlier')
  const later = item('later')
  attention.updateRequests([earlier])
  time(60 * 60_000)
  attention.updateRequests([earlier, later])
  expect(show).toHaveBeenCalledTimes(2)
  expect(close).toHaveBeenCalledOnce()
  click()
  expect(open).toHaveBeenCalledExactlyOnceWith([later])
})

test('foreground activity and native dismissal each allow a fresh notification', () => {
  const { attention, focus, blur, show, closeNative } = fixture()
  const first = item('first')
  const second = item('second')
  attention.updateRequests([first])
  focus()
  blur()
  attention.updateRequests([first, second])
  expect(show).toHaveBeenCalledTimes(2)
  closeNative()
  attention.updateRequests([first, second, item('third')])
  expect(show).toHaveBeenCalledTimes(3)
})

test('a quiet-period reminder can still be claimed by the foreground renderer', () => {
  const claim = vi.fn(() => true)
  const { attention, focus, open, click, show } = fixture(claim)
  const reminder: DesktopAttentionTarget = {
    kind: 'reminder',
    conversation: 'conversation',
    id: 'reminder',
    dueAt: 10,
  }
  const question = item('question')
  attention.updateRequests([question])
  attention.updateReminders([reminder])
  focus()
  click()
  expect(claim.mock.calls).toEqual([[question]])
  expect(show).toHaveBeenCalledOnce()
  expect(open).toHaveBeenCalledExactlyOnceWith([question])
})

test('arrivals every five seconds leave the existing notice in place', () => {
  const { attention, show, close, time } = fixture()
  const first = item('first')
  const later: DesktopAttentionTarget[] = []
  attention.updateRequests([first])
  for (let step = 1; step <= 12; step++) {
    time(step * 5000)
    later.push(item(String(step)))
    attention.updateRequests([first, ...later])
  }
  expect(show).toHaveBeenCalledExactlyOnceWith(
    'W1 · Example',
    'Example agent has a question.',
    expect.any(Function),
    expect.any(Function),
  )
  expect(close).not.toHaveBeenCalled()
  attention.updateRequests(later)
  expect(close).toHaveBeenCalledOnce()
  expect(show).toHaveBeenCalledOnce()
  time(300_000)
  attention.updateRequests([...later, item('later')])
  expect(show).toHaveBeenLastCalledWith(
    'BroCrew',
    '13 items need you.',
    expect.any(Function),
    expect.any(Function),
  )
  attention.clear()
})

test.each(['behind', 'partial'])(
  'a %s read cannot confirm an answered notification item',
  async (coverage) => {
    const first = item('first', 'approval')
    const second = item('second', 'approval')
    // The first decision was answered, but the next scheduled count has not arrived.
    const decision = (target: DesktopAttentionTarget) =>
      permissionDecisionRow(
        routedPermission(target.conversation, target.id, 1000, 'parent'),
        (id) => id,
      )
    const absent = async () => null
    const queue = (target: DesktopAttentionTarget) =>
      combinedPersonsQueue({
        questionsForAPerson: absent,
        decisionsForAPerson: async () => routedLedgerWalk([decision(target)]),
        stalledWorkForAPerson: absent,
        stoppedWorkForAPerson: absent,
        workIncidentsForAPerson: absent,
        instructionAsksForAPerson: absent,
        mcpServerRequestsForAPerson: absent,
      })
    const overtaken = await queue(first)
    expect(
      desktopRequestIsCurrent(
        {
          ...overtaken,
          published: {
            ...overtaken.published,
            covers: {
              ...overtaken.published.covers,
              decisions: {
                population: 'persons',
                scope: 'decisions',
                ...(coverage === 'behind'
                  ? { complete: true, behind: true }
                  : { complete: false, ids: [first.id] }),
              },
            },
          },
        },
        first,
      ),
    ).toBe(false)
    const current = await queue(second)
    expect(desktopRequestIsCurrent(current, first)).toBe(false)
    expect(desktopRequestIsCurrent(current, second)).toBe(true)
  },
)
