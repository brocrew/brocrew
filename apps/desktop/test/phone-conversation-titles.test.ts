import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type { ConversationIdentity } from '../src/shared/conversation-title'
import {
  conversationRowView,
  listedConversationRow,
} from '../src/renderer/src/lib/conversation-row-view'
import { listed, oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { phoneStarredEntry } from './helpers/phone-starred-entry'
import { handover, SESSION } from './helpers/queue-fixtures'

const task = { label: 'W5', title: 'Review the garden plan' }
const identity: ConversationIdentity = {
  conversation: SESSION,
  address: 'W3',
  title: 'Garden notes',
  author: { kind: 'person' },
}

it.each(['phone', 'agent'] as const)('uses the Mac conversation title in the %s row', (form) => {
  const row = listedConversationRow(
    {
      sessionId: SESSION,
      provider: 'claude',
      label: 'Worker',
      identity: 'worker',
      state: { is: 'active' },
      named: task,
      place: null,
      inAnotherWindow: false,
      updatedAt: 0,
    },
    null,
    null,
  )
  const context = {
    identity,
    agents: null,
    minute: 0,
    workByHolder: new Map(),
    providerLabel: (provider: string) => provider,
  }
  const mac = conversationRowView(row, context)
  const phone = conversationRowView(row, { ...context, form })
  expect(phone.title).toBe(mac.title)
  expect(phone.title).toBe(identity.title)
  expect(phone.address).toBeFalsy()
  expect(phone.namedByYou).toBeFalsy()
  const fallback = conversationRowView(row, { ...context, identity: undefined, form })
  expect({ ...phone, title: fallback.title, titleHint: fallback.titleHint }).toEqual({
    ...fallback,
    titleHint: fallback.titleHint,
  })
})

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'reads renamed titles in the phone header, lists, stars and running rows, and follows a rename',
  async () => {
    const opened = handover([])
    const base = oneConversationHost(opened, 'fictional-title-reading')
    const starId = 'fictional-starred-conversation'
    let title = identity.title
    const host = {
      ...base,
      look: (id: string) => ({ ...opened, sessionId: id }),
      listConversations: () => ({
        ...base.listConversations(),
        resumable: [{ ...listed(opened, opened.cwd), named: task, state: { is: 'active' } }],
      }),
      listStarredConversations: () => [phoneStarredEntry(starId, 'Earlier library title')],
      readConversationIdentities: ({ sessionIds }: { sessionIds: readonly string[] }) =>
        sessionIds.map((conversation) => ({
          ...identity,
          conversation,
          title: conversation === starId ? 'Kept garden notes' : title,
        })),
      processMemory: () => ({ conversations: [{ conversation: SESSION, bytes: 1024 }] }),
    }
    const access = await servePhoneOver(host)
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        await phone.goto(access.scanUrl)
        await phone.getByTitle('Mac · Connected', { exact: true }).waitFor()
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        const list = phone.getByRole('region', { name: 'Conversations', exact: true })
        const row = list.locator(`[data-cy="open-session-${SESSION}"]`)
        await row.click()
        const header = phone.locator('[data-cy="conversation-title"]')
        const headerTitle = async () => (await header.textContent())?.trim()
        await expect.poll(headerTitle).toBe(title)
        expect(await phone.locator('.session-header .title-detail').count()).toBe(0)
        expect(
          await phone.locator('.session-header [data-cy="conversation-address"]').count(),
        ).toBe(0)
        await phone.getByRole('button', { name: 'Back', exact: true }).click()
        await expect.poll(() => row.locator('strong').textContent()).toBe(title)
        const starred = list.locator(`[data-cy="open-starred-${starId}"]`)
        await expect.poll(() => starred.locator('strong').textContent()).toBe('Kept garden notes')
        await starred.click()
        await expect.poll(headerTitle).toBe('Kept garden notes')
        await phone.getByRole('button', { name: 'Back', exact: true }).click()
        await phone.getByRole('button', { name: '1 running', exact: true }).click()
        const running = phone.getByRole('region', { name: 'Status', exact: true }).locator('strong')
        await expect.poll(() => running.textContent()).toBe(title)
        title = 'Garden notes for spring'
        access.publish({ kind: 'change', message: { what: 'work' } })
        await expect.poll(() => running.textContent()).toBe(title)
        await phone.getByRole('button', { name: 'Back', exact: true }).click()
        await expect.poll(() => row.locator('strong').textContent()).toBe(title)
        await row.click()
        await expect.poll(headerTitle).toBe(title)
        title = 'Garden notes for summer'
        access.publish({ kind: 'change', message: { what: 'work' } })
        await expect.poll(headerTitle).toBe(title)
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)
