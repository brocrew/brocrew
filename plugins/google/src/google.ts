import { PublicToolError } from '../../shared/tool-dispatch.js'
import { CAPS, sameEmail, type Account, type AccountStore, type Cap } from './accounts.js'

export interface Endpoints {
  auth: string
  token: string
  revoke: string
  gmail: string
  drive: string
  driveUpload: string
}
export const GOOGLE: Endpoints = Object.freeze({
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke',
  gmail: 'https://gmail.googleapis.com/gmail/v1/users/me',
  drive: 'https://www.googleapis.com/drive/v3',
  driveUpload: 'https://www.googleapis.com/upload/drive/v3',
})

const SCOPE = 'https://www.googleapis.com/auth/'
/** Gmail reads and makes drafts; Drive reads everything and saves what the agent creates. */
const CAP_SCOPE: Record<Cap, string> = {
  'gmail-read': SCOPE + 'gmail.readonly',
  'gmail-drafts': SCOPE + 'gmail.compose',
  'drive-read': SCOPE + 'drive.readonly',
  'drive-save': SCOPE + 'drive.file',
}
export const REQUESTED_SCOPES = ['openid', 'email', ...Object.values(CAP_SCOPE)]
/** What the person left ticked on Google's consent screen. */
export const capsOf = (granted: string): Cap[] => {
  const have = new Set(granted.split(' '))
  return CAPS.filter((cap) => have.has(CAP_SCOPE[cap]))
}

interface OAuthClient {
  id: string
  secret: string
}
export interface GoogleDeps {
  fetch: typeof fetch
  endpoints: Endpoints
  client: OAuthClient
  now: () => number
}

const CAP_WORDS: Record<Cap, string> = {
  'gmail-read': 'reading Gmail',
  'gmail-drafts': 'Gmail drafts',
  'drive-read': 'reading Drive',
  'drive-save': 'saving to Drive',
}
const LINK = 'in Settings → Plugins → Google'
const REQUEST_MS = 60_000

const refusals = {
  none: () => new PublicToolError(`No Google account is linked. The person can link one ${LINK}.`),
  which: (emails: string[]) =>
    new PublicToolError(
      `Several Google accounts are linked. Say which with "account": ${emails.join(', ')}.`,
    ),
  unknown: (email: string, emails: string[]) =>
    new PublicToolError(`${email} is not linked. Linked: ${emails.join(', ')}.`),
  reconnect: (email: string) =>
    new PublicToolError(`${email} needs to be connected again. The person can do it ${LINK}.`),
  cap: (email: string, cap: Cap) =>
    new PublicToolError(
      `${email} did not allow ${CAP_WORDS[cap]}. The person can connect it again ${LINK}.`,
    ),
}

/** Whether a request makes or changes something at Google. */
const changes = (init: RequestInitLite) =>
  Boolean(init.method ?? init.body ?? init.stream) || init.json !== undefined

/**
 * What an agent hears when no answer came, or only part of one. fetch throws a TypeError when the
 * connection failed and a TimeoutError at our limit; any other error stays as it is.
 * `perhapsDone`: the request may have been carried out all the same.
 */
function noAnswer(error: unknown, perhapsDone: boolean, signal?: AbortSignal): unknown {
  const late = error instanceof Error && error.name === 'TimeoutError'
  if (signal?.aborted || !(late || error instanceof TypeError)) return error
  return new PublicToolError(
    `${late ? 'Google did not answer in time.' : 'Google could not be reached.'} ${
      perhapsDone
        ? "It isn't known whether this was done; check before you do it again."
        : 'Try again in a minute; if it stays like this, the person can check the internet connection.'
    }`,
  )
}

/** The status and the short line Google gave for a refused request. */
async function refusedBy(response: Response, read?: unknown): Promise<PublicToolError> {
  let said = ''
  try {
    const body = (read ?? (await response.json())) as { error?: { message?: unknown } | string }
    const message = typeof body.error === 'object' ? body.error?.message : body.error
    if (typeof message === 'string') said = message.replace(/\s+/g, ' ').slice(0, 300)
  } catch {
    // Not JSON: the status says enough.
  }
  return new PublicToolError(`Google refused (${response.status})${said ? `: ${said}` : '.'}`)
}

export interface RequestInitLite {
  method?: string
  headers?: Record<string, string>
  body?: string | Uint8Array
  /** A body too big to hold: opened afresh for each send, so a refused token can be retried. */
  stream?: { length: number; open(): AsyncIterable<Uint8Array> }
  json?: unknown
  query?: Record<string, string | number | undefined>
  signal?: AbortSignal
  timeoutMs?: number
}

export class Google {
  private readonly access = new Map<string, { token: string; until: number }>()
  private readonly refreshing = new Map<string, Promise<string>>()
  constructor(
    readonly accounts: AccountStore,
    readonly deps: GoogleDeps,
  ) {}

  /** The account an agent means: the one named, or the only one linked. */
  /** `caps`: any one of these is enough. */
  pick(email: string | undefined, caps: Cap[]): Account {
    const all = this.accounts.list()
    const emails = all.map((one) => one.email)
    const found =
      email === undefined
        ? all.length === 1
          ? all[0]
          : undefined
        : all.find((one) => sameEmail(one.email, email))
    if (!found) {
      if (all.length === 0) throw refusals.none()
      throw email === undefined ? refusals.which(emails) : refusals.unknown(email, emails)
    }
    if (found.reconnect) throw refusals.reconnect(found.email)
    if (!caps.some((cap) => found.caps.includes(cap))) throw refusals.cap(found.email, caps[0])
    return found
  }

  async tokenRequest(params: Record<string, string>, signal?: AbortSignal): Promise<Response> {
    const { client, endpoints } = this.deps
    return this.deps.fetch(endpoints.token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      // Google calls the secret optional for desktop clients, and may still ask for it.
      body: new URLSearchParams({
        client_id: client.id,
        ...(client.secret ? { client_secret: client.secret } : {}),
        ...params,
      }),
      signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]),
    })
  }

  private refresh(account: Account): Promise<string> {
    const email = account.email.toLowerCase()
    const running = this.refreshing.get(email)
    if (running) return running
    const work = (async () => {
      const response = await this.tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: account.refreshToken,
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null
        if (body?.error === 'invalid_grant') {
          this.accounts.markReconnect(account.email)
          throw refusals.reconnect(account.email)
        }
        throw await refusedBy(response, body)
      }
      const body = (await response.json()) as { access_token: string; expires_in?: number }
      this.access.set(email, {
        token: body.access_token,
        until: this.deps.now() + (body.expires_in ?? 3600) * 1000 - 60_000,
      })
      return body.access_token
    })().finally(() => this.refreshing.delete(email))
    this.refreshing.set(email, work)
    return work
  }

  private async token(account: Account): Promise<string> {
    const cached = this.access.get(account.email.toLowerCase())
    return cached && cached.until > this.deps.now() ? cached.token : this.refresh(account)
  }

  forget(email: string): void {
    this.access.delete(email.toLowerCase())
  }

  /** A call to Google as this account. A refused token is refreshed once. */
  async request(account: Account, url: string, init: RequestInitLite = {}): Promise<Response> {
    const target = new URL(url)
    for (const [key, value] of Object.entries(init.query ?? {}))
      if (value !== undefined) target.searchParams.set(key, String(value))
    const send = async (token: string) =>
      this.deps.fetch(target, {
        method:
          init.method ??
          (init.json !== undefined || init.body !== undefined || init.stream ? 'POST' : 'GET'),
        headers: {
          authorization: `Bearer ${token}`,
          ...(init.json === undefined ? {} : { 'content-type': 'application/json' }),
          ...(init.stream ? { 'content-length': String(init.stream.length) } : {}),
          ...init.headers,
        },
        ...(init.json !== undefined
          ? { body: JSON.stringify(init.json) }
          : init.stream
            ? { body: init.stream.open() as never, duplex: 'half' }
            : init.body !== undefined
              ? // Node's fetch sends any bytes; its types only name ones backed by a plain ArrayBuffer.
                { body: init.body as BodyInit }
              : {}),
        signal: AbortSignal.any([
          AbortSignal.timeout(init.timeoutMs ?? REQUEST_MS),
          ...(init.signal ? [init.signal] : []),
        ]),
      })
    let sent = false
    let response: Response
    try {
      const token = await this.token(account)
      sent = true
      response = await send(token)
      if (response.status === 401) {
        this.forget(account.email)
        void response.body?.cancel().catch(() => undefined)
        sent = false
        const fresh = await this.refresh(account)
        sent = true
        response = await send(fresh)
      }
    } catch (error) {
      throw noAnswer(error, sent && changes(init), init.signal)
    }
    if (response.ok) return response
    throw await refusedBy(response)
  }

  async json<T>(account: Account, url: string, init: RequestInitLite = {}): Promise<T> {
    const response = await this.request(account, url, init)
    try {
      return (await response.json()) as T
    } catch (error) {
      throw noAnswer(error, changes(init), init.signal)
    }
  }

  /** Ends the link at Google. True when Google said so. */
  async revoke(refreshToken: string): Promise<boolean> {
    try {
      const response = await this.deps.fetch(this.deps.endpoints.revoke, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refreshToken }),
        signal: AbortSignal.timeout(10_000),
      })
      if (response.ok) return true
      // A token Google no longer knows is already gone, which is what was wanted.
      const body = (await response.json().catch(() => null)) as { error?: string } | null
      return response.status === 400 && body?.error === 'invalid_token'
    } catch {
      return false
    }
  }
}
