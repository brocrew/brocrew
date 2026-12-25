import { afterEach, beforeEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import RuntimeScreen from '../../src/renderer/src/components/RuntimeScreen.vue'
import { combinedPersonsQueue } from '../helpers/combined-persons-queue'
import { permissionDecisionRow, routedPermission } from '../helpers/queue-fixtures'
import { deferredRelease } from '../helpers/test-timing'
import { META, mount } from './harness'
import { standInForMainsCount } from './mains-waiting-count'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
  walk,
} from './runtime-screen-fixture'

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

it('counts new, answered and expired permissions while the list is still reading', async () => {
  const own = 'sess_own'
  const helper = 'sess_helper'
  runtime.attachOpen.mockResolvedValueOnce([
    {
      ...META,
      sessionId: own,
      handover: 'attached',
      history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
    },
  ])
  runtime.whoCalledWhom.mockResolvedValue({
    conversation: own,
    parent: null,
    children: { ...walk(), walk: 'every-conversation-this-one-spawned' },
    workGivenOut: { ...walk(), walk: 'every-conversation-this-one-gave-work-to' },
    workTakenIn: { ...walk(), walk: 'every-piece-of-work-this-one-was-given' },
    underItsOpenWork: [helper],
    readAt: 1,
  })
  await sessions.attachOpen()

  const held = deferredRelease()
  const oldAnswer = {
    ...(await combinedPersonsQueue(runtime)),
    decisions: {
      ...walk(),
      rows: [
        permissionDecisionRow(routedPermission(own, 'first', 1, 'sess_parent'), () => 'First'),
        permissionDecisionRow(routedPermission(helper, 'second', 2, own), () => 'Second'),
      ],
    },
  }
  runtime.personsQueue.mockImplementationOnce(async () => {
    await held.promise
    return oldAnswer
  })
  const main = standInForMainsCount(0)
  const screen = mount(RuntimeScreen, {})
  const counts = () => [
    screen.all('waiting-badge')[0]?.textContent?.trim() ?? '0',
    screen.q('main-tab-waiting-count').textContent?.trim(),
  ]
  try {
    await expect.poll(() => runtime.personsQueue.mock.calls.length).toBe(1)
    await expect.poll(() => runtime.whoCalledWhom.mock.calls.length).toBeGreaterThan(0)
    main.push(1, { [own]: 1 })
    await nextTick()
    expect(counts()).toEqual(['1', '(1)'])

    main.push(2, { [own]: 1, [helper]: 1 })
    await nextTick()
    expect(counts()).toEqual(['2', '(2)'])

    main.push(1, { [helper]: 1 })
    await nextTick()
    expect(counts()).toEqual(['1', '(1)'])

    held.release()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(counts()).toEqual(['1', '(1)'])

    main.push(0, {})
    await nextTick()
    expect(counts()).toEqual(['0', '(0)'])
    expect(runtime.personsQueue).toHaveBeenCalledTimes(1)
  } finally {
    held.release()
  }
})
