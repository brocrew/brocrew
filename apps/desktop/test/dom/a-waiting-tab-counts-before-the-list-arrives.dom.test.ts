import { afterEach, beforeEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { combinedPersonsQueue } from '../helpers/combined-persons-queue'
import { permissionDecisionRow, routedPermission } from '../helpers/queue-fixtures'
import { deferredRelease } from '../helpers/test-timing'
import { openPanel } from './conversation-panel-screen'
import { standInForMainsCount } from './mains-waiting-count'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  walk,
} from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

it('counts new, answered and expired permissions while the list is still reading', async () => {
  const own = 'fictional-source'
  const helper = 'sess_helper'
  runtime.whoCalledWhom.mockResolvedValue({
    conversation: own,
    parent: null,
    children: { ...walk(), walk: 'every-conversation-this-one-spawned' },
    workGivenOut: { ...walk(), walk: 'every-conversation-this-one-gave-work-to' },
    workTakenIn: { ...walk(), walk: 'every-piece-of-work-this-one-was-given' },
    underItsOpenWork: [helper],
    readAt: 1,
  })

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
  const screen = await openPanel(RuntimeScreen)
  const counts = () => [
    screen.all('waiting-badge')[0]?.textContent?.trim() ?? '0',
    screen.q('main-tab-waiting-count').textContent?.trim(),
  ]
  try {
    await expect.poll(() => runtime.personsQueue.mock.calls.length).toBe(1)
    await expect.poll(() => runtime.whoCalledWhom.mock.calls.length).toBeGreaterThan(0)
    await nextTick()
    main.push(1, { [own]: 1 })
    await nextTick()
    expect(counts()).toEqual(['1', '(1)'])

    main.push(2, { [own]: 1, [helper]: 1 })
    await nextTick()
    expect(counts()).toEqual(['2', '(2)'])

    main.push(1, { [helper]: 1 })
    await nextTick()
    expect(counts()).toEqual(['1', '(1)'])

    // Every number came while the first list was still being read; the list is read again after it.
    expect(runtime.personsQueue).toHaveBeenCalledTimes(1)
    held.release()
    await expect.poll(() => runtime.personsQueue.mock.calls.length).toBe(2)
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(counts()).toEqual(['1', '(1)'])

    main.push(0, {})
    await nextTick()
    expect(counts()).toEqual(['0', '(0)'])
    await expect.poll(() => runtime.personsQueue.mock.calls.length).toBe(3)
  } finally {
    held.release()
  }
})
