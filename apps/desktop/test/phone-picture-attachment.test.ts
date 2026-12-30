import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { ClaudeRuntime } from '@brobot2/runtime/claude'
import { chromium, devices, webkit } from 'playwright'
import { expect, it, vi } from 'vitest'
import { createSessionStore } from '../src/main/db/session-store'
import { pastedImagesRoot, saveSentFileStream } from '../src/main/runtime/pasted-image'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover, SESSION } from './helpers/queue-fixtures'
import { RuntimeHost } from './helpers/test-host'
import { deferred } from './helpers/test-timing'
import {
  closeHostFixture,
  fixtureDatabase,
  fixtureFolder,
  fixtureHostPaths,
  fixtureProviderConfig,
  RecordingSink,
} from './lib/host-fixture'
import { ClaudeQueryDouble } from './lib/scripted-claude-query'

const picture = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGOQm3SKJMQwqmFUw/DVAABI7noQMgZNsAAAAABJRU5ErkJggg==',
  'base64',
)
const fileName = 'phone-picture.png'
const draft = 'What is in this picture?'

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'keeps the phone picture picker alive and sends the saved picture to the agent',
  async () => {
    const data = fixtureFolder('fictional-phone-picture-')
    const db = fixtureDatabase(data)
    const query = new ClaudeQueryDouble()
    const prompts: string[] = []
    const runtime = new ClaudeRuntime(
      ({ prompt }) => {
        async function* recordPrompts() {
          for await (const input of prompt) {
            const { content } = input.message
            prompts.push(
              typeof content === 'string'
                ? content
                : content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join(''),
            )
            yield input
          }
        }
        query.cli.listen(recordPrompts())
        query.emit({
          type: 'system',
          subtype: 'init',
          session_id: 'fictional-picture-provider-session',
          cwd: data,
        } as Parameters<ClaudeQueryDouble['emit']>[0])
        return query
      },
      async () => true,
    )
    vi.spyOn(runtime, 'listModels').mockResolvedValue([{ id: 'default', label: 'Default' }])
    const host = new RuntimeHost({
      store: createSessionStore(db),
      ...fixtureHostPaths(() => data),
      createRuntime: () => runtime,
      newSessionId: () => SESSION,
      readProviderConfig: fixtureProviderConfig,
    })
    const returnVerdict = deferred()
    try {
      await host.createSession(
        { provider: 'claude', connectionId: 'claude:sign-in', model: 'default', cwd: data },
        new RecordingSink(),
      )
      const files = pastedImagesRoot(data)
      const access = await servePhoneOver(
        {
          ...oneConversationHost({ ...handover([]), cwd: data }, 'picture'),
          send: host.send.bind(host),
        },
        {
          async handFile(file, cwd) {
            const verdict = await saveSentFileStream(files, file, cwd)
            await returnVerdict.promise
            return [verdict]
          },
        },
      )
      try {
        const engine = process.env.BROCREW_PHONE_WEBKIT === '1' ? webkit : chromium
        const browser = await engine.launch()
        try {
          const phone = await browser.newPage({
            ...devices['iPhone 13'],
            viewport: { width: 390, height: 844 },
          })
          phone.setDefaultTimeout(8_000)
          if (engine === webkit) {
            await phone.addInitScript({
              content: `
                const click = HTMLInputElement.prototype.click
                HTMLInputElement.prototype.click = function () {
                  if (this.type === 'file') window.picturePicker = new WeakRef(this)
                  click.call(this)
                }
              `,
            })
          }
          await phone.goto(access.scanUrl)
          await phone.getByTitle('Computer · Connected', { exact: true }).waitFor()
          await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
          await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
          const composer = phone.locator('textarea')
          await composer.fill(draft)

          const attach = phone.getByRole('button', { name: 'Attach files' })
          if (engine === webkit) {
            // An intercepted FileChooser holds the input alive itself, masking this bug.
            await attach.click()
            await phone.requestGC()
            const pickerSurvived = await phone.evaluate<boolean>(
              'window.picturePicker?.deref() !== undefined',
            )
            expect(pickerSurvived).toBe(true)
          } else {
            await Promise.all([phone.waitForEvent('filechooser'), attach.click()])
          }
          const picker = phone.locator('input[type="file"]')
          expect(await picker.count()).toBe(1)
          const upload = phone.waitForRequest(
            (request) => new URL(request.url()).pathname === '/api/attachment',
          )
          await Promise.all([
            upload,
            picker.setInputFiles({ name: fileName, mimeType: 'image/png', buffer: picture }),
          ])
          const pending = phone.getByText('Saving what you attached', { exact: false })
          await pending.waitFor()
          expect(await composer.inputValue()).toBe(draft)
          await phone.locator('[data-cy="send-prompt"]').click()
          expect(prompts.some((prompt) => prompt.includes(draft))).toBe(false)

          const response = phone.waitForResponse(
            (response) => new URL(response.url()).pathname === '/api/attachment',
          )
          returnVerdict.resolve()
          expect((await response).status()).toBe(200)
          const digest = createHash('sha256').update(picture).digest('hex').slice(0, 32)
          const savedPath = await realpath(join(files, digest, fileName))
          await expect
            .poll(() => prompts.find((prompt) => prompt.includes(draft)))
            .toContain(savedPath)
          expect(await readFile(savedPath)).toEqual(picture)
          await pending.waitFor({ state: 'hidden' })
          expect(await composer.inputValue()).toBe('')
          expect(await phone.locator('input[type="file"]').count()).toBe(0)
        } finally {
          await browser.close()
        }
      } finally {
        returnVerdict.resolve()
        await access.stop()
      }
    } finally {
      query.end()
      await closeHostFixture(host, db, data, pastedImagesRoot(data))
    }
  },
  30_000,
)

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'a pasted picture goes with the message, and one that cannot be sent says what to do instead',
  async () => {
    const root = fixtureFolder('fictional-phone-paste-')
    const send = vi.fn(async () => {})
    const access = await servePhoneOver(
      { ...oneConversationHost(handover([]), 'fictional-paste'), send },
      { handFile: async (file, cwd) => [await saveSentFileStream(root, file, cwd)] },
    )
    const browser = await chromium.launch()
    try {
      const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
      phone.setDefaultTimeout(8_000)
      await phone.goto(access.scanUrl)
      await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
      await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
      const box = phone.locator('section[aria-label="Conversation"] textarea')
      await box.fill(draft)
      const paste = (bytes: string) =>
        phone.evaluate(`{
        const bytes = Uint8Array.from(atob('${bytes}'), (one) => one.charCodeAt(0))
        const clipboardData = new DataTransfer()
        clipboardData.items.add(new File([bytes], 'image.png', { type: 'image/png' }))
        const paste = new ClipboardEvent('paste', { clipboardData, bubbles: true })
        document.querySelector('section[aria-label="Conversation"] textarea').dispatchEvent(paste)
      }`)
      await paste('')
      const refused = phone.locator('[data-cy="attach-refused"]')
      await expect
        .poll(() => refused.locator('.notice-words').innerText())
        .toBe('Choose a file to attach.')
      expect(await refused.locator('details').count()).toBe(0)

      await paste(picture.toString('base64'))
      await phone.locator('[data-cy="attached-file"]').waitFor()
      // It lies outside the agent's folder, as every file from a phone does.
      const outside = phone.locator('[data-cy="attached-outside"]')
      expect([await outside.count(), await outside.isVisible()]).toEqual([1, false])
      expect(await refused.count()).toBe(0)
      await phone.locator('[data-cy="send-prompt"]').click()
      await expect.poll(() => send.mock.calls.length).toBe(1)
      const [, words, , attached] = send.mock.calls[0] as unknown as [
        string,
        string,
        unknown,
        { path: string }[],
      ]
      expect(words).toBe(draft)
      expect(attached).toHaveLength(1)
      expect(await readFile(attached[0]!.path)).toEqual(picture)
    } finally {
      await browser.close()
      await access.stop()
    }
  },
  30_000,
)
