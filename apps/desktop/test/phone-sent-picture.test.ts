import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import type { NativeImage } from 'electron'
import { chromium } from 'playwright'
import { describe, expect, it, vi } from 'vitest'
import type { SessionStore } from '../src/main/db/session-store'
import { sentPictures } from '../src/main/phone/sent-picture'
import { AgentInputReads } from '../src/main/runtime/host-split/agent-input-reads'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover, SESSION } from './helpers/queue-fixtures'
import { fixtureFolder } from './lib/host-fixture'

const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGOQm3SKJMQwqmFUw/DVAABI7noQMgZNsAAAAABJRU5ErkJggg==',
  'base64',
)
const handed = (path: string) => ({ path, kind: 'file' as const, outsideCwd: true })
const message = (ordinal: number, files: string[]) => ({
  ordinal,
  at: ordinal,
  event: { type: 'user_turn' as const, text: 'This is the bed.', attachments: files.map(handed) },
})

describe('the picture the phone is given', () => {
  const small = {
    isEmpty: () => false,
    toJPEG: () => Buffer.from('small photo'),
    toPNG: () => Buffer.from('small picture'),
  } as unknown as NativeImage

  it('is the small one the system makes, however large the file', async () => {
    const at = fixtureFolder('fictional-sent-picture-')
    const photo = join(at, 'bed.jpg')
    writeFileSync(photo, Buffer.alloc(5 * 1024 * 1024))
    const asked = vi.fn(async () => small)
    const picture = await sentPictures(asked)(photo)
    expect(picture?.contentType).toBe('image/jpeg')
    expect(await buffer(picture!.body)).toEqual(Buffer.from('small photo'))
    expect(asked).toHaveBeenCalledOnce()
    // The small one is only sent: nothing of it is kept beside the file.
    expect(readdirSync(at)).toEqual(['bed.jpg'])
  })

  it.each([
    ['the system makes none', null],
    ['the system could not make one', () => Promise.reject(new Error('no thumbnail'))],
  ])('is the file itself where %s, unless that is very large', async (_, thumbnailOf) => {
    const at = fixtureFolder('fictional-sent-picture-')
    const pictures = sentPictures(thumbnailOf)
    writeFileSync(join(at, 'bed.png'), PICTURE)
    const picture = await pictures(join(at, 'bed.png'))
    expect(picture?.contentType).toBe('image/png')
    expect(await buffer(picture!.body)).toEqual(PICTURE)
    writeFileSync(join(at, 'huge.png'), Buffer.alloc(4 * 1024 * 1024 + 1))
    expect(await pictures(join(at, 'huge.png'))).toBeNull()
  })

  it('is none for a file that is no picture, a link to one, or a file that is gone', async () => {
    const at = fixtureFolder('fictional-sent-picture-')
    const pictures = sentPictures(async () => small)
    writeFileSync(join(at, 'notes.txt'), 'words')
    symlinkSync(join(at, 'notes.txt'), join(at, 'notes.png'))
    mkdirSync(join(at, 'folder.png'))
    for (const name of ['notes.txt', 'notes.png', 'folder.png', 'gone.png'])
      expect(await pictures(join(at, name)), name).toBeNull()
  })
})

/** The door as the app builds it, over the messages of one conversation. */
function doorOver(files: string[]) {
  const rows = [message(4, files)]
  const reads = new AgentInputReads(
    () =>
      ({
        store: {
          eventsFrom: (id: string, from: number) =>
            id === SESSION ? rows.filter((row) => row.ordinal >= from) : [],
        } as unknown as SessionStore,
      }) as never,
    {} as never,
  )
  const pictures = sentPictures(null)
  return vi.fn(async (sessionId: string, ordinal: number, at: number) => {
    const path = reads.attachedPath(sessionId, ordinal, at)
    return path === null ? null : pictures(path)
  })
}

it('is given only to a phone that was let in', async () => {
  const at = fixtureFolder('fictional-sent-picture-')
  writeFileSync(join(at, 'bed.png'), PICTURE)
  const sentPicture = doorOver([join(at, 'bed.png')])
  const access = await servePhoneOver(oneConversationHost(handover([]), 'fictional-let-in'), {
    sentPicture,
  })
  try {
    const answer = await fetch(new URL(`/sent/${SESSION}/4/0`, access.scanUrl))
    expect(answer.status).toBe(401)
    expect(await answer.text()).toBe('Unauthorized')
    expect(sentPicture).not.toHaveBeenCalled()
  } finally {
    await access.stop()
  }
})

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'the phone shows a sent picture, and any other sent file as a name that is no button',
  async () => {
    const at = fixtureFolder('fictional-sent-picture-')
    writeFileSync(join(at, 'bed.png'), PICTURE)
    const files = [join(at, 'notes.pdf'), join(at, 'bed.png'), join(at, 'gone.png')]
    const sentPicture = doorOver(files)
    const access = await servePhoneOver(
      oneConversationHost(handover([message(4, files)] as never), 'fictional-sent-picture'),
      { sentPicture },
    )
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 320, height: 568 } })
        phone.setDefaultTimeout(8_000)
        await phone.goto(access.scanUrl)
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
        const sent = phone.locator('[data-cy="user-attachments"]')
        const picture = sent.locator('[data-cy="sent-picture"]')
        await sent.locator('[data-cy="attachment-chip"]').nth(1).waitFor()
        expect(await picture.allInnerTexts()).toEqual(['bed.png'])
        await picture.locator('img').scrollIntoViewIfNeeded()
        await expect
          .poll(() =>
            picture.locator('img').evaluate((img: { naturalWidth: number }) => img.naturalWidth),
          )
          .toBe(16)
        expect(sentPicture).toHaveBeenCalledWith(SESSION, 4, 1)
        expect(sentPicture).not.toHaveBeenCalledWith(SESSION, 4, 0)

        // Let in, a phone still gets only what a message of that conversation handed over.
        const status = async (place: string) =>
          (await phone.request.get(new URL(`/sent/${place}`, access.scanUrl).href)).status()
        expect(await status(`${SESSION}/4/1`)).toBe(200)
        for (const nowhere of [
          `${SESSION}/4/0`,
          `${SESSION}/4/2`,
          `${SESSION}/4/9`,
          `${SESSION}/3/1`,
          `${SESSION}/words/1`,
          'sess_another/4/1',
        ])
          expect(await status(nowhere), nowhere).toBe(404)

        const chips = sent.locator('[data-cy="attachment-chip"]')
        expect(await chips.allInnerTexts()).toEqual(['notes.pdf', 'gone.png'])
        // The only button left beside a name copies its path.
        expect(
          await sent.getByRole('button').evaluateAll((all) => all.map((one) => one.dataset.cy)),
        ).toEqual(['attachment-copy', 'attachment-copy'])
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
)
