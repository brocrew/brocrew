import { networkInterfaces } from 'node:os'
import { chromium, type Locator } from 'playwright'
import { expect, it } from 'vitest'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import {
  askedOfAPerson,
  handover,
  PENDING,
  routedProviderQuestion,
  SESSION,
} from './helpers/queue-fixtures'

// A phone reaches the page at the computer's network address, over plain http. A browser offers no
// clipboard there, as it does on this machine's own address, where every other phone test runs.
const address = Object.values(networkInterfaces())
  .flat()
  .find((one) => one?.family === 'IPv4' && !one.internal)?.address

const todo = routedProviderQuestion(
  askedOfAPerson({ requestId: 'req_fictional', askedBy: 'sess_fictional_asker' }),
  () => 'Ada',
  undefined,
  { raisedBy: 'this-app', action: { text: 'Read https://example.com/todo first.', files: [] } },
)
const permission = PENDING[1]!
const asksToOpen = {
  ...permission,
  event: {
    ...permission.event,
    mcpServerAsks: { server: 'fictional', url: 'https://example.com/authorize?state=abc' },
  },
} as typeof permission
const sentWithAFile: typeof permission = {
  ordinal: 0,
  at: 1,
  event: {
    type: 'user_turn',
    text: 'Read the notes.',
    attachments: [{ path: '/work/notes.md', kind: 'file', outsideCwd: false }],
  },
}

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1' || address === undefined)(
  'every Copy on the phone page puts its text on the clipboard over the network',
  async () => {
    const base = oneConversationHost(handover([sentWithAFile, asksToOpen]), 'fictional-copy')
    const queue = base.personsQueue()
    const access = await servePhoneOver(
      {
        ...base,
        personsQueue: () => ({ ...queue, questions: { ...queue.questions, rows: [todo] } }),
        resolveProviderLaunch: () => {
          throw new Error('Fictional launch detail.')
        },
        agentIdentities: () => ({
          identities: [],
          foldersWithoutARow: [],
          use: [],
          defaultApprovalMode: 'ask',
          externalMcpServers: [],
        }),
      },
      { host: address! },
    )
    try {
      const browser = await chromium.launch()
      try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
        const phone = await context.newPage()
        phone.setDefaultTimeout(8_000)
        const other = await context.newPage()
        await other.setContent('<textarea></textarea>')
        await phone.goto(access.scanUrl)
        await phone.getByTitle('· Connected').waitFor()
        expect(await phone.evaluate('navigator.clipboard')).toBeUndefined()

        const copies = async (button: Locator, text: string) => {
          await button.click()
          await other.locator('textarea').fill('')
          await other.locator('textarea').press('ControlOrMeta+v')
          expect(await other.locator('textarea').inputValue()).toBe(text)
          expect(await phone.locator('body > textarea').count()).toBe(0)
          expect(await phone.getByText(/didn't copy|n[’']t copy/).count()).toBe(0)
        }

        await copies(
          phone.locator('[data-screen="waiting"] [data-cy="message-link-copy"]'),
          'https://example.com/todo',
        )
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone.getByRole('button', { name: 'New', exact: true }).click()
        await phone.locator('[data-screen="new"] [data-cy="error-details-toggle"]').click()
        await copies(
          phone.locator('[data-screen="new"] [data-cy="error-details-copy"]'),
          'Fictional launch detail.',
        )
        await phone.locator('.header-back:visible').click()
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
        await copies(
          phone.locator('[data-screen="conversation"] [data-cy="attachment-copy"]'),
          '/work/notes.md',
        )
        await copies(
          phone.locator('[data-screen="conversation"] [data-cy="permission-copy-link"]'),
          'https://example.com/authorize?state=abc',
        )
        // The focus is back where it was pressed.
        expect(await phone.locator(':focus').getAttribute('data-cy')).toBe('permission-copy-link')
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)
