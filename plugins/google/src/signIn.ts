import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { AccountStore } from './accounts.js'
import { REQUESTED_SCOPES, capsOf, type Google } from './google.js'
import type { Logger } from '../../shared/logger.js'

/** Why the last sign-in did not finish. The page words each one. */
export type SignInError = 'not-set-up' | 'denied' | 'failed' | 'timeout'
interface SignInState {
  waiting: boolean
  error: SignInError | null
}
/** What the page reads: the address the waiting sign-in sent, or would send, the browser to. */
type SignInView = SignInState & { link?: string }
interface Attempt {
  server: Server
  timer: NodeJS.Timeout
  cancel: AbortController
  /** The Google address this sign-in is waiting on. */
  link?: string
  /** A code exchange is under way: the browser came back and Google has not yet answered. */
  exchanging?: boolean
}
export interface SignIn {
  /**
   * Starts a sign-in and, unless told not to, opens Google in the browser. Returns once the browser
   * was asked, not when the person is done. Without the browser the sign-in waits all the same, and
   * its address is in `state().link` for the person to open where they choose.
   */
  start(hint?: string, options?: { browser?: boolean }): Promise<void>
  state(): SignInView
  /**
   * Ends any sign-in. True if, since this plugin started, a code exchange was cut short while Google
   * was answering: a grant may exist that we never saw.
   */
  close(): Promise<boolean>
}
export interface SignInDeps {
  google: Google
  accounts: AccountStore
  openBrowser(url: string): Promise<void>
  logger: Logger
  timeoutMs?: number
}

const b64url = (bytes: Buffer): string => bytes.toString('base64url')
const PAGE = (words: string): string =>
  `<!doctype html><meta charset="utf-8"><title>BroCrew</title><p style="font:16px system-ui;margin:3em auto;max-width:28em">${words}</p>`

/** The address in the id_token Google just handed us over TLS; there is nothing to verify it against. */
function emailOf(idToken: string | undefined): string | null {
  try {
    const claims = JSON.parse(Buffer.from(idToken!.split('.')[1], 'base64url').toString('utf8'))
    return typeof claims.email === 'string' && claims.email_verified !== false ? claims.email : null
  } catch {
    return null
  }
}

/** Google's desktop sign-in: the browser comes back to a one-time listener on this Mac. */
export function createSignIn(deps: SignInDeps): SignIn {
  const { google, accounts, logger } = deps
  let state: SignInState = { waiting: false, error: null }
  let attempt: Attempt | null = null

  let cutShort = false
  const stop = async (): Promise<void> => {
    const current = attempt
    attempt = null
    if (!current) return
    // Seen before the abort lets the exchange finish: its outcome at Google is now unknown.
    if (current.exchanging) cutShort = true
    clearTimeout(current.timer)
    // A code exchange still waiting on Google ends with the attempt, and links nothing.
    current.cancel.abort()
    current.server.closeAllConnections()
    await new Promise<void>((done) => current.server.close(() => done()))
  }
  const end = async (error: SignInError | null): Promise<void> => {
    state = { waiting: false, error }
    await stop()
  }

  async function complete(
    code: string,
    verifier: string,
    redirect: string,
    signal: AbortSignal,
  ): Promise<SignInError | null> {
    const response = await google.tokenRequest(
      {
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        redirect_uri: redirect,
      },
      signal,
    )
    if (!response.ok) return 'failed'
    const body = (await response.json()) as {
      access_token: string
      refresh_token?: string
      id_token?: string
      scope?: string
    }
    // An attempt ended while Google answered (Connect pressed again, timeout, removal) links nothing.
    signal.throwIfAborted()
    const email = emailOf(body.id_token)
    const caps = capsOf(body.scope ?? '')
    if (!email || !body.refresh_token) return 'failed'
    if (caps.length === 0) return 'denied'
    accounts.save({ email, refreshToken: body.refresh_token, caps, reconnect: false })
    google.forget(email)
    return null
  }

  return {
    state: () => (attempt?.link ? { ...state, link: attempt.link } : state),
    close: async () => {
      await end(state.error)
      return cutShort
    },
    async start(hint, options) {
      await stop()
      const { client, endpoints } = google.deps
      if (!client.id) {
        state = { waiting: false, error: 'not-set-up' }
        return
      }
      const verifier = b64url(randomBytes(32))
      const expected = b64url(randomBytes(16))
      const server = createServer()
      await new Promise<void>((ready, failed) => {
        server.once('error', failed)
        server.listen(0, '127.0.0.1', ready)
      })
      const redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
      const mine: Attempt = {
        server,
        cancel: new AbortController(),
        timer: setTimeout(() => void end('timeout'), deps.timeoutMs ?? 300_000),
      }
      attempt = mine
      mine.timer.unref()
      state = { waiting: true, error: null }
      server.on('request', (req, res) => {
        const url = new URL(req.url ?? '/', redirect)
        res.setHeader('cache-control', 'no-store')
        res.setHeader('referrer-policy', 'no-referrer')
        if (url.pathname !== '/' || url.searchParams.get('state') !== expected) {
          res.statusCode = 404
          res.end()
          return
        }
        const code = url.searchParams.get('code')
        const finish = (error: SignInError | null) => {
          const words =
            error === null
              ? 'Google is connected. You can close this tab.'
              : error === 'denied'
                ? 'Google was not connected. You can close this tab.'
                : 'Google could not be connected. Try again in BroCrew.'
          res.setHeader('content-type', 'text/html; charset=utf-8')
          res.end(PAGE(words))
          if (attempt === mine) void end(error)
        }
        if (!code)
          return finish(url.searchParams.get('error') === 'access_denied' ? 'denied' : 'failed')
        mine.exchanging = true
        complete(code, verifier, redirect, mine.cancel.signal)
          .finally(() => (mine.exchanging = false))
          .then(finish, (error: unknown) => {
            logger.warn('sign-in failed', {
              errorName: error instanceof Error ? error.name : 'unknown',
            })
            finish('failed')
          })
      })
      const query = new URLSearchParams({
        client_id: client.id,
        redirect_uri: redirect,
        response_type: 'code',
        scope: REQUESTED_SCOPES.join(' '),
        code_challenge: b64url(createHash('sha256').update(verifier).digest()),
        code_challenge_method: 'S256',
        state: expected,
        access_type: 'offline',
        prompt: 'consent',
        ...(hint ? { login_hint: hint } : {}),
      })
      mine.link = `${endpoints.auth}?${query}`
      if (options?.browser === false) return
      try {
        await deps.openBrowser(mine.link)
      } catch {
        if (attempt === mine) await end('failed')
      }
    },
  }
}
