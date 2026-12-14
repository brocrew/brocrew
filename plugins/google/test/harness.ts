import fs from 'node:fs'
import path from 'node:path'
import { afterEach, expect, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { packageTestHelpers } from '../../shared/test/package-helpers.mjs'
import { CAPS, type Cap } from '../src/accounts.js'
import { startGoogle, type AppDeps } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { silentLogger } from '../../shared/logger.js'
import { ALL_SCOPES, FakeGoogle, randomCode } from './fakeGoogle.js'

export const mcpToken = 'fictional-mcp-'.repeat(8)
export const adminToken = 'fictional-person-'.repeat(8)
export const ANA = 'ana.example@gmail.com'
export const STUDIO = 'ana@studio-example.org'

const { cleanup, temporary, requestFor, connectClient } = packageTestHelpers('fictional-google-')
afterEach(async () => {
  vi.restoreAllMocks()
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

export function configured(home = temporary()) {
  const authPath = path.join(home, 'fixture-auth.json')
  fs.writeFileSync(authPath, JSON.stringify({ mcpToken, adminToken }), { mode: 0o600 })
  return loadConfig({ BROCREW_GOOGLE_DATA: home, BROCREW_GOOGLE_AUTH: authPath })
}

/** What the person does in the browser: the next sign-in ends with this. */
interface Visit {
  email: string
  scope?: string
  refresh?: boolean
  /** Come back with an error instead of a code, as Google does when the person says no. */
  error?: string
  /** Come back with the wrong state. */
  wrongState?: boolean
  /** Never come back. */
  stay?: boolean
}

export async function boot(
  options: {
    google?: FakeGoogle
    home?: string
    linked?: Array<{ email: string; caps?: Cap[] }>
    deps?: Partial<AppDeps>
  } = {},
) {
  const google = options.google ?? new FakeGoogle()
  const config = configured(options.home)
  if (options.linked)
    fs.writeFileSync(
      path.join(config.home, 'accounts.json'),
      JSON.stringify(
        options.linked.map((one) => ({
          email: one.email,
          refreshToken: google.grant(one.email),
          caps: one.caps ?? [...CAPS],
          reconnect: false,
        })),
      ),
    )
  const opened: string[] = []
  const visits: Visit[] = []
  const returned: Array<Promise<number>> = []
  // The person's browser: the next planned visit comes back to the listener Google was given.
  const browse = async (url: string): Promise<void> => {
    const query = Object.fromEntries(new URL(url).searchParams)
    google.authRequests.push(query)
    const visit = visits.shift()
    if (!visit || visit.stay) return
    const code = randomCode()
    google.codes.set(code, {
      email: visit.email,
      scope: visit.scope ?? ALL_SCOPES,
      challenge: query.code_challenge,
      redirect: query.redirect_uri,
      refresh: visit.refresh ?? true,
    })
    const back = new URL(query.redirect_uri)
    if (visit.error) back.searchParams.set('error', visit.error)
    else back.searchParams.set('code', code)
    back.searchParams.set('state', visit.wrongState ? 'not-the-state' : query.state)
    // A listener closed on the browser while it waits ends that request: status 0.
    returned.push(
      fetch(back).then(
        (r) => r.status,
        () => 0,
      ),
    )
  }
  const server = await startGoogle(config, {
    fetch: google.fetch,
    client: google.client,
    logger: silentLogger,
    now: () => google.now,
    openBrowser: async (url) => {
      opened.push(url)
      await browse(url)
    },
    ...options.deps,
  })
  let stopped = false
  const stop = async () => {
    if (stopped) return
    stopped = true
    await server.close()
  }
  cleanup.push(stop)
  const url = `http://127.0.0.1:${(server.httpServer.address() as { port: number }).port}`
  const request = requestFor(url)
  const client = new Client({ name: 'fictional-agent', version: '1.0.0' })
  await connectClient(
    client,
    new StreamableHTTPClientTransport(new URL(url + '/mcp'), {
      requestInit: { headers: { authorization: `Bearer ${mcpToken}` } },
    }),
  )
  const raw = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as {
      content: Array<{ type: string; text?: string }>
      isError?: boolean
    }
  /** What the agent reads back, as JSON. */
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await raw(name, args)
    expect(result.isError, JSON.stringify(result)).toBeFalsy()
    return JSON.parse(result.content[0].text!)
  }
  /** What the agent is told when the call is refused. */
  const refused = async (name: string, args: Record<string, unknown> = {}) => {
    const text = (await raw(name, args)).content[0].text!
    expect(text).toMatch(/^Error: /)
    return text.slice('Error: '.length)
  }
  const view = async () => (await request('/v1/configuration', adminToken)).body
  const apply = (payload: unknown) =>
    request('/v1/configuration', adminToken, { payload, configRevision: 0 })
  const settled = async () => {
    await Promise.all(returned.splice(0))
    await vi.waitFor(async () => expect((await view()).signIn.waiting).toBe(false))
  }
  return {
    google,
    config,
    url,
    stop,
    request,
    client,
    raw,
    call,
    refused,
    view,
    apply,
    opened,
    browse,
    visits,
    settled,
  }
}
export { temporary }
