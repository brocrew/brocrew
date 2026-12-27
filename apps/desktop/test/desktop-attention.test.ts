import { expect, test, vi } from 'vitest'
import { DesktopAttention } from '../src/main/desktop-attention'
import type { DesktopAttentionTarget } from '../src/shared/desktop-attention'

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

function fixture() {
  let focused = false
  let now = 0
  const close = vi.fn()
  const show = vi.fn((_title: string, _body: string, _click: () => void) => close)
  const open = vi.fn()
  const attention = new DesktopAttention(
    { canNotify: () => !focused, describe, show, open },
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
    },
    time: (at: number) => {
      now = at
    },
    click: () => show.mock.lastCall?.[2](),
  }
}

test('ten open items produce one notice and a click skips an answered item', () => {
  const { attention, show, open, click } = fixture()
  const all = Array.from({ length: 10 }, (_, index) => item(String(index)))
  attention.updateRequests(all)
  expect(show).toHaveBeenCalledExactlyOnceWith(
    'BroCrew',
    '10 items need you.',
    expect.any(Function),
  )
  attention.updateRequests(all.slice(1))
  click()
  expect(open).toHaveBeenCalledExactlyOnceWith(all[1])
})

test('the same count can contain a new approval', () => {
  const { attention, close, show, open, time, click } = fixture()
  const approval = item('approval', 'approval')
  attention.updateRequests([item('question')])
  time(3000)
  attention.updateRequests([approval])
  expect(close).toHaveBeenCalledOnce()
  expect(show).toHaveBeenLastCalledWith(
    'W1 · Example',
    'Example agent needs an approval.',
    expect.any(Function),
  )
  click()
  expect(open).toHaveBeenCalledExactlyOnceWith(approval)
})

test('an answered item is removed and a focus-time arrival is silent', () => {
  const { attention, close, show, open, focus, click } = fixture()
  attention.updateRequests([item('question')])
  attention.updateRequests([])
  expect(close).toHaveBeenCalledOnce()
  click()
  expect(open).not.toHaveBeenCalled()
  focus()
  attention.updateRequests([item('todo', 'todo')])
  expect(show).toHaveBeenCalledOnce()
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
  )
  attention.updateRequests([item('old')])
  expect(show).toHaveBeenCalledOnce()
})

test('a question in the spacing window cannot redirect an existing reminder', () => {
  vi.useFakeTimers()
  try {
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
    expect(open).toHaveBeenCalledExactlyOnceWith(reminder)
    attention.clear()
  } finally {
    vi.useRealTimers()
  }
})

test('replacing an answered item still waits for the three-second spacing', () => {
  vi.useFakeTimers()
  try {
    const { attention, close, show, time } = fixture()
    attention.updateRequests([item('question')])
    time(500)
    attention.updateRequests([item('approval', 'approval')])
    expect(close).toHaveBeenCalledOnce()
    expect(show).toHaveBeenCalledOnce()

    time(2999)
    vi.advanceTimersByTime(2499)
    expect(show).toHaveBeenCalledOnce()
    time(3000)
    vi.advanceTimersByTime(1)
    expect(show).toHaveBeenCalledTimes(2)
    attention.clear()
  } finally {
    vi.useRealTimers()
  }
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
  )
  expect(close).not.toHaveBeenCalled()
  attention.updateRequests(later)
  expect(close).toHaveBeenCalledOnce()
  expect(show).toHaveBeenLastCalledWith('BroCrew', '12 items need you.', expect.any(Function))
  attention.clear()
})
