import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { MoveRequestAck } from '../../src/shared/move-contracts'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'
import { mount } from './harness'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  walk,
} from './runtime-screen-fixture'
import { standInForMainsCount } from './mains-waiting-count'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

const target = 'sess_target'
const prompt = 'The release conversation has the answer.'
const move = {
  destination: target,
  destinationName: 'Fictional release',
  sourceTurnId: 'fictional-turn',
}
const request = routedProviderQuestion(
  askedOfAPerson({ requestId: 'req_move', askedBy: 'sess_source' }),
  () => 'Ada',
  undefined,
  {
    raisedBy: 'this-app',
    asked: {
      move,
      prompt,
      context: null,
      passedUp: false,
      parts: [{ id: 'answer', prompt, options: [{ label: 'Move it' }, { label: 'Do it here' }] }],
    },
  },
)

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

it.each(['stay', 'leave', 'return', 'back and forward', 'leave during lookup'] as const)(
  'a move reply follows the destination only while the person stays there (%s)',
  async (navigation) => {
    runtime.questionsForAPerson.mockResolvedValue({ ...walk(), rows: [request] })
    let resolveMove!: (ack: MoveRequestAck) => void
    const held = new Promise<MoveRequestAck>((resolve) => {
      resolveMove = resolve
    })
    const decide = vi.fn<RuntimeBridge['decideMoveRequest']>(() => held)
    Object.assign(window.api.runtime, { decideMoveRequest: decide })
    const main = standInForMainsCount(1)
    const view = mount(RuntimeScreen, {})
    await expect.poll(() => view.all('waiting-badge').length).toBe(1)
    const showTeam = async (): Promise<void> => {
      view.q('rail-team').click()
      await expect.poll(() => view.all('team-workspace').length).toBe(1)
    }
    if (navigation === 'back and forward') await showTeam()
    view.q('rail-waiting').click()
    await expect.poll(() => view.all('move-it').length).toBe(1)
    view.q('move-it').click()
    await expect.poll(() => decide.mock.calls.length).toBe(1)

    if (navigation === 'back and forward') {
      view.q('nav-back').click()
      await expect.poll(() => view.all('team-workspace').length).toBe(1)
      view.q('nav-forward').click()
      await expect.poll(() => view.all('move-it').length).toBe(1)
    }
    if (navigation === 'leave' || navigation === 'return') await showTeam()
    if (navigation === 'return') {
      view.q('rail-waiting').click()
      await expect.poll(() => view.all('move-it').length).toBe(1)
    }

    let refuseLook!: (reason: Error) => void
    if (navigation === 'leave during lookup') {
      const targetLook = new Promise<never>((_, reject) => {
        refuseLook = reject
      })
      runtime.look.mockImplementationOnce(() => targetLook)
    }
    runtime.questionsForAPerson.mockResolvedValue(walk())
    const readsBefore = runtime.questionsForAPerson.mock.calls.length
    resolveMove({ outcome: 'moved', sessionId: target, messageId: 'move_sample' })
    const lookedUpTarget = () =>
      runtime.look.mock.calls.some(([input]) => input.sessionId === target)
    if (navigation === 'leave during lookup') {
      await expect.poll(lookedUpTarget).toBe(true)
      await showTeam()
      refuseLook(new Error('The fictional destination is unavailable.'))
    }

    // The window reads its queue again once the move is answered; main counts the move and says 0.
    await expect
      .poll(() => runtime.questionsForAPerson.mock.calls.length)
      .toBeGreaterThan(readsBefore)
    await runtime.questionsForAPerson.mock.results.at(-1)?.value
    main.push(0)
    await expect.poll(() => view.all('waiting-badge').length).toBe(0)
    await nextTick()
    expect(view.all('team-workspace').length).toBe(
      navigation === 'leave' || navigation === 'leave during lookup' ? 1 : 0,
    )
    expect(lookedUpTarget()).toBe(navigation === 'stay' || navigation === 'leave during lookup')
    expect(view.all('toast')).toHaveLength(0)
  },
)
