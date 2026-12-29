import { runtime } from './runtime-screen-fixture'
import { expect, it, vi } from 'vitest'
import type { CurrentRulesInput, CurrentRulesResult } from '../../src/shared/conversation-title'
import { askedScreen, change, refused, withDoors } from './asked-screen.fixture'

const doors = {
  setCurrentRules: vi.fn<(input: CurrentRulesInput) => Promise<CurrentRulesResult>>(async () => ({
    ok: true,
  })),
}
withDoors(doors)

const leadsTo = (opens: { sessionId: string } | { identityId: string }) =>
  runtime.resolveLink.mockResolvedValue({
    state: 'available',
    kind: 'sessionId' in opens ? 'conversation' : 'agent',
    title: 'Fern',
    status: null,
    opens,
  })

it('sets another conversation’s current goal, and clears it', async () => {
  await askedScreen()
  leadsTo({ sessionId: 'sess_fern' })
  await expect(change('set-goal', { target: 'W1.2', name: 'Water the beans' })).resolves.toEqual({
    done: true,
    says: 'The current goal of Fern is now: Water the beans',
  })
  await expect(change('clear-goal', { target: 'W1.2' })).resolves.toEqual({
    done: true,
    says: 'Fern has no current goal any more.',
  })
  expect(doors.setCurrentRules.mock.calls).toEqual([
    [{ conversation: 'sess_fern', text: 'Water the beans' }],
    [{ conversation: 'sess_fern', text: '' }],
  ])
})

it('passes on why a goal was not taken, and gives an agent none', async () => {
  await askedScreen()
  leadsTo({ sessionId: 'sess_fern' })
  doors.setCurrentRules.mockResolvedValueOnce({ ok: false, reason: 'a fictional reason' })
  await expect(change('set-goal', { target: 'W1.2', name: 'Long' })).resolves.toEqual(
    refused('a fictional reason'),
  )
  doors.setCurrentRules.mockClear()
  leadsTo({ identityId: 'agent_fern' })
  await expect(change('clear-goal', { target: 'Fern' })).resolves.toEqual(refused('is an agent'))
  expect(doors.setCurrentRules).not.toHaveBeenCalled()
})
