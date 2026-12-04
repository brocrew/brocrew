import { afterEach, beforeEach, expect, it } from 'vitest'
import RuntimeScreen from '../../src/renderer/src/components/RuntimeScreen.vue'
import { combinedPersonsQueue } from '../helpers/combined-persons-queue'
import { mount } from './harness'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'
import { standInForMainsCount } from './mains-waiting-count'

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const MIXED = ['incidents', 'stalled', 'stopped', 'instructionAsks', 'mcpServerRequests'] as const

/** The queue as main answers it when the mixed parts are partial, behind a write or not. */
const partial = (behind: boolean) => async () => {
  const queue = await combinedPersonsQueue(runtime)
  const covers = { ...queue.published.covers }
  for (const part of MIXED) {
    covers[part] = {
      population: 'persons',
      scope: part,
      complete: false,
      ids: [],
      ...(behind ? { behind: true as const } : {}),
    }
  }
  return { ...queue, published: { ...queue.published, covers } }
}

it.each([
  { name: 'read whole while a write landed', behind: true, notes: 0 },
  { name: 'not read in full', behind: false, notes: 1 },
])('says a list could not be read only when it was $name', async ({ behind, notes }) => {
  runtime.personsQueue.mockImplementation(partial(behind))
  standInForMainsCount(1)
  const view = mount(RuntimeScreen, {})
  await expect.poll(() => view.all('waiting-badge').length).toBe(1)
  view.q('rail-waiting').click()
  for (const list of ['work', 'approvals']) {
    await expect.poll(() => view.all(`waiting-pill-${list}`).length).toBe(1)
    view.q(`waiting-pill-${list}`).click()
    await expect.poll(() => view.all('waiting-list-short').length).toBe(notes)
  }
})
