import fs from 'node:fs'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { ANA, boot, temporary } from './harness.js'
import type { FakeMessage } from './fakeGoogle.js'

const invoice: FakeMessage = {
  id: 'm1',
  threadId: 't1',
  labelIds: ['INBOX', 'UNREAD'],
  snippet: 'Your invoice is attached',
  headers: {
    From: 'Ines Calder <ines@example.invalid>',
    To: ANA,
    Subject: 'Invoice 42',
    Date: 'Tue, 8 Dec 2026 09:00:00 +0000',
    'Message-ID': '<invoice42@example.invalid>',
  },
  text: 'Hello Ana,\nthe invoice is attached.',
  files: [
    {
      attachmentId: 'att-1',
      filename: 'invoice.pdf',
      mimeType: 'application/pdf',
      bytes: Buffer.from('%PDF fictional'),
    },
  ],
}
const newsletter: FakeMessage = {
  id: 'm2',
  threadId: 't2',
  labelIds: ['INBOX'],
  snippet: 'Rowing news',
  headers: {
    From: 'Club <club@example.invalid>',
    To: ANA,
    Subject: 'Rowing news',
    Date: 'Wed, 9 Dec 2026 09:00:00 +0000',
  },
  html: '<style>p{}</style><p>Training moves to <b>Thursday</b> &amp; Friday</p><div>See you</div>',
}
async function mailbox() {
  const f = await boot({ linked: [{ email: ANA }] })
  f.google.box(ANA).messages.push(invoice, newsletter)
  return f
}
const decodeRaw = (raw: string) => Buffer.from(raw, 'base64url').toString('utf8')

it('searches mail and shows each message in short', async () => {
  const f = await mailbox()
  const found = await f.call('gmail_search', { query: 'invoice' })
  expect(found.messages).toEqual([
    {
      id: 'm1',
      threadId: 't1',
      from: 'Ines Calder <ines@example.invalid>',
      to: ANA,
      subject: 'Invoice 42',
      date: 'Tue, 8 Dec 2026 09:00:00 +0000',
      snippet: 'Your invoice is attached',
      labels: ['INBOX', 'UNREAD'],
    },
  ])
  expect((await f.call('gmail_search', { limit: 1 })).nextPage).toBe('1')
  expect((await f.call('gmail_search', { limit: 1, page: '1' })).messages[0].id).toBe('m2')
  expect(f.google.lastSearch.q).toBeUndefined()
  expect(
    (await f.call('gmail_search', { label: 'UNREAD' })).messages.map(
      (one: { id: string }) => one.id,
    ),
  ).toEqual(['m1'])
})

it('reads a message: text, or text of the HTML, and its attachments', async () => {
  const f = await mailbox()
  const one = await f.call('gmail_read', { id: 'm1' })
  expect(one).toMatchObject({
    body: 'Hello Ana,\nthe invoice is attached.',
    messageId: '<invoice42@example.invalid>',
    attachments: [
      { attachmentId: 'att-1', name: 'invoice.pdf', type: 'application/pdf', bytes: 14 },
    ],
  })
  expect((await f.call('gmail_read', { id: 'm2' })).body).toBe(
    'Training moves to Thursday & Friday\nSee you',
  )
  expect(await f.refused('gmail_read', { id: 'nope' })).toBe(
    'Google refused (404): Requested entity was not found.',
  )
})

it('returns a very long message whole', async () => {
  const f = await mailbox()
  f.google
    .box(ANA)
    .messages.push({ ...newsletter, id: 'm3', html: undefined, text: 'x'.repeat(150_000) })
  const body: string = (await f.call('gmail_read', { id: 'm3' })).body
  expect(body).toBe('x'.repeat(150_000))
})

it('lists labels and saves an attachment to downloads, under a name it chooses', async () => {
  const f = await mailbox()
  expect((await f.call('gmail_labels')).labels.map((one: { name: string }) => one.name)).toEqual([
    'INBOX',
    'Receipts',
  ])
  const saved = await f.call('gmail_download_attachment', {
    id: 'm1',
    attachment: 'att-1',
    name: '../../evil/invoice.pdf',
  })
  expect(path.dirname(saved.saved)).toBe(f.config.downloads)
  expect(path.basename(saved.saved)).toMatch(/^[0-9a-f]{8}_\.\._\.\._evil_invoice\.pdf$/)
  expect(fs.readFileSync(saved.saved, 'utf8')).toBe('%PDF fictional')
  expect(saved.bytes).toBe(14)
})

it('leaves no part of an attachment in downloads when the disk fills up', async () => {
  const f = await mailbox()
  const full = Object.assign(new Error('ENOSPC: no space left on device, write'), {
    code: 'ENOSPC',
  })
  const { writeFileSync, write } = fs
  const isIt = (data: unknown): data is Buffer =>
    Buffer.isBuffer(data) && data.toString() === '%PDF fictional'
  // Four bytes fit, whether the file is written at once or as a stream.
  vi.spyOn(fs, 'writeFileSync').mockImplementation((file, data, options) => {
    if (!isIt(data)) return writeFileSync(file, data, options)
    writeFileSync(file, data.subarray(0, 4), options)
    throw full
  })
  vi.spyOn(fs, 'write').mockImplementation(((fd: number, data: Buffer, ...rest: unknown[]) => {
    if (!isIt(data)) return write(fd, data, ...(rest as [number, number, number, () => void]))
    write(fd, data, 0, 4, 0, () => (rest.at(-1) as (error: Error) => void)(full))
  }) as typeof fs.write)
  await f.refused('gmail_download_attachment', { id: 'm1', attachment: 'att-1' })
  expect(fs.readdirSync(f.config.downloads)).toEqual([])
})

it('makes a draft, and there is no way to send', async () => {
  const f = await mailbox()
  const names = (await f.client.listTools()).tools.map((one) => one.name)
  expect(names.filter((name) => /send/i.test(name))).toEqual([])
  expect(names).toContain('gmail_create_draft')
  const made = await f.call('gmail_create_draft', {
    to: ['ines@example.invalid', 'tomas@example.invalid'],
    cc: ['club@example.invalid'],
    subject: 'Réunion',
    body: 'Bonjour — à jeudi',
  })
  const stored = f.google.box(ANA).drafts.get(made.id)!
  const text = decodeRaw(stored.raw)
  expect(text).toContain('To: ines@example.invalid, tomas@example.invalid\r\n')
  expect(text).toContain('Cc: club@example.invalid\r\n')
  expect(text).toContain(`Subject: =?UTF-8?B?${Buffer.from('Réunion').toString('base64')}?=\r\n`)
  expect(text).toContain('Content-Type: text/plain; charset=UTF-8')
  expect(
    Buffer.from(text.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8'),
  ).toBe('Bonjour — à jeudi')
  expect(text).not.toMatch(/^Bcc:/m)
})

it('keeps a line break in a subject from adding headers', async () => {
  const f = await mailbox()
  const made = await f.call('gmail_create_draft', {
    to: ['a@example.invalid'],
    subject: 'Hello\r\nBcc: spy@example.invalid',
    body: 'x',
  })
  const text = decodeRaw(f.google.box(ANA).drafts.get(made.id)!.raw)
  expect(text).not.toMatch(/^Bcc:/m)
  expect(text).toContain('Subject: Hello Bcc: spy@example.invalid\r\n')
})

it('puts a reply in its thread, with the headers a mail program reads', async () => {
  const f = await mailbox()
  const made = await f.call('gmail_create_draft', {
    to: ['ines@example.invalid'],
    subject: 'Re: Invoice 42',
    body: 'Paid.',
    replyTo: 'm1',
  })
  const stored = f.google.box(ANA).drafts.get(made.id)!
  expect(stored.threadId).toBe('t1')
  const text = decodeRaw(stored.raw)
  expect(text).toContain('In-Reply-To: <invoice42@example.invalid>\r\n')
  expect(text).toContain('References: <invoice42@example.invalid>\r\n')
})

it('attaches any file named by its absolute path, and says what is wrong with one it cannot use', async () => {
  const f = await mailbox()
  const folder = temporary()
  const inside = path.join(folder, 'report.pdf')
  fs.writeFileSync(inside, 'fictional report')
  const made = await f.call('gmail_create_draft', {
    to: ['ines@example.invalid'],
    subject: 'Report',
    body: 'See attached.',
    html: true,
    attachments: [inside],
  })
  const text = decodeRaw(f.google.box(ANA).drafts.get(made.id)!.raw)
  expect(text).toContain('Content-Type: multipart/mixed; boundary=')
  expect(text).toContain('Content-Type: text/html; charset=UTF-8')
  expect(text).toContain('Content-Type: application/pdf; name="report.pdf"')
  expect(text).toContain(Buffer.from('fictional report').toString('base64'))

  const link = path.join(folder, 'link.pdf')
  fs.symlinkSync(inside, link)
  const draft = { to: ['a@example.invalid'], subject: 's', body: 'b' }
  await f.call('gmail_create_draft', { ...draft, attachments: [link] })
  expect(await f.refused('gmail_create_draft', { ...draft, attachments: ['report.pdf'] })).toBe(
    'Give the absolute path of the file.',
  )
  expect(
    await f.refused('gmail_create_draft', {
      ...draft,
      attachments: [path.join(folder, 'missing.pdf')],
    }),
  ).toBe('File not found.')
  expect(await f.refused('gmail_create_draft', { ...draft, attachments: [folder] })).toBe(
    'This is not a file.',
  )
  expect(f.google.box(ANA).drafts.size).toBe(2)
})

it('refuses attachments over 25 MB in all', async () => {
  const f = await mailbox()
  const big = path.join(temporary(), 'big.bin')
  fs.writeFileSync(big, Buffer.alloc(15 * 1024 * 1024))
  const second = path.join(temporary(), 'big2.bin')
  fs.writeFileSync(second, Buffer.alloc(15 * 1024 * 1024))
  expect(
    await f.refused('gmail_create_draft', {
      to: ['a@example.invalid'],
      subject: 's',
      body: 'b',
      attachments: [big, second],
    }),
  ).toContain('25 MB')
})

it('updates, lists and deletes drafts', async () => {
  const f = await mailbox()
  const made = await f.call('gmail_create_draft', {
    to: ['ines@example.invalid'],
    subject: 'First',
    body: 'one',
  })
  const updated = await f.call('gmail_update_draft', {
    id: made.id,
    to: ['tomas@example.invalid'],
    subject: 'Second',
    body: 'two',
  })
  expect(updated.id).toBe(made.id)
  expect(decodeRaw(f.google.box(ANA).drafts.get(made.id)!.raw)).toContain('Subject: Second')
  const listed = await f.call('gmail_list_drafts')
  expect(listed.drafts).toEqual([
    expect.objectContaining({ id: made.id, subject: 'Second', to: 'tomas@example.invalid' }),
  ])
  expect(await f.call('gmail_delete_draft', { id: made.id })).toEqual({ deleted: true })
  expect((await f.call('gmail_list_drafts')).drafts).toEqual([])
  expect(await f.refused('gmail_delete_draft', { id: made.id })).toContain('404')
})

it('refuses wrong arguments with a plain line', async () => {
  const f = await mailbox()
  expect(await f.refused('gmail_read', {})).toBe('invalid arguments: "id" is required')
  expect(await f.refused('gmail_search', { limit: 0 })).toBe(
    'invalid arguments: "limit" must be at least 1',
  )
  expect(await f.refused('gmail_search', { limit: '1' })).toBe(
    'invalid arguments: "limit" must be a whole number',
  )
  // No ceiling of our own: Google's own page size is the only limit.
  expect((await f.call('gmail_search', { limit: 500 })).messages).toHaveLength(2)
  expect(await f.refused('gmail_search', { nope: 1 })).toContain('unknown argument')
  expect(
    await f.refused('gmail_create_draft', { to: 'a@example.invalid', subject: 's', body: 'b' }),
  ).toContain('"to" must be a list')
})

it('lists drafts with only the draft permission', async () => {
  const f = await boot({ linked: [{ email: ANA, caps: ['gmail-drafts'] }] })
  const made = await f.call('gmail_create_draft', {
    to: ['a@example.invalid'],
    subject: 'Only drafts',
    body: 'x',
  })
  expect((await f.call('gmail_list_drafts')).drafts).toEqual([
    expect.objectContaining({ id: made.id }),
  ])
  expect(await f.refused('gmail_labels')).toContain('did not allow reading Gmail')
})
