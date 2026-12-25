import { afterEach, beforeEach, expect, it } from 'vitest'
import RuntimeScreen from '../../src/renderer/src/components/RuntimeScreen.vue'
import { combinedPersonsQueue } from '../helpers/combined-persons-queue'
import { changedAfterTheReadSpacing } from './a-card-on-the-screen.fixture'
import { mount } from './harness'
import {
  changed,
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

const whole = () => combinedPersonsQueue(runtime)

async function openWaitingOnYou(queue: typeof whole) {
  runtime.personsQueue.mockImplementation(queue)
  const main = standInForMainsCount(1)
  const view = mount(RuntimeScreen, {})
  await expect.poll(() => view.all('waiting-badge').length).toBe(1)
  view.q('rail-waiting').click()
  await expect.poll(() => view.all('waiting-pill-work').length).toBe(1)
  return { view, main }
}

type Shown = { notes: number; empty: number; reading: number; count: string }

async function shows(view: ReturnType<typeof mount>, list: string, shown: Shown) {
  view.q(`waiting-pill-${list}`).click()
  await expect.poll(() => view.all('waiting-list-short').length).toBe(shown.notes)
  await expect.poll(() => view.all('waiting-list-none').length).toBe(shown.empty)
  expect(view.all('loading-cards')).toHaveLength(shown.reading)
  expect(view.q(`waiting-pill-count-${list}`).textContent?.trim()).toBe(shown.count)
}

const NOTHING = { notes: 0, empty: 1, reading: 0, count: '0' }

it.each([
  {
    name: 'only ever read behind a write',
    queue: partial(true),
    shown: { notes: 0, empty: 0, reading: 1, count: '' },
  },
  {
    name: 'not read in full',
    queue: partial(false),
    shown: { notes: 1, empty: 0, reading: 0, count: '' },
  },
  { name: 'read whole', queue: whole, shown: NOTHING },
])('an empty list says only what is known when it was $name', async ({ queue, shown }) => {
  const { view, main } = await openWaitingOnYou(queue)
  main.push(0)
  for (const list of ['work', 'approvals']) await shows(view, list, shown)
})

it('keeps saying a list is empty while later reads of it are only behind a write', async () => {
  const { view, main } = await openWaitingOnYou(whole)
  main.push(0)
  await shows(view, 'work', NOTHING)
  runtime.personsQueue.mockImplementation(partial(true))
  await changedAfterTheReadSpacing(() => changed({ what: 'persons' }))
  // The badge's mark says the newer answer has landed.
  await expect.poll(() => view.q('waiting-badge').textContent).toContain('*')
  for (const list of ['work', 'approvals']) await shows(view, list, NOTHING)
})

it('says no list is empty while the main process counts more than the lists hold', async () => {
  const { view, main } = await openWaitingOnYou(whole)
  const READING = { notes: 0, empty: 0, reading: 1, count: '' }
  for (const list of ['questions', 'approvals']) await shows(view, list, READING)
  expect(view.q('waiting-on-you').textContent).not.toContain('No questions for you.')
  main.push(0)
  for (const list of ['questions', 'approvals']) await shows(view, list, NOTHING)
  main.push(1)
  await shows(view, 'questions', READING)
})
