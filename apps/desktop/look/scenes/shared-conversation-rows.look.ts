import { expect } from 'vitest'
import type { ConversationIdentityBatchInput } from '../../src/shared/conversation-title'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import { scene } from '../capture'
import { listingOf } from '../../test/lib/listing-of'
import { identities, workerRows } from '../../test/dom/parallel-workers-fixture'
import { openableRow, settleTheRail } from '../../test/dom/ordinary-rail-rows.fixture'

scene('shared-conversation-rows', async (stage) => {
  const rows = [
    ...workerRows(),
    { ...openableRow('/made-up/project', Date.now()), sessionId: 'idle-conversation' },
    {
      ...openableRow('/made-up/control', Date.now()),
      sessionId: 'main-conversation',
      profileId: 'brobot',
      named: { label: 'W90', title: 'Build a website' },
    },
  ]
  window.api = {
    runtime: { listConversations: listingOf(async () => rows) },
  } as never
  for (const [left, collapsed] of [
    [0, false],
    [280, true],
    [370, false],
  ] as const) {
    const mounted = stage.mount(
      SideRail,
      {
        open: [],
        activeId: 'recipe-1',
        place: null,
        agents: identities(),
        collapsed,
        readIdentities:
          left === 370
            ? async ({ sessionIds }: ConversationIdentityBatchInput) =>
                sessionIds
                  .filter((id) => id !== 'recipe-3')
                  .map((id) => ({
                    conversation: id,
                    address: id,
                    title:
                      rows.find((row) => row.sessionId === id)?.named?.title ??
                      'A saved conversation',
                    author: null,
                  }))
            : undefined,
      },
      { width: collapsed ? 64 : 251.68, height: 900 },
    )
    mounted.host.style.position = 'absolute'
    mounted.host.style.left = `${left}px`
    mounted.host.style.top = '0'
    await settleTheRail()
    expect(mounted.host.querySelectorAll('.rail-row')).toHaveLength(rows.length)
    if (left === 370)
      await expect
        .poll(() => mounted.host.querySelector('[data-cy="rail-address-recipe-1"]') !== null)
        .toBe(true)
  }
})
