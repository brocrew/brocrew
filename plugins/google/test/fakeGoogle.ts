import { createHash, randomBytes } from 'node:crypto'

const b64url = (text: string | Buffer) => Buffer.from(text).toString('base64url')
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const fail = (status: number, message: string) => json({ error: { code: status, message } }, status)

export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
]
const DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
]
export const ALL_SCOPES = ['openid', 'email', ...GMAIL_SCOPES, ...DRIVE_SCOPES].join(' ')

export interface FakeMessage {
  id: string
  threadId: string
  labelIds: string[]
  snippet: string
  headers: Record<string, string>
  text?: string
  html?: string
  files?: Array<{ attachmentId: string; filename: string; mimeType: string; bytes: Buffer }>
}
export interface FakeFile {
  id: string
  name: string
  mimeType: string
  parents: string[]
  bytes?: Buffer
  modifiedTime: string
}
interface Mailbox {
  messages: FakeMessage[]
  drafts: Map<string, { raw: string; threadId?: string }>
  files: FakeFile[]
}

/** Stands in for Google: made-up mailboxes and Drives, no Google account. Every call is recorded. */
export class FakeGoogle {
  readonly client = { id: 'fictional-client.invalid', secret: 'fictional-secret' }
  /** Authorization codes the fake browser was given, by code. */
  readonly codes = new Map<
    string,
    { email: string; scope: string; challenge: string; redirect: string; refresh: boolean }
  >()
  readonly refreshTokens = new Map<string, string>()
  readonly accessTokens = new Map<string, { email: string; expires: number }>()
  readonly revoked: string[] = []
  readonly calls: string[] = []
  /** Request bodies that arrived as streams: the length declared and the bytes received. */
  readonly streamed: Array<{ declared: number; received: number }> = []
  readonly authRequests: Array<Record<string, string>> = []
  readonly boxes = new Map<string, Mailbox>()
  /** Set to make the next token endpoint answer fail with this Google error. */
  tokenFailure: string | null = null
  revokeStatus = 200
  revokeError = 'invalid_token'
  /** While set, a code exchange waits for it: Google answering slowly. */
  hold: Promise<void> | null = null
  /** Whether the held wait ends when the caller aborts, as a real fetch does. */
  abortAware = false
  /** Whether the token endpoint insists on the client secret. */
  secretRequired = true
  now = 1_800_000_000_000
  private serial = 0

  box(email: string): Mailbox {
    let box = this.boxes.get(email)
    if (!box) {
      box = { messages: [], drafts: new Map(), files: [] }
      this.boxes.set(email, box)
    }
    return box
  }
  /** A refresh token Google would honour for this account. */
  grant(email: string): string {
    const token = `refresh-${email}-${++this.serial}`
    this.refreshTokens.set(token, email)
    return token
  }
  endAccess(email: string): void {
    for (const [token, who] of this.refreshTokens)
      if (who === email) this.refreshTokens.delete(token)
    for (const [token, who] of this.accessTokens)
      if (who.email === email) this.accessTokens.delete(token)
  }
  expireAccessTokens(): void {
    this.accessTokens.clear()
  }
  count(prefix: string): number {
    return this.calls.filter((one) => one.startsWith(prefix)).length
  }

  private abortable(wait: Promise<void>, signal?: AbortSignal | null): Promise<void> {
    return new Promise((resolve, reject) => {
      const stop = () => reject(new DOMException('aborted', 'AbortError'))
      if (signal?.aborted) return stop()
      signal?.addEventListener('abort', stop, { once: true })
      void wait.then(resolve)
    })
  }

  readonly fetch = async (
    input: string | URL | Request,
    init: RequestInit = {},
  ): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    const method = init.method ?? 'GET'
    this.calls.push(`${method} ${url.origin}${url.pathname}`)
    if (url.origin === 'https://oauth2.googleapis.com') {
      const answer = this.oauth(url, init)
      // Google has issued the grant; the answer is slow to arrive, and the wait ignores an abort.
      if (this.hold && String(init.body).includes('authorization_code'))
        await (this.abortAware ? this.abortable(this.hold, init.signal) : this.hold)
      return answer
    }
    const bearer = new Headers(init.headers).get('authorization')?.replace(/^Bearer /, '')
    const who = bearer ? this.accessTokens.get(bearer) : undefined
    if (!who || who.expires < this.now) return fail(401, 'Invalid Credentials')
    const box = this.box(who.email)
    let sent = init
    if (init.body && typeof init.body !== 'string' && !(init.body instanceof Uint8Array)) {
      // A streamed body: read it whole here, and note what was declared and what arrived.
      const chunks: Buffer[] = []
      for await (const chunk of init.body as unknown as AsyncIterable<Uint8Array>)
        chunks.push(Buffer.from(chunk))
      const body = Buffer.concat(chunks)
      this.streamed.push({
        declared: Number(new Headers(init.headers).get('content-length')),
        received: body.length,
      })
      sent = { ...init, body }
    }
    if (url.pathname.startsWith('/gmail/v1/users/me/')) return this.gmail(url, method, sent, box)
    return this.drive(url, method, sent, box)
  }

  private oauth(url: URL, init: RequestInit): Response {
    const form = new URLSearchParams(String(init.body))
    if (url.pathname === '/revoke') {
      this.revoked.push(form.get('token') ?? '')
      return json(this.revokeStatus === 400 ? { error: this.revokeError } : {}, this.revokeStatus)
    }
    if (this.tokenFailure) return json({ error: this.tokenFailure }, 400)
    const secretWrong =
      (this.secretRequired || form.has('client_secret')) &&
      form.get('client_secret') !== this.client.secret
    if (form.get('client_id') !== this.client.id || secretWrong)
      return json({ error: 'invalid_client' }, 401)
    const access = (email: string) => {
      const token = `access-${++this.serial}`
      this.accessTokens.set(token, { email, expires: this.now + 3_600_000 })
      return token
    }
    if (form.get('grant_type') === 'refresh_token') {
      const email = this.refreshTokens.get(form.get('refresh_token') ?? '')
      return email
        ? json({ access_token: access(email), expires_in: 3600, token_type: 'Bearer' })
        : json({ error: 'invalid_grant' }, 400)
    }
    const code = this.codes.get(form.get('code') ?? '')
    const verifier = form.get('code_verifier') ?? ''
    if (
      !code ||
      code.redirect !== form.get('redirect_uri') ||
      createHash('sha256').update(verifier).digest('base64url') !== code.challenge
    )
      return json({ error: 'invalid_grant' }, 400)
    this.codes.delete(form.get('code')!)
    const claims = b64url(JSON.stringify({ email: code.email, email_verified: true }))
    return json({
      access_token: access(code.email),
      expires_in: 3600,
      scope: code.scope,
      id_token: `x.${claims}.y`,
      ...(code.refresh ? { refresh_token: this.grant(code.email) } : {}),
    })
  }

  private gmail(url: URL, method: string, init: RequestInit, box: Mailbox): Response {
    const path = url.pathname.slice('/gmail/v1/users/me'.length)
    const q = url.searchParams
    const message = (m: FakeMessage, format: string | null) => {
      const headers = Object.entries(m.headers)
        .filter(
          ([name]) =>
            format !== 'metadata' ||
            q.getAll('metadataHeaders').length === 0 ||
            q.getAll('metadataHeaders').includes(name),
        )
        .map(([name, value]) => ({ name, value }))
      const parts =
        format === 'full'
          ? [
              ...(m.text ? [{ mimeType: 'text/plain', body: { data: b64url(m.text) } }] : []),
              ...(m.html ? [{ mimeType: 'text/html', body: { data: b64url(m.html) } }] : []),
              ...(m.files ?? []).map((f) => ({
                mimeType: f.mimeType,
                filename: f.filename,
                body: { attachmentId: f.attachmentId, size: f.bytes.length },
              })),
            ]
          : undefined
      return {
        id: m.id,
        threadId: m.threadId,
        labelIds: m.labelIds,
        snippet: m.snippet,
        payload: { mimeType: 'multipart/mixed', headers, ...(parts ? { parts } : {}) },
      }
    }
    if (path === '/messages' && method === 'GET') {
      this.lastSearch = Object.fromEntries(q)
      const words = (q.get('q') ?? '').toLowerCase()
      const found = box.messages
        .filter((m) => !words || JSON.stringify(m).toLowerCase().includes(words))
        .filter((m) => !q.get('labelIds') || m.labelIds.includes(q.get('labelIds')!))
      const size = Number(q.get('maxResults') ?? 100)
      const start = Number(q.get('pageToken') ?? 0)
      const rows = found.slice(start, start + size)
      return json({
        messages: rows.map((m) => ({ id: m.id, threadId: m.threadId })),
        ...(start + size < found.length ? { nextPageToken: String(start + size) } : {}),
      })
    }
    let hit = /^\/messages\/([^/]+)$/.exec(path)
    if (hit) {
      const m = box.messages.find((one) => one.id === decodeURIComponent(hit![1]))
      return m ? json(message(m, q.get('format'))) : fail(404, 'Requested entity was not found.')
    }
    hit = /^\/messages\/([^/]+)\/attachments\/([^/]+)$/.exec(path)
    if (hit) {
      const f = box.messages
        .flatMap((m) => m.files ?? [])
        .find((one) => one.attachmentId === hit![2])
      return f ? json({ size: f.bytes.length, data: b64url(f.bytes) }) : fail(404, 'Not found')
    }
    if (path === '/labels')
      return json({
        labels: [
          { id: 'INBOX', name: 'INBOX', type: 'system' },
          { id: 'Label_1', name: 'Receipts', type: 'user' },
        ],
      })
    const draft = (id: string, raw: string, threadId?: string) => {
      const [head] = Buffer.from(raw, 'base64url').toString('utf8').split('\r\n\r\n')
      const headers = Object.fromEntries(
        head
          .split('\r\n')
          .filter((l) => l.includes(': '))
          .map((l) => [l.slice(0, l.indexOf(': ')), l.slice(l.indexOf(': ') + 2)]),
      )
      return {
        id,
        message: {
          id: `m-${id}`,
          threadId: threadId ?? `t-${id}`,
          payload: { headers: Object.entries(headers).map(([name, value]) => ({ name, value })) },
        },
      }
    }
    if (path === '/drafts' && method === 'GET')
      return json({ drafts: [...box.drafts.keys()].map((id) => ({ id })) })
    if (path === '/drafts' && method === 'POST') {
      const body = JSON.parse(String(init.body)) as { message: { raw: string; threadId?: string } }
      const id = `r${++this.serial}`
      box.drafts.set(id, body.message)
      return json(draft(id, body.message.raw, body.message.threadId))
    }
    hit = /^\/drafts\/([^/]+)$/.exec(path)
    if (hit) {
      const id = decodeURIComponent(hit[1])
      const had = box.drafts.get(id)
      if (!had) return fail(404, 'Requested entity was not found.')
      if (method === 'DELETE') {
        box.drafts.delete(id)
        return new Response(null, { status: 204 })
      }
      if (method === 'PUT') {
        const body = JSON.parse(String(init.body)) as {
          message: { raw: string; threadId?: string }
        }
        box.drafts.set(id, body.message)
        return json(draft(id, body.message.raw, body.message.threadId))
      }
      return json(draft(id, had.raw, had.threadId))
    }
    return fail(404, 'Not found')
  }
  lastSearch: Record<string, string> = {}
  lastDriveQuery = ''

  private drive(url: URL, method: string, init: RequestInit, box: Mailbox): Response {
    const q = url.searchParams
    const shown = (f: FakeFile) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      parents: f.parents,
      modifiedTime: f.modifiedTime,
      ...(f.bytes ? { size: String(f.bytes.length) } : {}),
      webViewLink: `https://drive.invalid/${f.id}`,
      owners: [{ emailAddress: 'owner@example.invalid' }],
    })
    const add = (name: string, mimeType: string, parents: string[], bytes?: Buffer) => {
      const file = {
        id: `f${++this.serial}`,
        name,
        mimeType,
        parents,
        bytes,
        modifiedTime: '2026-12-01T10:00:00.000Z',
      }
      box.files.push(file)
      return file
    }
    if (url.pathname === '/drive/v3/files' && method === 'GET') {
      const query = q.get('q') ?? ''
      this.lastDriveQuery = query
      const parent = /^'((?:[^'\\]|\\.)*)' in parents/.exec(query)?.[1]
      const words = /name contains '((?:[^'\\]|\\.)*)'/
        .exec(query)?.[1]
        ?.replace(/\\(.)/g, '$1')
        .toLowerCase()
      const rows = box.files.filter((f) =>
        parent
          ? f.parents.includes(parent)
          : words
            ? f.name.toLowerCase().includes(words) ||
              f.bytes?.toString().toLowerCase().includes(words)
            : true,
      )
      return json({ files: rows.map(shown) })
    }
    if (url.pathname === '/drive/v3/files' && method === 'POST') {
      const body = JSON.parse(String(init.body)) as {
        name: string
        mimeType: string
        parents?: string[]
      }
      return json(shown(add(body.name, body.mimeType, body.parents ?? ['root'])))
    }
    if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const type = new Headers(init.headers).get('content-type') ?? ''
      const boundary = /boundary=(.+)$/.exec(type)![1]
      const text = Buffer.from(init.body as Uint8Array).toString('latin1')
      const parts = text.split(`--${boundary}`).filter((p) => p.trim() !== '' && p.trim() !== '--')
      const [, detailsText] = /\r\n\r\n([\s\S]*?)\r\n$/.exec(parts[0])!
      const [headText, content] = [
        parts[1].slice(0, parts[1].indexOf('\r\n\r\n')),
        parts[1].slice(parts[1].indexOf('\r\n\r\n') + 4, -2),
      ]
      const details = JSON.parse(Buffer.from(detailsText, 'latin1').toString('utf8')) as {
        name: string
        parents?: string[]
      }
      const mimeType = /Content-Type: (.+)/.exec(headText)![1].trim()
      return json(
        shown(
          add(details.name, mimeType, details.parents ?? ['root'], Buffer.from(content, 'latin1')),
        ),
      )
    }
    const hit = /^\/drive\/v3\/files\/([^/]+)(\/export)?$/.exec(url.pathname)
    if (hit) {
      const file = box.files.find((f) => f.id === decodeURIComponent(hit[1]))
      if (!file) return fail(404, 'File not found: ' + hit[1])
      if (hit[2]) return new Response(`exported ${file.name} as ${q.get('mimeType')}`)
      if (q.get('alt') === 'media') return new Response(file.bytes ?? Buffer.alloc(0))
      return json(shown(file))
    }
    return fail(404, 'Not found')
  }
}

export const randomCode = () => randomBytes(8).toString('hex')
