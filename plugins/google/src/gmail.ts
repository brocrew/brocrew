import type { Account } from './accounts.js'
import type { Google } from './google.js'
import { rawMessage, type Draft } from './mime.js'

interface Part {
  mimeType?: string
  filename?: string
  headers?: Array<{ name: string; value: string }>
  body?: { data?: string; size?: number; attachmentId?: string }
  parts?: Part[]
}
interface Message {
  id: string
  threadId: string
  labelIds?: string[]
  snippet?: string
  payload?: Part
}

const HEADERS = ['From', 'To', 'Cc', 'Subject', 'Date']
const MAX_BODY = 100_000
/** How many messages are fetched at once for a search. */
const AT_ONCE = 5

const header = (part: Part | undefined, name: string): string =>
  part?.headers?.find((one) => one.name.toLowerCase() === name.toLowerCase())?.value ?? ''
const summary = (m: Message) => ({
  id: m.id,
  threadId: m.threadId,
  from: header(m.payload, 'From'),
  to: header(m.payload, 'To'),
  subject: header(m.payload, 'Subject'),
  date: header(m.payload, 'Date'),
  snippet: m.snippet ?? '',
  labels: m.labelIds ?? [],
})

const decode = (data: string | undefined): string =>
  data ? Buffer.from(data, 'base64url').toString('utf8') : ''
const plain = (html: string): string =>
  html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

function walk(
  part: Part | undefined,
  into: { text: string[]; html: string[]; files: Part[] },
): void {
  if (!part) return
  if (part.filename && part.body?.attachmentId) into.files.push(part)
  else if (part.mimeType === 'text/plain') into.text.push(decode(part.body?.data))
  else if (part.mimeType === 'text/html') into.html.push(decode(part.body?.data))
  for (const child of part.parts ?? []) walk(child, into)
}

function readable(m: Message) {
  const found = { text: [] as string[], html: [] as string[], files: [] as Part[] }
  walk(m.payload, found)
  const body = (found.text.length ? found.text.join('\n') : plain(found.html.join('\n'))).trim()
  return {
    ...summary(m),
    cc: header(m.payload, 'Cc'),
    messageId: header(m.payload, 'Message-ID'),
    body:
      body.length > MAX_BODY ? body.slice(0, MAX_BODY) + '\n[cut: the message is longer]' : body,
    attachments: found.files.map((one) => ({
      attachmentId: one.body!.attachmentId,
      name: one.filename,
      type: one.mimeType,
      bytes: one.body!.size,
    })),
  }
}

export function gmail(google: Google, account: Account, base: string, signal?: AbortSignal) {
  const get = <T>(path: string, query?: Record<string, string | number | undefined>) =>
    google.json<T>(account, `${base}${path}`, { query, signal })
  const send = <T>(method: string, path: string, json?: unknown) =>
    google.json<T>(account, `${base}${path}`, { method, json, signal })

  async function metadata(id: string): Promise<Message> {
    const url = new URL(`${base}/messages/${encodeURIComponent(id)}`)
    url.searchParams.set('format', 'metadata')
    for (const name of HEADERS) url.searchParams.append('metadataHeaders', name)
    return google.json<Message>(account, url.toString(), { signal })
  }
  async function summaries(ids: string[]) {
    const out: Message[] = []
    for (let i = 0; i < ids.length; i += AT_ONCE)
      out.push(...(await Promise.all(ids.slice(i, i + AT_ONCE).map(metadata))))
    return out.map(summary)
  }
  /** A draft's reply headers, taken from the message it answers. */
  async function replyHeaders(id: string) {
    const m = await get<Message>(`/messages/${encodeURIComponent(id)}`, {
      format: 'metadata',
      metadataHeaders: 'Message-ID',
    })
    const messageId = header(m.payload, 'Message-ID')
    return { threadId: m.threadId, inReplyTo: messageId, references: messageId }
  }
  async function draftBody(draft: Draft, replyTo: string | undefined) {
    const reply = replyTo ? await replyHeaders(replyTo) : undefined
    return {
      message: {
        raw: rawMessage({ ...draft, ...(reply ?? {}) }),
        ...(reply ? { threadId: reply.threadId } : {}),
      },
    }
  }
  const shownDraft = (d: { id: string; message?: Message }) => ({
    ...(d.message?.payload ? summary(d.message) : {}),
    id: d.id,
    messageId: d.message?.id,
  })

  return {
    async search(
      query: string | undefined,
      label: string | undefined,
      limit: number,
      page?: string,
    ) {
      const list = await get<{ messages?: Array<{ id: string }>; nextPageToken?: string }>(
        '/messages',
        { q: query, labelIds: label, maxResults: limit, pageToken: page },
      )
      return {
        messages: await summaries((list.messages ?? []).map((one) => one.id)),
        ...(list.nextPageToken ? { nextPage: list.nextPageToken } : {}),
      }
    },
    async read(id: string) {
      return readable(await get<Message>(`/messages/${encodeURIComponent(id)}`, { format: 'full' }))
    },
    async labels() {
      const { labels = [] } = await get<{
        labels?: Array<{ id: string; name: string; type?: string }>
      }>('/labels')
      return labels.map((one) => ({ id: one.id, name: one.name, type: one.type }))
    },
    async attachment(message: string, attachment: string): Promise<Buffer> {
      const { data } = await get<{ data?: string }>(
        `/messages/${encodeURIComponent(message)}/attachments/${encodeURIComponent(attachment)}`,
      )
      return Buffer.from(data ?? '', 'base64url')
    },
    async drafts(limit: number, page?: string) {
      const list = await get<{ drafts?: Array<{ id: string }>; nextPageToken?: string }>(
        '/drafts',
        {
          maxResults: limit,
          pageToken: page,
        },
      )
      const full = await Promise.all(
        (list.drafts ?? []).map(async (one) => {
          const d = await get<{ id: string; message?: Message }>(
            `/drafts/${encodeURIComponent(one.id)}`,
            { format: 'metadata' },
          )
          return shownDraft(d)
        }),
      )
      return { drafts: full, ...(list.nextPageToken ? { nextPage: list.nextPageToken } : {}) }
    },
    async createDraft(draft: Draft, replyTo?: string) {
      const made = await send<{ id: string; message?: Message }>(
        'POST',
        '/drafts',
        await draftBody(draft, replyTo),
      )
      return { id: made.id, messageId: made.message?.id }
    },
    async updateDraft(id: string, draft: Draft, replyTo?: string) {
      const made = await send<{ id: string; message?: Message }>(
        'PUT',
        `/drafts/${encodeURIComponent(id)}`,
        await draftBody(draft, replyTo),
      )
      return { id: made.id, messageId: made.message?.id }
    },
    async deleteDraft(id: string) {
      await google.request(account, `${base}/drafts/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        signal,
      })
    },
  }
}
