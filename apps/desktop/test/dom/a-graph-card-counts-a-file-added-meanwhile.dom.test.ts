import { afterEach, beforeEach, expect, it } from 'vitest'
import { openPanel, panelRead } from './conversation-panel-screen'
import { conv, readingOf, task, withFiles } from './forest-fixture'
import {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const scope = { is: 'the-tree-of', conversation: 'fictional-source' } as const
/** The open conversation, and a helper whose root and task hold `files` files each. */
const reading = (files: number) =>
  readingOf(
    [
      conv('fictional-source', null, { identity: 'brobot' }),
      conv('fictional-helper', 'fictional-source', {
        identity: 'baker',
        rootFiles: { piece: 'root_helper', label: 'W2', count: files },
      }),
      withFiles(
        task('fictional-helper', 'work_bread', 'W1.1', 'Bake the bread', 'fictional-source'),
        files,
      ),
    ],
    scope,
  )

it('a file added to another conversation’s work shows on its card while the graph is open', async () => {
  runtime.whoCalledWhom.mockResolvedValue(panelRead())
  runtime.forestReading.mockResolvedValue(reading(1))
  const screen = await openPanel(RuntimeScreen, false)
  await expect.poll(() => screen.all('main-tab-graph').length).toBe(1)
  screen.q('main-tab-graph').click()
  const counts = () =>
    ['forest-root-files', 'forest-task-files'].map((hook) =>
      screen.all(hook).map((one) => one.textContent?.trim()),
    )
  await expect.poll(counts).toEqual([['1'], ['1']])

  runtime.forestReading.mockResolvedValue(reading(2))
  changed({ what: 'files' })
  await expect.poll(counts).toEqual([['2'], ['2']])
})

it('a file added while the conversation itself is on screen reads no graph', async () => {
  runtime.whoCalledWhom.mockResolvedValue(panelRead())
  const screen = await openPanel(RuntimeScreen, false)
  await expect.poll(() => screen.all('main-tab-graph').length).toBe(1)
  const before = runtime.forestReading.mock.calls.length
  changed({ what: 'files' })
  await new Promise((done) => setTimeout(done, 200))
  expect(runtime.forestReading).toHaveBeenCalledTimes(before)
})
