import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import OverlayHost from '../../src/renderer/src/components/OverlayHost.vue'
import RuntimeScreen from '../../src/renderer/src/components/RuntimeScreen.vue'
import { useOverlays } from '../../src/renderer/src/lib/overlay-store'
import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import { aWaitingPageWithEveryCard } from './a-waiting-page-with-every-card'
import { mount, unmountAll } from './harness'
import { standInForMainsCount } from './mains-waiting-count'
import { disposeRuntimeScreenFixture, installRuntimeScreenFixture } from './runtime-screen-fixture'

afterEach(() => {
  unmountAll()
  usePersonsQueue().forget()
})

it('counts and renders all five waiting kinds in the mounted corner and page', async () => {
  const page = await aWaitingPageWithEveryCard(1351, 1200, true, false, undefined, true)
  const lists = ['questions', 'todo', 'approvals', 'work', 'reply']
  const totals = lists.map((list) => Number(page.q(`waiting-pill-count-${list}`).textContent))
  expect(totals).toEqual([2, 1, 5, 1, 1])
  expect(page.q('waiting-intro').textContent?.trim()).toBe('10 things need you.')
  const rows = (host: HTMLElement) =>
    [...host.querySelectorAll('[data-cy^="persons-queue-row-"]')]
      .map((row) => row.getAttribute('data-cy'))
      .sort()
  const queueRows = rows(page.host)
  expect(queueRows).toHaveLength(5)

  const cards = [
    ['waiting-todo-req_todo', 'persons-queue-todo-req_todo'],
    ['waiting-ask-iprop_1', 'persons-queue-ask-iprop_1'],
    ['waiting-server-request-mcp_1', 'persons-queue-server-request-mcp_1'],
    ['waiting-incidents-work_51', 'persons-queue-incidents-work_51'],
    ['waiting-recoveries-work_61', 'persons-queue-recoveries-work_61'],
    ['waiting-reply-work_71', 'persons-queue-reply-work_71'],
    ['persons-queue-stopped-work_41', 'persons-queue-stopped-work_41'],
  ] as const
  for (const [onPage] of cards) expect(page.all(onPage), onPage).toHaveLength(1)
  expect(page.q('waiting-incidents-work_51').getAttribute('data-kind')).toBe('stopped')
  expect(page.all('waiting-incidents-look-work_51')).toHaveLength(1)
  expect(page.all('persons-queue-stopped-look-work_41')).toHaveLength(1)

  unmountAll()
  const corner = mount(OverlayHost, { label: 'Sample report' })
  await nextTick()
  if (corner.q('persons-queue-toggle').getAttribute('aria-expanded') === 'false') {
    corner.q('persons-queue-toggle').click()
    await nextTick()
  }
  expect(Number(corner.q('persons-queue-count').textContent)).toBe(
    totals.reduce((sum, count) => sum + count, 0),
  )
  expect(rows(corner.host)).toEqual(queueRows)
  for (const [, inCorner] of cards) expect(corner.all(inCorner), inCorner).toHaveLength(1)
  expect(corner.q('persons-queue-incidents-work_51').getAttribute('data-kind')).toBe('stopped')
  expect(corner.all('persons-queue-incidents-look-work_51')).toHaveLength(1)
  expect(corner.all('persons-queue-stopped-look-work_41')).toHaveLength(1)
  expect(corner.all('persons-queue-stopped-look-work_51')).toHaveLength(0)
})

it('shows a locally visible provider choice in the runtime corner while the shared count catches up', async () => {
  installRuntimeScreenFixture()
  try {
    const readAgents = window.api.runtime.agentIdentities
    const agents = await readAgents()
    vi.spyOn(window.api.runtime, 'agentIdentities').mockResolvedValue({
      ...agents!,
      use: agents!.use.map((agent) => ({
        ...agent,
        runsOn: {
          provider: null,
          from: 'its-conversations-differ',
          startedOn: { claude: 1, codex: 1 },
        },
      })),
    })
    const main = standInForMainsCount(0)
    const screen = mount(RuntimeScreen, {}, { width: 1440, height: 950 })
    screen.q('rail-waiting').click()
    await expect.poll(() => screen.all('waiting-provider-not-chosen-editor').length).toBe(1)
    expect(screen.q('waiting-pill-count-approvals').textContent?.trim()).toBe('1')
    expect(screen.all('waiting-intro')).toHaveLength(0)

    useOverlays().open({ kind: 'newAgent' })
    await nextTick()
    expect(screen.q('persons-queue-count').textContent?.trim()).toBe('0')
    screen.q('persons-queue-toggle').click()
    await nextTick()
    const choice = screen
      .q('persons-queue-body')
      .querySelector<HTMLButtonElement>('[data-cy="waiting-provider-choose-editor"]')
    expect(choice).not.toBeNull()

    main.push(1)
    await nextTick()
    expect(screen.q('persons-queue-count').textContent?.trim()).toBe('1')
    expect(screen.q('waiting-intro').textContent?.trim()).toBe('1 thing needs you.')
    choice!.click()
    await nextTick()
    expect(useOverlays().overlay.value).toMatchObject({
      kind: 'agentProfile',
      profileSlug: 'editor',
      section: 'settings',
    })
  } finally {
    vi.restoreAllMocks()
    disposeRuntimeScreenFixture()
  }
})
